use crate::scene::{ColorFilter, Item, Kind, Scene};
use crate::text::Fonts;
use vello_cpu::{
    Pixmap, RenderContext, ResetOptions, Resources,
    color::{AlphaColor, Srgb},
    kurbo::{Affine as CAffine, Shape, Stroke},
};

pub struct CpuRenderer {
    ctx: RenderContext,
    resources: Resources,
    pixmap: Pixmap,
}

fn affine(a: vello::kurbo::Affine) -> CAffine {
    CAffine::new(a.as_coeffs())
}

fn path(p: &vello::kurbo::BezPath) -> vello_cpu::kurbo::BezPath {
    use vello::kurbo::PathEl as Src;
    use vello_cpu::kurbo::{PathEl as Dst, Point};
    let pt = |q: vello::kurbo::Point| Point::new(q.x, q.y);
    p.elements()
        .iter()
        .map(|el| match *el {
            Src::MoveTo(a) => Dst::MoveTo(pt(a)),
            Src::LineTo(a) => Dst::LineTo(pt(a)),
            Src::QuadTo(a, b) => Dst::QuadTo(pt(a), pt(b)),
            Src::CurveTo(a, b, c) => Dst::CurveTo(pt(a), pt(b), pt(c)),
            Src::ClosePath => Dst::ClosePath,
        })
        .collect()
}

impl CpuRenderer {
    pub fn new(width: u16, height: u16) -> Self {
        Self {
            ctx: RenderContext::new(width, height),
            resources: Resources::new(),
            pixmap: Pixmap::new(width, height),
        }
    }

    pub fn resize(&mut self, width: u16, height: u16) {
        self.ctx.reset_with(ResetOptions {
            size: Some((width, height)),
            ..Default::default()
        });
        self.pixmap = Pixmap::new(width, height);
    }

    pub fn render(
        &mut self,
        scene: &Scene,
        fonts: &Fonts,
        view: vello::kurbo::Affine,
        background: [f32; 4],
    ) -> &[u8] {
        self.ctx.reset();
        let mut painter = Painter {
            ctx: &mut self.ctx,
            resources: &mut self.resources,
            scene,
            fonts,
            view,
            background,
            in_backdrop: false,
            backdrop_count: 0,
            filter_depth: 0,
        };
        painter.draw(scene.items.len());
        self.ctx.flush();
        self.ctx.render(&mut self.pixmap, &mut self.resources);
        if background[3] < 1.0 {
            vello_common::pixmap::unpremultiply_rgba8(self.pixmap.data_as_u8_slice_mut());
        }
        self.pixmap.data_as_u8_slice()
    }
}

const MAX_BLUR: f64 = 256.0;
const MAX_BACKDROPS: usize = 64;
const MAX_FILTER_DEPTH: usize = 8;

struct Painter<'a> {
    ctx: &'a mut RenderContext,
    resources: &'a mut Resources,
    scene: &'a Scene,
    fonts: &'a Fonts,
    view: vello::kurbo::Affine,
    background: [f32; 4],
    in_backdrop: bool,
    backdrop_count: usize,
    filter_depth: usize,
}

fn clamp_blur(std_dev: f64) -> f64 {
    if std_dev.is_finite() {
        std_dev.clamp(0.0, MAX_BLUR)
    } else {
        0.0
    }
}

fn blur_filter(std_dev: f64) -> vello_common::filter_effects::Filter {
    vello_common::filter_effects::Filter::from_function(
        vello_common::filter_effects::FilterFunction::Blur {
            radius: clamp_blur(std_dev) as f32,
        },
    )
}

#[inline]
fn apply_matrix_rgb(m: &[f32; 9], r: f32, g: f32, b: f32) -> (f32, f32, f32) {
    (
        (m[0] * r + m[1] * g + m[2] * b).clamp(0.0, 1.0),
        (m[3] * r + m[4] * g + m[5] * b).clamp(0.0, 1.0),
        (m[6] * r + m[7] * g + m[8] * b).clamp(0.0, 1.0),
    )
}

fn saturate_matrix(s: f32) -> [f32; 9] {
    [
        0.213 + 0.787 * s,
        0.715 - 0.715 * s,
        0.072 - 0.072 * s,
        0.213 - 0.213 * s,
        0.715 + 0.285 * s,
        0.072 - 0.072 * s,
        0.213 - 0.213 * s,
        0.715 - 0.715 * s,
        0.072 + 0.928 * s,
    ]
}

fn sepia_matrix(a: f32) -> [f32; 9] {
    let k = 1.0 - a;
    [
        0.393 + 0.607 * k,
        0.769 - 0.769 * k,
        0.189 - 0.189 * k,
        0.349 - 0.349 * k,
        0.686 + 0.314 * k,
        0.168 - 0.168 * k,
        0.272 - 0.272 * k,
        0.534 - 0.534 * k,
        0.131 + 0.869 * k,
    ]
}

fn hue_rotate_matrix(deg: f32) -> [f32; 9] {
    let rad = deg.to_radians();
    let (s, c) = rad.sin_cos();
    [
        0.213 + c * 0.787 - s * 0.213,
        0.715 - c * 0.715 - s * 0.715,
        0.072 - c * 0.072 + s * 0.928,
        0.213 - c * 0.213 + s * 0.143,
        0.715 + c * 0.285 + s * 0.140,
        0.072 - c * 0.072 - s * 0.283,
        0.213 - c * 0.213 - s * 0.787,
        0.715 - c * 0.715 + s * 0.715,
        0.072 + c * 0.928 + s * 0.072,
    ]
}

/// Applies W3C CSS Filter Effects Level 1 color functions in the canonical CSS order
/// (`saturate`, `grayscale`, `brightness`, `sepia`, `invert`, `hue-rotate`) on premultiplied sRGB RGBA8 pixels.
fn apply_color_filter(pixmap: &mut Pixmap, cf: ColorFilter) {
    let sat = ((cf.saturate - 1.0).abs() > 1e-6).then(|| saturate_matrix(cf.saturate));
    let gray = (cf.grayscale > 1e-6).then(|| saturate_matrix(1.0 - cf.grayscale));
    let bright = ((cf.brightness - 1.0).abs() > 1e-6).then_some(cf.brightness);
    let sep = (cf.sepia > 1e-6).then(|| sepia_matrix(cf.sepia));
    let inv = (cf.invert > 1e-6).then_some(cf.invert);
    let hue = (cf.hue_rotate.abs() > 1e-6).then(|| hue_rotate_matrix(cf.hue_rotate));
    if sat.is_none()
        && gray.is_none()
        && bright.is_none()
        && sep.is_none()
        && inv.is_none()
        && hue.is_none()
    {
        return;
    }
    for px in pixmap.data_as_u8_slice_mut().as_chunks_mut::<4>().0 {
        let pa = px[3];
        if pa == 0 {
            continue;
        }
        let a = pa as f32 / 255.0;
        let inv_a = 1.0 / a;
        let mut r = ((px[0] as f32 / 255.0) * inv_a).clamp(0.0, 1.0);
        let mut g = ((px[1] as f32 / 255.0) * inv_a).clamp(0.0, 1.0);
        let mut b = ((px[2] as f32 / 255.0) * inv_a).clamp(0.0, 1.0);
        if let Some(m) = sat {
            (r, g, b) = apply_matrix_rgb(&m, r, g, b);
        }
        if let Some(m) = gray {
            (r, g, b) = apply_matrix_rgb(&m, r, g, b);
        }
        if let Some(k) = bright {
            r = (r * k).clamp(0.0, 1.0);
            g = (g * k).clamp(0.0, 1.0);
            b = (b * k).clamp(0.0, 1.0);
        }
        if let Some(m) = sep {
            (r, g, b) = apply_matrix_rgb(&m, r, g, b);
        }
        if let Some(k) = inv {
            let slope = 1.0 - 2.0 * k;
            r = (k + slope * r).clamp(0.0, 1.0);
            g = (k + slope * g).clamp(0.0, 1.0);
            b = (k + slope * b).clamp(0.0, 1.0);
        }
        if let Some(m) = hue {
            (r, g, b) = apply_matrix_rgb(&m, r, g, b);
        }
        let scale = a * 255.0;
        px[0] = (r * scale + 0.5).clamp(0.0, 255.0) as u8;
        px[1] = (g * scale + 0.5).clamp(0.0, 255.0) as u8;
        px[2] = (b * scale + 0.5).clamp(0.0, 255.0) as u8;
    }
}

