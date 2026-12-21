//! Native offscreen GPU canvas renderer for the Linux desktop shell (ADR 0026).
//!
//! Uses `wgpu` on Vulkan + `vello` outside WebKitGTK, caching the compiled `vello::Scene`
//! across camera pan/zoom frames and reusing a pooled offscreen texture + staging buffer.

use crate::gpu_effects::{self, GpuEffects};
use crate::scene;
use crate::text::Fonts;
use std::collections::HashMap;
use std::future::Future;
use std::pin::pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Wake, Waker};
use std::time::Instant;
use vello::kurbo::Affine;
use vello::peniko::Color;
use vello::{AaConfig, AaSupport, RenderParams, RendererOptions, wgpu};

pub const MAX_SIDE: u32 = 16_384;
pub const MAX_PIXELS: u64 = 64 * 1024 * 1024;
pub const MAX_ITEMS: usize = 200_000;
pub const MAX_IMAGES: usize = 4_096;
pub const MAX_FONT_BYTES: usize = 32 * 1024 * 1024;
const ROW_ALIGN: u32 = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeGpuInfo {
    pub supported: bool,
    pub adapter_name: String,
    pub backend: String,
    pub device_type: String,
    pub driver: String,
    pub reason: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct NativeGpuTimings {
    pub scene_us: u64,
    pub scene_cache_hit: bool,
    pub append_us: u64,
    pub submit_us: u64,
    pub readback_us: u64,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, PartialEq)]
pub struct ScenePacket {
    pub data: Vec<f32>,
    pub paths: String,
    pub texts: String,
    pub gradients: String,
    pub images: Vec<u32>,
}

#[derive(Debug, PartialEq)]
pub struct ImagePacket {
    pub id: u32,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

#[derive(Debug, PartialEq)]
pub struct FontPacket {
    pub weight: u16,
    pub bytes: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RenderViewPacket {
    pub tx: f64,
    pub ty: f64,
    pub zoom: f64,
    pub width: u32,
    pub height: u32,
    pub background: [f32; 4],
}

fn read_u32_le(buf: &[u8], pos: &mut usize) -> Result<u32, String> {
    let end = pos
        .checked_add(4)
        .filter(|&e| e <= buf.len())
        .ok_or_else(|| "truncated binary packet (u32)".to_string())?;
    let val = u32::from_le_bytes(buf[*pos..end].try_into().unwrap());
    *pos = end;
    Ok(val)
}

fn read_f32_le(buf: &[u8], pos: &mut usize) -> Result<f32, String> {
    Ok(f32::from_bits(read_u32_le(buf, pos)?))
}

fn read_f64_le(buf: &[u8], pos: &mut usize) -> Result<f64, String> {
    let end = pos
        .checked_add(8)
        .filter(|&e| e <= buf.len())
        .ok_or_else(|| "truncated binary packet (f64)".to_string())?;
    let val = f64::from_le_bytes(buf[*pos..end].try_into().unwrap());
    *pos = end;
    Ok(val)
}

fn read_bytes<'a>(buf: &'a [u8], pos: &mut usize, len: usize) -> Result<&'a [u8], String> {
    let end = pos
        .checked_add(len)
        .filter(|&e| e <= buf.len())
        .ok_or_else(|| "truncated binary packet (slice)".to_string())?;
    let slice = &buf[*pos..end];
    *pos = end;
    Ok(slice)
}

fn read_str(buf: &[u8], pos: &mut usize) -> Result<String, String> {
    let len = read_u32_le(buf, pos)? as usize;
    let slice = read_bytes(buf, pos, len)?;
    std::str::from_utf8(slice)
        .map(|s| s.to_string())
        .map_err(|e| format!("invalid utf-8 in scene packet: {e}"))
}

/// Decodes a little-endian binary `set_scene` payload:
/// `[u32 data_len][f32 * data_len][u32 paths_len][utf8][u32 texts_len][utf8][u32 gradients_len][utf8][u32 images_len][u32 * images_len]`.
pub fn decode_scene_packet(buf: &[u8]) -> Result<ScenePacket, String> {
    let mut pos = 0;
    let data_count = read_u32_le(buf, &mut pos)? as usize;
    if data_count > MAX_ITEMS * scene::STRIDE {
        return Err(format!("scene data exceeds limit ({data_count} floats)"));
    }
    let data_bytes = read_bytes(
        buf,
        &mut pos,
        data_count
            .checked_mul(4)
            .ok_or_else(|| "scene data byte length overflow".to_string())?,
    )?;
    let mut data = Vec::with_capacity(data_count);
    for &chunk in data_bytes.as_chunks::<4>().0 {
        data.push(f32::from_le_bytes(chunk));
    }
    let paths = read_str(buf, &mut pos)?;
    let texts = read_str(buf, &mut pos)?;
    let gradients = read_str(buf, &mut pos)?;
    let images_count = read_u32_le(buf, &mut pos)? as usize;
    if images_count > MAX_IMAGES {
        return Err(format!("scene image list exceeds limit ({images_count})"));
    }
    let images_bytes = read_bytes(
        buf,
        &mut pos,
        images_count
            .checked_mul(4)
            .ok_or_else(|| "scene images byte length overflow".to_string())?,
    )?;
    let mut images = Vec::with_capacity(images_count);
    for &chunk in images_bytes.as_chunks::<4>().0 {
        images.push(u32::from_le_bytes(chunk));
    }
    if pos != buf.len() {
        return Err(format!(
            "trailing bytes in scene packet ({} unread)",
            buf.len() - pos
        ));
    }
    Ok(ScenePacket {
        data,
        paths,
        texts,
        gradients,
        images,
    })
}

