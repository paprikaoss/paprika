#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod native_gpu;
mod updater;

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(target_os = "macos")]
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::webview::NewWindowResponse;
use tauri::{Manager, RunEvent, Url, WebviewWindowBuilder};
use zeroize::Zeroize;

const PREFERRED_PORT: u16 = 4777;
const SHUTDOWN_GRACE: Duration = Duration::from_secs(7);
const READY_PREFIX: &str = "[paprika] canvas: ";
const TOKEN_FILE: &str = "access-token";
const DESKTOP_PREFIX: &str = "paprika-desktop/1 ";
const KEYRING_SERVICE: &str = "org.paprikaspice.desktop";
const KEYRING_USER: &str = "vault-key";

type Stdin = Arc<Mutex<Option<ChildStdin>>>;

struct Server(Mutex<Option<(Child, Stdin)>>);

fn sidecar_filename(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

fn sidecar_path_in(dir: &Path, name: &str) -> PathBuf {
    dir.join(sidecar_filename(name))
}

fn sidecar_path(name: &str) -> PathBuf {
    let exe = std::env::current_exe().expect("current exe");
    let dir = exe.parent().expect("exe dir");
    sidecar_path_in(dir, name)
}

fn software_rendering() -> bool {
    if !cfg!(target_os = "linux") {
        return false;
    }
    if std::env::var("LIBGL_ALWAYS_SOFTWARE").is_ok_and(|v| v == "1" || v == "true") {
        return true;
    }
    let has_render_node = std::fs::read_dir("/dev/dri")
        .map(|entries| {
            entries
                .flatten()
                .any(|e| e.file_name().to_string_lossy().starts_with("renderD"))
        })
        .unwrap_or(false);
    !has_render_node
}

fn start_url(base: Url) -> Url {
    let mut url = match std::env::var("PAPRIKA_DESKTOP_PATH") {
        Ok(path) => match base.join(&path) {
            Ok(joined) if joined.origin() == base.origin() => joined,
            _ => base,
        },
        Err(_) => base,
    };
    let has_flag = url.query_pairs().any(|(k, _)| k == "transition");
    if !has_flag {
        let mode = if software_rendering() {
            "simple"
        } else {
            "auto"
        };
        url.query_pairs_mut().append_pair("transition", mode);
    }
    url
}

fn validate_server_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|e| e.to_string())?;
    if url.scheme() != "http" || url.host_str() != Some("127.0.0.1") || url.port().is_none() {
        return Err(format!("unexpected paprika server address: {raw}"));
    }
    Ok(url)
}

fn is_allowed_navigation(url: &Url, allowed_origin: &Option<String>) -> bool {
    if matches!(url.as_str(), "about:blank" | "about:srcdoc") {
        return true;
    }
    if matches!(url.scheme(), "tauri" | "asset") {
        return true;
    }
    if url.scheme() == "http" && url.host_str() == Some("tauri.localhost") {
        return true;
    }
    if let Some(origin) = allowed_origin {
        if url.origin().ascii_serialization() == *origin {
            return true;
        }
    }
    false
}

fn is_external_browser_url(url: &Url) -> bool {
    match url.scheme() {
        "https" => url.host_str().is_some(),
        "http" => matches!(url.host_str(), Some("localhost" | "127.0.0.1")),
        _ => false,
    }
}

fn open_in_default_browser(url: &Url) {
    if !is_external_browser_url(url) {
        return;
    }
    let target = url.as_str();
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = Command::new("open");
        c.arg(target);
        c
    };
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", target]);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = Command::new("xdg-open");
        c.arg(target);
        c
    };
    let _ = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}

fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    bytes.zeroize();
    Ok(hex)
}

fn write_private(path: &Path, contents: &str) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(contents.as_bytes())
}

