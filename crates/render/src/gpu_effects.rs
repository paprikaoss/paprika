//! Vulkan GPU compute passes for `Kind::Filter` (layer blur + W3C CSS color filters)
//! and `Kind::Backdrop` (`backdropFilter.blur`) in `NativeGpuRenderer`.
//!
//! All passes operate at full device-pixel resolution (`zoom * dpr`) on the same
//! `wgpu::Device` as `vello`, avoiding any DOM fallback or 1× rasterization on zoom.

use crate::scene::{self, ColorFilter, Item, Kind, Scene};
use crate::text::Fonts;
use vello::kurbo::{Affine, Rect, Shape};
use vello::peniko::{Color, Fill};
use vello::{AaConfig, RenderParams, wgpu};

const MAX_BLUR: f64 = 256.0;
const MAX_BACKDROPS: usize = 64;
const MAX_FILTER_DEPTH: usize = 8;

const COMPOSITE_WGSL: &str = r#"
struct CompositeParams {
    x0: u32,
    y0: u32,
    x1: u32,
    y1: u32,
    use_mask: u32,
    opacity: f32,
    _pad0: u32,
    _pad1: u32,
}

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var dst_tex: texture_2d<f32>;
@group(0) @binding(2) var mask_tex: texture_2d<f32>;
@group(0) @binding(3) var out_tex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(4) var<uniform> params: CompositeParams;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let x = params.x0 + gid.x;
    let y = params.y0 + gid.y;
    if (x >= params.x1 || y >= params.y1) {
        return;
    }
    let coord = vec2<i32>(i32(x), i32(y));
    let s = textureLoad(src_tex, coord, 0);
    let d = textureLoad(dst_tex, coord, 0);
    var m: f32 = 1.0;
    if (params.use_mask != 0u) {
        m = textureLoad(mask_tex, coord, 0).a;
    }
    let sa = clamp(s.a * m * params.opacity, 0.0, 1.0);
    let sp = s.rgb * sa;
    let dp = d.rgb * d.a;
    let out_a = sa + d.a * (1.0 - sa);
    var out_rgb = vec3<f32>(0.0);
    if (out_a > 1e-6) {
        out_rgb = clamp((sp + dp * (1.0 - sa)) / out_a, vec3<f32>(0.0), vec3<f32>(1.0));
    }
    textureStore(out_tex, coord, vec4<f32>(out_rgb, clamp(out_a, 0.0, 1.0)));
}
"#;

const BLUR_H_WGSL: &str = r#"
struct BlurParams {
    x0: i32,
    y0: i32,
    x1: i32,
    y1: i32,
    src_x0: i32,
    src_y0: i32,
    src_x1: i32,
    src_y1: i32,
    sigma: f32,
    radius: i32,
    extend_mode: u32,
    _pad: u32,
}

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var dst_tex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var<uniform> params: BlurParams;

fn reflect_idx(i: i32, lo: i32, hi: i32) -> i32 {
    let n = max(hi - lo, 1);
    if (n == 1) {
        return lo;
    }
    let p = 2 * n;
    var m = (i - lo) % p;
    if (m < 0) {
        m = m + p;
    }
    if (m >= n) {
        m = p - 1 - m;
    }
    return lo + m;
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let x = params.x0 + i32(gid.x);
    let y = params.y0 + i32(gid.y);
    if (x >= params.x1 || y >= params.y1) {
        return;
    }
    if (params.radius <= 0 || params.sigma <= 1e-4) {
        let c = textureLoad(src_tex, vec2<i32>(x, y), 0);
        textureStore(dst_tex, vec2<i32>(x, y), vec4<f32>(c.rgb * c.a, c.a));
        return;
    }
    let inv_two_sigma2 = 0.5 / (params.sigma * params.sigma);
    var acc = vec4<f32>(0.0);
    var wsum: f32 = 0.0;
    for (var dx = -params.radius; dx <= params.radius; dx = dx + 1) {
        let d = f32(dx);
        let w = exp(-d * d * inv_two_sigma2);
        wsum = wsum + w;
        var sx = x + dx;
        var sy = y;
        if (params.extend_mode == 1u) {
            sx = reflect_idx(sx, params.src_x0, params.src_x1);
            sy = reflect_idx(sy, params.src_y0, params.src_y1);
            let c = textureLoad(src_tex, vec2<i32>(sx, sy), 0);
            acc = acc + vec4<f32>(c.rgb * c.a, c.a) * w;
        } else {
            if (sx >= params.src_x0 && sx < params.src_x1 && sy >= params.src_y0 && sy < params.src_y1) {
                let c = textureLoad(src_tex, vec2<i32>(sx, sy), 0);
                acc = acc + vec4<f32>(c.rgb * c.a, c.a) * w;
            }
        }
    }
    if (wsum > 0.0) {
        acc = acc / wsum;
    }
    textureStore(dst_tex, vec2<i32>(x, y), acc);
}
"#;

const BLUR_V_WGSL: &str = r#"
struct BlurParams {
    x0: i32,
    y0: i32,
    x1: i32,
    y1: i32,
    src_x0: i32,
    src_y0: i32,
    src_x1: i32,
    src_y1: i32,
    sigma: f32,
    radius: i32,
    extend_mode: u32,
    _pad: u32,
}

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var dst_tex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> params: BlurParams;

