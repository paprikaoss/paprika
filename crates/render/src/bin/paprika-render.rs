use std::io::Write;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use paprika_render::server::{Service, pb::render_service_server::RenderServiceServer};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::net::TcpListener;
#[cfg(unix)]
use tokio::net::UnixListener;
use tokio_stream::wrappers::TcpListenerStream;
#[cfg(unix)]
use tokio_stream::wrappers::UnixListenerStream;
use tonic::service::interceptor::InterceptedService;
use tonic::transport::Server;
use tonic::{Request, Status};

const MAX_MESSAGE: usize = 256 * 1024 * 1024;
const RPC_TIMEOUT: Duration = Duration::from_secs(60);
const TOKEN_HEADER: &str = "x-paprika-token";

#[derive(Debug, PartialEq, Eq)]
enum Transport {
    #[cfg(unix)]
    Socket(PathBuf),
    Tcp(SocketAddr),
}

#[derive(Debug, PartialEq, Eq)]
struct Args {
    transport: Transport,
    token_stdin: bool,
}

fn parse_args<I>(iter: I) -> Result<Option<Args>, String>
where
    I: IntoIterator<Item = String>,
{
    let mut args = iter.into_iter();
    let mut socket: Option<PathBuf> = None;
    let mut tcp: Option<SocketAddr> = None;
    let mut token_stdin = false;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--socket" => {
                let raw = args
                    .next()
                    .ok_or_else(|| "--socket needs a path".to_string())?;
                socket = Some(PathBuf::from(raw));
            }
            "--tcp" => {
                let raw = args.next().ok_or_else(|| {
                    "--tcp needs a loopback address (e.g. 127.0.0.1:0)".to_string()
                })?;
                let addr: SocketAddr = raw
                    .parse()
                    .map_err(|e| format!("invalid --tcp address {raw:?}: {e}"))?;
                if !addr.ip().is_loopback() {
                    return Err(format!("--tcp refuses non-loopback address {addr}"));
                }
                tcp = Some(addr);
            }
            "--token-stdin" => token_stdin = true,
            "--version" => return Ok(None),
            other => return Err(format!("unknown argument {other:?}")),
        }
    }
    match (socket, tcp) {
        (Some(_), Some(_)) => Err("pass either --socket or --tcp, not both".to_string()),
        (Some(path), None) => {
            #[cfg(unix)]
            {
                Ok(Some(Args {
                    transport: Transport::Socket(path),
                    token_stdin,
                }))
            }
            #[cfg(not(unix))]
            {
                let _ = path;
                Err("--socket is only supported on Unix; use --tcp 127.0.0.1:0".to_string())
            }
        }
        (None, Some(addr)) => Ok(Some(Args {
            transport: Transport::Tcp(addr),
            token_stdin,
        })),
        (None, None) => Err(
            "usage: paprika-render --socket <path> | --tcp 127.0.0.1:0 [--token-stdin]".to_string(),
        ),
    }
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn check_token(expected: Option<&Arc<String>>, req: Request<()>) -> Result<Request<()>, Status> {
    let Some(expected) = expected else {
        return Ok(req);
    };
    let got = req
        .metadata()
        .get(TOKEN_HEADER)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if !ct_eq(got.as_bytes(), expected.as_bytes()) {
        return Err(Status::unauthenticated("unauthorized"));
    }
    Ok(req)
}

async fn parent_gone(mut stdin: BufReader<tokio::io::Stdin>) {
    let mut buf = [0u8; 64];
    while let Ok(n) = stdin.read(&mut buf).await {
        if n == 0 {
            break;
        }
    }
}