fn write_private_overwrite(path: &Path, contents: &str) -> std::io::Result<()> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let stem = path.file_name().and_then(|s| s.to_str()).unwrap_or("file");
    let mut suffix = [0u8; 8];
    let _ = getrandom::fill(&mut suffix);
    let hex: String = suffix.iter().map(|b| format!("{b:02x}")).collect();
    let tmp = parent.join(format!(".{stem}.{hex}.tmp"));
    let res = write_private(&tmp, contents);
    if let Err(e) = res {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

fn access_token(data_dir: &Path) -> Result<String, String> {
    let path = data_dir.join(TOKEN_FILE);
    if let Ok(meta) = std::fs::symlink_metadata(&path) {
        if meta.file_type().is_symlink() {
            return Err("access-token must not be a symbolic link".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if meta.permissions().mode() & 0o077 != 0 {
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))
                    .map_err(|e| format!("could not restrict access-token permissions: {e}"))?;
            }
        }
        if let Ok(saved) = std::fs::read_to_string(&path) {
            let saved = saved.trim();
            if !saved.is_empty() {
                return Ok(saved.to_string());
            }
            std::fs::remove_file(&path).map_err(|e| e.to_string())?;
        }
    }
    let token = new_token()?;
    write_private(&path, &format!("{token}\n"))
        .map_err(|e| format!("could not save the access token: {e}"))?;
    Ok(token)
}

fn with_window(mut url: Url, window: &str) -> Url {
    url.query_pairs_mut().append_pair("desktop", window);
    url
}

fn keychain_kind() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(windows) {
        "windows"
    } else {
        "secret-service"
    }
}

fn keychain_entry() -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
}

fn probe_keychain() -> (&'static str, String) {
    match keychain_entry().and_then(|entry| entry.get_password()) {
        Ok(key) => (keychain_kind(), key),
        Err(keyring::Error::NoEntry) => (keychain_kind(), String::new()),
        Err(_) => ("none", String::new()),
    }
}

fn keychain_request(line: &str) -> serde_json::Value {
    let mut request: serde_json::Value = serde_json::from_str(line).unwrap_or_default();
    let result = match request["op"].as_str() {
        Some("remember") => match request["key"].as_str() {
            Some(key) if !key.is_empty() => {
                keychain_entry().and_then(|entry| entry.set_password(key))
            }
            _ => Err(keyring::Error::Invalid("key".into(), "missing".into())),
        },
        Some("forget") => keychain_entry().and_then(|entry| match entry.delete_credential() {
            Err(keyring::Error::NoEntry) => Ok(()),
            other => other,
        }),
        _ => Err(keyring::Error::Invalid("op".into(), "unknown".into())),
    };
    if let Some(serde_json::Value::String(ref mut k)) = request.get_mut("key") {
        k.zeroize();
    }
    match result {
        Ok(()) => serde_json::json!({ "id": request["id"] }),
        Err(e) => serde_json::json!({ "id": request["id"], "error": e.to_string() }),
    }
}

fn answer_keychain(stdout: std::process::ChildStdout, stdin: Stdin) {
    for mut line in BufReader::new(stdout).lines().map_while(Result::ok) {
        let reply = line.strip_prefix(DESKTOP_PREFIX).map(keychain_request);
        line.zeroize();
        let Some(reply) = reply else {
            continue;
        };
        if let Some(pipe) = stdin.lock().unwrap().as_mut() {
            let _ = writeln!(pipe, "{reply}");
        }
    }
}

fn port_free(port: u16) -> bool {
    std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
}