fn reflect_idx(i: i32, lo: i32, hi: i32) -> i32 {
    let n = max(hi - lo, 1);
    if (n == 1) {
        return lo;
    }
    let p = 2 * n;
    var m = (i - lo) % p;
    if (m < 0) {
        m = m + p;
    }
    if (m >= n) {
        m = p - 1 - m;
    }
    return lo + m;
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let x = params.x0 + i32(gid.x);
    let y = params.y0 + i32(gid.y);
    if (x >= params.x1 || y >= params.y1) {
        return;
    }
    if (params.radius <= 0 || params.sigma <= 1e-4) {
        let p = textureLoad(src_tex, vec2<i32>(x, y), 0);
        let a = clamp(p.a, 0.0, 1.0);
        var rgb = vec3<f32>(0.0);
        if (a > 1e-6) {
            rgb = clamp(p.rgb / a, vec3<f32>(0.0), vec3<f32>(1.0));
        }
        textureStore(dst_tex, vec2<i32>(x, y), vec4<f32>(rgb, a));
        return;
    }
    let inv_two_sigma2 = 0.5 / (params.sigma * params.sigma);
    var acc = vec4<f32>(0.0);
    var wsum: f32 = 0.0;
    for (var dy = -params.radius; dy <= params.radius; dy = dy + 1) {
        let d = f32(dy);
        let w = exp(-d * d * inv_two_sigma2);
        wsum = wsum + w;
        var sx = x;
        var sy = y + dy;
        if (params.extend_mode == 1u) {
            sx = reflect_idx(sx, params.src_x0, params.src_x1);
            sy = reflect_idx(sy, params.src_y0, params.src_y1);
            acc = acc + textureLoad(src_tex, vec2<i32>(sx, sy), 0) * w;
        } else {
            if (sx >= params.src_x0 && sx < params.src_x1 && sy >= params.src_y0 && sy < params.src_y1) {
                acc = acc + textureLoad(src_tex, vec2<i32>(sx, sy), 0) * w;
            }
        }
    }
    if (wsum > 0.0) {
        acc = acc / wsum;
    }
    let a = clamp(acc.a, 0.0, 1.0);
    var rgb = vec3<f32>(0.0);
    if (a > 1e-6) {
        rgb = clamp(acc.rgb / a, vec3<f32>(0.0), vec3<f32>(1.0));
    }
    textureStore(dst_tex, vec2<i32>(x, y), vec4<f32>(rgb, a));
}
"#;

const COLOR_FILTER_WGSL: &str = r#"
struct ColorFilterParams {
    x0: u32,
    y0: u32,
    x1: u32,
    y1: u32,
    saturate: f32,
    grayscale: f32,
    brightness: f32,
    sepia: f32,
    invert: f32,
    hue_sin: f32,
    hue_cos: f32,
    hue_active: u32,
}

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var dst_tex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> params: ColorFilterParams;