/// Decodes a little-endian binary `add_image` payload: `[u32 id][u32 width][u32 height][rgba bytes]`.
pub fn decode_image_packet(buf: &[u8]) -> Result<ImagePacket, String> {
    let mut pos = 0;
    let id = read_u32_le(buf, &mut pos)?;
    let width = read_u32_le(buf, &mut pos)?;
    let height = read_u32_le(buf, &mut pos)?;
    if width == 0 || height == 0 || width > MAX_SIDE || height > MAX_SIDE {
        return Err(format!("image {id}: invalid dimensions {width}x{height}"));
    }
    let pixels = u64::from(width) * u64::from(height);
    if pixels > MAX_PIXELS {
        return Err(format!("image {id}: pixel count {pixels} exceeds limit"));
    }
    let expected = (pixels as usize)
        .checked_mul(4)
        .ok_or_else(|| "image byte length overflow".to_string())?;
    let rgba = read_bytes(buf, &mut pos, expected)?.to_vec();
    if pos != buf.len() {
        return Err(format!(
            "image {id}: trailing bytes ({} unread)",
            buf.len() - pos
        ));
    }
    Ok(ImagePacket {
        id,
        width,
        height,
        rgba,
    })
}

/// Decodes a little-endian binary `add_font` payload: `[u32 weight][font bytes]`.
pub fn decode_font_packet(buf: &[u8]) -> Result<FontPacket, String> {
    let mut pos = 0;
    let weight = read_u32_le(buf, &mut pos)?;
    let weight = u16::try_from(weight).map_err(|_| format!("invalid font weight: {weight}"))?;
    let bytes = buf[pos..].to_vec();
    if bytes.is_empty() || bytes.len() > MAX_FONT_BYTES {
        return Err(format!("font {weight}: invalid size {} bytes", bytes.len()));
    }
    Ok(FontPacket { weight, bytes })
}

/// Decodes a 48-byte little-endian binary `render_view` payload:
/// `[f64 tx][f64 ty][f64 zoom][u32 width][u32 height][f32 r][f32 g][f32 b][f32 a]`.
pub fn decode_render_view_packet(buf: &[u8]) -> Result<RenderViewPacket, String> {
    if buf.len() != 48 {
        return Err(format!(
            "render_view packet must be 48 bytes, got {}",
            buf.len()
        ));
    }
    let mut pos = 0;
    let tx = read_f64_le(buf, &mut pos)?;
    let ty = read_f64_le(buf, &mut pos)?;
    let zoom = read_f64_le(buf, &mut pos)?;
    let width = read_u32_le(buf, &mut pos)?;
    let height = read_u32_le(buf, &mut pos)?;
    let r = read_f32_le(buf, &mut pos)?;
    let g = read_f32_le(buf, &mut pos)?;
    let b = read_f32_le(buf, &mut pos)?;
    let a = read_f32_le(buf, &mut pos)?;
    Ok(RenderViewPacket {
        tx,
        ty,
        zoom,
        width,
        height,
        background: [r, g, b, a],
    })
}

struct ThreadWaker(std::thread::Thread);

impl Wake for ThreadWaker {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }

    fn wake_by_ref(self: &Arc<Self>) {
        self.0.unpark();
    }
}

fn block_on<F: Future>(fut: F) -> F::Output {
    let mut fut = pin!(fut);
    let waker = Waker::from(Arc::new(ThreadWaker(std::thread::current())));
    let mut cx = Context::from_waker(&waker);
    loop {
        match fut.as_mut().poll(&mut cx) {
            Poll::Ready(out) => return out,
            Poll::Pending => std::thread::park(),
        }
    }
}

fn record_failure(slot: &Mutex<String>, msg: String) {
    if let Ok(mut f) = slot.lock()
        && f.is_empty()
    {
        *f = msg;
    }
}

fn aligned_bytes_per_row(width: u32) -> u32 {
    (width * 4).div_ceil(ROW_ALIGN) * ROW_ALIGN
}