fn spawn_server(
    data_dir: &Path,
    web_dir: &Path,
    token: &str,
    window: &str,
) -> Result<(Child, Stdin, Url), String> {
    ensure_private_dir(data_dir)?;
    let import_dir = data_dir.join("import");
    ensure_private_dir(&import_dir)?;
    let port = if port_free(PREFERRED_PORT) {
        PREFERRED_PORT
    } else {
        0
    };
    let db = data_dir.join("paprika.db");
    let mut cmd = Command::new(sidecar_path("paprika"));
    cmd.arg("serve")
        .arg("--exit-on-stdin-close")
        .arg("--token-stdin")
        .arg("--login")
        .arg("--desktop-stdin")
        .arg("--db")
        .arg(&db)
        .arg("--port")
        .arg(port.to_string())
        .arg("--host")
        .arg("127.0.0.1")
        .current_dir(data_dir)
        .env("PAPRIKA_INSTALL", "desktop")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if std::env::var_os("PAPRIKA_RENDER").is_none() {
        let render = sidecar_path("paprika-render");
        if render.is_file() {
            cmd.env("PAPRIKA_RENDER", &render);
        }
    }
    if std::env::var_os("PAPRIKA_SYNC").is_none() {
        let sync = sidecar_path("paprika-sync");
        if sync.is_file() {
            cmd.env("PAPRIKA_SYNC", &sync);
        }
    }
    if std::env::var_os("PAPRIKA_IMPORT_DIRS").is_none() {
        cmd.env("PAPRIKA_IMPORT_DIRS", &import_dir);
    }
    if web_dir.join("_shell.html").exists() || web_dir.join("index.html").exists() {
        cmd.arg("--web").arg(web_dir);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("could not start paprika: {e}"))?;
    let (kind, mut key) = probe_keychain();
    let mut hello =
        serde_json::json!({ "window": window, "keychain": kind, "key": key }).to_string();
    key.zeroize();
    let sent = child.stdin.as_mut().ok_or("no stdin").and_then(|stdin| {
        writeln!(stdin, "{token}\n{hello}")
            .map_err(|_| "could not hand the access token to paprika")
    });
    hello.zeroize();
    let stdin: Stdin = Arc::new(Mutex::new(child.stdin.take()));
    if let Err(e) = sent {
        stop_server(child, &stdin);
        return Err(e.into());
    }
    if let Some(stdout) = child.stdout.take() {
        let stdin = stdin.clone();
        std::thread::spawn(move || answer_keychain(stdout, stdin));
    }
    let stderr = child.stderr.take().ok_or("no stderr")?;
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut sent = false;
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            eprintln!("{line}");
            if !sent {
                if let Some(rest) = line.strip_prefix(READY_PREFIX) {
                    let url = rest
                        .split_whitespace()
                        .next()
                        .unwrap_or_default()
                        .to_string();
                    let _ = tx.send(url);
                    sent = true;
                }
            }
        }
    });
    match rx.recv_timeout(Duration::from_secs(20)) {
        Ok(url) => match validate_server_url(&url) {
            Ok(url) => {
                let _ = write_private_overwrite(
                    &data_dir.join("mcp-url.txt"),
                    &format!("{}/mcp\n", url.as_str().trim_end_matches('/')),
                );
                Ok((child, stdin, url))
            }
            Err(e) => {
                stop_server(child, &stdin);
                Err(e)
            }
        },
        Err(_) => {
            stop_server(child, &stdin);
            Err("paprika did not report its address within 20 s".into())
        }
    }
}

fn stop_server(mut child: Child, stdin: &Stdin) {
    drop(stdin.lock().unwrap().take());
    let deadline = Instant::now() + SHUTDOWN_GRACE;
    while Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(_)) => return,
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => break,
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

struct LaunchState {
    data_dir: PathBuf,
    web_dir: PathBuf,
    allowed_origin: Arc<Mutex<Option<String>>>,
    launched_at: Instant,
    updater_pubkey: String,
    updater_caps: updater::DesktopUpdaterCapabilities,
    updater_busy: Arc<AtomicBool>,
}

struct UpdaterBusyGuard {
    flag: Arc<AtomicBool>,
    armed: bool,
}