fn apply_saturate(rgb: vec3<f32>, s: f32) -> vec3<f32> {
    let r = (0.213 + 0.787 * s) * rgb.r + (0.715 - 0.715 * s) * rgb.g + (0.072 - 0.072 * s) * rgb.b;
    let g = (0.213 - 0.213 * s) * rgb.r + (0.715 + 0.285 * s) * rgb.g + (0.072 - 0.072 * s) * rgb.b;
    let b = (0.213 - 0.213 * s) * rgb.r + (0.715 - 0.715 * s) * rgb.g + (0.072 + 0.928 * s) * rgb.b;
    return clamp(vec3<f32>(r, g, b), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn apply_sepia(rgb: vec3<f32>, a: f32) -> vec3<f32> {
    let k = 1.0 - a;
    let r = (0.393 + 0.607 * k) * rgb.r + (0.769 - 0.769 * k) * rgb.g + (0.189 - 0.189 * k) * rgb.b;
    let g = (0.349 - 0.349 * k) * rgb.r + (0.686 + 0.314 * k) * rgb.g + (0.168 - 0.168 * k) * rgb.b;
    let b = (0.272 - 0.272 * k) * rgb.r + (0.534 - 0.534 * k) * rgb.g + (0.131 + 0.869 * k) * rgb.b;
    return clamp(vec3<f32>(r, g, b), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn apply_hue(rgb: vec3<f32>, s: f32, c: f32) -> vec3<f32> {
    let r = (0.213 + c * 0.787 - s * 0.213) * rgb.r + (0.715 - c * 0.715 - s * 0.715) * rgb.g + (0.072 - c * 0.072 + s * 0.928) * rgb.b;
    let g = (0.213 - c * 0.213 + s * 0.143) * rgb.r + (0.715 + c * 0.285 + s * 0.140) * rgb.g + (0.072 - c * 0.072 - s * 0.283) * rgb.b;
    let b = (0.213 - c * 0.213 - s * 0.787) * rgb.r + (0.715 - c * 0.715 + s * 0.715) * rgb.g + (0.072 + c * 0.928 + s * 0.072) * rgb.b;
    return clamp(vec3<f32>(r, g, b), vec3<f32>(0.0), vec3<f32>(1.0));
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let x = params.x0 + gid.x;
    let y = params.y0 + gid.y;
    if (x >= params.x1 || y >= params.y1) {
        return;
    }
    let coord = vec2<i32>(i32(x), i32(y));
    let px = textureLoad(src_tex, coord, 0);
    if (px.a <= 0.0) {
        textureStore(dst_tex, coord, vec4<f32>(0.0));
        return;
    }
    var rgb = px.rgb;
    if (abs(params.saturate - 1.0) > 1e-6) {
        rgb = apply_saturate(rgb, params.saturate);
    }
    if (params.grayscale > 1e-6) {
        rgb = apply_saturate(rgb, 1.0 - params.grayscale);
    }
    if (abs(params.brightness - 1.0) > 1e-6) {
        rgb = clamp(rgb * params.brightness, vec3<f32>(0.0), vec3<f32>(1.0));
    }
    if (params.sepia > 1e-6) {
        rgb = apply_sepia(rgb, params.sepia);
    }
    if (params.invert > 1e-6) {
        let slope = 1.0 - 2.0 * params.invert;
        rgb = clamp(vec3<f32>(params.invert) + slope * rgb, vec3<f32>(0.0), vec3<f32>(1.0));
    }
    if (params.hue_active != 0u) {
        rgb = apply_hue(rgb, params.hue_sin, params.hue_cos);
    }
    textureStore(dst_tex, coord, vec4<f32>(rgb, px.a));
}
"#;

struct Tex2d {
    tex: wgpu::Texture,
    view: wgpu::TextureView,
}

impl Tex2d {
    fn rgba8(device: &wgpu::Device, label: &str, width: u32, height: u32) -> Self {
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some(label),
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
        let view = tex.create_view(&wgpu::TextureViewDescriptor::default());
        Self { tex, view }
    }

    fn rgba16f(device: &wgpu::Device, label: &str, width: u32, height: u32) -> Self {
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some(label),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
            format: wgpu::TextureFormat::Rgba16Float,
            view_formats: &[],
        });
        let view = tex.create_view(&wgpu::TextureViewDescriptor::default());
        Self { tex, view }
    }
}

struct EffectPool {
    width: u32,
    height: u32,
    seg: Tex2d,
    mask: Tex2d,
    scratch: Tex2d,
    blur_tmp: Tex2d,
    layers: Vec<Tex2d>,
}

impl EffectPool {
    fn new(device: &wgpu::Device, width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            seg: Tex2d::rgba8(device, "paprika-gpu-fx-seg", width, height),
            mask: Tex2d::rgba8(device, "paprika-gpu-fx-mask", width, height),
            scratch: Tex2d::rgba8(device, "paprika-gpu-fx-scratch", width, height),
            blur_tmp: Tex2d::rgba16f(device, "paprika-gpu-fx-blur-tmp", width, height),
            layers: Vec::new(),
        }
    }

    fn ensure_layers(&mut self, device: &wgpu::Device, needed: usize) {
        while self.layers.len() < needed {
            let idx = self.layers.len();
            self.layers.push(Tex2d::rgba8(
                device,
                &format!("paprika-gpu-fx-layer-{idx}"),
                self.width,
                self.height,
            ));
        }
    }
}

pub struct GpuEffects {
    composite_pipeline: wgpu::ComputePipeline,
    composite_layout: wgpu::BindGroupLayout,
    blur_h_pipeline: wgpu::ComputePipeline,
    blur_h_layout: wgpu::BindGroupLayout,
    blur_v_pipeline: wgpu::ComputePipeline,
    blur_v_layout: wgpu::BindGroupLayout,
    color_pipeline: wgpu::ComputePipeline,
    color_layout: wgpu::BindGroupLayout,
    composite_buf: wgpu::Buffer,
    blur_h_buf: wgpu::Buffer,
    blur_v_buf: wgpu::Buffer,
    color_buf: wgpu::Buffer,
    pool: Option<EffectPool>,
}

fn make_uniform_buf(device: &wgpu::Device, label: &str, size: u64) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(label),
        size,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

fn tex_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: false },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

fn storage_entry(binding: u32, format: wgpu::TextureFormat) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::StorageTexture {
            access: wgpu::StorageTextureAccess::WriteOnly,
            format,
            view_dimension: wgpu::TextureViewDimension::D2,
        },
        count: None,
    }
}

fn uniform_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

fn build_pipeline(
    device: &wgpu::Device,
    label: &str,
    src: &str,
    entries: &[wgpu::BindGroupLayoutEntry],
) -> (wgpu::ComputePipeline, wgpu::BindGroupLayout) {
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some(label),
        source: wgpu::ShaderSource::Wgsl(src.into()),
    });
    let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some(label),
        entries,
    });
    let pipe_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some(label),
        bind_group_layouts: &[Some(&layout)],
        immediate_size: 0,
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some(label),
        layout: Some(&pipe_layout),
        module: &module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    });
    (pipeline, layout)
}