fn fnv1a_scene_hash(
    resources_epoch: u64,
    data: &[f32],
    paths: &str,
    texts: &str,
    gradients: &str,
    images: &[u32],
) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    let mut feed = |bytes: &[u8]| {
        for &b in bytes {
            h ^= u64::from(b);
            h = h.wrapping_mul(0x100000001b3);
        }
    };
    feed(&resources_epoch.to_le_bytes());
    feed(&(data.len() as u64).to_le_bytes());
    for &v in data {
        feed(&v.to_bits().to_le_bytes());
    }
    feed(&(paths.len() as u64).to_le_bytes());
    feed(paths.as_bytes());
    feed(&(texts.len() as u64).to_le_bytes());
    feed(texts.as_bytes());
    feed(&(gradients.len() as u64).to_le_bytes());
    feed(gradients.as_bytes());
    feed(&(images.len() as u64).to_le_bytes());
    for &id in images {
        feed(&id.to_le_bytes());
    }
    h
}

struct TargetPool {
    width: u32,
    height: u32,
    padded_row: u32,
    texture: wgpu::Texture,
    view: wgpu::TextureView,
    staging: wgpu::Buffer,
}

impl TargetPool {
    fn new(device: &wgpu::Device, width: u32, height: u32) -> Self {
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("paprika-native-gpu-target"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            usage: wgpu::TextureUsages::STORAGE_BINDING
                | wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::COPY_SRC
                | wgpu::TextureUsages::COPY_DST,
            format: wgpu::TextureFormat::Rgba8Unorm,
            view_formats: &[],
        });
        let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        let padded_row = aligned_bytes_per_row(width);
        let staging = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("paprika-native-gpu-staging"),
            size: u64::from(padded_row) * u64::from(height),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        Self {
            width,
            height,
            padded_row,
            texture,
            view,
            staging,
        }
    }
}

struct GpuState {
    device: wgpu::Device,
    queue: wgpu::Queue,
    renderer: vello::Renderer,
    effects: Option<GpuEffects>,
    pool: Option<TargetPool>,
    info: NativeGpuInfo,
    failure: Arc<Mutex<String>>,
}

impl GpuState {
    fn init(allow_software: bool) -> Result<Self, String> {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::VULKAN,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        });
        let adapter = block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
            ..Default::default()
        }))
        .map_err(|e| format!("no Vulkan adapter available: {e}"))?;
        let raw = adapter.get_info();
        if raw.device_type == wgpu::DeviceType::Cpu && !allow_software {
            let name = if raw.name.is_empty() {
                "software Vulkan adapter"
            } else {
                &raw.name
            };
            return Err(format!(
                "software Vulkan adapter ({name}) rejected; vello_cpu is preferred"
            ));
        }
        let (device, queue) = block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("paprika-native-gpu"),
            required_limits: wgpu::Limits::default(),
            ..Default::default()
        }))
        .map_err(|e| format!("request_device failed: {e}"))?;

        let failure = Arc::new(Mutex::new(String::new()));
        let on_error = failure.clone();
        device.on_uncaptured_error(Arc::new(move |e: wgpu::Error| {
            eprintln!("[paprika-native-gpu] wgpu error: {e}");
            record_failure(&on_error, format!("wgpu: {e}"));
        }));
        let on_lost = failure.clone();
        device.set_device_lost_callback(move |reason, msg| {
            eprintln!("[paprika-native-gpu] device lost ({reason:?}): {msg}");
            record_failure(&on_lost, format!("device lost ({reason:?}): {msg}"));
        });

        let renderer = vello::Renderer::new(
            &device,
            RendererOptions {
                use_cpu: false,
                antialiasing_support: AaSupport::area_only(),
                num_init_threads: None,
                pipeline_cache: None,
            },
        )
        .map_err(|e| format!("vello renderer init failed: {e}"))?;

        let info = NativeGpuInfo {
            supported: true,
            adapter_name: raw.name,
            backend: format!("{:?}", raw.backend),
            device_type: format!("{:?}", raw.device_type),
            driver: raw.driver,
            reason: String::new(),
        };

        Ok(Self {
            device,
            queue,
            renderer,
            effects: None,
            pool: None,
            info,
            failure,
        })
    }

    fn check_failure(&self) -> Result<(), String> {
        if let Ok(slot) = self.failure.lock()
            && !slot.is_empty()
        {
            return Err(slot.clone());
        }
        Ok(())
    }

    fn ensure_pool(&mut self, width: u32, height: u32) -> &TargetPool {
        let needs_new = self
            .pool
            .as_ref()
            .is_none_or(|p| p.width != width || p.height != height);
        if needs_new {
            self.pool = Some(TargetPool::new(&self.device, width, height));
        }
        self.pool.as_ref().unwrap()
    }
}

pub struct NativeGpuRenderer {
    allow_software: bool,
    gpu: Option<GpuState>,
    init_error: Option<String>,
    scene: scene::Scene,
    scene_image_ids: Vec<u32>,
    scene_dirty: bool,
    fonts: Fonts,
    pictures: HashMap<u32, Arc<scene::Picture>>,
    resources_epoch: u64,
    cached_hash: Option<u64>,
    cached_vello_scene: vello::Scene,
    frame_scene: vello::Scene,
    timings: NativeGpuTimings,
}