impl UpdaterBusyGuard {
    fn acquire(flag: &Arc<AtomicBool>) -> Result<Self, String> {
        if flag
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("an update is already in progress".to_string());
        }
        Ok(Self {
            flag: flag.clone(),
            armed: true,
        })
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for UpdaterBusyGuard {
    fn drop(&mut self) {
        if self.armed {
            self.flag.store(false, Ordering::SeqCst);
        }
    }
}

fn shutdown_runtime(handle: &tauri::AppHandle) {
    let stop_started = Instant::now();
    handle.state::<native_gpu::DesktopGpuState>().shutdown();
    if let Some((child, stdin)) = handle.state::<Server>().0.lock().unwrap().take() {
        stop_server(child, &stdin);
        log_timing("shutdown_ms", stop_started.elapsed().as_millis());
    }
}

fn timings_enabled() -> bool {
    std::env::var("PAPRIKA_DESKTOP_TIMINGS").is_ok_and(|v| v == "1" || v == "true")
}

fn log_timing(metric: &str, ms: u128) {
    if timings_enabled() {
        eprintln!("[paprika-desktop] timing {metric}={ms}");
    }
}

fn unix_timestamp_iso() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{secs}")
}

fn open_directory(dir: &Path) {
    let _ = ensure_private_dir(dir);
    #[cfg(target_os = "macos")]
    let _ = Command::new("open").arg(dir).spawn();
    #[cfg(target_os = "windows")]
    let _ = Command::new("explorer").arg(dir).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = Command::new("xdg-open").arg(dir).spawn();
}

#[cfg(target_os = "macos")]
fn dispatch_desktop_action(app: &tauri::AppHandle, action: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let js = format!(
            "window.dispatchEvent(new CustomEvent('paprika:desktop-action',{{detail:{{action:{}}}}}));",
            serde_json_string(action)
        );
        let _ = window.eval(&js);
    }
}

fn desktop_chrome_init_script() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        r#"window.__PAPRIKA_DESKTOP_CHROME__=Object.freeze({platform:"macos",customTitlebar:true,controls:"native-left",resizeEdges:false});"#
    }
    #[cfg(target_os = "windows")]
    {
        r#"window.__PAPRIKA_DESKTOP_CHROME__=Object.freeze({platform:"windows",customTitlebar:true,controls:"custom",resizeEdges:true});"#
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        r#"window.__PAPRIKA_DESKTOP_CHROME__=Object.freeze({platform:"linux",customTitlebar:true,controls:"custom",resizeEdges:true});"#
    }
}

fn desktop_native_gpu_init_script() -> &'static str {
    if native_gpu::enabled() {
        r#"window.__PAPRIKA_DESKTOP_NATIVE_GPU__=true;"#
    } else {
        ""
    }
}

fn desktop_updater_init_script(caps: &updater::DesktopUpdaterCapabilities) -> String {
    let json = serde_json::to_string(caps).unwrap_or_else(|_| {
        r#"{"supported":false,"configured":false,"bundleType":"unknown","reason":"unsigned-build"}"#
            .to_string()
    });
    format!("window.__PAPRIKA_DESKTOP_UPDATER__=Object.freeze({json});")
}

fn show_error(app: &tauri::AppHandle, message: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let js = format!(
            "if(window.__paprikaSplashError){{window.__paprikaSplashError({});}}else{{var s=document.getElementById('status');if(s)s.textContent='Paprika could not start';var e=document.getElementById('error');if(e){{e.style.display='block';e.textContent={};}}}}",
            serde_json_string(message),
            serde_json_string(message)
        );
        let _ = window.eval(&js);
    }
}