impl GpuEffects {
    pub fn new(device: &wgpu::Device) -> Self {
        let (composite_pipeline, composite_layout) = build_pipeline(
            device,
            "paprika-gpu-fx-composite",
            COMPOSITE_WGSL,
            &[
                tex_entry(0),
                tex_entry(1),
                tex_entry(2),
                storage_entry(3, wgpu::TextureFormat::Rgba8Unorm),
                uniform_entry(4),
            ],
        );
        let (blur_h_pipeline, blur_h_layout) = build_pipeline(
            device,
            "paprika-gpu-fx-blur-h",
            BLUR_H_WGSL,
            &[
                tex_entry(0),
                storage_entry(1, wgpu::TextureFormat::Rgba16Float),
                uniform_entry(2),
            ],
        );
        let (blur_v_pipeline, blur_v_layout) = build_pipeline(
            device,
            "paprika-gpu-fx-blur-v",
            BLUR_V_WGSL,
            &[
                tex_entry(0),
                storage_entry(1, wgpu::TextureFormat::Rgba8Unorm),
                uniform_entry(2),
            ],
        );
        let (color_pipeline, color_layout) = build_pipeline(
            device,
            "paprika-gpu-fx-color",
            COLOR_FILTER_WGSL,
            &[
                tex_entry(0),
                storage_entry(1, wgpu::TextureFormat::Rgba8Unorm),
                uniform_entry(2),
            ],
        );
        Self {
            composite_pipeline,
            composite_layout,
            blur_h_pipeline,
            blur_h_layout,
            blur_v_pipeline,
            blur_v_layout,
            color_pipeline,
            color_layout,
            composite_buf: make_uniform_buf(device, "paprika-gpu-fx-composite-u", 32),
            blur_h_buf: make_uniform_buf(device, "paprika-gpu-fx-blur-h-u", 48),
            blur_v_buf: make_uniform_buf(device, "paprika-gpu-fx-blur-v-u", 48),
            color_buf: make_uniform_buf(device, "paprika-gpu-fx-color-u", 48),
            pool: None,
        }
    }