impl NativeGpuRenderer {
    pub fn new(allow_software: bool) -> Self {
        Self {
            allow_software,
            gpu: None,
            init_error: None,
            scene: scene::Scene::default(),
            scene_image_ids: Vec::new(),
            scene_dirty: false,
            fonts: Fonts::default(),
            pictures: HashMap::new(),
            resources_epoch: 1,
            cached_hash: None,
            cached_vello_scene: vello::Scene::new(),
            frame_scene: vello::Scene::new(),
            timings: NativeGpuTimings::default(),
        }
    }

    fn ensure_gpu(&mut self) -> Result<&mut GpuState, String> {
        if self.gpu.is_none() {
            if let Some(err) = &self.init_error {
                return Err(err.clone());
            }
            match GpuState::init(self.allow_software) {
                Ok(state) => self.gpu = Some(state),
                Err(err) => {
                    self.init_error = Some(err.clone());
                    return Err(err);
                }
            }
        }
        let gpu = self.gpu.as_mut().unwrap();
        if let Err(err) = gpu.check_failure() {
            self.gpu = None;
            self.init_error = Some(err.clone());
            return Err(err);
        }
        Ok(self.gpu.as_mut().unwrap())
    }

    /// Lazily probes/initializes the native Vulkan device and returns adapter metadata.
    pub fn info(&mut self) -> NativeGpuInfo {
        match self.ensure_gpu() {
            Ok(gpu) => gpu.info.clone(),
            Err(reason) => NativeGpuInfo {
                supported: false,
                adapter_name: String::new(),
                backend: "Vulkan".to_string(),
                device_type: String::new(),
                driver: String::new(),
                reason,
            },
        }
    }

    pub fn last_timings(&self) -> NativeGpuTimings {
        self.timings
    }

    pub fn add_image(
        &mut self,
        id: u32,
        width: u32,
        height: u32,
        rgba: Vec<u8>,
    ) -> Result<(), String> {
        let pic = scene::Picture::from_rgba(width, height, rgba)
            .ok_or_else(|| format!("image {id}: bad size {width}x{height}"))?;
        self.pictures.insert(id, Arc::new(pic));
        self.resources_epoch = self.resources_epoch.wrapping_add(1);
        self.cached_hash = None;
        if self.scene_image_ids.contains(&id) {
            self.scene_dirty = true;
        }
        Ok(())
    }

    pub fn remove_image(&mut self, id: u32) {
        if self.pictures.remove(&id).is_some() {
            self.resources_epoch = self.resources_epoch.wrapping_add(1);
            self.cached_hash = None;
            if self.scene_image_ids.contains(&id) {
                self.scene_dirty = true;
            }
        }
    }

    pub fn add_font(&mut self, weight: u16, bytes: Vec<u8>) -> Result<(), String> {
        self.fonts.add(weight, bytes)?;
        self.resources_epoch = self.resources_epoch.wrapping_add(1);
        self.cached_hash = None;
        if !self.scene.texts.is_empty() {
            self.scene_dirty = true;
        }
        Ok(())
    }

    fn rebuild_cached_scene(&mut self) {
        self.scene.images = self
            .scene_image_ids
            .iter()
            .map(|id| self.pictures.get(id).cloned())
            .collect();
        self.cached_vello_scene.reset();
        if !gpu_effects::has_effects(&self.scene) {
            scene::encode_gpu_with_options(
                &mut self.cached_vello_scene,
                &self.scene,
                &self.fonts,
                Affine::IDENTITY,
                false,
            );
        }
        self.scene_dirty = false;
    }

    /// Parses and caches the compiled `vello::Scene` in world coordinates (`Affine::IDENTITY`).
    /// Returns `true` when the scene changed and was re-encoded, `false` on a cache hit.
    pub fn set_scene(
        &mut self,
        data: &[f32],
        paths: &str,
        texts: &str,
        gradients: &str,
        images: &[u32],
    ) -> Result<bool, String> {
        if data.len() > MAX_ITEMS * scene::STRIDE {
            return Err(format!("scene exceeds item limit ({} floats)", data.len()));
        }
        let hash = fnv1a_scene_hash(self.resources_epoch, data, paths, texts, gradients, images);
        if self.cached_hash == Some(hash) {
            self.timings.scene_us = 0;
            self.timings.scene_cache_hit = true;
            return Ok(false);
        }

        let t0 = Instant::now();
        self.scene = scene::Scene::parse_tables(data, paths, texts, gradients);
        self.scene_image_ids.clear();
        self.scene_image_ids.extend_from_slice(images);
        self.rebuild_cached_scene();
        self.cached_hash = Some(hash);

        let scene_us = t0.elapsed().as_micros() as u64;
        self.timings.scene_us = scene_us;
        self.timings.scene_cache_hit = false;
        Ok(true)
    }