#[tokio::main]
async fn main() {
    let parsed = match parse_args(std::env::args().skip(1)) {
        Ok(Some(args)) => args,
        Ok(None) => {
            println!("paprika-render {}", env!("CARGO_PKG_VERSION"));
            std::process::exit(0);
        }
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2);
        }
    };

    let mut stdin = BufReader::new(tokio::io::stdin());
    let token = if parsed.token_stdin {
        let mut line = String::new();
        match stdin.read_line(&mut line).await {
            Ok(0) => {
                eprintln!("--token-stdin: stdin closed before the token line");
                std::process::exit(2);
            }
            Ok(_) => {
                let trimmed = line.trim_end_matches(&['\r', '\n'][..]).to_string();
                if trimmed.is_empty() {
                    eprintln!("--token-stdin: empty token");
                    std::process::exit(2);
                }
                Some(Arc::new(trimmed))
            }
            Err(e) => {
                eprintln!("--token-stdin: {e}");
                std::process::exit(2);
            }
        }
    } else {
        None
    };

    let (reporter, health) = tonic_health::server::health_reporter();
    reporter.set_serving::<RenderServiceServer<Service>>().await;
    let auth_token = token.clone();
    let inner = RenderServiceServer::new(Service)
        .max_decoding_message_size(MAX_MESSAGE)
        .max_encoding_message_size(MAX_MESSAGE);
    let service = InterceptedService::new(inner, move |req| check_token(auth_token.as_ref(), req));

    let builder = Server::builder()
        .timeout(RPC_TIMEOUT)
        .add_service(health)
        .add_service(service);

    let result = match parsed.transport {
        #[cfg(unix)]
        Transport::Socket(socket) => {
            if let Ok(meta) = tokio::fs::symlink_metadata(&socket).await {
                use std::os::unix::fs::FileTypeExt;
                let is_socket = meta.file_type().is_socket();
                if meta.file_type().is_symlink() || !is_socket {
                    eprintln!("refusing to replace non-socket path {}", socket.display());
                    std::process::exit(1);
                }
                if let Err(e) = tokio::fs::remove_file(&socket).await {
                    eprintln!("remove {}: {e}", socket.display());
                    std::process::exit(1);
                }
            }
            let listener = match UnixListener::bind(&socket) {
                Ok(l) => l,
                Err(e) => {
                    eprintln!("bind {}: {e}", socket.display());
                    std::process::exit(1);
                }
            };
            {
                use std::os::unix::fs::PermissionsExt;
                if let Err(e) =
                    std::fs::set_permissions(&socket, std::fs::Permissions::from_mode(0o600))
                {
                    eprintln!("chmod {}: {e}", socket.display());
                    let _ = tokio::fs::remove_file(&socket).await;
                    std::process::exit(1);
                }
            }
            let res = builder
                .serve_with_incoming_shutdown(UnixListenerStream::new(listener), parent_gone(stdin))
                .await;
            let _ = tokio::fs::remove_file(&socket).await;
            res
        }
        Transport::Tcp(addr) => {
            let listener = match TcpListener::bind(addr).await {
                Ok(l) => l,
                Err(e) => {
                    eprintln!("bind {addr}: {e}");
                    std::process::exit(1);
                }
            };
            let local = match listener.local_addr() {
                Ok(a) => a,
                Err(e) => {
                    eprintln!("local_addr: {e}");
                    std::process::exit(1);
                }
            };
            println!("listen {local}");
            let _ = std::io::stdout().flush();
            builder
                .serve_with_incoming_shutdown(TcpListenerStream::new(listener), parent_gone(stdin))
                .await
        }
    };

    if let Err(e) = result {
        eprintln!("serve: {e}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(items: &[&str]) -> Vec<String> {
        items.iter().map(|v| (*v).to_string()).collect()
    }

    #[test]
    fn parses_tcp_loopback_and_token_stdin() {
        let parsed = parse_args(s(&["--tcp", "127.0.0.1:0", "--token-stdin"]))
            .unwrap()
            .unwrap();
        assert_eq!(
            parsed,
            Args {
                transport: Transport::Tcp("127.0.0.1:0".parse().unwrap()),
                token_stdin: true,
            }
        );
    }

    #[test]
    fn rejects_non_loopback_tcp() {
        let err = parse_args(s(&["--tcp", "0.0.0.0:9999"])).unwrap_err();
        assert!(err.contains("non-loopback"), "got {err}");
    }

    #[test]
    fn rejects_both_socket_and_tcp() {
        let err = parse_args(s(&["--socket", "/tmp/a.sock", "--tcp", "127.0.0.1:0"])).unwrap_err();
        assert!(err.contains("not both"), "got {err}");
    }

    #[test]
    fn version_returns_none() {
        assert_eq!(parse_args(s(&["--version"])).unwrap(), None);
    }

    #[test]
    fn ct_eq_matches_only_identical_bytes() {
        assert!(ct_eq(b"secret", b"secret"));
        assert!(!ct_eq(b"secret", b"secreT"));
        assert!(!ct_eq(b"secret", b"secret2"));
    }
}
