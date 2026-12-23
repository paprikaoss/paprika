//! Linux native GPU (wgpu / Vulkan) Tauri IPC bridge (ADR 0026).
//!
//! Enabled by default on Linux in the Tauri desktop shell, with automatic fallback to `vello_cpu`/DOM
//! when no hardware Vulkan adapter is available. Binary IPC avoids JSON/base64 overhead for scene uploads
//! and RGBA frame readback.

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
fn raw_slice<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.as_slice()),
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
    let renderer = guard.get_or_insert_with(|| NativeGpuRenderer::new(false));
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
    #[cfg(target_os = "linux")]
    {
        let pkt = decode_scene_packet(raw_slice(&request)?)?;
        let slot = state.renderer.clone();
        tauri::async_runtime::spawn_blocking(move || {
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
    #[cfg(target_os = "linux")]
    {
        let pkt = decode_render_view_packet(raw_slice(&request)?)?;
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
    #[cfg(target_os = "linux")]
    {
        let pkt = decode_image_packet(raw_slice(&request)?)?;
        let slot = state.renderer.clone();
        tauri::async_runtime::spawn_blocking(move || {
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
    #[cfg(target_os = "linux")]
    {
        let pkt = decode_font_packet(raw_slice(&request)?)?;
        let slot = state.renderer.clone();
        tauri::async_runtime::spawn_blocking(move || {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enabled_defaults_to_linux_only() {
        #[cfg(target_os = "linux")]
        assert!(enabled());
        #[cfg(not(target_os = "linux"))]
        assert!(!enabled());
    }

    #[test]
    fn state_default_timings_and_idempotent_shutdown() {
        let state = DesktopGpuState::default();
        let t = timings(&state);
        assert_eq!(t.scene_us, 0);
        assert!(!t.scene_cache_hit);
        assert_eq!(t.append_us, 0);
        assert_eq!(t.submit_us, 0);
        assert_eq!(t.readback_us, 0);
        assert_eq!(t.width, 0);
        assert_eq!(t.height, 0);

        state.shutdown();
        reset(&state);
        assert_eq!(timings(&state).width, 0);
    }

    #[test]
    fn gpu_info_and_timings_serialize_with_camel_case_contract() {
        let info = DesktopGpuInfo {
            enabled: true,
            supported: false,
            adapter_name: "Test GPU".to_string(),
            backend: "Vulkan".to_string(),
            device_type: "DiscreteGpu".to_string(),
            driver: "mesa".to_string(),
            reason: "fallback".to_string(),
        };
        let info_json = serde_json::to_value(&info).expect("serialize DesktopGpuInfo");
        assert_eq!(info_json["enabled"], true);
        assert_eq!(info_json["supported"], false);
        assert_eq!(info_json["adapterName"], "Test GPU");
        assert_eq!(info_json["backend"], "Vulkan");
        assert_eq!(info_json["deviceType"], "DiscreteGpu");
        assert_eq!(info_json["driver"], "mesa");
        assert_eq!(info_json["reason"], "fallback");

        let timings = DesktopGpuTimings {
            scene_us: 120,
            scene_cache_hit: true,
            append_us: 45,
            submit_us: 300,
            readback_us: 180,
            width: 1280,
            height: 720,
        };
        let timings_json = serde_json::to_value(timings).expect("serialize DesktopGpuTimings");
        assert_eq!(timings_json["sceneUs"], 120);
        assert_eq!(timings_json["sceneCacheHit"], true);
        assert_eq!(timings_json["appendUs"], 45);
        assert_eq!(timings_json["submitUs"], 300);
        assert_eq!(timings_json["readbackUs"], 180);
        assert_eq!(timings_json["width"], 1280);
        assert_eq!(timings_json["height"], 720);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn to_timings_preserves_all_fields() {
        let converted = to_timings(NativeGpuTimings {
            scene_us: 11,
            scene_cache_hit: true,
            append_us: 22,
            submit_us: 33,
            readback_us: 44,
            width: 800,
            height: 600,
        });
        assert_eq!(converted.scene_us, 11);
        assert!(converted.scene_cache_hit);
        assert_eq!(converted.append_us, 22);
        assert_eq!(converted.submit_us, 33);
        assert_eq!(converted.readback_us, 44);
        assert_eq!(converted.width, 800);
        assert_eq!(converted.height, 600);
    }

    #[test]
    fn info_reports_vulkan_or_clean_fallback_without_panicking() {
        let state = DesktopGpuState::new();
        let reported = tauri::async_runtime::block_on(info(&state));
        #[cfg(target_os = "linux")]
        {
            assert!(reported.enabled);
            assert_eq!(reported.backend, "Vulkan");
            if reported.supported {
                assert!(!reported.adapter_name.is_empty());
                assert!(reported.reason.is_empty());
            } else {
                assert!(
                    !reported.reason.is_empty(),
                    "unsupported Linux Vulkan fallback must report a clear reason"
                );
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            assert!(!reported.enabled);
            assert!(!reported.supported);
            assert!(reported.reason.contains("Linux-only"));
        }
        reset(&state);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn binary_ipc_decoders_reject_malformed_packets() {
        assert!(decode_scene_packet(&[]).is_err());
        assert!(decode_image_packet(&[0u8; 4]).is_err());
        assert!(decode_font_packet(&[0u8; 4]).is_err());
        assert!(decode_render_view_packet(&[0u8; 47]).is_err());

        // Minimal valid empty scene packet: 0 floats, 3 empty strings, 0 images.
        let empty_scene = [0u8; 20];
        let pkt = decode_scene_packet(&empty_scene).expect("empty scene packet");
        assert!(pkt.data.is_empty());
        assert!(pkt.paths.is_empty());
        assert!(pkt.texts.is_empty());
        assert!(pkt.gradients.is_empty());
        assert!(pkt.images.is_empty());

        // Valid 48-byte render_view packet.
        let mut rv = Vec::with_capacity(48);
        rv.extend_from_slice(&10.0_f64.to_le_bytes());
        rv.extend_from_slice(&(-5.0_f64).to_le_bytes());
        rv.extend_from_slice(&2.0_f64.to_le_bytes());
        rv.extend_from_slice(&640_u32.to_le_bytes());
        rv.extend_from_slice(&480_u32.to_le_bytes());
        for c in [1.0_f32, 0.5, 0.25, 1.0] {
            rv.extend_from_slice(&c.to_le_bytes());
        }
        let view = decode_render_view_packet(&rv).expect("valid render_view packet");
        assert_eq!(view.width, 640);
        assert_eq!(view.height, 480);
        assert_eq!(view.zoom, 2.0);
    }
}