fn launch_server_async(handle: tauri::AppHandle) {
    let state = handle.state::<LaunchState>();
    let data_dir = state.data_dir.clone();
    let web_dir = state.web_dir.clone();
    let allowed_origin = state.allowed_origin.clone();
    let launched_at = state.launched_at;
    std::thread::spawn(move || {
        if let Some((prev_child, prev_stdin)) = handle.state::<Server>().0.lock().unwrap().take() {
            stop_server(prev_child, &prev_stdin);
        }
        let started = ensure_private_dir(&data_dir)
            .and_then(|_| access_token(&data_dir))
            .and_then(|token| new_token().map(|window| (token, window)))
            .and_then(|(mut token, mut window)| {
                let res = spawn_server(&data_dir, &web_dir, &token, &window);
                token.zeroize();
                match res {
                    Ok(r) => Ok((r, window)),
                    Err(e) => {
                        window.zeroize();
                        Err(e)
                    }
                }
            });
        match started {
            Ok(((child, stdin, url), mut window_secret)) => {
                log_timing("server_ready_ms", launched_at.elapsed().as_millis());
                updater::mark_startup_healthy(&data_dir);
                *allowed_origin.lock().unwrap() = Some(url.origin().ascii_serialization());
                *handle.state::<Server>().0.lock().unwrap() = Some((child, stdin));
                let url = with_window(start_url(url), &window_secret);
                window_secret.zeroize();
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.navigate(url);
                    log_timing("window_navigate_ms", launched_at.elapsed().as_millis());
                }
            }
            Err(e) => {
                let _ = updater::record_startup_failure(&data_dir, &e, &unix_timestamp_iso());
                show_error(&handle, &e);
            }
        }
    });
}

#[tauri::command]
fn desktop_open_data_folder(app: tauri::AppHandle) {
    let data_dir = app.state::<LaunchState>().data_dir.clone();
    open_directory(&data_dir);
}

#[tauri::command]
fn desktop_retry_start(app: tauri::AppHandle) {
    launch_server_async(app);
}

#[tauri::command]
fn desktop_quit(app: tauri::AppHandle) {
    app.exit(0);
}

#[tauri::command]
async fn desktop_gpu_info(
    window: tauri::WebviewWindow,
    launch: tauri::State<'_, LaunchState>,
    gpu: tauri::State<'_, native_gpu::DesktopGpuState>,
) -> Result<native_gpu::DesktopGpuInfo, String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    Ok(native_gpu::info(&gpu).await)
}

#[tauri::command]
async fn desktop_gpu_set_scene(
    window: tauri::WebviewWindow,
    launch: tauri::State<'_, LaunchState>,
    gpu: tauri::State<'_, native_gpu::DesktopGpuState>,
    request: tauri::ipc::Request<'_>,
) -> Result<bool, String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    native_gpu::set_scene(&gpu, request).await
}

#[tauri::command]
async fn desktop_gpu_render_view(
    window: tauri::WebviewWindow,
    launch: tauri::State<'_, LaunchState>,
    gpu: tauri::State<'_, native_gpu::DesktopGpuState>,
    request: tauri::ipc::Request<'_>,
) -> Result<tauri::ipc::Response, String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    native_gpu::render_view(&gpu, request).await
}

#[tauri::command]
async fn desktop_gpu_add_image(
    window: tauri::WebviewWindow,
    launch: tauri::State<'_, LaunchState>,
    gpu: tauri::State<'_, native_gpu::DesktopGpuState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    native_gpu::add_image(&gpu, request).await
}

#[tauri::command]
async fn desktop_gpu_remove_image(
    window: tauri::WebviewWindow,
    launch: tauri::State<'_, LaunchState>,
    gpu: tauri::State<'_, native_gpu::DesktopGpuState>,
    id: u32,
) -> Result<(), String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    native_gpu::remove_image(&gpu, id).await
}

#[tauri::command]
async fn desktop_gpu_add_font(
    window: tauri::WebviewWindow,
    launch: tauri::State<'_, LaunchState>,
    gpu: tauri::State<'_, native_gpu::DesktopGpuState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    native_gpu::add_font(&gpu, request).await
}

#[tauri::command]
fn desktop_gpu_timings(
    window: tauri::WebviewWindow,
    launch: tauri::State<'_, LaunchState>,
    gpu: tauri::State<'_, native_gpu::DesktopGpuState>,
) -> Result<native_gpu::DesktopGpuTimings, String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    Ok(native_gpu::timings(&gpu))
}

