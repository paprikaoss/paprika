#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod keychain;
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
const SHUTDOWN_POLL: Duration = Duration::from_millis(10);
const READY_PREFIX: &str = "[paprika] canvas: ";
const DESKTOP_PREFIX: &str = "paprika-desktop/1 ";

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
    #[cfg(debug_assertions)]
    if let Ok(path) = std::env::var("PAPRIKA_DESKTOP_PATH") {
        if let Ok(joined) = base.join(&path) {
            if joined.origin() == base.origin() {
                return joined;
            }
        }
    }
    base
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

fn with_window(mut url: Url, window: &str) -> Url {
    url.query_pairs_mut().append_pair("desktop", window);
    url
}

fn answer_keychain(stdout: std::process::ChildStdout, stdin: Stdin) {
    let store = keychain::OsKeychain;
    for mut line in BufReader::new(stdout).lines().map_while(Result::ok) {
        let reply = line
            .strip_prefix(DESKTOP_PREFIX)
            .map(|payload| keychain::handle_request(payload, &store));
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
    let (kind, mut key) = keychain::probe(&keychain::OsKeychain);
    let mut hello =
        serde_json::json!({ "window": window, "keychain": kind, "key": key }).to_string();
    key.zeroize();
    let sent = child.stdin.as_mut().ok_or("no stdin").and_then(|stdin| {
        writeln!(stdin, "{hello}").map_err(|_| "could not hand the desktop handshake to paprika")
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
            Ok(None) => std::thread::sleep(SHUTDOWN_POLL),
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
    let server = handle.state::<Server>().0.lock().unwrap().take();
    if let Some((_, ref stdin)) = server {
        // Signal the Go sidecar to begin graceful shutdown before blocking on Vulkan teardown.
        drop(stdin.lock().unwrap().take());
    }
    handle.state::<native_gpu::DesktopGpuState>().shutdown();
    if let Some((child, stdin)) = server {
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

fn desktop_chrome_init_script() -> String {
    let sw = software_rendering();
    #[cfg(target_os = "macos")]
    {
        format!(
            r#"window.__PAPRIKA_DESKTOP_CHROME__=Object.freeze({{platform:"macos",customTitlebar:true,controls:"native-left",resizeEdges:false,softwareRendering:{sw}}});"#
        )
    }
    #[cfg(target_os = "windows")]
    {
        format!(
            r#"window.__PAPRIKA_DESKTOP_CHROME__=Object.freeze({{platform:"windows",customTitlebar:true,controls:"custom",resizeEdges:true,softwareRendering:{sw}}});"#
        )
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        format!(
            r#"window.__PAPRIKA_DESKTOP_CHROME__=Object.freeze({{platform:"linux",customTitlebar:true,controls:"custom",resizeEdges:true,softwareRendering:{sw}}});"#
        )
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
            .and_then(|_| new_token())
            .and_then(|mut window| {
                let res = spawn_server(&data_dir, &web_dir, &window);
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
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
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

    static ENV_LOCK: Mutex<()> = Mutex::new(());

    struct EnvGuard {
        key: &'static str,
        prev: Option<std::ffi::OsString>,
    }

    impl EnvGuard {
        fn set(key: &'static str, value: &str) -> Self {
            let prev = std::env::var_os(key);
            std::env::set_var(key, value);
            Self { key, prev }
        }

        fn unset(key: &'static str) -> Self {
            let prev = std::env::var_os(key);
            std::env::remove_var(key);
            Self { key, prev }
        }
    }

    impl Drop for EnvGuard {
        fn drop(&mut self) {
            match &self.prev {
                Some(v) => std::env::set_var(self.key, v),
                None => std::env::remove_var(self.key),
            }
        }
    }

    fn temp_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "paprika-desktop-main-{tag}-{}-{}",
            std::process::id(),
            unix_timestamp_iso()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn validates_server_url_is_loopback_http_with_port() {
        assert!(validate_server_url("http://127.0.0.1:4777").is_ok());
        assert!(validate_server_url("http://127.0.0.1:12345/").is_ok());
        assert!(validate_server_url("http://127.0.0.1:65535/w/ws-1").is_ok());
        assert!(validate_server_url("https://evil.example:4777").is_err());
        assert!(validate_server_url("https://127.0.0.1:4777").is_err());
        assert!(validate_server_url("http://localhost:4777").is_err());
        assert!(validate_server_url("http://[::1]:4777").is_err());
        assert!(validate_server_url("http://0.0.0.0:4777").is_err());
        assert!(validate_server_url("http://127.0.0.1").is_err());
        assert!(validate_server_url("http://127.0.0.1.evil.com:4777").is_err());
        assert!(validate_server_url("http://127.0.0.1:4777@evil.example/").is_err());
        assert!(validate_server_url("file:///etc/passwd").is_err());
        assert!(validate_server_url("javascript:alert(1)").is_err());
        assert!(validate_server_url("").is_err());
        assert!(validate_server_url("not-a-url").is_err());
    }

    #[test]
    fn navigation_restricts_to_splash_and_local_server() {
        let allowed = Some("http://127.0.0.1:4777".to_string());
        assert!(is_allowed_navigation(
            &Url::parse("http://127.0.0.1:4777/w/abc").unwrap(),
            &allowed
        ));
        assert!(is_allowed_navigation(
            &Url::parse("http://127.0.0.1:4777/w/abc?desktop=secret").unwrap(),
            &allowed
        ));
        assert!(is_allowed_navigation(
            &Url::parse("tauri://localhost/index.html").unwrap(),
            &allowed
        ));
        assert!(is_allowed_navigation(
            &Url::parse("asset://localhost/logo.png").unwrap(),
            &allowed
        ));
        assert!(is_allowed_navigation(
            &Url::parse("http://tauri.localhost/index.html").unwrap(),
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

        let localhost_allowed = Some("http://localhost:4777".to_string());
        assert!(is_allowed_navigation(
            &Url::parse("http://localhost:4777/w/abc").unwrap(),
            &localhost_allowed
        ));

        for blocked in [
            "about:config",
            "about:srcdoc#extra",
            "data:text/html,<h1>hi</h1>",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "blob:https://evil.example/1234",
            "https://evil.example/phish",
            "https://127.0.0.1:4777/",
            "http://127.0.0.1:9999/other",
            "http://localhost:4777/",
            "http://127.0.0.1.evil.com:4777/",
            "http://127.0.0.1:4777@evil.example/",
            "http://tauri.localhost.evil.com/index.html",
            "https://tauri.localhost/index.html",
        ] {
            assert!(
                !is_allowed_navigation(&Url::parse(blocked).unwrap(), &allowed),
                "navigation should reject {blocked}"
            );
        }
    }

    #[test]
    fn navigation_before_server_ready_allows_only_splash_and_safe_about() {
        let none: Option<String> = None;
        assert!(is_allowed_navigation(
            &Url::parse("about:blank").unwrap(),
            &none
        ));
        assert!(is_allowed_navigation(
            &Url::parse("about:srcdoc").unwrap(),
            &none
        ));
        assert!(is_allowed_navigation(
            &Url::parse("tauri://localhost/index.html").unwrap(),
            &none
        ));
        assert!(is_allowed_navigation(
            &Url::parse("http://tauri.localhost/index.html").unwrap(),
            &none
        ));
        assert!(!is_allowed_navigation(
            &Url::parse("http://127.0.0.1:4777/").unwrap(),
            &none
        ));
        assert!(!is_allowed_navigation(
            &Url::parse("https://evil.example/").unwrap(),
            &none
        ));
    }

    #[test]
    fn resolves_sibling_sidecars_in_exe_dir() {
        let dir = Path::new("/opt/paprika");
        let suffix = if cfg!(windows) { ".exe" } else { "" };
        assert_eq!(sidecar_filename("paprika"), format!("paprika{suffix}"));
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
        let _lock = ENV_LOCK.lock().unwrap();
        let script = desktop_chrome_init_script();
        assert!(script.contains("__PAPRIKA_DESKTOP_CHROME__"));
        assert!(script.contains("customTitlebar:true"));
        assert!(script.contains("softwareRendering:"));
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
    fn software_rendering_honors_libgl_env_override() {
        let _lock = ENV_LOCK.lock().unwrap();
        #[cfg(target_os = "linux")]
        {
            for val in ["1", "true"] {
                let _g = EnvGuard::set("LIBGL_ALWAYS_SOFTWARE", val);
                assert!(
                    software_rendering(),
                    "LIBGL_ALWAYS_SOFTWARE={val} must force software rendering on Linux"
                );
                assert!(desktop_chrome_init_script().contains("softwareRendering:true"));
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _g = EnvGuard::set("LIBGL_ALWAYS_SOFTWARE", "1");
            assert!(!software_rendering());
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
        for blocked in [
            "http://evil.example/phish",
            "http://127.0.0.1.evil.com/phish",
            "http://localhost.evil.com/phish",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,<h1>hi</h1>",
            "tauri://localhost/index.html",
            "ftp://example.com/file",
            "mailto:security@example.com",
        ] {
            assert!(
                !is_external_browser_url(&Url::parse(blocked).unwrap()),
                "external browser opener should reject {blocked}"
            );
        }
    }

    #[test]
    fn start_url_allows_same_origin_override_and_blocks_origin_escape() {
        let _lock = ENV_LOCK.lock().unwrap();
        let base = Url::parse("http://127.0.0.1:4777/").unwrap();

        {
            let _g = EnvGuard::unset("PAPRIKA_DESKTOP_PATH");
            assert_eq!(start_url(base.clone()), base);
        }

        #[cfg(debug_assertions)]
        {
            let _g = EnvGuard::set("PAPRIKA_DESKTOP_PATH", "/w/ws-42?tab=design");
            assert_eq!(
                start_url(base.clone()).as_str(),
                "http://127.0.0.1:4777/w/ws-42?tab=design"
            );

            for escape in [
                "https://evil.example/phish",
                "//evil.example/phish",
                "http://127.0.0.1:9999/other",
                "http://localhost:4777/w/ws-42",
                "javascript:alert(1)",
            ] {
                let _g = EnvGuard::set("PAPRIKA_DESKTOP_PATH", escape);
                assert_eq!(
                    start_url(base.clone()),
                    base,
                    "PAPRIKA_DESKTOP_PATH={escape} must not escape server origin"
                );
            }
        }
    }

    #[test]
    fn with_window_appends_desktop_query_param() {
        let url = with_window(
            Url::parse("http://127.0.0.1:4777/w/ws-1?mode=edit").unwrap(),
            "tok123",
        );
        assert_eq!(
            url.as_str(),
            "http://127.0.0.1:4777/w/ws-1?mode=edit&desktop=tok123"
        );
    }

    #[test]
    fn timings_enabled_respects_env_flag() {
        let _lock = ENV_LOCK.lock().unwrap();
        {
            let _g = EnvGuard::unset("PAPRIKA_DESKTOP_TIMINGS");
            assert!(!timings_enabled());
        }
        for off in ["0", "false", "yes", ""] {
            let _g = EnvGuard::set("PAPRIKA_DESKTOP_TIMINGS", off);
            assert!(
                !timings_enabled(),
                "value '{off}' should not enable timings"
            );
        }
        for on in ["1", "true"] {
            let _g = EnvGuard::set("PAPRIKA_DESKTOP_TIMINGS", on);
            assert!(timings_enabled(), "value '{on}' should enable timings");
        }
    }

    #[test]
    fn unix_timestamp_iso_returns_parseable_epoch_seconds() {
        let ts = unix_timestamp_iso();
        let secs: u64 = ts.parse().expect("timestamp should parse as u64");
        assert!(secs > 1_700_000_000, "unexpected epoch seconds: {secs}");
    }

    #[test]
    fn new_token_generates_unique_64_char_hex_secrets() {
        let a = new_token().expect("first token");
        let b = new_token().expect("second token");
        assert_eq!(a.len(), 64);
        assert_eq!(b.len(), 64);
        assert!(a
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert!(b
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_ne!(a, b);
    }

    #[test]
    fn private_dir_and_files_enforce_permissions_and_atomic_overwrite() {
        let dir = temp_test_dir("private-files");
        let nested = dir.join("nested");
        ensure_private_dir(&nested).expect("ensure_private_dir");
        assert!(nested.is_dir());

        let file = nested.join("secret.txt");
        write_private(&file, "first-secret").expect("write_private");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "first-secret");

        // write_private uses create_new(true) and must never clobber an existing file.
        let err = write_private(&file, "clobber").expect_err("must reject existing file");
        assert_eq!(err.kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "first-secret");

        // write_private_overwrite replaces atomically without leaving .tmp files behind.
        write_private_overwrite(&file, "http://127.0.0.1:4777/mcp\n")
            .expect("write_private_overwrite");
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "http://127.0.0.1:4777/mcp\n"
        );
        let entries: Vec<_> = std::fs::read_dir(&nested)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["secret.txt"]);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let dir_mode = std::fs::metadata(&nested).unwrap().permissions().mode() & 0o777;
            let file_mode = std::fs::metadata(&file).unwrap().permissions().mode() & 0o777;
            assert_eq!(dir_mode, 0o700);
            assert_eq!(file_mode, 0o600);
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn port_free_detects_occupied_loopback_port() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("bind ephemeral port");
        let port = listener.local_addr().unwrap().port();
        assert!(!port_free(port));
        drop(listener);
    }

    #[test]
    fn updater_busy_guard_prevents_concurrent_updates_and_respects_disarm() {
        let flag = Arc::new(AtomicBool::new(false));
        {
            let guard = UpdaterBusyGuard::acquire(&flag).expect("first acquire");
            assert!(flag.load(Ordering::SeqCst));
            let err = UpdaterBusyGuard::acquire(&flag)
                .err()
                .expect("concurrent acquire must fail");
            assert!(err.contains("already in progress"));
            drop(guard);
        }
        assert!(
            !flag.load(Ordering::SeqCst),
            "dropping armed guard must clear busy flag"
        );

        let mut restarting = UpdaterBusyGuard::acquire(&flag).expect("re-acquire after drop");
        restarting.disarm();
        drop(restarting);
        assert!(
            flag.load(Ordering::SeqCst),
            "disarmed guard must keep busy flag set during restart handoff"
        );
    }

    #[test]
    fn serde_json_string_escapes_quotes_backslashes_and_control_chars() {
        for input in [
            "simple error",
            "quote \" and backslash \\",
            "line1\nline2\r\t\0\x1f",
            "</script><script>alert('xss')</script>",
            "café — Paprika 🚀",
        ] {
            let encoded = serde_json_string(input);
            let decoded: String = serde_json::from_str(&encoded)
                .unwrap_or_else(|e| panic!("invalid JSON string {encoded}: {e}"));
            assert_eq!(decoded, input);
        }
    }

    #[cfg(unix)]
    #[test]
    fn stop_server_closes_stdin_for_graceful_exit() {
        let mut child = Command::new("cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn cat");
        let stdin: Stdin = Arc::new(Mutex::new(child.stdin.take()));
        let started = Instant::now();
        stop_server(child, &stdin);
        assert!(
            stdin.lock().unwrap().is_none(),
            "stop_server must drop child stdin pipe"
        );
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "graceful stdin-close shutdown should complete well before SHUTDOWN_GRACE"
        );
    }

    #[test]
    fn tauri_conf_enforces_csp_window_sidecar_and_updater_security_invariants() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("valid tauri.conf.json");

        assert_eq!(
            conf["identifier"].as_str(),
            Some("org.paprikaspice.desktop")
        );
        assert_eq!(conf["build"]["frontendDist"].as_str(), Some("../splash"));

        let windows = conf["app"]["windows"].as_array().expect("windows array");
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0]["label"].as_str(), Some("main"));
        assert_eq!(
            windows[0]["create"].as_bool(),
            Some(false),
            "main window must be built in setup() with navigation guards, never auto-created"
        );

        let csp = conf["app"]["security"]["csp"]
            .as_str()
            .expect("app.security.csp must be set");
        assert!(
            csp.contains("default-src 'none'"),
            "CSP must default-deny: {csp}"
        );
        assert!(
            csp.contains("script-src 'self'"),
            "CSP must restrict scripts to 'self': {csp}"
        );
        assert!(
            !csp.contains("unsafe-eval"),
            "CSP must forbid unsafe-eval: {csp}"
        );
        assert!(
            !csp.contains('*'),
            "CSP must not contain wildcard origins: {csp}"
        );
        assert!(
            !csp.contains("http://"),
            "CSP must not allow remote http origins: {csp}"
        );
        assert!(
            !csp.contains("https://"),
            "CSP must not allow remote https origins: {csp}"
        );

        let sidecars: Vec<&str> = conf["bundle"]["externalBin"]
            .as_array()
            .expect("externalBin array")
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        for required in [
            "binaries/paprika",
            "binaries/paprika-render",
            "binaries/paprika-sync",
        ] {
            assert!(
                sidecars.contains(&required),
                "bundle.externalBin missing {required}"
            );
        }
        assert_eq!(
            conf["bundle"]["resources"]["../../web/dist/client/"].as_str(),
            Some("web/")
        );

        let endpoints = conf["plugins"]["updater"]["endpoints"]
            .as_array()
            .expect("updater endpoints");
        assert!(!endpoints.is_empty());
        for ep in endpoints {
            let url = ep.as_str().expect("endpoint string");
            assert!(
                url.starts_with("https://"),
                "updater endpoint must use HTTPS: {url}"
            );
        }
    }

    #[test]
    fn capabilities_permissions_and_manifest_preserve_security_boundaries() {
        let cap: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json"))
                .expect("valid capabilities/default.json");

        assert_eq!(cap["windows"], serde_json::json!(["main"]));
        assert_eq!(cap["local"].as_bool(), Some(true));
        let remote_urls: Vec<&str> = cap["remote"]["urls"]
            .as_array()
            .expect("remote.urls")
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(
            remote_urls,
            vec!["http://127.0.0.1:*/*"],
            "remote IPC capability must be restricted strictly to loopback 127.0.0.1"
        );

        let perms: Vec<&str> = cap["permissions"]
            .as_array()
            .expect("permissions")
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert!(perms.contains(&"allow-desktop-commands"));
        for chrome_perm in [
            "core:window:allow-minimize",
            "core:window:allow-toggle-maximize",
            "core:window:allow-close",
            "core:window:allow-start-dragging",
            "core:window:allow-start-resize-dragging",
        ] {
            assert!(
                perms.contains(&chrome_perm),
                "capabilities/default.json missing chrome permission {chrome_perm}"
            );
        }

        let cmd_toml = include_str!("../permissions/desktop-commands.toml");
        for cmd in [
            "desktop_open_data_folder",
            "desktop_retry_start",
            "desktop_quit",
            "desktop_gpu_info",
            "desktop_gpu_set_scene",
            "desktop_gpu_render_view",
            "desktop_gpu_add_image",
            "desktop_gpu_remove_image",
            "desktop_gpu_add_font",
            "desktop_gpu_timings",
            "desktop_gpu_reset",
            "desktop_updater_capabilities",
            "desktop_updater_check",
            "desktop_updater_install",
        ] {
            assert!(
                cmd_toml.contains(&format!("\"{cmd}\"")),
                "desktop-commands.toml missing registered IPC command {cmd}"
            );
        }

        let cargo_toml = include_str!("../Cargo.toml");
        assert!(
            !cargo_toml.contains("devtools"),
            "release builds must not enable tauri/devtools feature"
        );
        assert!(
            cargo_toml.contains("native-gpu"),
            "Linux desktop shell must wire paprika-render native-gpu feature (ADR 0026)"
        );
    }
}
