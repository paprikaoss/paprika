//! Opt-in Linux native GPU (wgpu / Vulkan) Tauri IPC bridge (ADR 0026, Phase 1 spike).
//!
//! Disabled by default unless `PAPRIKA_DESKTOP_NATIVE_GPU=1` is set on Linux.
//! Binary IPC avoids JSON/base64 overhead for scene uploads and RGBA frame readback.

use serde::Serialize;
use std::sync::{Arc, Mutex};
#[cfg(target_os = "linux")]
use tauri::ipc::InvokeBody;
use tauri::ipc::{Request, Response};

#[cfg(target_os = "linux")]
use paprika_render::native_gpu::{
    decode_font_packet, decode_image_packet, decode_render_view_packet, decode_scene_packet,
    NativeGpuRenderer, NativeGpuTimings,
};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopGpuInfo {
    pub enabled: bool,
    pub supported: bool,
    pub adapter_name: String,
    pub backend: String,
    pub device_type: String,
    pub driver: String,
    pub reason: String,
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopGpuTimings {
    pub scene_us: u64,
    pub scene_cache_hit: bool,
    pub append_us: u64,
    pub submit_us: u64,
    pub readback_us: u64,
    pub width: u32,
    pub height: u32,
}

pub fn enabled() -> bool {
    cfg!(target_os = "linux")
        && std::env::var("PAPRIKA_DESKTOP_NATIVE_GPU").is_ok_and(|v| v == "1" || v == "true")
}

#[cfg(target_os = "linux")]
fn allow_software() -> bool {
    std::env::var("PAPRIKA_DESKTOP_GPU_ALLOW_SOFTWARE").is_ok_and(|v| v == "1" || v == "true")
}

pub struct DesktopGpuState {
    #[cfg(target_os = "linux")]
    renderer: Arc<Mutex<Option<NativeGpuRenderer>>>,
    #[cfg(not(target_os = "linux"))]
    _phantom: (),
}

impl Default for DesktopGpuState {
    fn default() -> Self {
        Self::new()
    }
}

impl DesktopGpuState {
    pub fn new() -> Self {
        Self {
            #[cfg(target_os = "linux")]
            renderer: Arc::new(Mutex::new(None)),
            #[cfg(not(target_os = "linux"))]
            _phantom: (),
        }
    }

    pub fn shutdown(&self) {
        #[cfg(target_os = "linux")]
        if let Ok(mut guard) = self.renderer.lock() {
            if let Some(mut r) = guard.take() {
                r.reset();
            }
        }
    }
}

pub fn check_origin(
    webview: &tauri::WebviewWindow,
    allowed_origin: &Arc<Mutex<Option<String>>>,
) -> Result<(), String> {
    let url = webview
        .url()
        .map_err(|e| format!("webview url error: {e}"))?;
    let expected = allowed_origin
        .lock()
        .map_err(|_| "origin lock poisoned".to_string())?
        .clone();
    match expected {
        Some(origin) if url.origin().ascii_serialization() == origin => Ok(()),
        _ => Err("native GPU IPC is restricted to the local Paprika window origin".to_string()),
    }
}

#[cfg(target_os = "linux")]
fn raw_body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(_) => Err("expected raw binary IPC body".to_string()),
    }
}

#[cfg(target_os = "linux")]
fn with_renderer<T>(
    slot: &Arc<Mutex<Option<NativeGpuRenderer>>>,
    f: impl FnOnce(&mut NativeGpuRenderer) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = slot
        .lock()
        .map_err(|_| "native GPU state lock poisoned".to_string())?;
    let renderer = guard.get_or_insert_with(|| NativeGpuRenderer::new(allow_software()));
    f(renderer)
}

#[cfg(target_os = "linux")]
fn to_timings(t: NativeGpuTimings) -> DesktopGpuTimings {
    DesktopGpuTimings {
        scene_us: t.scene_us,
        scene_cache_hit: t.scene_cache_hit,
        append_us: t.append_us,
        submit_us: t.submit_us,
        readback_us: t.readback_us,
        width: t.width,
        height: t.height,
    }
}