#[tauri::command]
fn desktop_gpu_reset(
    window: tauri::WebviewWindow,
    launch: tauri::State<'_, LaunchState>,
    gpu: tauri::State<'_, native_gpu::DesktopGpuState>,
) -> Result<(), String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    native_gpu::reset(&gpu);
    Ok(())
}

#[tauri::command]
fn desktop_updater_capabilities(
    window: tauri::WebviewWindow,
    launch: tauri::State<'_, LaunchState>,
) -> Result<updater::DesktopUpdaterCapabilities, String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    Ok(launch.updater_caps.clone())
}

#[tauri::command]
async fn desktop_updater_check(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    launch: tauri::State<'_, LaunchState>,
    channel: Option<String>,
) -> Result<updater::DesktopUpdateCheckResult, String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    let ch = channel.as_deref().unwrap_or("stable");
    updater::check_channel_update(
        &app,
        &launch.data_dir,
        ch,
        &launch.updater_pubkey,
        &launch.updater_caps,
    )
    .await
}

#[tauri::command]
async fn desktop_updater_install(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    launch: tauri::State<'_, LaunchState>,
    channel: Option<String>,
    backup_file: Option<String>,
) -> Result<updater::DesktopInstallResult, String> {
    native_gpu::check_origin(&window, &launch.allowed_origin)?;
    let mut busy = UpdaterBusyGuard::acquire(&launch.updater_busy)?;
    let ch = channel.as_deref().unwrap_or("stable");
    let before_exit_handle = app.clone();
    let result = updater::download_and_install_update(
        &app,
        &window,
        updater::InstallUpdateRequest {
            data_dir: &launch.data_dir,
            channel: ch,
            pubkey: &launch.updater_pubkey,
            caps: &launch.updater_caps,
            backup_file,
            now_iso: unix_timestamp_iso(),
        },
        move || {
            shutdown_runtime(&before_exit_handle);
        },
    )
    .await?;

    if result.status == "restarting" {
        busy.disarm();
        let restart_handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            shutdown_runtime(&restart_handle);
            restart_handle.restart();
        });
    }

    Ok(result)
}

#[cfg(target_os = "macos")]
fn build_menu<R: tauri::Runtime>(app: &tauri::App<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    let about = MenuItemBuilder::with_id("menu-about", "About Paprika").build(app)?;
    let updates = MenuItemBuilder::with_id("menu-updates", "Check for Updates…").build(app)?;
    let connect = MenuItemBuilder::with_id("menu-connect-agent", "Connect Agent (MCP)…")
        .accelerator("CmdOrCtrl+Shift+M")
        .build(app)?;
    let open_data =
        MenuItemBuilder::with_id("menu-open-data-folder", "Open Data Folder").build(app)?;
    let reload = MenuItemBuilder::with_id("menu-reload", "Reload Window")
        .accelerator("CmdOrCtrl+R")
        .build(app)?;

    let app_menu = SubmenuBuilder::new(app, "Paprika")
        .item(&about)
        .item(&updates)
        .separator()
        .item(&connect)
        .item(&open_data)
        .separator()
        .item(&reload)
        .separator()
        .item(&PredefinedMenuItem::quit(app, Some("Quit Paprika"))?)
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;

    MenuBuilder::new(app)
        .item(&app_menu)
        .item(&edit_menu)
        .build()
}