    fn ensure_pool(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        let needs_new = self
            .pool
            .as_ref()
            .is_none_or(|p| p.width != width || p.height != height);
        if needs_new {
            self.pool = Some(EffectPool::new(device, width, height));
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn dispatch_composite(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        src: &wgpu::TextureView,
        dst_tex: &wgpu::Texture,
        dst_view: &wgpu::TextureView,
        mask: &wgpu::TextureView,
        scratch: &Tex2d,
        bounds: [u32; 4],
        use_mask: bool,
        opacity: f32,
        width: u32,
        height: u32,
    ) {
        let [x0, y0, x1, y1] = bounds;
        if x1 <= x0 || y1 <= y0 {
            return;
        }
        let mut bytes = [0u8; 32];
        bytes[0..4].copy_from_slice(&x0.to_le_bytes());
        bytes[4..8].copy_from_slice(&y0.to_le_bytes());
        bytes[8..12].copy_from_slice(&x1.to_le_bytes());
        bytes[12..16].copy_from_slice(&y1.to_le_bytes());
        bytes[16..20].copy_from_slice(&u32::from(use_mask).to_le_bytes());
        bytes[20..24].copy_from_slice(&opacity.to_le_bytes());
        queue.write_buffer(&self.composite_buf, 0, &bytes);

        let bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("paprika-gpu-fx-composite-bg"),
            layout: &self.composite_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(src),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&scratch.view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(mask),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(dst_view),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: self.composite_buf.as_entire_binding(),
                },
            ],
        });

        let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("paprika-gpu-fx-composite-enc"),
        });
        // Copy dst -> scratch so composite can read dst and write dst in-place safely over `bounds`.
        enc.copy_texture_to_texture(
            dst_tex.as_image_copy(),
            scratch.tex.as_image_copy(),
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
        {
            let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("paprika-gpu-fx-composite-pass"),
                timestamp_writes: None,
            });
            pass.set_pipeline(&self.composite_pipeline);
            pass.set_bind_group(0, &bg, &[]);
            pass.dispatch_workgroups((x1 - x0).div_ceil(8), (y1 - y0).div_ceil(8), 1);
        }
        queue.submit([enc.finish()]);
    }

    #[allow(clippy::too_many_arguments)]
    fn dispatch_blur(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        src: &wgpu::TextureView,
        tmp: &Tex2d,
        dst: &wgpu::TextureView,
        bounds: [u32; 4],
        src_bounds: [u32; 4],
        sigma: f32,
        extend_mode: u32,
        height: u32,
    ) {
        let [x0, y0, x1, y1] = bounds;
        if x1 <= x0 || y1 <= y0 || !sigma.is_finite() || sigma <= 1e-4 {
            return;
        }
        let radius = ((sigma * 3.0).ceil() as i32).clamp(1, 256);
        let (hy0, hy1) = if extend_mode == 1 {
            (y0 as i32, y1 as i32)
        } else {
            (
                (y0 as i32 - radius).max(0),
                (y1 as i32 + radius).min(height as i32),
            )
        };
        let encode_params = |out_rect: [i32; 4], sample_rect: [i32; 4]| -> [u8; 48] {
            let mut b = [0u8; 48];
            for (i, v) in out_rect.iter().enumerate() {
                b[i * 4..(i + 1) * 4].copy_from_slice(&v.to_le_bytes());
            }
            for (i, v) in sample_rect.iter().enumerate() {
                b[(4 + i) * 4..(5 + i) * 4].copy_from_slice(&v.to_le_bytes());
            }
            b[32..36].copy_from_slice(&sigma.to_le_bytes());
            b[36..40].copy_from_slice(&radius.to_le_bytes());
            b[40..44].copy_from_slice(&extend_mode.to_le_bytes());
            b
        };
        let srect = [
            src_bounds[0] as i32,
            src_bounds[1] as i32,
            src_bounds[2] as i32,
            src_bounds[3] as i32,
        ];
        let h_bytes = encode_params([x0 as i32, hy0, x1 as i32, hy1], srect);
        let v_srect = if extend_mode == 1 {
            srect
        } else {
            [x0 as i32, hy0, x1 as i32, hy1]
        };
        let v_bytes = encode_params([x0 as i32, y0 as i32, x1 as i32, y1 as i32], v_srect);
        queue.write_buffer(&self.blur_h_buf, 0, &h_bytes);
        queue.write_buffer(&self.blur_v_buf, 0, &v_bytes);

        let bg_h = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("paprika-gpu-fx-blur-h-bg"),
            layout: &self.blur_h_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(src),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&tmp.view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.blur_h_buf.as_entire_binding(),
                },
            ],
        });
        let bg_v = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("paprika-gpu-fx-blur-v-bg"),
            layout: &self.blur_v_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&tmp.view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(dst),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.blur_v_buf.as_entire_binding(),
                },
            ],
        });

        let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("paprika-gpu-fx-blur-enc"),
        });
        {
            let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("paprika-gpu-fx-blur-h-pass"),
                timestamp_writes: None,
            });
            pass.set_pipeline(&self.blur_h_pipeline);
            pass.set_bind_group(0, &bg_h, &[]);
            pass.dispatch_workgroups(
                (x1 - x0).div_ceil(8),
                ((hy1 - hy0).max(0) as u32).div_ceil(8),
                1,
            );
        }
        {
            let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("paprika-gpu-fx-blur-v-pass"),
                timestamp_writes: None,
            });
            pass.set_pipeline(&self.blur_v_pipeline);
            pass.set_bind_group(0, &bg_v, &[]);
            pass.dispatch_workgroups((x1 - x0).div_ceil(8), (y1 - y0).div_ceil(8), 1);
        }
        queue.submit([enc.finish()]);
    }

    #[allow(clippy::too_many_arguments)]
    fn dispatch_color_filter(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        tex: &Tex2d,
        scratch: &Tex2d,
        bounds: [u32; 4],
        cf: ColorFilter,
        width: u32,
        height: u32,
    ) {
        let [x0, y0, x1, y1] = bounds;
        if x1 <= x0 || y1 <= y0 {
            return;
        }
        let hue_active = u32::from(cf.hue_rotate.abs() > 1e-6);
        let (hue_sin, hue_cos) = cf.hue_rotate.to_radians().sin_cos();
        let mut bytes = [0u8; 48];
        bytes[0..4].copy_from_slice(&x0.to_le_bytes());
        bytes[4..8].copy_from_slice(&y0.to_le_bytes());
        bytes[8..12].copy_from_slice(&x1.to_le_bytes());
        bytes[12..16].copy_from_slice(&y1.to_le_bytes());
        bytes[16..20].copy_from_slice(&cf.saturate.to_le_bytes());
        bytes[20..24].copy_from_slice(&cf.grayscale.to_le_bytes());
        bytes[24..28].copy_from_slice(&cf.brightness.to_le_bytes());
        bytes[28..32].copy_from_slice(&cf.sepia.to_le_bytes());
        bytes[32..36].copy_from_slice(&cf.invert.to_le_bytes());
        bytes[36..40].copy_from_slice(&hue_sin.to_le_bytes());
        bytes[40..44].copy_from_slice(&hue_cos.to_le_bytes());
        bytes[44..48].copy_from_slice(&hue_active.to_le_bytes());
        queue.write_buffer(&self.color_buf, 0, &bytes);

        let bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("paprika-gpu-fx-color-bg"),
            layout: &self.color_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&scratch.view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&tex.view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.color_buf.as_entire_binding(),
                },
            ],
        });

        let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("paprika-gpu-fx-color-enc"),
        });
        enc.copy_texture_to_texture(
            tex.tex.as_image_copy(),
            scratch.tex.as_image_copy(),
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
        {
            let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("paprika-gpu-fx-color-pass"),
                timestamp_writes: None,
            });
            pass.set_pipeline(&self.color_pipeline);
            pass.set_bind_group(0, &bg, &[]);
            pass.dispatch_workgroups((x1 - x0).div_ceil(8), (y1 - y0).div_ceil(8), 1);
        }
        queue.submit([enc.finish()]);
    }
}

pub fn has_effects(scene: &Scene) -> bool {
    scene
        .items
        .iter()
        .any(|it| matches!(it.kind, Kind::Filter | Kind::Backdrop))
}

fn clamp_blur(std_dev: f64) -> f64 {
    if std_dev.is_finite() {
        std_dev.clamp(0.0, MAX_BLUR)
    } else {
        0.0
    }
}