pub async fn info(state: &DesktopGpuState) -> DesktopGpuInfo {
    if !enabled() {
        return DesktopGpuInfo {
            enabled: false,
            supported: false,
            adapter_name: String::new(),
            backend: "Vulkan".to_string(),
            device_type: String::new(),
            driver: String::new(),
            reason: "PAPRIKA_DESKTOP_NATIVE_GPU is not enabled".to_string(),
        };
    }
    #[cfg(target_os = "linux")]
    {
        let slot = state.renderer.clone();
        match tauri::async_runtime::spawn_blocking(move || with_renderer(&slot, |r| Ok(r.info())))
            .await
        {
            Ok(Ok(info)) => DesktopGpuInfo {
                enabled: true,
                supported: info.supported,
                adapter_name: info.adapter_name,
                backend: info.backend,
                device_type: info.device_type,
                driver: info.driver,
                reason: info.reason,
            },
            Ok(Err(reason)) => DesktopGpuInfo {
                enabled: true,
                supported: false,
                adapter_name: String::new(),
                backend: "Vulkan".to_string(),
                device_type: String::new(),
                driver: String::new(),
                reason,
            },
            Err(e) => DesktopGpuInfo {
                enabled: true,
                supported: false,
                adapter_name: String::new(),
                backend: "Vulkan".to_string(),
                device_type: String::new(),
                driver: String::new(),
                reason: format!("native GPU worker failed: {e}"),
            },
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = state;
        DesktopGpuInfo {
            enabled: false,
            supported: false,
            adapter_name: String::new(),
            backend: String::new(),
            device_type: String::new(),
            driver: String::new(),
            reason: "native GPU backend is Linux-only".to_string(),
        }
    }
}

pub async fn set_scene(state: &DesktopGpuState, request: Request<'_>) -> Result<bool, String> {
    if !enabled() {
        return Err(
            "native GPU backend is disabled (set PAPRIKA_DESKTOP_NATIVE_GPU=1)".to_string(),
        );
    }
    #[cfg(target_os = "linux")]
    {
        let bytes = raw_body(&request)?;
        let slot = state.renderer.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let pkt = decode_scene_packet(&bytes)?;
            with_renderer(&slot, |r| {
                r.set_scene(
                    &pkt.data,
                    &pkt.paths,
                    &pkt.texts,
                    &pkt.gradients,
                    &pkt.images,
                )
            })
        })
        .await
        .map_err(|e| format!("native GPU worker failed: {e}"))?
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (state, request);
        Err("native GPU backend is Linux-only".to_string())
    }
}

pub async fn render_view(
    state: &DesktopGpuState,
    request: Request<'_>,
) -> Result<Response, String> {
    if !enabled() {
        return Err(
            "native GPU backend is disabled (set PAPRIKA_DESKTOP_NATIVE_GPU=1)".to_string(),
        );
    }
    #[cfg(target_os = "linux")]
    {
        let bytes = raw_body(&request)?;
        let pkt = decode_render_view_packet(&bytes)?;
        let slot = state.renderer.clone();
        let pixels = tauri::async_runtime::spawn_blocking(move || {
            with_renderer(&slot, |r| {
                r.render_view(
                    pkt.tx,
                    pkt.ty,
                    pkt.zoom,
                    pkt.width,
                    pkt.height,
                    pkt.background,
                )
            })
        })
        .await
        .map_err(|e| format!("native GPU worker failed: {e}"))??;
        Ok(Response::new(pixels))
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (state, request);
        Err("native GPU backend is Linux-only".to_string())
    }
}

pub async fn add_image(state: &DesktopGpuState, request: Request<'_>) -> Result<(), String> {
    if !enabled() {
        return Err(
            "native GPU backend is disabled (set PAPRIKA_DESKTOP_NATIVE_GPU=1)".to_string(),
        );
    }
    #[cfg(target_os = "linux")]
    {
        let bytes = raw_body(&request)?;
        let slot = state.renderer.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let pkt = decode_image_packet(&bytes)?;
            with_renderer(&slot, |r| {
                r.add_image(pkt.id, pkt.width, pkt.height, pkt.rgba)
            })
        })
        .await
        .map_err(|e| format!("native GPU worker failed: {e}"))?
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (state, request);
        Err("native GPU backend is Linux-only".to_string())
    }
}

pub async fn remove_image(state: &DesktopGpuState, id: u32) -> Result<(), String> {
    if !enabled() {
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        let slot = state.renderer.clone();
        tauri::async_runtime::spawn_blocking(move || {
            with_renderer(&slot, |r| {
                r.remove_image(id);
                Ok(())
            })
        })
        .await
        .map_err(|e| format!("native GPU worker failed: {e}"))?
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (state, id);
        Ok(())
    }
}

pub async fn add_font(state: &DesktopGpuState, request: Request<'_>) -> Result<(), String> {
    if !enabled() {
        return Err(
            "native GPU backend is disabled (set PAPRIKA_DESKTOP_NATIVE_GPU=1)".to_string(),
        );
    }
    #[cfg(target_os = "linux")]
    {
        let bytes = raw_body(&request)?;
        let slot = state.renderer.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let pkt = decode_font_packet(&bytes)?;
            with_renderer(&slot, |r| r.add_font(pkt.weight, pkt.bytes))
        })
        .await
        .map_err(|e| format!("native GPU worker failed: {e}"))?
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (state, request);
        Err("native GPU backend is Linux-only".to_string())
    }
}

pub fn timings(state: &DesktopGpuState) -> DesktopGpuTimings {
    #[cfg(target_os = "linux")]
    {
        if let Ok(guard) = state.renderer.lock() {
            if let Some(r) = guard.as_ref() {
                return to_timings(r.last_timings());
            }
        }
    }
    let _ = state;
    DesktopGpuTimings::default()
}

pub fn reset(state: &DesktopGpuState) {
    state.shutdown();
}