fn serde_json_string(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn main() {
    let launched_at = Instant::now();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Server(Mutex::new(None)))
        .manage(native_gpu::DesktopGpuState::new())
        .invoke_handler(tauri::generate_handler![
            desktop_open_data_folder,
            desktop_retry_start,
            desktop_quit,
            desktop_gpu_info,
            desktop_gpu_set_scene,
            desktop_gpu_render_view,
            desktop_gpu_add_image,
            desktop_gpu_remove_image,
            desktop_gpu_add_font,
            desktop_gpu_timings,
            desktop_gpu_reset,
            desktop_updater_capabilities,
            desktop_updater_check,
            desktop_updater_install
        ])
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            {
                let menu = build_menu(app)?;
                app.set_menu(menu)?;
                app.on_menu_event(|handle, event| match event.id().as_ref() {
                    "menu-about" => dispatch_desktop_action(handle, "about"),
                    "menu-updates" => dispatch_desktop_action(handle, "updates"),
                    "menu-connect-agent" => dispatch_desktop_action(handle, "connect-agent"),
                    "menu-open-data-folder" => {
                        let dir = handle.state::<LaunchState>().data_dir.clone();
                        open_directory(&dir);
                    }
                    "menu-reload" => {
                        if let Some(window) = handle.get_webview_window("main") {
                            let _ = window.eval("window.location.reload()");
                        }
                    }
                    _ => {}
                });
            }

            let allowed_origin: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
            let nav_origin = allowed_origin.clone();
            let win_cfg = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or("missing main window config")?;
            let config_pubkey = app
                .config()
                .plugins
                .0
                .get("updater")
                .and_then(|v| v.get("pubkey"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let updater_pubkey = updater::effective_pubkey(config_pubkey);
            let updater_caps = updater::capabilities_for(
                &updater_pubkey,
                updater::detect_bundle_type(),
                updater::endpoint_override().is_some(),
            );
            let builder = WebviewWindowBuilder::from_config(app, &win_cfg)?
                .initialization_script(desktop_chrome_init_script())
                .initialization_script(desktop_native_gpu_init_script())
                .initialization_script(desktop_updater_init_script(&updater_caps))
                .on_navigation(move |url| {
                    let allowed = nav_origin.lock().unwrap().clone();
                    if is_allowed_navigation(url, &allowed) {
                        return true;
                    }
                    if is_external_browser_url(url) {
                        open_in_default_browser(url);
                    }
                    false
                })
                .on_new_window(|url, _features| {
                    if is_external_browser_url(&url) {
                        open_in_default_browser(&url);
                    }
                    NewWindowResponse::Deny
                });
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(12.0, 20.0));
            #[cfg(target_os = "windows")]
            let builder = builder.decorations(false).shadow(true);
            #[cfg(not(any(target_os = "macos", target_os = "windows")))]
            let builder = builder.decorations(false);
            builder.build()?;

            let data_dir = app.path().app_data_dir()?;
            let web_dir = app.path().resource_dir()?.join("web");
            app.manage(LaunchState {
                data_dir,
                web_dir,
                allowed_origin,
                launched_at,
                updater_pubkey,
                updater_caps,
                updater_busy: Arc::new(AtomicBool::new(false)),
            });
            launch_server_async(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Paprika desktop");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            shutdown_runtime(handle);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_server_url_is_loopback_http_with_port() {
        assert!(validate_server_url("http://127.0.0.1:4777").is_ok());
        assert!(validate_server_url("http://127.0.0.1:12345/").is_ok());
        assert!(validate_server_url("https://evil.example:4777").is_err());
        assert!(validate_server_url("http://localhost:4777").is_err());
        assert!(validate_server_url("http://127.0.0.1").is_err());
    }

    #[test]
    fn navigation_restricts_to_splash_and_local_server() {
        let allowed = Some("http://127.0.0.1:4777".to_string());
        assert!(is_allowed_navigation(
            &Url::parse("http://127.0.0.1:4777/w/abc").unwrap(),
            &allowed
        ));
        assert!(is_allowed_navigation(
            &Url::parse("tauri://localhost/index.html").unwrap(),
            &allowed
        ));
        assert!(is_allowed_navigation(
            &Url::parse("about:blank").unwrap(),
            &allowed
        ));
        assert!(is_allowed_navigation(
            &Url::parse("about:srcdoc").unwrap(),
            &allowed
        ));
        assert!(!is_allowed_navigation(
            &Url::parse("about:config").unwrap(),
            &allowed
        ));
        assert!(!is_allowed_navigation(
            &Url::parse("data:text/html,<h1>hi</h1>").unwrap(),
            &allowed
        ));
        assert!(!is_allowed_navigation(
            &Url::parse("https://evil.example/phish").unwrap(),
            &allowed
        ));
        assert!(!is_allowed_navigation(
            &Url::parse("http://127.0.0.1:9999/other").unwrap(),
            &allowed
        ));
    }

    #[test]
    fn resolves_sibling_sidecars_in_exe_dir() {
        let dir = Path::new("/opt/paprika");
        let suffix = if cfg!(windows) { ".exe" } else { "" };
        assert_eq!(
            sidecar_path_in(dir, "paprika"),
            dir.join(format!("paprika{suffix}"))
        );
        assert_eq!(
            sidecar_path_in(dir, "paprika-render"),
            dir.join(format!("paprika-render{suffix}"))
        );
        assert_eq!(
            sidecar_path_in(dir, "paprika-sync"),
            dir.join(format!("paprika-sync{suffix}"))
        );
    }

    #[test]
    fn desktop_chrome_script_exposes_platform_config() {
        let script = desktop_chrome_init_script();
        assert!(script.contains("__PAPRIKA_DESKTOP_CHROME__"));
        assert!(script.contains("customTitlebar:true"));
        #[cfg(target_os = "macos")]
        {
            assert!(script.contains(r#"platform:"macos""#));
            assert!(script.contains(r#"controls:"native-left""#));
            assert!(script.contains("resizeEdges:false"));
        }
        #[cfg(target_os = "windows")]
        {
            assert!(script.contains(r#"platform:"windows""#));
            assert!(script.contains(r#"controls:"custom""#));
            assert!(script.contains("resizeEdges:true"));
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            assert!(script.contains(r#"platform:"linux""#));
            assert!(script.contains(r#"controls:"custom""#));
            assert!(script.contains("resizeEdges:true"));
        }
    }

    #[test]
    fn desktop_native_gpu_script_is_enabled_by_default_on_linux() {
        let script = desktop_native_gpu_init_script();
        #[cfg(target_os = "linux")]
        {
            assert!(native_gpu::enabled());
            assert!(script.contains("__PAPRIKA_DESKTOP_NATIVE_GPU__=true"));
        }
        #[cfg(not(target_os = "linux"))]
        {
            assert!(!native_gpu::enabled());
            assert!(script.is_empty());
        }
    }

    #[test]
    fn desktop_updater_script_exposes_frozen_capabilities() {
        let caps = updater::capabilities_for("dW50cnVzdGVk", "deb", false);
        let script = desktop_updater_init_script(&caps);
        assert!(script.contains("__PAPRIKA_DESKTOP_UPDATER__=Object.freeze("));
        assert!(script.contains(r#""supported":true"#));
        assert!(script.contains(r#""bundleType":"deb""#));
    }

    #[test]
    fn external_browser_allows_https_and_loopback_http_only() {
        assert!(is_external_browser_url(
            &Url::parse("http://localhost:4777/").unwrap()
        ));
        assert!(is_external_browser_url(
            &Url::parse("http://127.0.0.1:4777/").unwrap()
        ));
        assert!(is_external_browser_url(
            &Url::parse("https://paprikaspice.org/docs").unwrap()
        ));
        assert!(!is_external_browser_url(
            &Url::parse("http://evil.example/phish").unwrap()
        ));
        assert!(!is_external_browser_url(
            &Url::parse("file:///etc/passwd").unwrap()
        ));
        assert!(!is_external_browser_url(
            &Url::parse("javascript:alert(1)").unwrap()
        ));
    }
}