fn filter_device_bounds(
    scene: &Scene,
    start: usize,
    end: usize,
    view: Affine,
    blur: f64,
    width: u32,
    height: u32,
) -> Option<[u32; 4]> {
    let scale = view.as_coeffs()[0].hypot(view.as_coeffs()[1]);
    if !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    let mut include = |rect: Rect| {
        if rect.x0.is_finite()
            && rect.y0.is_finite()
            && rect.x1.is_finite()
            && rect.y1.is_finite()
        {
            min_x = min_x.min(rect.x0);
            min_y = min_y.min(rect.y0);
            max_x = max_x.max(rect.x1);
            max_y = max_y.max(rect.y1);
        }
    };
    for it in &scene.items[start..end] {
        let full = view * it.transform();
        match it.kind {
            Kind::PopClip | Kind::Filter | Kind::Blend => {}
            Kind::Path => {
                if let Some(p) = scene.paths.get(it.path_index) {
                    let bb = full.transform_rect_bbox(p.path.bounding_box());
                    let pad = it.stroke_width * p.scale * scale;
                    include(bb.inflate(pad, pad));
                }
            }
            Kind::Text => {
                let pad = scene
                    .texts
                    .get(it.path_index)
                    .map_or(0.0, |r| r.size as f64 * 0.5);
                let bb = full.transform_rect_bbox(Rect::new(0.0, 0.0, it.w, it.h).inflate(pad, pad));
                include(bb);
            }
            _ => {
                let stroke_pad = if it.stroke_width > 0.0 {
                    it.stroke_width
                } else {
                    0.0
                };
                let bb = full.transform_rect_bbox(
                    Rect::new(0.0, 0.0, it.w, it.h).inflate(stroke_pad, stroke_pad),
                );
                include(bb);
                if let Some(s) = it.shadow {
                    let reach = s.spread.max(0.0) + clamp_blur(s.blur) * 3.0;
                    let sb = full.transform_rect_bbox(Rect::new(
                        s.dx - reach,
                        s.dy - reach,
                        s.dx + it.w + reach,
                        s.dy + it.h + reach,
                    ));
                    include(sb);
                }
            }
        }
    }
    if !min_x.is_finite() || !min_y.is_finite() || !max_x.is_finite() || !max_y.is_finite() {
        return None;
    }
    let pad = clamp_blur(blur) * scale * 3.0 + 4.0;
    let x0 = (min_x - pad).floor().clamp(0.0, width as f64) as u32;
    let y0 = (min_y - pad).floor().clamp(0.0, height as f64) as u32;
    let x1 = (max_x + pad).ceil().clamp(0.0, width as f64) as u32;
    let y1 = (max_y + pad).ceil().clamp(0.0, height as f64) as u32;
    (x1 > x0 && y1 > y0).then_some([x0, y0, x1, y1])
}

#[derive(Clone, Copy)]
enum ActiveLayer {
    Clip(usize),
    Blend(u8),
}