fn cpu_blend_mode(code: u8) -> vello_cpu::peniko::BlendMode {
    use vello_cpu::peniko::{BlendMode, Compose, Mix};
    let mix = match code {
        1 => Mix::Multiply,
        2 => Mix::Screen,
        3 => Mix::Overlay,
        4 => Mix::Darken,
        5 => Mix::Lighten,
        6 => Mix::ColorDodge,
        7 => Mix::ColorBurn,
        8 => Mix::HardLight,
        9 => Mix::SoftLight,
        10 => Mix::Difference,
        11 => Mix::Exclusion,
        12 => Mix::Hue,
        13 => Mix::Saturation,
        14 => Mix::Color,
        15 => Mix::Luminosity,
        _ => Mix::Normal,
    };
    BlendMode::new(mix, Compose::SrcOver)
}

fn matching_pop(items: &[Item], start: usize) -> usize {
    let mut depth = 1usize;
    let mut i = start + 1;
    while i < items.len() {
        match items[i].kind {
            Kind::PushClip | Kind::Filter | Kind::Blend => depth += 1,
            Kind::PopClip => {
                depth -= 1;
                if depth == 0 {
                    return i;
                }
            }
            _ => {}
        }
        i += 1;
    }
    items.len()
}

impl Painter<'_> {
    fn draw(&mut self, upto: usize) -> usize {
        self.draw_range(0, upto, true)
    }

    fn draw_range(&mut self, start: usize, end: usize, paint_bg: bool) -> usize {
        let scene = self.scene;
        let view = self.view;
        let (w, h) = (self.ctx.width(), self.ctx.height());
        self.ctx.reset_transform();
        if paint_bg && self.background[3] > 0.0 {
            self.ctx.set_paint(AlphaColor::<Srgb>::new(self.background));
            self.ctx
                .fill_rect(&vello_cpu::kurbo::Rect::new(0.0, 0.0, w as f64, h as f64));
        }
        let mut depth = 0usize;
        let mut index = start;
        while index < end {
            let it = &scene.items[index];
            let t = affine(view * it.transform());
            self.ctx.set_transform(t);
            match it.kind {
                Kind::Path => {
                    let Some(p) = scene.paths.get(it.path_index) else {
                        index += 1;
                        continue;
                    };
                    let bp = path(&p.path);
                    let fill_rule = if p.even_odd {
                        vello_cpu::peniko::Fill::EvenOdd
                    } else {
                        vello_cpu::peniko::Fill::NonZero
                    };
                    if let Some((g, bt)) = scene.fill_gradient(it) {
                        self.ctx.set_fill_rule(fill_rule);
                        self.ctx.set_paint(g);
                        self.ctx.set_paint_transform(affine(bt));
                        self.ctx.fill_path(&bp);
                        self.ctx.reset_paint_transform();
                        self.ctx.set_fill_rule(vello_cpu::peniko::Fill::NonZero);
                    } else if it.fill[3] > 0.0 {
                        self.ctx.set_fill_rule(fill_rule);
                        self.ctx.set_paint(AlphaColor::<Srgb>::new(it.fill));
                        self.ctx.fill_path(&bp);
                        self.ctx.set_fill_rule(vello_cpu::peniko::Fill::NonZero);
                    }
                    if it.stroke_width > 0.0 && it.stroke[3] > 0.0 {
                        let cap = match p.cap {
                            vello::kurbo::Cap::Butt => vello_cpu::kurbo::Cap::Butt,
                            vello::kurbo::Cap::Square => vello_cpu::kurbo::Cap::Square,
                            _ => vello_cpu::kurbo::Cap::Round,
                        };
                        let join = match p.join {
                            vello::kurbo::Join::Miter => vello_cpu::kurbo::Join::Miter,
                            vello::kurbo::Join::Bevel => vello_cpu::kurbo::Join::Bevel,
                            _ => vello_cpu::kurbo::Join::Round,
                        };
                        if let (Some(raw), Some(vbt)) = (&p.raw, p.vb_transform) {
                            self.ctx.set_transform(affine(view * it.transform() * vbt));
                            self.ctx.set_stroke(
                                Stroke::new(it.stroke_width).with_caps(cap).with_join(join),
                            );
                            self.ctx.set_paint(AlphaColor::<Srgb>::new(it.stroke));
                            if it.dash[0] > 0.0 {
                                let line = path(&it.dashed(raw.clone(), 1.0));
                                self.ctx.stroke_path(&line);
                            } else {
                                let raw_bp = path(raw);
                                self.ctx.stroke_path(&raw_bp);
                            }
                            self.ctx.set_transform(t);
                        } else {
                            self.ctx.set_stroke(
                                Stroke::new(it.stroke_width * p.scale)
                                    .with_caps(cap)
                                    .with_join(join),
                            );
                            self.ctx.set_paint(AlphaColor::<Srgb>::new(it.stroke));
                            if it.dash[0] > 0.0 {
                                let line = path(&it.dashed(p.path.clone(), p.scale));
                                self.ctx.stroke_path(&line);
                            } else {
                                self.ctx.stroke_path(&bp);
                            }
                        }
                    }
                }
                Kind::Text => {
                    let (Some(run), true) = (scene.texts.get(it.path_index), it.fill[3] > 0.0)
                    else {
                        index += 1;
                        continue;
                    };
                    if !run.shaped.is_empty() {
                        self.ctx.set_paint(AlphaColor::<Srgb>::new(it.fill));
                        for glyphs in run.font_runs() {
                            let Some(data) = scene.fonts.get(glyphs[0].font) else {
                                continue;
                            };
                            let _ = self
                                .ctx
                                .glyph_run(self.resources, data)
                                .font_size(run.size)
                                .hint(false)
                                .fill_glyphs(glyphs.iter().map(|g| vello_cpu::Glyph {
                                    id: g.id,
                                    x: g.x,
                                    y: crate::text::snap_baseline(t.as_coeffs(), g.baseline) + g.dy,
                                }));
                        }
                        index += 1;
                        continue;
                    }
                    let Some(face) = self.fonts.face(run.weight) else {
                        index += 1;
                        continue;
                    };
                    self.ctx.set_paint(AlphaColor::<Srgb>::new(it.fill));
                    let glyphs = run.glyphs.iter().map(|&(cp, x, y)| vello_cpu::Glyph {
                        id: face.glyph(cp),
                        x,
                        y: crate::text::snap_baseline(t.as_coeffs(), y),
                    });
                    let _ = self
                        .ctx
                        .glyph_run(self.resources, &face.data)
                        .font_size(run.size)
                        .hint(false)
                        .fill_glyphs(glyphs);
                }
                Kind::PopClip => {
                    if depth > 0 {
                        depth -= 1;
                        self.ctx.pop_layer();
                    }
                }
                Kind::Filter => {
                    if let Some(cf) = it.color_filter {
                        let close = matching_pop(&scene.items[..end], index);
                        self.color_filter_layer(index + 1, close, it.blur, cf);
                        index = (close + 1).min(end);
                        continue;
                    }
                    self.ctx.set_transform(affine(view));
                    self.ctx
                        .push_layer(None, None, None, None, Some(blur_filter(it.blur)));
                    depth += 1;
                }
                Kind::Blend => {
                    self.ctx.set_transform(affine(view));
                    self.ctx.push_layer(
                        None,
                        Some(cpu_blend_mode(it.blend_mode)),
                        None,
                        None,
                        None,
                    );
                    depth += 1;
                }
                Kind::Backdrop => self.backdrop(index, it, t),
                Kind::Image => {
                    let Some(pic) = scene.picture(it) else {
                        index += 1;
                        continue;
                    };
                    let Some((pt, dest)) = it.image_placement(pic.width.into(), pic.height.into())
                    else {
                        index += 1;
                        continue;
                    };
                    let clip = if it.clip_shape == 1 {
                        let el = Item {
                            kind: Kind::Ellipse,
                            ..*it
                        };
                        self.ctx.push_clip_layer(&path(&el.path()));
                        true
                    } else if it.clip_shape >= 2 {
                        if let Some(p) = scene.paths.get(it.clip_shape - 2) {
                            let fill_rule = if p.even_odd {
                                vello_cpu::peniko::Fill::EvenOdd
                            } else {
                                vello_cpu::peniko::Fill::NonZero
                            };
                            self.ctx.set_fill_rule(fill_rule);
                            self.ctx.push_clip_layer(&path(&p.path));
                            self.ctx.set_fill_rule(vello_cpu::peniko::Fill::NonZero);
                            true
                        } else {
                            false
                        }
                    } else if it.rounded() {
                        self.ctx.push_clip_layer(&path(&it.path()));
                        true
                    } else {
                        false
                    };
                    self.ctx.set_paint(vello_cpu::Image {
                        image: vello_cpu::ImageSource::Pixmap(pic.pixmap.clone()),
                        sampler: vello_cpu::peniko::ImageSampler::new()
                            .with_extend(if it.fit == 3 {
                                vello_cpu::peniko::Extend::Repeat
                            } else {
                                vello_cpu::peniko::Extend::Pad
                            })
                            .with_quality(if it.pixelated {
                                vello_cpu::peniko::ImageQuality::Low
                            } else {
                                vello_cpu::peniko::ImageQuality::Medium
                            })
                            .with_alpha(it.opacity),
                    });
                    self.ctx.set_paint_transform(affine(pt));
                    self.ctx.fill_rect(&vello_cpu::kurbo::Rect::new(
                        dest.x0, dest.y0, dest.x1, dest.y1,
                    ));
                    self.ctx.reset_paint_transform();
                    if clip {
                        self.ctx.pop_layer();
                    }
                }
                Kind::InnerShadow => {
                    if let Some((shape, r, radius, std_dev, c)) = it.inner_shadow_geometry() {
                        self.ctx.set_paint(AlphaColor::<Srgb>::new(c));
                        self.ctx.fill_blurred_rounded_rect_in(
                            &path(&shape),
                            &vello_cpu::kurbo::Rect::new(r.x0, r.y0, r.x1, r.y1),
                            radius as f32,
                            std_dev as f32,
                            true,
                        );
                    }
                }
                Kind::PushClip => {
                    self.paint(it);
                    self.ctx.push_clip_layer(&path(&it.clip_path()));
                    depth += 1;
                }
                _ => self.paint(it),
            }
            index += 1;
        }
        for _ in 0..depth {
            self.ctx.pop_layer();
        }
        depth
    }

    fn filter_device_bounds(
        &self,
        start: usize,
        end: usize,
        blur: f64,
    ) -> Option<(f64, f64, f64, f64)> {
        let (w, h) = (self.ctx.width() as f64, self.ctx.height() as f64);
        let scale = self.view.as_coeffs()[0].hypot(self.view.as_coeffs()[1]);
        if !scale.is_finite() || scale <= 0.0 {
            return None;
        }
        let mut min_x = f64::INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut max_y = f64::NEG_INFINITY;
        let mut include = |rect: vello::kurbo::Rect| {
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
        for it in &self.scene.items[start..end] {
            let full = self.view * it.transform();
            match it.kind {
                Kind::PopClip | Kind::Filter | Kind::Blend => {}
                Kind::Path => {
                    if let Some(p) = self.scene.paths.get(it.path_index) {
                        let bb = full.transform_rect_bbox(p.path.bounding_box());
                        let pad = it.stroke_width * p.scale * scale;
                        include(bb.inflate(pad, pad));
                    }
                }
                Kind::Text => {
                    let pad = self
                        .scene
                        .texts
                        .get(it.path_index)
                        .map_or(0.0, |r| r.size as f64 * 0.5);
                    let bb = full.transform_rect_bbox(
                        vello::kurbo::Rect::new(0.0, 0.0, it.w, it.h).inflate(pad, pad),
                    );
                    include(bb);
                }
                _ => {
                    let stroke_pad = if it.stroke_width > 0.0 {
                        it.stroke_width
                    } else {
                        0.0
                    };
                    let bb = full.transform_rect_bbox(
                        vello::kurbo::Rect::new(0.0, 0.0, it.w, it.h)
                            .inflate(stroke_pad, stroke_pad),
                    );
                    include(bb);
                    if let Some(s) = it.shadow {
                        let reach = s.spread.max(0.0) + clamp_blur(s.blur) * 3.0;
                        let sb = full.transform_rect_bbox(vello::kurbo::Rect::new(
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
        let pad = clamp_blur(blur) * scale * 3.0 + 2.0;
        let x0 = (min_x - pad).floor().max(0.0);
        let y0 = (min_y - pad).floor().max(0.0);
        let x1 = (max_x + pad).ceil().min(w);
        let y1 = (max_y + pad).ceil().min(h);
        (x1 > x0 && y1 > y0).then_some((x0, y0, x1, y1))
    }

    fn color_filter_layer(&mut self, start: usize, end: usize, raw_blur: f64, cf: ColorFilter) {
        if self.filter_depth >= MAX_FILTER_DEPTH || start >= end {
            return;
        }
        let blur = clamp_blur(raw_blur);
        let Some((x0, y0, x1, y1)) = self.filter_device_bounds(start, end, blur) else {
            return;
        };
        let (cw, ch) = ((x1 - x0) as u16, (y1 - y0) as u16);
        if cw == 0 || ch == 0 {
            return;
        }
        let sub_view = vello::kurbo::Affine::translate((-x0, -y0)) * self.view;
        let mut ctx = RenderContext::new(cw, ch);
        if blur > 0.0 {
            ctx.set_transform(affine(sub_view));
            ctx.push_layer(None, None, None, None, Some(blur_filter(blur)));
        }
        let mut sub = Painter {
            ctx: &mut ctx,
            resources: self.resources,
            scene: self.scene,
            fonts: self.fonts,
            view: sub_view,
            background: [0.0; 4],
            in_backdrop: self.in_backdrop,
            backdrop_count: self.backdrop_count,
            filter_depth: self.filter_depth + 1,
        };
        sub.draw_range(start, end, false);
        self.backdrop_count = sub.backdrop_count;
        if blur > 0.0 {
            ctx.pop_layer();
        }
        let mut layer = Pixmap::new(cw, ch);
        ctx.flush();
        ctx.render(&mut layer, self.resources);
        apply_color_filter(&mut layer, cf);
        self.ctx.reset_transform();
        self.ctx.set_paint(vello_cpu::Image {
            image: vello_cpu::ImageSource::Pixmap(std::sync::Arc::new(layer)),
            sampler: vello_cpu::peniko::ImageSampler::new()
                .with_extend(vello_cpu::peniko::Extend::Pad)
                .with_quality(vello_cpu::peniko::ImageQuality::Low)
                .with_alpha(1.0),
        });
        self.ctx.set_paint_transform(CAffine::translate((x0, y0)));
        self.ctx
            .fill_rect(&vello_cpu::kurbo::Rect::new(x0, y0, x1, y1));
        self.ctx.reset_paint_transform();
    }

    fn backdrop(&mut self, index: usize, it: &Item, t: CAffine) {
        if self.in_backdrop || self.backdrop_count >= MAX_BACKDROPS {
            return;
        }
        let blur = clamp_blur(it.blur);
        if blur <= 0.0 {
            return;
        }
        let (w, h) = (self.ctx.width(), self.ctx.height());
        let shape = path(&it.path());
        let device = (t * shape.clone()).bounding_box();
        let x0 = device.x0.floor().max(0.0);
        let y0 = device.y0.floor().max(0.0);
        let x1 = device.x1.ceil().min(w as f64);
        let y1 = device.y1.ceil().min(h as f64);
        if !x0.is_finite() || !y0.is_finite() || !x1.is_finite() || !y1.is_finite() {
            return;
        }
        if x1 <= x0 || y1 <= y0 {
            return;
        }
        let (cw, ch) = ((x1 - x0) as u16, (y1 - y0) as u16);
        if cw == 0 || ch == 0 {
            return;
        }
        let scale = self.view.as_coeffs()[0].hypot(self.view.as_coeffs()[1]);
        if !scale.is_finite() {
            return;
        }
        self.backdrop_count += 1;
        let mut ctx = RenderContext::new(cw, ch);
        let mut behind = Painter {
            ctx: &mut ctx,
            resources: self.resources,
            scene: self.scene,
            fonts: self.fonts,
            view: vello::kurbo::Affine::translate((-x0, -y0)) * self.view,
            background: self.background,
            in_backdrop: true,
            backdrop_count: 0,
            filter_depth: self.filter_depth,
        };
        behind.draw(index);
        let mut crop = Pixmap::new(cw, ch);
        ctx.flush();
        ctx.render(&mut crop, self.resources);
        let reach = blur * scale * 3.0;
        self.ctx.set_transform(t);
        self.ctx.push_clip_layer(&shape);
        self.ctx.set_transform(affine(self.view));
        self.ctx
            .push_layer(None, None, None, None, Some(blur_filter(blur)));
        self.ctx.reset_transform();
        self.ctx.set_paint(vello_cpu::Image {
            image: vello_cpu::ImageSource::Pixmap(std::sync::Arc::new(crop)),
            sampler: vello_cpu::peniko::ImageSampler::new()
                .with_extend(vello_cpu::peniko::Extend::Reflect)
                .with_quality(vello_cpu::peniko::ImageQuality::Low)
                .with_alpha(it.opacity),
        });
        self.ctx.set_paint_transform(CAffine::translate((x0, y0)));
        self.ctx.fill_rect(&vello_cpu::kurbo::Rect::new(
            x0 - reach,
            y0 - reach,
            x1 + reach,
            y1 + reach,
        ));
        self.ctx.reset_paint_transform();
        self.ctx.pop_layer();
        self.ctx.pop_layer();
    }

    fn paint(&mut self, it: &Item) {
        let scene = self.scene;
        if let Some((r, radius, std_dev, c)) = it.shadow_geometry() {
            self.ctx.set_paint(AlphaColor::<Srgb>::new(c));
            let r = vello_cpu::kurbo::Rect::new(r.x0, r.y0, r.x1, r.y1);
            self.ctx
                .fill_blurred_rounded_rect(&r, radius as f32, std_dev as f32);
        }
        if let Some((g, bt)) = scene.fill_gradient(it) {
            self.ctx.set_paint(g);
            self.ctx.set_paint_transform(affine(bt));
            self.ctx.fill_path(&path(&it.fill_path()));
            self.ctx.reset_paint_transform();
        } else if it.fill[3] > 0.0 {
            self.ctx.set_paint(AlphaColor::<Srgb>::new(it.fill));
            self.ctx.fill_path(&path(&it.fill_path()));
        }
        if let Some(p) = it.stroke_path() {
            self.ctx.set_stroke(it.box_stroke());
            self.ctx.set_paint(AlphaColor::<Srgb>::new(it.stroke));
            self.ctx.stroke_path(&path(&p));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::{STRIDE, Scene};

    fn item(kind: f32, x: f32, y: f32, w: f32, h: f32, fill: [f32; 4]) -> [f32; STRIDE] {
        let mut it = [0.0; STRIDE];
        it[..12].copy_from_slice(&[
            kind, x, y, w, h, 0.0, 0.0, 1.0, fill[0], fill[1], fill[2], fill[3],
        ]);
        it[25..28].copy_from_slice(&[-1.0; 3]);
        it
    }

    fn draw(data: &[f32], size: u16) -> Vec<u8> {
        let items = Scene::parse(data, "");
        let mut r = CpuRenderer::new(size, size);
        r.render(
            &items,
            &Fonts::default(),
            vello::kurbo::Affine::IDENTITY,
            [1.0, 1.0, 1.0, 1.0],
        )
        .to_vec()
    }

    fn draw_picture(fit: f32, radius: f32, opacity: f32) -> Vec<u8> {
        draw_picture_sampled(fit, radius, opacity, 0.0)
    }

    fn draw_picture_sampled(fit: f32, radius: f32, opacity: f32, pixelated: f32) -> Vec<u8> {
        let mut it = item(8.0, 0.0, 10.0, 40.0, 20.0, [0.0; 4]);
        it[5] = radius;
        it[7] = opacity;
        it[8] = fit;
        it[9] = pixelated;
        it[25..28].copy_from_slice(&[radius; 3]);
        it[32] = 1.0;
        let mut scene = Scene::parse(&it, "");
        let mut rgba = Vec::new();
        for _y in 0..2 {
            rgba.extend_from_slice(&[255, 0, 0, 255, 0, 0, 255, 255]);
        }
        scene.images = vec![Some(std::sync::Arc::new(
            crate::scene::Picture::from_rgba(2, 2, rgba).unwrap(),
        ))];
        let mut r = CpuRenderer::new(40, 40);
        r.render(
            &scene,
            &Fonts::default(),
            vello::kurbo::Affine::IDENTITY,
            [1.0, 1.0, 1.0, 1.0],
        )
        .to_vec()
    }

    #[test]
    fn blurs_what_lies_behind_a_backdrop_item_inside_its_box() {
        let mut data = item(0.0, 0.0, 0.0, 20.0, 40.0, [1.0, 0.0, 0.0, 1.0]).to_vec();
        let mut frost = item(0.0, 10.0, 0.0, 20.0, 40.0, [0.0; 4]);
        frost[0] = 10.0;
        frost[19] = 3.0;
        data.extend_from_slice(&frost);
        let buf = draw(&data, 40);
        assert_eq!(
            px(&buf, 40, 6, 20),
            [255, 0, 0, 255],
            "outside the box stays sharp"
        );
        let seam = px(&buf, 40, 20, 20);
        assert!(seam[1] > 60 && seam[1] < 200, "the seam is soft: {seam:?}");
        assert!(px(&buf, 40, 28, 20)[1] > 240, "far side stays white");
        assert!(
            px(&buf, 40, 11, 20)[1] < 40,
            "the box edge mirrors what is inside it"
        );
    }

    #[test]
    fn blurs_what_a_filter_layer_holds() {
        let mut data = vec![0.0; STRIDE];
        data[0] = 9.0;
        data[19] = 4.0;
        data.extend_from_slice(&item(0.0, 10.0, 10.0, 20.0, 20.0, [1.0, 0.0, 0.0, 1.0]));
        let mut pop = vec![0.0; STRIDE];
        pop[0] = 3.0;
        data.extend_from_slice(&pop);
        let buf = draw(&data, 40);
        let edge = px(&buf, 40, 10, 20);
        assert!(edge[1] > 60 && edge[1] < 200, "edge is soft: {edge:?}");
        assert!(px(&buf, 40, 20, 20)[1] < 20, "centre stays red");
        assert!(px(&buf, 40, 6, 20)[1] < 255, "blur reaches outside the box");
    }

    #[test]
    fn keeps_hard_pixel_edges_when_pixelated() {
        let smooth = draw_picture_sampled(0.0, 0.0, 1.0, 0.0);
        let seam = px(&smooth, 40, 19, 20);
        assert!(
            seam[0] < 255 && seam[2] > 0,
            "smooth blends the seam: {seam:?}"
        );
        let crisp = draw_picture_sampled(0.0, 0.0, 1.0, 1.0);
        assert_eq!(px(&crisp, 40, 19, 20), [255, 0, 0, 255]);
        assert_eq!(px(&crisp, 40, 20, 20), [0, 0, 255, 255]);
    }

    #[test]
    fn paints_upscaled_sprite_with_nearest_sampling_and_transparent_pixels() {
        // 4x4 sprite (checkerboard of red, blue, and transparent cells) upscaled to 32x32 (8x) and 14x14 (3.5x)
        let mut rgba = vec![0u8; 4 * 4 * 4];
        let set = |buf: &mut [u8], x: usize, y: usize, c: [u8; 4]| {
            let o = (y * 4 + x) * 4;
            buf[o..o + 4].copy_from_slice(&c);
        };
        set(&mut rgba, 0, 0, [255, 0, 0, 255]);
        set(&mut rgba, 1, 0, [0, 0, 255, 255]);
        set(&mut rgba, 2, 0, [0, 0, 0, 0]);
        set(&mut rgba, 3, 0, [0, 200, 0, 255]);

        let pic = std::sync::Arc::new(crate::scene::Picture::from_rgba(4, 4, rgba).unwrap());
        for (size, w) in [(32u16, 32.0f32), (14u16, 14.0f32)] {
            let mut it = item(8.0, 0.0, 0.0, w, w, [0.0; 4]);
            it[8] = 2.0; // FIT.fill (sprites always use fill)
            it[9] = 1.0; // pixelated / nearest-neighbor
            it[32] = 1.0;
            let mut scene = Scene::parse(&it, "");
            scene.images = vec![Some(pic.clone())];
            let mut r = CpuRenderer::new(size, size);
            let buf = r.render(
                &scene,
                &Fonts::default(),
                vello::kurbo::Affine::IDENTITY,
                [1.0, 1.0, 1.0, 1.0],
            );
            // Every pixel in the top row must be pure red, pure blue, pure white (transparent over bg), or pure green — never blended.
            let allowed: [[u8; 4]; 4] = [
                [255, 0, 0, 255],
                [0, 0, 255, 255],
                [255, 255, 255, 255],
                [0, 200, 0, 255],
            ];
            for x in 0..size as usize {
                let p = px(buf, size as usize, x, 1);
                assert!(
                    allowed.contains(&p),
                    "size={size} x={x}: expected crisp nearest-neighbor pixel, got {p:?}"
                );
            }
        }
    }

    #[test]
    fn covers_the_box_with_an_image() {
        let buf = draw_picture(0.0, 0.0, 1.0);
        assert_eq!(px(&buf, 40, 1, 11), [255, 0, 0, 255]);
        assert_eq!(px(&buf, 40, 38, 28), [0, 0, 255, 255]);
        assert_eq!(px(&buf, 40, 20, 5), [255, 255, 255, 255]);
    }

    #[test]
    fn contains_an_image_and_leaves_the_sides_empty() {
        let buf = draw_picture(1.0, 0.0, 1.0);
        assert_eq!(px(&buf, 40, 5, 20), [255, 255, 255, 255]);
        assert_eq!(px(&buf, 40, 12, 20), [255, 0, 0, 255]);
        assert_eq!(px(&buf, 40, 28, 20), [0, 0, 255, 255]);
        assert_eq!(px(&buf, 40, 35, 20), [255, 255, 255, 255]);
    }

    #[test]
    fn stretches_an_image_with_fill() {
        let buf = draw_picture(2.0, 0.0, 1.0);
        assert_eq!(px(&buf, 40, 2, 20), [255, 0, 0, 255]);
        assert_eq!(px(&buf, 40, 37, 20), [0, 0, 255, 255]);
    }

    #[test]
    fn clips_an_image_to_its_corners_and_fades_it() {
        let buf = draw_picture(0.0, 10.0, 1.0);
        assert_eq!(px(&buf, 40, 0, 10), [255, 255, 255, 255]);
        assert_eq!(px(&buf, 40, 4, 20), [255, 0, 0, 255]);
        let faded = draw_picture(0.0, 0.0, 0.5);
        let p = px(&faded, 40, 2, 20);
        assert!((p[1] as i32 - 128).abs() <= 2, "{p:?}");
    }

    #[test]
    fn rounds_each_corner_on_its_own() {
        let mut it = item(0.0, 0.0, 0.0, 40.0, 40.0, [1.0, 0.0, 0.0, 1.0]);
        it[5] = 20.0;
        it[25..28].copy_from_slice(&[0.0, 20.0, 0.0]);
        let buf = draw(&it, 40);
        assert_eq!(
            px(&buf, 40, 1, 1),
            [255, 255, 255, 255],
            "top left is round"
        );
        assert_eq!(px(&buf, 40, 38, 1), [255, 0, 0, 255], "top right is square");
        assert_eq!(
            px(&buf, 40, 38, 38),
            [255, 255, 255, 255],
            "bottom right is round"
        );
        assert_eq!(
            px(&buf, 40, 1, 38),
            [255, 0, 0, 255],
            "bottom left is square"
        );
    }

    #[test]
    fn strokes_outside_and_centre() {
        let stroked = |pos: f32| {
            let mut it = item(0.0, 10.0, 10.0, 20.0, 20.0, [0.0; 4]);
            it[12..17].copy_from_slice(&[4.0, 0.0, 0.0, 1.0, 1.0]);
            it[28] = pos;
            draw(&it, 40)
        };
        let inside = stroked(0.0);
        assert_eq!(px(&inside, 40, 11, 20), [0, 0, 255, 255]);
        assert_eq!(px(&inside, 40, 8, 20), [255, 255, 255, 255]);
        let outside = stroked(2.0);
        assert_eq!(px(&outside, 40, 7, 20), [0, 0, 255, 255]);
        assert_eq!(px(&outside, 40, 11, 20), [255, 255, 255, 255]);
        let centre = stroked(1.0);
        assert_eq!(px(&centre, 40, 8, 20), [0, 0, 255, 255]);
        assert_eq!(px(&centre, 40, 11, 20), [0, 0, 255, 255]);
        assert_eq!(px(&centre, 40, 13, 20), [255, 255, 255, 255]);
    }

    #[test]
    fn dashes_a_box_stroke() {
        let mut it = item(0.0, 0.0, 0.0, 60.0, 20.0, [0.0; 4]);
        it[12..17].copy_from_slice(&[2.0, 0.0, 0.0, 0.0, 1.0]);
        it[29..31].copy_from_slice(&[6.0, 5.0]);
        let buf = draw(&it, 60);
        let top: Vec<bool> = (0..60).map(|x| px(&buf, 60, x, 0)[0] < 128).collect();
        let ink = top.iter().filter(|&&b| b).count();
        assert!(
            ink > 20 && ink < 45,
            "dashed top edge has gaps: {ink} of 60 inked"
        );
    }

    #[test]
    fn dashes_each_side_of_a_sharp_box_like_chromium() {
        let mut it = item(0.0, 0.0, 0.0, 40.0, 30.0, [0.0; 4]);
        it[12..17].copy_from_slice(&[2.0, 0.0, 0.0, 0.0, 1.0]);
        it[29..31].copy_from_slice(&[6.0, 4.0]);
        let buf = draw(&it, 40);
        let ink = |x: usize, y: usize| px(&buf, 40, x, y)[0] < 128;
        let top: Vec<bool> = (0..40).map(|x| ink(x, 0)).collect();
        assert!(
            top[0] && top[5] && !top[7] && top[39] && top[34],
            "top side starts and ends with a dash: {top:?}"
        );
        assert!(ink(3, 1) && !ink(3, 2), "the dash sits inside the box");
        assert!(
            ink(0, 29) && ink(39, 29) && ink(39, 0),
            "every corner is inked"
        );
        let left: Vec<bool> = (0..30).map(|y| ink(0, y)).collect();
        assert!(
            left[0] && left[29] && left.iter().any(|b| !b),
            "left side is dashed too: {left:?}"
        );
    }

    #[test]
    fn draws_dotted_borders_square_up_to_3px_and_round_from_4px() {
        let mut sq = item(0.0, 0.0, 0.0, 62.0, 30.0, [0.0; 4]);
        sq[12..17].copy_from_slice(&[3.0, 0.0, 0.0, 0.0, 1.0]);
        sq[29..32].copy_from_slice(&[3.0, 3.0, 1.0]);
        let buf = draw(&sq, 62);
        let ink = |x: usize, y: usize| px(&buf, 62, x, y)[0] < 128;
        assert!(
            ink(0, 0) && ink(2, 0) && ink(0, 2) && ink(2, 2),
            "3px dotted corner is a solid square"
        );
        assert!(
            !ink(3, 1) && ink(5, 1),
            "62px 3px-dotted starts interior dots at 5px"
        );

        let mut rd = item(0.0, 0.0, 0.0, 60.0, 30.0, [0.0; 4]);
        rd[12..17].copy_from_slice(&[4.0, 0.0, 0.0, 0.0, 1.0]);
        rd[29..32].copy_from_slice(&[4.0, 4.0, 1.0]);
        let buf = draw(&rd, 60);
        let ink_r = |x: usize, y: usize| px(&buf, 60, x, y)[0] < 128;
        assert!(
            ink_r(2, 2) && !ink_r(0, 0),
            "4px dotted corner is round (outer corner pixel uninked)"
        );
        let top: Vec<bool> = (0..60).map(|x| ink_r(x, 2)).collect();
        assert!(top.iter().any(|&b| !b), "4px dotted top edge has gaps");
    }

    #[test]
    fn aligns_rounded_dashed_border_to_top_left_straight_edge() {
        let mut it = item(0.0, 0.0, 0.0, 140.0, 90.0, [0.0; 4]);
        it[5] = 12.0;
        it[12..17].copy_from_slice(&[4.0, 0.0, 0.0, 0.0, 1.0]);
        it[29..31].copy_from_slice(&[8.0, 4.0]);
        let buf = draw(&it, 140);
        let ink = |x: usize, y: usize| px(&buf, 140, x, y)[0] < 128;
        assert!(
            !ink(10, 1) && ink(13, 1) && ink(19, 1) && !ink(21, 1),
            "rounded dashed starts a full dash at x=r after the corner gap"
        );
    }

    #[test]
    fn paints_an_inset_shadow_inside_the_border() {
        let mut data = Vec::new();
        data.extend(item(0.0, 0.0, 0.0, 60.0, 60.0, [1.0, 1.0, 1.0, 1.0]));
        let mut sh = item(7.0, 0.0, 0.0, 60.0, 60.0, [0.0; 4]);
        sh[12] = 4.0;
        sh[17..25].copy_from_slice(&[6.0, 6.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0]);
        data.extend(sh);
        let buf = draw(&data, 60);
        assert_eq!(
            px(&buf, 60, 1, 30),
            [255, 255, 255, 255],
            "the border area stays clear"
        );
        assert_eq!(
            px(&buf, 60, 7, 30),
            [0, 0, 0, 255],
            "the shadow falls on the left padding edge"
        );
        assert_eq!(
            px(&buf, 60, 30, 30),
            [255, 255, 255, 255],
            "the middle is clear"
        );
        assert_eq!(
            px(&buf, 60, 53, 30),
            [255, 255, 255, 255],
            "the offset leaves the right edge clear"
        );
    }

    #[test]
    fn stacks_outer_shadows() {
        let mut data = Vec::new();
        let mut far = item(6.0, 20.0, 20.0, 20.0, 20.0, [0.0; 4]);
        far[17..25].copy_from_slice(&[20.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0]);
        data.extend(far);
        let mut box_ = item(0.0, 20.0, 20.0, 20.0, 20.0, [1.0, 0.0, 0.0, 1.0]);
        box_[17..25].copy_from_slice(&[-20.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 1.0]);
        data.extend(box_);
        let buf = draw(&data, 64);
        assert_eq!(px(&buf, 64, 50, 30), [0, 0, 255, 255], "second shadow");
        assert_eq!(px(&buf, 64, 10, 30), [0, 255, 0, 255], "first shadow");
        assert_eq!(px(&buf, 64, 30, 30), [255, 0, 0, 255], "the box on top");
    }

    fn draw_gradient(line: &str) -> Vec<u8> {
        let mut it = item(0.0, 0.0, 0.0, 60.0, 40.0, [0.0; 4]);
        it[32] = 1.0;
        let scene = Scene::parse_tables(&it, "", "", line);
        let mut r = CpuRenderer::new(60, 40);
        r.render(
            &scene,
            &Fonts::default(),
            vello::kurbo::Affine::IDENTITY,
            [1.0, 1.0, 1.0, 1.0],
        )
        .to_vec()
    }

    #[test]
    fn fills_a_linear_gradient_along_the_css_angle() {
        let buf = draw_gradient("linear 90 0.5 0.5 0.5|0 1 0 0 1|1 0 0 1 1");
        assert!(px(&buf, 60, 1, 20)[0] > 240, "red on the left");
        assert!(px(&buf, 60, 58, 20)[2] > 240, "blue on the right");
        let buf = draw_gradient("linear 180 0.5 0.5 0.5|0 1 0 0 1|1 0 0 1 1");
        assert!(px(&buf, 60, 30, 1)[0] > 240, "red on top");
        assert!(px(&buf, 60, 30, 38)[2] > 240, "blue at the bottom");
    }

    #[test]
    fn fills_an_elliptical_radial_gradient() {
        let buf = draw_gradient("radial 0 0.5 0.5 0.5|0 1 0 0 1|1 0 0 1 1");
        assert!(px(&buf, 60, 30, 20)[0] > 240, "red in the middle");
        assert!(px(&buf, 60, 0, 0)[2] > 240, "blue past the ellipse");
        let edge = px(&buf, 60, 58, 20);
        let top = px(&buf, 60, 30, 1);
        assert!(
            (i32::from(edge[2]) - i32::from(top[2])).abs() < 30,
            "the ellipse is as wide as the box: {edge:?} {top:?}"
        );
    }

    #[test]
    fn starts_a_conic_gradient_at_the_top_and_turns_clockwise() {
        let buf = draw_gradient("conic 0 0.5 0.5 0.5|0 1 0 0 1|0.25 0 1 0 1|0.5 0 0 1 1|1 1 0 0 1");
        assert!(
            px(&buf, 60, 58, 20)[1] > 200,
            "green on the right: {:?}",
            px(&buf, 60, 58, 20)
        );
        assert!(
            px(&buf, 60, 30, 38)[2] > 200,
            "blue at the bottom: {:?}",
            px(&buf, 60, 30, 38)
        );
    }

    #[test]
    fn turns_a_conic_gradient_from_its_angle() {
        let buf = draw_gradient("conic 30 0.5 0.5 0.5|0 1 0 0 1|0.5 0 1 0 1|1 1 0 0 1");
        let at = |deg: f64| {
            let r = deg.to_radians();
            px(
                &buf,
                60,
                (30.0 + 15.0 * r.sin()) as usize,
                (20.0 - 15.0 * r.cos()) as usize,
            )
        };
        assert!(
            at(210.0)[1] > 230,
            "green half a turn after 30deg: {:?}",
            at(210.0)
        );
        assert!(
            at(40.0)[0] > 230 && at(40.0)[1] < 40,
            "red just after the start: {:?}",
            at(40.0)
        );
        assert!(
            at(120.0)[1] > 100 && at(120.0)[0] > 100,
            "a mix a quarter turn later: {:?}",
            at(120.0)
        );
    }

    fn px(buf: &[u8], w: usize, x: usize, y: usize) -> [u8; 4] {
        let i = (y * w + x) * 4;
        [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
    }

    #[test]
    fn draws_rect_ellipse_and_clip() {
        let mut data = Vec::new();
        data.extend(item(0.0, 10.0, 10.0, 20.0, 20.0, [1.0, 0.0, 0.0, 1.0]));
        data.extend(item(1.0, 40.0, 0.0, 20.0, 20.0, [0.0, 0.0, 1.0, 1.0]));
        data.extend(item(2.0, 0.0, 40.0, 20.0, 20.0, [0.0, 0.0, 0.0, 0.0]));
        data.extend(item(0.0, 0.0, 40.0, 60.0, 20.0, [0.0, 1.0, 0.0, 1.0]));
        data.extend(item(3.0, 0.0, 0.0, 0.0, 0.0, [0.0; 4]));
        let items = Scene::parse(&data, "");
        let mut r = CpuRenderer::new(64, 64);
        let buf = r
            .render(
                &items,
                &Fonts::default(),
                vello::kurbo::Affine::IDENTITY,
                [1.0, 1.0, 1.0, 1.0],
            )
            .to_vec();
        assert_eq!(px(&buf, 64, 20, 20), [255, 0, 0, 255], "rect center");
        assert_eq!(px(&buf, 64, 50, 10), [0, 0, 255, 255], "ellipse center");
        assert_eq!(
            px(&buf, 64, 41, 1),
            [255, 255, 255, 255],
            "ellipse corner is empty"
        );
        assert_eq!(px(&buf, 64, 10, 50), [0, 255, 0, 255], "inside clip");
        assert_eq!(px(&buf, 64, 40, 50), [255, 255, 255, 255], "clipped away");
    }

    #[test]
    fn view_transform_zooms() {
        let data = item(0.0, 0.0, 0.0, 10.0, 10.0, [1.0, 0.0, 0.0, 1.0]);
        let items = Scene::parse(&data, "");
        let mut r = CpuRenderer::new(32, 32);
        let buf = r
            .render(
                &items,
                &Fonts::default(),
                vello::kurbo::Affine::scale(3.0),
                [1.0; 4],
            )
            .to_vec();
        assert_eq!(px(&buf, 32, 25, 25), [255, 0, 0, 255]);
        assert_eq!(px(&buf, 32, 31, 31), [255, 255, 255, 255]);
    }

    #[test]
    fn path_with_viewbox_and_evenodd() {
        let mut d = item(4.0, 0.0, 0.0, 40.0, 20.0, [0.0, 0.0, 1.0, 1.0]);
        d[5] = 0.0;
        let table = "0 0 10 10 evenodd round round|M0 0H10V10H0Z M3 3H7V7H3Z";
        let mut r = CpuRenderer::new(40, 20);
        let buf = r
            .render(
                &Scene::parse(&d, table),
                &Fonts::default(),
                vello::kurbo::Affine::IDENTITY,
                [1.0; 4],
            )
            .to_vec();
        assert_eq!(px(&buf, 40, 12, 2), [0, 0, 255, 255], "inside the square");
        assert_eq!(px(&buf, 40, 20, 10), [255, 255, 255, 255], "evenodd hole");
        assert_eq!(
            px(&buf, 40, 5, 10),
            [255, 255, 255, 255],
            "letterboxed by meet"
        );
    }

    #[test]
    fn path_with_preserve_aspect_ratio_none_stretches_to_box() {
        let mut d = item(4.0, 0.0, 0.0, 40.0, 20.0, [0.0, 0.0, 1.0, 1.0]);
        d[5] = 0.0;
        let table = "0 0 10 10 nonzero round round none|M0 0H10V10H0Z";
        let mut r = CpuRenderer::new(40, 20);
        let buf = r
            .render(
                &Scene::parse(&d, table),
                &Fonts::default(),
                vello::kurbo::Affine::IDENTITY,
                [1.0; 4],
            )
            .to_vec();
        assert_eq!(
            px(&buf, 40, 2, 10),
            [0, 0, 255, 255],
            "fills left edge when stretched"
        );
        assert_eq!(
            px(&buf, 40, 38, 10),
            [0, 0, 255, 255],
            "fills right edge when stretched"
        );
    }

    #[test]
    fn path_stroke_scales_with_viewbox() {
        let mut d = item(4.0, 0.0, 0.0, 20.0, 20.0, [0.0, 0.0, 0.0, 0.0]);
        d[5] = 0.0;
        d[12] = 10.0;
        d[13..17].copy_from_slice(&[1.0, 0.0, 0.0, 1.0]);
        let table = "0 0 100 100 nonzero butt round|M0 50H100";
        let mut r = CpuRenderer::new(20, 20);
        let buf = r
            .render(
                &Scene::parse(&d, table),
                &Fonts::default(),
                vello::kurbo::Affine::IDENTITY,
                [1.0; 4],
            )
            .to_vec();
        assert_eq!(px(&buf, 20, 10, 9), [255, 0, 0, 255], "inside 2px stroke");
        assert_eq!(px(&buf, 20, 10, 10), [255, 0, 0, 255], "inside 2px stroke");
        assert_eq!(
            px(&buf, 20, 10, 7),
            [255, 255, 255, 255],
            "outside 2px stroke"
        );
        assert_eq!(
            px(&buf, 20, 10, 12),
            [255, 255, 255, 255],
            "outside 2px stroke"
        );
    }

    #[test]
    fn shadow_and_translucent_stroke() {
        let mut d = item(0.0, 4.0, 4.0, 10.0, 10.0, [1.0, 1.0, 1.0, 1.0]);
        d[12] = 2.0;
        d[13..17].copy_from_slice(&[0.0, 0.0, 0.0, 0.5]);
        d[17..21].copy_from_slice(&[12.0, 0.0, 0.0, 0.0]);
        d[21..25].copy_from_slice(&[0.0, 0.0, 1.0, 1.0]);
        let mut r = CpuRenderer::new(32, 20);
        let buf = r
            .render(
                &Scene::parse(&d, ""),
                &Fonts::default(),
                vello::kurbo::Affine::IDENTITY,
                [1.0; 4],
            )
            .to_vec();
        assert_eq!(px(&buf, 32, 9, 9), [255, 255, 255, 255], "white fill");
        let border = px(&buf, 32, 4, 9);
        assert!(
            (120..=135).contains(&border[0]),
            "half-transparent border: {border:?}"
        );
        assert_eq!(
            px(&buf, 32, 21, 9),
            [0, 0, 255, 255],
            "shadow beside the box"
        );
    }

    #[test]
    fn dark_shapes_over_clipped_frame_fill() {
        let near_black = [11.0 / 255.0, 11.0 / 255.0, 11.0 / 255.0, 1.0];
        let frame_fill = [0x62 as f32 / 255.0, 0x71 as f32 / 255.0, 1.0, 1.0];
        let mut data = Vec::new();
        data.extend(item(2.0, 0.0, 0.0, 1200.0, 900.0, frame_fill));
        for k in 0..9 {
            let (x, y) = (277.0 + (k % 3) as f32 * 34.0, 391.0 + (k / 3) as f32 * 24.0);
            let mut r = item(0.0, x, y, 13.0, 13.0, near_black);
            r[5] = 2.0;
            data.extend(r);
        }
        for index in 0..2 {
            let mut p = item(4.0, 0.0, 0.0, 460.0, 520.0, near_black);
            p[5] = index as f32;
            data.extend(p);
        }
        data.extend(item(1.0, 408.0, 405.0, 14.0, 14.0, frame_fill));
        data.extend(item(3.0, 0.0, 0.0, 0.0, 0.0, [0.0; 4]));
        let table = "0 0 0 0 nonzero round round|M278 437 L390 437 C400 437 403 430 405 421 C408 409 416 402 428 399 C427 411 422 419 415 423 C414 470 394 505 358 505 L280 505 Q268 505 268 493 L268 449 Q268 437 278 437 Z\n0 0 0 0 nonzero round round|M405 419 C401 407 405 399 412 395 C415 404 413 412 405 419 Z";
        let scene = Scene::parse(&data, table);
        assert_eq!(scene.paths.len(), 2);
        let zoom = 1.04;
        let mut r = CpuRenderer::new(1280, 960);
        let buf = r
            .render(
                &scene,
                &Fonts::default(),
                vello::kurbo::Affine::scale(zoom),
                [0.0; 4],
            )
            .to_vec();
        let at = |x: f64, y: f64| px(&buf, 1280, (x * zoom) as usize, (y * zoom) as usize);
        let dark = [11, 11, 11, 255];
        assert_eq!(at(100.0, 100.0), [0x62, 0x71, 0xff, 255], "frame fill");
        for k in 0..9 {
            let (x, y) = (277.0 + (k % 3) as f64 * 34.0, 391.0 + (k / 3) as f64 * 24.0);
            assert_eq!(at(x + 6.5, y + 6.5), dark, "rect {k}");
        }
        assert_eq!(at(330.0, 480.0), dark, "path body");
        assert_eq!(at(412.0, 400.0), dark, "second path (fluke)");
        assert_eq!(
            at(415.0, 412.0),
            [0x62, 0x71, 0xff, 255],
            "ellipse in the frame color"
        );
    }

    #[test]
    fn rotation_pivots_on_center() {
        let mut d = item(0.0, 0.0, 0.0, 20.0, 4.0, [1.0, 0.0, 0.0, 1.0]);
        d[1] = 6.0;
        d[2] = 14.0;
        d[6] = 90.0;
        let mut r = CpuRenderer::new(32, 32);
        let buf = r
            .render(
                &Scene::parse(&d, ""),
                &Fonts::default(),
                vello::kurbo::Affine::IDENTITY,
                [1.0; 4],
            )
            .to_vec();
        assert_eq!(
            px(&buf, 32, 16, 8),
            [255, 0, 0, 255],
            "vertical after rotation"
        );
        assert_eq!(
            px(&buf, 32, 8, 16),
            [255, 255, 255, 255],
            "no longer horizontal"
        );
    }

    #[test]
    fn many_backdrops_and_non_finite_blur_do_not_recurse_or_panic() {
        let mut data = item(0.0, 0.0, 0.0, 40.0, 40.0, [1.0, 0.0, 0.0, 1.0]).to_vec();
        for i in 0..32 {
            let mut frost = item(0.0, (i % 8) as f32, 0.0, 20.0, 20.0, [0.0; 4]);
            frost[0] = 10.0;
            frost[19] = match i {
                0 => f32::NAN,
                1 => f32::INFINITY,
                2 => 999_999.0,
                _ => 4.0,
            };
            data.extend_from_slice(&frost);
        }
        let buf = draw(&data, 40);
        assert_eq!(buf.len(), 40 * 40 * 4);
    }

    #[test]
    fn applies_css_color_filters_and_keeps_zoomed_images_sharp() {
        let make_filter =
            |sat: f32, gray: f32, bright: f32, sep: f32, inv: f32, hue: f32, blur: f32| {
                let mut f = [0.0f32; STRIDE];
                f[0] = 9.0;
                f[12] = 1.0;
                f[13] = sat;
                f[14] = gray;
                f[15] = bright;
                f[16] = sep;
                f[17] = inv;
                f[18] = hue;
                f[19] = blur;
                f
            };
        let mut pop = [0.0f32; STRIDE];
        pop[0] = 3.0;

        // 1. Grayscale turns pure red into luma ~54 (0.213 * 255)
        let mut gray = make_filter(1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0).to_vec();
        gray.extend_from_slice(&item(0.0, 4.0, 4.0, 20.0, 20.0, [1.0, 0.0, 0.0, 1.0]));
        gray.extend_from_slice(&pop);
        let p = px(&draw(&gray, 32), 32, 14, 14);
        assert_eq!(p[0], p[1]);
        assert_eq!(p[1], p[2]);
        assert!((p[0] as i32 - 54).abs() <= 2, "grayscale red: {p:?}");

        // 2. Brightness 0.5 halves pure red to ~128
        let mut bright = make_filter(1.0, 0.0, 0.5, 0.0, 0.0, 0.0, 0.0).to_vec();
        bright.extend_from_slice(&item(0.0, 4.0, 4.0, 20.0, 20.0, [1.0, 0.0, 0.0, 1.0]));
        bright.extend_from_slice(&pop);
        let p = px(&draw(&bright, 32), 32, 14, 14);
        assert!(
            (p[0] as i32 - 128).abs() <= 1 && p[1] == 0 && p[2] == 0,
            "brightness: {p:?}"
        );

        // 3. Invert 1.0 turns pure red into cyan
        let mut inv = make_filter(1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 0.0).to_vec();
        inv.extend_from_slice(&item(0.0, 4.0, 4.0, 20.0, 20.0, [1.0, 0.0, 0.0, 1.0]));
        inv.extend_from_slice(&pop);
        assert_eq!(px(&draw(&inv, 32), 32, 14, 14), [0, 255, 255, 255]);

        // 4. High-res 16x16 alternating red/blue stripe image placed in a 4x4 box and zoomed 4x stays sharp under brightness(1.0) + saturate(1.2)
        let mut rgba = Vec::with_capacity(16 * 16 * 4);
        for _y in 0..16 {
            for x in 0..16 {
                if x < 8 {
                    rgba.extend_from_slice(&[200, 0, 0, 255]);
                } else {
                    rgba.extend_from_slice(&[0, 0, 200, 255]);
                }
            }
        }
        let pic = std::sync::Arc::new(crate::scene::Picture::from_rgba(16, 16, rgba).unwrap());
        let mut data = make_filter(1.0, 0.0, 1.2, 0.0, 0.0, 0.0, 0.0).to_vec();
        let mut img_it = [0.0f32; STRIDE];
        img_it[0] = 8.0;
        img_it[1] = 2.0;
        img_it[2] = 2.0;
        img_it[3] = 4.0;
        img_it[4] = 4.0;
        img_it[7] = 1.0;
        img_it[8] = 2.0; // fill
        img_it[9] = 1.0; // pixelated so seam is crisp at 4x zoom
        img_it[32] = 1.0;
        data.extend_from_slice(&img_it);
        data.extend_from_slice(&pop);
        let mut scene = Scene::parse(&data, "");
        scene.images = vec![Some(pic)];
        let mut r = CpuRenderer::new(32, 32);
        let buf = r
            .render(
                &scene,
                &Fonts::default(),
                vello::kurbo::Affine::scale(4.0),
                [1.0, 1.0, 1.0, 1.0],
            )
            .to_vec();
        // Box [2..6] at 4x zoom covers device pixels [8..24], split cleanly at x=16
        assert_eq!(px(&buf, 32, 15, 16), [240, 0, 0, 255]);
        assert_eq!(px(&buf, 32, 16, 16), [0, 0, 240, 255]);
    }

    #[test]
    fn blend_layer_composites_multiply_and_screen() {
        let mut blend_mul = [0.0f32; STRIDE];
        blend_mul[0] = 11.0; // Kind::Blend
        blend_mul[1] = 1.0; // Multiply
        let mut blend_screen = [0.0f32; STRIDE];
        blend_screen[0] = 11.0; // Kind::Blend
        blend_screen[1] = 2.0; // Screen
        let mut pop = [0.0f32; STRIDE];
        pop[0] = 3.0; // Kind::PopClip

        // Base cyan rect (0, 1, 1), multiplied by yellow (1, 1, 0) -> pure green (0, 255, 0)
        // Base dark red (0.5, 0, 0), screened with dark blue (0, 0, 0.5) -> (128, 0, 128)
        let mut data = Vec::new();
        data.extend_from_slice(&item(0.0, 0.0, 0.0, 16.0, 16.0, [0.0, 1.0, 1.0, 1.0]));
        data.extend_from_slice(&blend_mul);
        data.extend_from_slice(&item(0.0, 0.0, 0.0, 16.0, 16.0, [1.0, 1.0, 0.0, 1.0]));
        data.extend_from_slice(&pop);

        data.extend_from_slice(&item(0.0, 16.0, 0.0, 16.0, 16.0, [0.5, 0.0, 0.0, 1.0]));
        data.extend_from_slice(&blend_screen);
        data.extend_from_slice(&item(0.0, 16.0, 0.0, 16.0, 16.0, [0.0, 0.0, 0.5, 1.0]));
        data.extend_from_slice(&pop);

        let scene = Scene::parse(&data, "");
        let mut r = CpuRenderer::new(32, 16);
        let buf = r
            .render(
                &scene,
                &Fonts::default(),
                vello::kurbo::Affine::IDENTITY,
                [1.0, 1.0, 1.0, 1.0],
            )
            .to_vec();
        let mul = px(&buf, 32, 8, 8);
        assert!(
            mul[0] <= 2 && mul[1] >= 253 && mul[2] <= 2 && mul[3] == 255,
            "mul={mul:?}"
        );
        let scr = px(&buf, 32, 24, 8);
        assert!(
            (scr[0] as i32 - 128).abs() <= 2
                && scr[1] <= 2
                && (scr[2] as i32 - 128).abs() <= 2
                && scr[3] == 255,
            "scr={scr:?}"
        );
    }

    #[test]
    fn tiles_an_image_pattern_across_the_box() {
        let mut rgba = vec![0u8; 2 * 2 * 4];
        let set = |buf: &mut [u8], x: usize, y: usize, c: [u8; 4]| {
            let i = (y * 2 + x) * 4;
            buf[i..i + 4].copy_from_slice(&c);
        };
        set(&mut rgba, 0, 0, [255, 0, 0, 255]);
        set(&mut rgba, 1, 0, [0, 0, 255, 255]);
        set(&mut rgba, 0, 1, [0, 0, 255, 255]);
        set(&mut rgba, 1, 1, [255, 0, 0, 255]);

        let mut d = [0.0f32; STRIDE];
        d[0] = 8.0; // Kind::Image
        d[3] = 16.0;
        d[4] = 16.0;
        d[7] = 1.0; // opacity
        d[8] = 3.0; // fit: tile
        d[9] = 1.0; // pixelated
        d[10] = 4.0; // tile_size = 4px (2x scale of 2px)
        d[32] = 1.0; // image index 0

        let mut scene = Scene::parse(&d, "");
        scene.images = vec![Some(std::sync::Arc::new(
            crate::scene::Picture::from_rgba(2, 2, rgba).unwrap(),
        ))];
        let mut r = CpuRenderer::new(16, 16);
        let buf = r
            .render(
                &scene,
                &Fonts::default(),
                vello::kurbo::Affine::IDENTITY,
                [0.0; 4],
            )
            .to_vec();

        // First tile (0..4, 0..4): (0,0) red, (2,0) blue.
        assert_eq!(px(&buf, 16, 0, 0), [255, 0, 0, 255]);
        assert_eq!(px(&buf, 16, 2, 0), [0, 0, 255, 255]);
        // Repeated tile at (8..12, 8..12): (8,8) red, (10,8) blue.
        assert_eq!(px(&buf, 16, 8, 8), [255, 0, 0, 255]);
        assert_eq!(px(&buf, 16, 10, 8), [0, 0, 255, 255]);
    }
}

#[cfg(test)]
mod text_tests {
    use super::*;
    use crate::scene::{STRIDE, Scene};

    const INTER: &[u8] = include_bytes!("../../../server/internal/export/fonts/Inter-Bold.ttf");

    #[test]
    fn draws_glyphs_on_the_baseline() {
        let mut fonts = Fonts::default();
        fonts.add(700, INTER.to_vec()).unwrap();
        let mut d = [0.0; STRIDE];
        d[..12].copy_from_slice(&[
            5.0, 10.0, 0.0, 60.0, 40.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0,
        ]);
        let scene = Scene::parse_with_texts(&d, "", "700 32|30 72 0 72 22");
        let mut r = CpuRenderer::new(80, 40);
        let buf = r
            .render(&scene, &fonts, vello::kurbo::Affine::IDENTITY, [1.0; 4])
            .to_vec();
        let dark = |x: usize, y: usize| buf[(y * 80 + x) * 4] < 64;
        assert!(dark(12, 20), "left stem of the first H");
        assert!(!dark(12, 35), "below the baseline");
        assert!(!dark(12, 3), "above the cap height");
        assert!(dark(34, 20), "left stem of the second H");
        assert!(!dark(75, 20), "after the run");
        assert!(Fonts::default().face(400).is_none());
    }
}