    /// Renders the cached scene with camera `(tx, ty, zoom)` into a pooled Vulkan texture
    /// and returns tightly packed straight-alpha RGBA bytes (`width * height * 4`).
    pub fn render_view(
        &mut self,
        tx: f64,
        ty: f64,
        zoom: f64,
        width: u32,
        height: u32,
        background: [f32; 4],
    ) -> Result<Vec<u8>, String> {
        if width == 0 || height == 0 || width > MAX_SIDE || height > MAX_SIDE {
            return Err(format!("invalid render dimensions {width}x{height}"));
        }
        if u64::from(width) * u64::from(height) > MAX_PIXELS {
            return Err(format!(
                "render dimensions {width}x{height} exceed pixel limit"
            ));
        }
        if !tx.is_finite() || !ty.is_finite() || !zoom.is_finite() || zoom <= 0.0 {
            return Err(format!("invalid camera transform ({tx}, {ty}, {zoom})"));
        }

        let view = Affine::translate((tx, ty)) * Affine::scale(zoom);

        if self.scene_dirty {
            self.rebuild_cached_scene();
        }

        let has_effects = gpu_effects::has_effects(&self.scene);
        let append_us = if has_effects {
            0
        } else {
            let t_append = Instant::now();
            self.frame_scene.reset();
            self.frame_scene
                .append(&self.cached_vello_scene, Some(view));
            t_append.elapsed().as_micros() as u64
        };

        let t_submit = Instant::now();
        let params = RenderParams {
            base_color: Color::new(background),
            width,
            height,
            antialiasing_method: AaConfig::Area,
        };

        let result = {
            self.ensure_gpu()?;
            let gpu = self.gpu.as_mut().unwrap();
            gpu.ensure_pool(width, height);
            let pool = gpu.pool.as_ref().unwrap();
            if has_effects {
                let fx = gpu
                    .effects
                    .get_or_insert_with(|| GpuEffects::new(&gpu.device));
                gpu_effects::render_scene_with_effects(
                    fx,
                    &mut gpu.renderer,
                    &gpu.device,
                    &gpu.queue,
                    &self.scene,
                    &self.fonts,
                    view,
                    width,
                    height,
                    background,
                    &pool.texture,
                    &pool.view,
                )?;
            } else {
                let frame_scene = &self.frame_scene;
                gpu.renderer
                    .render_to_texture(&gpu.device, &gpu.queue, frame_scene, &pool.view, &params)
                    .map_err(|e| format!("vello render_to_texture failed: {e}"))?;
            }

            let mut enc = gpu
                .device
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("paprika-native-gpu-readback"),
                });
            enc.copy_texture_to_buffer(
                pool.texture.as_image_copy(),
                wgpu::TexelCopyBufferInfo {
                    buffer: &pool.staging,
                    layout: wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(pool.padded_row),
                        rows_per_image: Some(height),
                    },
                },
                wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
            );
            let submission = gpu.queue.submit([enc.finish()]);
            let submit_us = t_submit.elapsed().as_micros() as u64;

            let t_readback = Instant::now();
            let slice = pool.staging.slice(..);
            let mapped = Arc::new(Mutex::new(None::<Result<(), wgpu::BufferAsyncError>>));
            let mapped_cb = mapped.clone();
            slice.map_async(wgpu::MapMode::Read, move |res| {
                if let Ok(mut guard) = mapped_cb.lock() {
                    *guard = Some(res);
                }
            });
            gpu.device
                .poll(wgpu::PollType::Wait {
                    submission_index: Some(submission),
                    timeout: None,
                })
                .map_err(|e| format!("device poll failed: {e}"))?;

            let map_res = mapped
                .lock()
                .map_err(|_| "readback lock poisoned".to_string())?
                .take()
                .ok_or_else(|| "staging buffer map callback did not fire".to_string())?;
            if let Err(e) = map_res {
                return Err(format!("staging buffer map failed: {e}"));
            }

            let unpadded_row = (width as usize) * 4;
            let padded_row = pool.padded_row as usize;
            let total = unpadded_row * (height as usize);
            let mut out = Vec::with_capacity(total);
            {
                let data = slice
                    .get_mapped_range()
                    .map_err(|e| format!("staging buffer get_mapped_range failed: {e}"))?;
                if padded_row == unpadded_row {
                    out.extend_from_slice(&data[..total]);
                } else {
                    for y in 0..(height as usize) {
                        let start = y * padded_row;
                        out.extend_from_slice(&data[start..start + unpadded_row]);
                    }
                }
            }
            pool.staging.unmap();
            gpu.check_failure()?;
            let readback_us = t_readback.elapsed().as_micros() as u64;
            Ok((out, submit_us, readback_us))
        };

        match result {
            Ok((out, submit_us, readback_us)) => {
                self.timings.append_us = append_us;
                self.timings.submit_us = submit_us;
                self.timings.readback_us = readback_us;
                self.timings.width = width;
                self.timings.height = height;
                Ok(out)
            }
            Err(err) => {
                // Tear down broken device so callers can cleanly fall back to vello_cpu.
                self.gpu = None;
                Err(err)
            }
        }
    }

    pub fn reset(&mut self) {
        self.gpu = None;
        self.init_error = None;
        self.cached_hash = None;
        self.scene = scene::Scene::default();
        self.scene_image_ids.clear();
        self.scene_dirty = false;
        self.cached_vello_scene.reset();
        self.frame_scene.reset();
        self.pictures.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cpu::CpuRenderer;

    fn rect_item(rect: [f32; 4], rgba: [f32; 4]) -> [f32; scene::STRIDE] {
        let mut c = [0.0f32; scene::STRIDE];
        c[0] = 0.0; // Rect
        c[1] = rect[0];
        c[2] = rect[1];
        c[3] = rect[2];
        c[4] = rect[3];
        c[5] = 8.0; // radius
        c[7] = 1.0; // opacity
        c[8] = rgba[0];
        c[9] = rgba[1];
        c[10] = rgba[2];
        c[11] = rgba[3];
        c[25] = -1.0;
        c[26] = -1.0;
        c[27] = -1.0;
        c
    }

    #[test]
    fn binary_packet_decoders_roundtrip() {
        let mut scene_buf = Vec::new();
        let item = rect_item([10.0, 20.0, 100.0, 50.0], [1.0, 0.2, 0.3, 1.0]);
        scene_buf.extend_from_slice(&(item.len() as u32).to_le_bytes());
        for v in item {
            scene_buf.extend_from_slice(&v.to_le_bytes());
        }
        for s in [
            "0 0 10 10|M0 0L10 10",
            "",
            "linear 90 0.5 0.5 0|0 1 0 0 1|1 0 0 1 1",
        ] {
            scene_buf.extend_from_slice(&(s.len() as u32).to_le_bytes());
            scene_buf.extend_from_slice(s.as_bytes());
        }
        scene_buf.extend_from_slice(&2u32.to_le_bytes());
        scene_buf.extend_from_slice(&7u32.to_le_bytes());
        scene_buf.extend_from_slice(&9u32.to_le_bytes());

        let parsed = decode_scene_packet(&scene_buf).expect("scene packet");
        assert_eq!(parsed.data, item);
        assert_eq!(parsed.paths, "0 0 10 10|M0 0L10 10");
        assert_eq!(parsed.images, vec![7, 9]);

        let mut view_buf = Vec::new();
        view_buf.extend_from_slice(&12.5f64.to_le_bytes());
        view_buf.extend_from_slice(&(-4.0f64).to_le_bytes());
        view_buf.extend_from_slice(&2.0f64.to_le_bytes());
        view_buf.extend_from_slice(&320u32.to_le_bytes());
        view_buf.extend_from_slice(&200u32.to_le_bytes());
        for c in [0.1f32, 0.2, 0.3, 0.4] {
            view_buf.extend_from_slice(&c.to_le_bytes());
        }
        let view = decode_render_view_packet(&view_buf).expect("render view packet");
        assert_eq!(view.tx, 12.5);
        assert_eq!(view.ty, -4.0);
        assert_eq!(view.zoom, 2.0);
        assert_eq!(view.width, 320);
        assert_eq!(view.height, 200);
        assert_eq!(view.background, [0.1, 0.2, 0.3, 0.4]);
    }

    #[test]
    fn scene_cache_skips_identical_uploads_and_invalidates_on_resource_change() {
        let mut renderer = NativeGpuRenderer::new(true);
        let item = rect_item([0.0, 0.0, 40.0, 40.0], [1.0, 0.0, 0.0, 1.0]);
        assert!(renderer.set_scene(&item, "", "", "", &[]).unwrap());
        assert!(!renderer.set_scene(&item, "", "", "", &[]).unwrap());
        assert!(renderer.last_timings().scene_cache_hit);

        renderer
            .add_image(1, 2, 2, vec![255; 16])
            .expect("add image");
        assert!(renderer.set_scene(&item, "", "", "", &[]).unwrap());
        assert!(!renderer.last_timings().scene_cache_hit);
    }

    #[test]
    fn vulkan_renders_with_pixel_parity_against_vello_cpu_and_reuses_pool() {
        let mut gpu = NativeGpuRenderer::new(false);
        let info = gpu.info();
        if !info.supported {
            eprintln!("skipping Vulkan pixel parity test: {}", info.reason);
            return;
        }
        eprintln!(
            "Vulkan hardware adapter: {} ({}, {})",
            info.adapter_name, info.device_type, info.driver
        );

        let mut data = Vec::new();
        data.extend_from_slice(&rect_item([16.0, 20.0, 96.0, 64.0], [0.9, 0.2, 0.3, 1.0]));
        data.extend_from_slice(&rect_item(
            [60.0, 48.0, 80.0, 50.0],
            [0.15, 0.55, 0.95, 0.75],
        ));

        assert!(gpu.set_scene(&data, "", "", "", &[]).unwrap());
        let bg = [0.95, 0.95, 0.96, 1.0];
        let (w, h) = (190u32, 130u32); // width*4 = 760, not 256-aligned -> exercises row unpadding
        let gpu_px = gpu.render_view(8.0, 6.0, 1.0, w, h, bg).unwrap();
        assert_eq!(gpu_px.len(), (w * h * 4) as usize);

        // Render a second view with pan/zoom to verify cached scene + pooled staging buffer reuse.
        let gpu_px_zoom = gpu.render_view(-10.0, 4.0, 1.5, w, h, bg).unwrap();
        assert_eq!(gpu_px_zoom.len(), (w * h * 4) as usize);

        // Compare pixel parity against vello_cpu at (8, 6, 1.0) and (-10, 4, 1.5).
        let parsed = scene::Scene::parse(&data, "");
        let fonts = Fonts::default();
        let mut cpu = CpuRenderer::new(w as u16, h as u16);

        for (label, tx, ty, zoom, got) in [
            ("1x", 8.0, 6.0, 1.0, &gpu_px),
            ("1.5x", -10.0, 4.0, 1.5, &gpu_px_zoom),
        ] {
            let expected = cpu.render(
                &parsed,
                &fonts,
                Affine::translate((tx, ty)) * Affine::scale(zoom),
                bg,
            );
            let mut max_diff = 0u8;
            let mut diff_pixels = 0usize;
            for (a, b) in got
                .as_chunks::<4>()
                .0
                .iter()
                .zip(expected.as_chunks::<4>().0.iter())
            {
                let d = a
                    .iter()
                    .zip(b.iter())
                    .map(|(&x, &y)| x.abs_diff(y))
                    .max()
                    .unwrap_or(0);
                if d > max_diff {
                    max_diff = d;
                }
                if d > 3 {
                    diff_pixels += 1;
                }
            }
            let diff_ratio = diff_pixels as f64 / f64::from(w * h);
            assert!(
                diff_ratio < 0.005,
                "{label}: too many differing pixels vs vello_cpu: {diff_pixels} ({:.3}%), max_diff={max_diff}",
                diff_ratio * 100.0
            );
        }

        // Resize to a 256-aligned width (256x128) to exercise fast-path readback.
        let aligned = gpu.render_view(0.0, 0.0, 1.0, 256, 128, bg).unwrap();
        assert_eq!(aligned.len(), 256 * 128 * 4);
    }

    #[test]
    fn rebuilds_cached_scene_when_image_arrives_after_set_scene() {
        let mut gpu = NativeGpuRenderer::new(false);
        let info = gpu.info();
        if !info.supported {
            eprintln!("skipping Vulkan late-image test: {}", info.reason);
            return;
        }

        let mut img_item = [0.0f32; scene::STRIDE];
        img_item[0] = 8.0; // Kind::Image
        img_item[1] = 8.0;
        img_item[2] = 8.0;
        img_item[3] = 32.0;
        img_item[4] = 32.0;
        img_item[7] = 1.0; // opacity
        img_item[8] = 0.0; // cover
        img_item[9] = 1.0; // pixelated
        img_item[32] = 1.0; // 1-based index into images table

        // Scene references picture id 1 before add_image(1) has run.
        assert!(gpu.set_scene(&img_item, "", "", "", &[1]).unwrap());
        let empty = gpu
            .render_view(0.0, 0.0, 1.0, 64, 64, [0.0, 0.0, 0.0, 0.0])
            .unwrap();
        assert_eq!(
            empty.as_chunks::<4>().0.iter().filter(|p| p[3] > 0).count(),
            0
        );

        // Now picture 1 arrives without a second set_scene call; render_view must rebuild and paint it.
        let mut rgba = vec![0u8; 32 * 32 * 4];
        for px in rgba.as_chunks_mut::<4>().0 {
            px[0] = 250;
            px[1] = 120;
            px[2] = 20;
            px[3] = 255;
        }
        gpu.add_image(1, 32, 32, rgba).unwrap();

        let painted = gpu
            .render_view(0.0, 0.0, 1.0, 64, 64, [0.0, 0.0, 0.0, 0.0])
            .unwrap();
        let orange = painted
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|p| p[0] > 200 && p[1] > 100 && p[3] > 200)
            .count();
        assert_eq!(orange, 32 * 32);
    }

    #[test]
    fn vulkan_renders_filters_and_backdrop_blur_with_cpu_parity_at_zoom() {
        let mut gpu = NativeGpuRenderer::new(false);
        let info = gpu.info();
        if !info.supported {
            eprintln!("skipping Vulkan filter/backdrop test: {}", info.reason);
            return;
        }

        let make_filter = |blur: f32, cf: Option<[f32; 6]>| -> [f32; scene::STRIDE] {
            let mut c = [0.0f32; scene::STRIDE];
            c[0] = 9.0; // Kind::Filter
            c[7] = 1.0;
            c[19] = blur;
            if let Some([sat, gray, bright, sep, inv, hue]) = cf {
                c[12] = 1.0;
                c[13] = sat;
                c[14] = gray;
                c[15] = bright;
                c[16] = sep;
                c[17] = inv;
                c[18] = hue;
            }
            c
        };
        let make_pop = || -> [f32; scene::STRIDE] {
            let mut c = [0.0f32; scene::STRIDE];
            c[0] = 3.0; // Kind::PopClip
            c
        };
        let make_backdrop = |rect: [f32; 4], blur: f32, opacity: f32| -> [f32; scene::STRIDE] {
            let mut c = [0.0f32; scene::STRIDE];
            c[0] = 10.0; // Kind::Backdrop
            c[1] = rect[0];
            c[2] = rect[1];
            c[3] = rect[2];
            c[4] = rect[3];
            c[5] = 6.0;
            c[7] = opacity;
            c[19] = blur;
            c[25] = -1.0;
            c[26] = -1.0;
            c[27] = -1.0;
            c
        };
        let make_push_clip = |rect: [f32; 4], rgba: [f32; 4]| -> [f32; scene::STRIDE] {
            let mut c = rect_item(rect, rgba);
            c[0] = 2.0; // Kind::PushClip
            c
        };

        let mut data = Vec::new();
        // 1. Background split stripes so backdrop blur visibly mixes colors.
        data.extend_from_slice(&rect_item(
            [10.0, 10.0, 40.0, 60.0],
            [0.95, 0.15, 0.15, 1.0],
        ));
        data.extend_from_slice(&rect_item([50.0, 10.0, 40.0, 60.0], [0.15, 0.3, 0.95, 1.0]));
        // 2. Backdrop blur glass panel crossing the red/blue seam.
        data.extend_from_slice(&make_backdrop([30.0, 20.0, 40.0, 40.0], 3.0, 1.0));
        // 3. Color-filtered layer (grayscale + brightness).
        data.extend_from_slice(&make_filter(0.0, Some([1.0, 1.0, 1.2, 0.0, 0.0, 0.0])));
        data.extend_from_slice(&rect_item([100.0, 15.0, 40.0, 40.0], [0.9, 0.2, 0.1, 1.0]));
        data.extend_from_slice(&make_pop());
        // 4. Layer blur + sepia inside a clipped frame.
        data.extend_from_slice(&make_push_clip(
            [10.0, 80.0, 70.0, 40.0],
            [0.95, 0.95, 0.95, 1.0],
        ));
        data.extend_from_slice(&make_filter(2.0, Some([1.0, 0.0, 1.0, 0.8, 0.0, 0.0])));
        data.extend_from_slice(&rect_item([25.0, 90.0, 40.0, 20.0], [0.1, 0.7, 0.3, 1.0]));
        data.extend_from_slice(&make_pop());
        data.extend_from_slice(&make_pop());

        assert!(gpu.set_scene(&data, "", "", "", &[]).unwrap());
        let bg = [1.0, 1.0, 1.0, 1.0];
        let parsed = scene::Scene::parse(&data, "");
        let fonts = Fonts::default();

        for (label, tx, ty, zoom, w, h) in [
            ("1x", 0.0, 0.0, 1.0, 160u32, 140u32),
            ("4x", -40.0, -40.0, 4.0, 240u32, 200u32),
        ] {
            let got = gpu.render_view(tx, ty, zoom, w, h, bg).unwrap();
            let mut cpu = CpuRenderer::new(w as u16, h as u16);
            let expected = cpu.render(
                &parsed,
                &fonts,
                Affine::translate((tx, ty)) * Affine::scale(zoom),
                bg,
            );
            let mut max_diff = 0u8;
            let mut over_12 = 0usize;
            for (a, b) in got
                .as_chunks::<4>()
                .0
                .iter()
                .zip(expected.as_chunks::<4>().0.iter())
            {
                let d = a
                    .iter()
                    .zip(b.iter())
                    .map(|(&x, &y)| x.abs_diff(y))
                    .max()
                    .unwrap_or(0);
                if d > max_diff {
                    max_diff = d;
                }
                if d > 12 {
                    over_12 += 1;
                }
            }
            let ratio = over_12 as f64 / f64::from(w * h);
            assert!(
                ratio < 0.02,
                "{label}: Vulkan filter/backdrop diverged from CPU: {over_12} px >12/255 ({:.2}%), max_diff={max_diff}",
                ratio * 100.0
            );
        }
    }

    #[test]
    fn native_gpu_renderer_is_send() {
        fn assert_send<T: Send>() {}
        assert_send::<NativeGpuRenderer>();
    }
}