fn push_active_layers(
    vscene: &mut vello::Scene,
    items: &[Item],
    layers: &[ActiveLayer],
    view: Affine,
) {
    for &layer in layers {
        match layer {
            ActiveLayer::Clip(clip_idx) => {
                let clip_it = &items[clip_idx];
                let t = view * clip_it.transform();
                vscene.push_clip_layer(Fill::NonZero, t, &clip_it.clip_path());
            }
            ActiveLayer::Blend(mode) => {
                vscene.push_layer(
                    Fill::NonZero,
                    scene::vello_mix(mode),
                    1.0,
                    Affine::IDENTITY,
                    &Rect::new(-1e9, -1e9, 1e9, 1e9),
                );
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn render_clip_mask(
    renderer: &mut vello::Renderer,
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    items: &[Item],
    layers: &[ActiveLayer],
    shape_item: Option<&Item>,
    view: Affine,
    mask_view: &wgpu::TextureView,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let mut vscene = vello::Scene::new();
    let mut clip_count = 0usize;
    for &layer in layers {
        if let ActiveLayer::Clip(clip_idx) = layer {
            let clip_it = &items[clip_idx];
            let t = view * clip_it.transform();
            vscene.push_clip_layer(Fill::NonZero, t, &clip_it.clip_path());
            clip_count += 1;
        }
    }
    if let Some(it) = shape_item {
        let t = view * it.transform();
        vscene.fill(Fill::NonZero, t, Color::WHITE, None, &it.path());
    } else {
        vscene.fill(
            Fill::NonZero,
            Affine::IDENTITY,
            Color::WHITE,
            None,
            &Rect::new(0.0, 0.0, width as f64, height as f64),
        );
    }
    for _ in 0..clip_count {
        vscene.pop_layer();
    }
    let params = RenderParams {
        base_color: Color::new([0.0, 0.0, 0.0, 0.0]),
        width,
        height,
        antialiasing_method: AaConfig::Area,
    };
    renderer
        .render_to_texture(device, queue, &vscene, mask_view, &params)
        .map_err(|e| format!("vello clip mask render failed: {e}"))
}

#[allow(clippy::too_many_arguments)]
pub fn render_scene_with_effects(
    effects: &mut GpuEffects,
    renderer: &mut vello::Renderer,
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    parsed: &Scene,
    fonts: &Fonts,
    view: Affine,
    width: u32,
    height: u32,
    background: [f32; 4],
    target_tex: &wgpu::Texture,
    target_view: &wgpu::TextureView,
) -> Result<(), String> {
    effects.ensure_pool(device, width, height);
    let mut backdrop_count = 0usize;
    render_range(
        effects,
        renderer,
        device,
        queue,
        parsed,
        fonts,
        view,
        width,
        height,
        0,
        parsed.items.len(),
        &[],
        background,
        TargetRef::External {
            tex: target_tex,
            view: target_view,
        },
        0,
        &mut backdrop_count,
    )
}

#[derive(Clone, Copy)]
enum TargetRef<'a> {
    External {
        tex: &'a wgpu::Texture,
        view: &'a wgpu::TextureView,
    },
    Layer(usize),
}

#[allow(clippy::too_many_arguments)]
fn render_range(
    effects: &mut GpuEffects,
    renderer: &mut vello::Renderer,
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    parsed: &Scene,
    fonts: &Fonts,
    view: Affine,
    width: u32,
    height: u32,
    start: usize,
    end: usize,
    initial_layers: &[ActiveLayer],
    background: [f32; 4],
    target: TargetRef<'_>,
    depth: usize,
    backdrop_count: &mut usize,
) -> Result<(), String> {
    let mut initialized = false;
    let mut active_layers: Vec<ActiveLayer> = initial_layers.to_vec();
    let mut batch = vello::Scene::new();
    let mut batch_has_items = false;
    let mut batch_open_layers = 0usize;

    let start_batch = |batch: &mut vello::Scene,
                       batch_open_layers: &mut usize,
                       active_layers: &[ActiveLayer]| {
        batch.reset();
        push_active_layers(batch, &parsed.items, active_layers, view);
        *batch_open_layers = active_layers.len();
    };

    let flush_batch = |effects: &GpuEffects,
                       renderer: &mut vello::Renderer,
                       batch: &mut vello::Scene,
                       batch_has_items: &mut bool,
                       batch_open_clips: &mut usize,
                       initialized: &mut bool,
                       force_init: bool|
     -> Result<(), String> {
        if !*batch_has_items && (*initialized || !force_init) {
            for _ in 0..*batch_open_clips {
                batch.pop_layer();
            }
            *batch_open_clips = 0;
            batch.reset();
            return Ok(());
        }
        for _ in 0..*batch_open_clips {
            batch.pop_layer();
        }
        *batch_open_clips = 0;

        let pool = effects.pool.as_ref().unwrap();
        let (dst_tex, dst_view) = match target {
            TargetRef::External { tex, view } => (tex, view),
            TargetRef::Layer(i) => (&pool.layers[i].tex, &pool.layers[i].view),
        };

        if !*initialized {
            let params = RenderParams {
                base_color: Color::new(background),
                width,
                height,
                antialiasing_method: AaConfig::Area,
            };
            renderer
                .render_to_texture(device, queue, batch, dst_view, &params)
                .map_err(|e| format!("vello render_to_texture failed: {e}"))?;
            *initialized = true;
        } else {
            let params = RenderParams {
                base_color: Color::new([0.0, 0.0, 0.0, 0.0]),
                width,
                height,
                antialiasing_method: AaConfig::Area,
            };
            renderer
                .render_to_texture(device, queue, batch, &pool.seg.view, &params)
                .map_err(|e| format!("vello segment render failed: {e}"))?;
            effects.dispatch_composite(
                device,
                queue,
                &pool.seg.view,
                dst_tex,
                dst_view,
                &pool.mask.view,
                &pool.scratch,
                [0, 0, width, height],
                false,
                1.0,
                width,
                height,
            );
        }
        *batch_has_items = false;
        batch.reset();
        Ok(())
    };

    start_batch(&mut batch, &mut batch_open_layers, &active_layers);

    let mut index = start;
    while index < end {
        let it = &parsed.items[index];
        match it.kind {
            Kind::Filter => {
                flush_batch(
                    effects,
                    renderer,
                    &mut batch,
                    &mut batch_has_items,
                    &mut batch_open_layers,
                    &mut initialized,
                    true,
                )?;
                let close = scene::matching_pop(&parsed.items[..end], index);
                if depth < MAX_FILTER_DEPTH && index + 1 < close {
                    let blur = clamp_blur(it.blur);
                    let scale = view.as_coeffs()[0].hypot(view.as_coeffs()[1]);
                    if let Some(bounds) =
                        filter_device_bounds(parsed, index + 1, close, view, blur, width, height)
                    {
                        effects
                            .pool
                            .as_mut()
                            .unwrap()
                            .ensure_layers(device, depth + 1);
                        render_range(
                            effects,
                            renderer,
                            device,
                            queue,
                            parsed,
                            fonts,
                            view,
                            width,
                            height,
                            index + 1,
                            close,
                            &[],
                            [0.0, 0.0, 0.0, 0.0],
                            TargetRef::Layer(depth),
                            depth + 1,
                            backdrop_count,
                        )?;

                        let sigma = (blur * scale).min(MAX_BLUR) as f32;
                        if sigma > 1e-4 {
                            let pool = effects.pool.as_ref().unwrap();
                            let layer = &pool.layers[depth];
                            effects.dispatch_blur(
                                device,
                                queue,
                                &layer.view,
                                &pool.blur_tmp,
                                &layer.view,
                                bounds,
                                [0, 0, width, height],
                                sigma,
                                0,
                                height,
                            );
                        }
                        if let Some(cf) = it.color_filter {
                            let pool = effects.pool.as_ref().unwrap();
                            let layer = &pool.layers[depth];
                            effects.dispatch_color_filter(
                                device,
                                queue,
                                layer,
                                &pool.scratch,
                                bounds,
                                cf,
                                width,
                                height,
                            );
                        }

                        let use_mask = active_layers
                            .iter()
                            .any(|l| matches!(l, ActiveLayer::Clip(_)));
                        if use_mask {
                            let pool = effects.pool.as_ref().unwrap();
                            render_clip_mask(
                                renderer,
                                device,
                                queue,
                                &parsed.items,
                                &active_layers,
                                None,
                                view,
                                &pool.mask.view,
                                width,
                                height,
                            )?;
                        }
                        let pool = effects.pool.as_ref().unwrap();
                        let (dst_tex, dst_view) = match target {
                            TargetRef::External { tex, view } => (tex, view),
                            TargetRef::Layer(i) => (&pool.layers[i].tex, &pool.layers[i].view),
                        };
                        effects.dispatch_composite(
                            device,
                            queue,
                            &pool.layers[depth].view,
                            dst_tex,
                            dst_view,
                            &pool.mask.view,
                            &pool.scratch,
                            bounds,
                            use_mask,
                            1.0,
                            width,
                            height,
                        );
                    }
                }
                index = (close + 1).min(end);
                start_batch(&mut batch, &mut batch_open_layers, &active_layers);
                continue;
            }
            Kind::Backdrop => {
                flush_batch(
                    effects,
                    renderer,
                    &mut batch,
                    &mut batch_has_items,
                    &mut batch_open_layers,
                    &mut initialized,
                    true,
                )?;
                let blur = clamp_blur(it.blur);
                let scale = view.as_coeffs()[0].hypot(view.as_coeffs()[1]);
                if *backdrop_count < MAX_BACKDROPS && blur > 0.0 && scale.is_finite() && scale > 0.0
                {
                    let t = view * it.transform();
                    let bb = t.transform_rect_bbox(it.path().bounding_box());
                    let x0 = bb.x0.floor().clamp(0.0, width as f64) as u32;
                    let y0 = bb.y0.floor().clamp(0.0, height as f64) as u32;
                    let x1 = bb.x1.ceil().clamp(0.0, width as f64) as u32;
                    let y1 = bb.y1.ceil().clamp(0.0, height as f64) as u32;
                    if x1 > x0 && y1 > y0 {
                        *backdrop_count += 1;
                        let bounds = [x0, y0, x1, y1];
                        let sigma = (blur * scale).min(MAX_BLUR) as f32;
                        let pool = effects.pool.as_ref().unwrap();
                        let (dst_tex, dst_view) = match target {
                            TargetRef::External { tex, view } => (tex, view),
                            TargetRef::Layer(i) => (&pool.layers[i].tex, &pool.layers[i].view),
                        };
                        effects.dispatch_blur(
                            device,
                            queue,
                            dst_view,
                            &pool.blur_tmp,
                            &pool.seg.view,
                            bounds,
                            bounds,
                            sigma,
                            1,
                            height,
                        );
                        render_clip_mask(
                            renderer,
                            device,
                            queue,
                            &parsed.items,
                            &active_layers,
                            Some(it),
                            view,
                            &pool.mask.view,
                            width,
                            height,
                        )?;
                        effects.dispatch_composite(
                            device,
                            queue,
                            &pool.seg.view,
                            dst_tex,
                            dst_view,
                            &pool.mask.view,
                            &pool.scratch,
                            bounds,
                            true,
                            it.opacity,
                            width,
                            height,
                        );
                    }
                }
                index += 1;
                start_batch(&mut batch, &mut batch_open_layers, &active_layers);
                continue;
            }
            Kind::PushClip => {
                scene::encode_gpu_item(&mut batch, parsed, fonts, it, view, true);
                batch_open_layers += 1;
                active_layers.push(ActiveLayer::Clip(index));
                batch_has_items = true;
            }
            Kind::Blend => {
                scene::encode_gpu_item(&mut batch, parsed, fonts, it, view, true);
                batch_open_layers += 1;
                active_layers.push(ActiveLayer::Blend(it.blend_mode));
                batch_has_items = true;
            }
            Kind::PopClip => {
                if batch_open_layers > 0 {
                    batch_open_layers -= 1;
                    batch.pop_layer();
                }
                if active_layers.len() > initial_layers.len() {
                    active_layers.pop();
                }
            }
            _ => {
                scene::encode_gpu_item(&mut batch, parsed, fonts, it, view, true);
                batch_has_items = true;
            }
        }
        index += 1;
    }

    flush_batch(
        effects,
        renderer,
        &mut batch,
        &mut batch_has_items,
        &mut batch_open_layers,
        &mut initialized,
        true,
    )
}
