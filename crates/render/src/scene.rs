use vello::kurbo::{
    Affine, BezPath, Cap, Ellipse, Join, Rect, RoundedRect, RoundedRectRadii, Shape, Stroke,
};

pub const STRIDE: usize = 33;
const MIN_DASH_PERIOD: f64 = 0.5;
const MAX_DASH_ELEMENTS: usize = 20_000;

#[inline]
fn finite_f32(v: f32) -> f32 {
    if v.is_finite() { v } else { 0.0 }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Rect,
    Ellipse,
    PushClip,
    PopClip,
    Path,
    Text,
    Shadow,
    InnerShadow,
    Image,
    Filter,
    Backdrop,
    Blend,
}

pub fn vello_mix(code: u8) -> vello::peniko::Mix {
    use vello::peniko::Mix;
    match code {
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
    }
}

#[derive(Clone, Debug)]
pub struct PathData {
    pub path: BezPath,
    pub raw: Option<BezPath>,
    pub vb_transform: Option<Affine>,
    pub scale: f64,
    pub even_odd: bool,
    pub cap: vello::kurbo::Cap,
    pub join: vello::kurbo::Join,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ShapedGlyph {
    pub font: usize,
    pub id: u32,
    pub x: f32,
    pub baseline: f32,
    pub dy: f32,
}

#[derive(Clone, Debug, Default)]
pub struct TextData {
    pub weight: u16,
    pub size: f32,
    pub glyphs: Vec<(u32, f32, f32)>,
    pub shaped: Vec<ShapedGlyph>,
}

impl TextData {
    pub fn font_runs(&self) -> impl Iterator<Item = &[ShapedGlyph]> {
        self.shaped.chunk_by(|a, b| a.font == b.font)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum GradientKind {
    Linear,
    Radial,
    Conic,
}

#[derive(Clone, Debug)]
pub struct GradientData {
    pub kind: GradientKind,
    pub angle: f64,
    pub cx: f64,
    pub cy: f64,
    pub radius: f64,
    pub stops: Vec<(f32, [f32; 4])>,
}

impl GradientData {
    pub fn brush(&self, w: f64, h: f64, opacity: f32) -> Option<(vello::peniko::Gradient, Affine)> {
        use vello::peniko::{Gradient, color::AlphaColor};
        let stops: Vec<(f32, AlphaColor<vello::peniko::color::Srgb>)> = self
            .stops
            .iter()
            .map(|&(o, c)| (o, AlphaColor::new([c[0], c[1], c[2], c[3] * opacity])))
            .collect();
        let (cx, cy) = (self.cx * w, self.cy * h);
        let (g, t) = match self.kind {
            GradientKind::Linear => {
                let a = self.angle.to_radians();
                let (dx, dy) = (a.sin(), -a.cos());
                let half = ((w * dx).abs() + (h * dy).abs()) / 2.0;
                let (mx, my) = (w / 2.0, h / 2.0);
                (
                    Gradient::new_linear(
                        (mx - dx * half, my - dy * half),
                        (mx + dx * half, my + dy * half),
                    ),
                    Affine::IDENTITY,
                )
            }
            GradientKind::Radial => {
                let (rx, ry) = (self.radius * w, self.radius * h);
                if rx <= 0.0 || ry <= 0.0 {
                    return None;
                }
                (
                    Gradient::new_radial((0.0, 0.0), 1.0),
                    Affine::translate((cx, cy)) * Affine::scale_non_uniform(rx, ry),
                )
            }
            GradientKind::Conic => (
                Gradient::new_sweep((0.0, 0.0), 0.0, std::f32::consts::TAU),
                Affine::translate((cx, cy)) * Affine::rotate((self.angle - 90.0).to_radians()),
            ),
        };
        Some((g.with_stops(stops.as_slice()), t))
    }
}

#[derive(Debug)]
pub struct Picture {
    pub width: u32,
    pub height: u32,
    pub pixmap: std::sync::Arc<vello_common::pixmap::Pixmap>,
    gpu: std::sync::OnceLock<vello::peniko::ImageData>,
}

impl Picture {
    pub fn from_rgba(width: u32, height: u32, rgba: Vec<u8>) -> Option<Self> {
        use vello_common::peniko::ImageAlphaType;
        use vello_common::pixmap::{PixelMetadata, Pixmap};
        let (w, h) = (u16::try_from(width).ok()?, u16::try_from(height).ok()?);
        let expected = usize::from(w).checked_mul(usize::from(h))?.checked_mul(4)?;
        if w == 0 || h == 0 || rgba.len() != expected {
            return None;
        }
        let pixmap = Pixmap::from_parts(
            rgba,
            w,
            h,
            PixelMetadata {
                may_have_transparency: true,
                alpha_type: ImageAlphaType::Alpha,
            },
        );
        Some(Self {
            width,
            height,
            pixmap: std::sync::Arc::new(pixmap),
            gpu: std::sync::OnceLock::new(),
        })
    }

    pub fn gpu(&self) -> &vello::peniko::ImageData {
        use vello::peniko::{Blob, ImageAlphaType, ImageData, ImageFormat};
        self.gpu.get_or_init(|| ImageData {
            data: Blob::new(std::sync::Arc::new(self.pixmap.data_as_u8_slice().to_vec())),
            format: ImageFormat::Rgba8,
            alpha_type: ImageAlphaType::AlphaPremultiplied,
            width: self.width,
            height: self.height,
        })
    }
}

#[derive(Clone, Debug, Default)]
pub struct Scene {
    pub items: Vec<Item>,
    pub paths: Vec<PathData>,
    pub texts: Vec<TextData>,
    pub gradients: Vec<GradientData>,
    pub images: Vec<Option<std::sync::Arc<Picture>>>,
    pub fonts: Vec<vello::peniko::FontData>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ColorFilter {
    pub saturate: f32,
    pub grayscale: f32,
    pub brightness: f32,
    pub sepia: f32,
    pub invert: f32,
    pub hue_rotate: f32,
}

#[derive(Clone, Copy, Debug)]
pub struct Item {
    pub path_index: usize,
    pub kind: Kind,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub radius: f64,
    pub rotation: f64,
    pub opacity: f32,
    pub fill: [f32; 4],
    pub stroke_width: f64,
    pub stroke: [f32; 4],
    pub shadow: Option<Shadow>,
    pub radii: [f64; 4],
    pub stroke_place: f64,
    pub dash: [f64; 2],
    pub dotted: bool,
    pub gradient: Option<usize>,
    pub fit: u8,
    pub pixelated: bool,
    pub tile_size: f64,
    pub clip_shape: usize,
    pub blur: f64,
    pub color_filter: Option<ColorFilter>,
    pub blend_mode: u8,
}

#[derive(Clone, Copy, Debug)]
pub struct Shadow {
    pub dx: f64,
    pub dy: f64,
    pub blur: f64,
    pub spread: f64,
    pub color: [f32; 4],
}

impl Item {
    pub fn shadow_geometry(&self) -> Option<(Rect, f64, f64, [f32; 4])> {
        let s = self.shadow?;
        if s.color[3] <= 0.0
            || matches!(
                self.kind,
                Kind::Path | Kind::PopClip | Kind::Text | Kind::InnerShadow
            )
        {
            return None;
        }
        let r = Rect::new(
            s.dx - s.spread,
            s.dy - s.spread,
            s.dx + self.w + s.spread,
            s.dy + self.h + s.spread,
        );
        let base = if self.kind == Kind::Ellipse {
            self.w.min(self.h) / 2.0
        } else {
            self.radius
        };
        Some((
            r,
            (base + s.spread).max(0.0),
            (s.blur / 2.0).max(0.01),
            s.color,
        ))
    }

    pub fn inner_shadow_geometry(&self) -> Option<(BezPath, Rect, f64, f64, [f32; 4])> {
        let s = self.shadow?;
        if s.color[3] <= 0.0 || self.kind != Kind::InnerShadow {
            return None;
        }
        let b = self.stroke_width.max(0.0);
        let pad = Item {
            kind: Kind::Rect,
            x: 0.0,
            y: 0.0,
            w: (self.w - 2.0 * b).max(0.0),
            h: (self.h - 2.0 * b).max(0.0),
            radii: self.radii.map(|r| (r - b).max(0.0)),
            rotation: 0.0,
            ..*self
        };
        let mut shape = pad.path();
        shape.apply_affine(Affine::translate((b, b)));
        let (x0, y0) = (b + s.dx + s.spread, b + s.dy + s.spread);
        let (x1, y1) = (b + s.dx + pad.w - s.spread, b + s.dy + pad.h - s.spread);
        let rect = if x1 > x0 && y1 > y0 {
            Rect::new(x0, y0, x1, y1)
        } else {
            let c = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
            Rect::new(c.0, c.1, c.0, c.1)
        };
        let radius = (pad.used_radii().top_left - s.spread).max(0.0);
        Some((shape, rect, radius, (s.blur / 2.0).max(0.01), s.color))
    }

    pub fn used_radii(&self) -> RoundedRectRadii {
        let [tl, tr, br, bl] = self.radii.map(|r| r.max(0.0));
        let fit = |sum: f64, limit: f64| {
            if sum > limit && limit > 0.0 {
                limit / sum
            } else {
                1.0
            }
        };
        let f = fit(tl + tr, self.w)
            .min(fit(bl + br, self.w))
            .min(fit(tl + bl, self.h))
            .min(fit(tr + br, self.h));
        RoundedRectRadii::new(tl * f, tr * f, br * f, bl * f)
    }

    pub fn path(&self) -> BezPath {
        let r = Rect::new(0.0, 0.0, self.w, self.h);
        if self.kind == Kind::Ellipse {
            return Ellipse::from_rect(r).to_path(0.01);
        }
        let radii = self.used_radii();
        if radii.top_left > 0.0
            || radii.top_right > 0.0
            || radii.bottom_right > 0.0
            || radii.bottom_left > 0.0
        {
            RoundedRect::from_rect(r, radii).to_path(0.01)
        } else {
            r.to_path(0.01)
        }
    }

    pub fn dashed(&self, p: BezPath, scale: f64) -> BezPath {
        if !self.dash[0].is_finite()
            || !self.dash[1].is_finite()
            || !scale.is_finite()
            || scale <= 0.0
            || self.dash[0] <= 0.0
        {
            return p;
        }
        let pattern = if self.dotted {
            if !self.stroke_width.is_finite() || self.stroke_width <= 0.0 {
                return p;
            }
            [0.01, (self.stroke_width * 2.0 - 0.01).max(MIN_DASH_PERIOD)]
        } else {
            let d = self.dash[0] * scale;
            let g = self.dash[1].max(0.01) * scale;
            if d + g < MIN_DASH_PERIOD {
                let k = MIN_DASH_PERIOD / (d + g);
                [d * k, g * k]
            } else {
                [d, g]
            }
        };
        vello::kurbo::dash(p.iter(), 0.0, &pattern)
            .take(MAX_DASH_ELEMENTS)
            .collect()
    }

    pub fn fill_path(&self) -> BezPath {
        let raw_alpha = if self.opacity > 0.0 {
            self.stroke[3] / self.opacity
        } else {
            0.0
        };
        let w = self.stroke_width;
        if w <= 0.0
            || raw_alpha < 0.999
            || self.stroke_place != 0.0
            || self.dash[0] > 0.0
            || (self.kind != Kind::Ellipse && !self.rounded())
        {
            return self.path();
        }
        let inset = (w / 2.0).min(self.w / 2.0).min(self.h / 2.0);
        let inner = Item {
            x: 0.0,
            y: 0.0,
            w: self.w - 2.0 * inset,
            h: self.h - 2.0 * inset,
            radii: self
                .radii
                .map(|r| if r > 0.0 { (r - inset).max(0.0) } else { 0.0 }),
            rotation: 0.0,
            ..*self
        };
        let mut p = inner.path();
        p.apply_affine(Affine::translate((inset, inset)));
        p
    }

    pub fn clip_path(&self) -> BezPath {
        let b = if self.stroke_place == 0.0 {
            self.stroke_width.max(0.0)
        } else {
            0.0
        };
        if b <= 0.0 {
            return self.path();
        }
        let inner = Item {
            x: 0.0,
            y: 0.0,
            w: (self.w - 2.0 * b).max(0.0),
            h: (self.h - 2.0 * b).max(0.0),
            radii: self.radii.map(|r| (r - b).max(0.0)),
            rotation: 0.0,
            ..*self
        };
        let mut p = inner.path();
        p.apply_affine(Affine::translate((b, b)));
        p
    }

    fn dotted_round(&self) -> bool {
        self.dotted && self.dash[0] > 3.0 + 1e-6
    }

    pub fn box_stroke(&self) -> Stroke {
        let st = Stroke::new(self.stroke_width).with_join(Join::Miter);
        match (self.dash[0] > 0.0, self.dotted_round()) {
            (false, _) => st,
            (true, true) => st.with_caps(Cap::Round),
            (true, false) => st.with_caps(Cap::Butt),
        }
    }

    pub fn transform(&self) -> Affine {
        let t = Affine::translate((self.x, self.y));
        if self.rotation == 0.0 {
            return t;
        }
        let c = (self.w / 2.0, self.h / 2.0);
        t * Affine::translate(c)
            * Affine::rotate(self.rotation.to_radians())
            * Affine::translate((-c.0, -c.1))
    }

    pub fn rounded(&self) -> bool {
        let r = self.used_radii();
        r.top_left > 0.0 || r.top_right > 0.0 || r.bottom_right > 0.0 || r.bottom_left > 0.0
    }

    pub fn image_placement(&self, iw: f64, ih: f64) -> Option<(Affine, Rect)> {
        if iw <= 0.0 || ih <= 0.0 || self.w <= 0.0 || self.h <= 0.0 {
            return None;
        }
        if self.fit == 3 {
            let s = if self.tile_size > 0.0 {
                self.tile_size / iw
            } else {
                1.0
            };
            return Some((
                Affine::scale_non_uniform(s, s),
                Rect::new(0.0, 0.0, self.w, self.h),
            ));
        }
        let (sx, sy) = match self.fit {
            2 => (self.w / iw, self.h / ih),
            1 => {
                let s = (self.w / iw).min(self.h / ih);
                (s, s)
            }
            _ => {
                let s = (self.w / iw).max(self.h / ih);
                (s, s)
            }
        };
        let (dw, dh) = (iw * sx, ih * sy);
        let (ox, oy) = ((self.w - dw) / 2.0, (self.h - dh) / 2.0);
        let dest =
            Rect::new(ox, oy, ox + dw, oy + dh).intersect(Rect::new(0.0, 0.0, self.w, self.h));
        (dest.width() > 0.0 && dest.height() > 0.0).then(|| {
            (
                Affine::translate((ox, oy)) * Affine::scale_non_uniform(sx, sy),
                dest,
            )
        })
    }

    pub fn stroke_path(&self) -> Option<BezPath> {
        if self.stroke_width <= 0.0 || self.stroke[3] <= 0.0 {
            return None;
        }
        let i = (1.0 - self.stroke_place) * self.stroke_width / 2.0;
        let inner = Item {
            x: 0.0,
            y: 0.0,
            w: (self.w - 2.0 * i).max(0.0),
            h: (self.h - 2.0 * i).max(0.0),
            radii: self
                .radii
                .map(|r| if r > 0.0 { (r - i).max(0.0) } else { 0.0 }),
            rotation: 0.0,
            ..*self
        };
        if self.dash[0] > 0.0 && self.kind != Kind::Ellipse && !self.rounded() {
            if self.dotted {
                if self.dotted_round() {
                    return Some(self.side_round_dots(i));
                }
                return Some(self.side_square_dots(i));
            }
            return Some(self.side_dashes(i));
        }
        let mut p = inner.path();
        p.apply_affine(Affine::translate((i, i)));
        if self.dash[0] > 0.0 {
            let tl_arc = if self.kind == Kind::Ellipse {
                0.0
            } else {
                std::f64::consts::FRAC_PI_2 * inner.used_radii().top_left
            };
            return Some(self.closed_border_dash(p, tl_arc));
        }
        Some(p)
    }

    fn side_square_dots(&self, inset: f64) -> BezPath {
        let half = self.stroke_width / 2.0;
        let (x0, y0) = (inset, inset);
        let (x1, y1) = (self.w - inset, self.h - inset);
        let sides = [
            ((x0 - half, y0), (x1 + half, y0)),
            ((x1, y0 - half), (x1, y1 + half)),
            ((x0 - half, y1), (x1 + half, y1)),
            ((x0, y0 - half), (x0, y1 + half)),
        ];
        let w = self.dash[0].max(0.01);
        let p = 2.0 * w;
        let mut out = BezPath::new();
        for (a, b) in sides {
            let dx = b.0 - a.0;
            let dy = b.1 - a.1;
            let len = dx.abs() + dy.abs();
            if len <= p {
                out.move_to(a);
                out.line_to(b);
                continue;
            }
            let ux = dx / len;
            let uy = dy / len;
            let mut seg = |s0: f64, s1: f64| {
                let s0 = s0.clamp(0.0, len);
                let s1 = s1.clamp(0.0, len);
                if s1 > s0 {
                    out.move_to((a.0 + ux * s0, a.1 + uy * s0));
                    out.line_to((a.0 + ux * s1, a.1 + uy * s1));
                }
            };
            let rem = len % p;
            let exact = rem < 1e-6 || (p - rem) < 1e-6;
            let dot = self.stroke_width;
            seg(0.0, dot);
            seg(len - dot, len);
            if exact {
                let n = (len / p).round() as usize;
                for k in 0..n {
                    let s0 = w * 0.5 + (k as f64) * p;
                    seg(s0, s0 + dot);
                }
            } else {
                let n = ((len / p).floor() as isize - 1).max(0) as usize;
                let start = ((3.0 * w + rem) * 0.5).floor();
                for k in 0..n {
                    let s0 = start + (k as f64) * p;
                    seg(s0, s0 + dot);
                }
            }
        }
        out
    }

    fn side_round_dots(&self, inset: f64) -> BezPath {
        let (x0, y0) = (inset, inset);
        let (x1, y1) = (self.w - inset, self.h - inset);
        let sides = [
            ((x0, y0), (x1, y0)),
            ((x1, y0), (x1, y1)),
            ((x0, y1), (x1, y1)),
            ((x0, y0), (x0, y1)),
        ];
        let w = self.dash[0].max(0.01);
        let mut out = BezPath::new();
        for (a, b) in sides {
            let dx = b.0 - a.0;
            let dy = b.1 - a.1;
            let len = dx.abs() + dy.abs();
            let full = len + w;
            let Some(pattern) = border_dash(full, w, w) else {
                out.move_to(a);
                out.line_to(b);
                continue;
            };
            let count = ((full + pattern[1]) / (pattern[0] + pattern[1]))
                .round()
                .max(2.0) as usize;
            let ux = if len > 0.0 { dx / len } else { 0.0 };
            let uy = if len > 0.0 { dy / len } else { 0.0 };
            for k in 0..count {
                let t = k as f64 / (count - 1) as f64;
                let cx = a.0 + dx * t;
                let cy = a.1 + dy * t;
                out.move_to((cx - ux * 0.005, cy - uy * 0.005));
                out.line_to((cx + ux * 0.005, cy + uy * 0.005));
            }
        }
        out
    }

    fn closed_border_dash(&self, p: BezPath, tl_arc: f64) -> BezPath {
        let perim = p.perimeter(0.1);
        if self.dotted {
            let w = self.dash[0].max(0.01);
            let period = (w * 2.0).max(0.02);
            if perim <= period {
                return p;
            }
            let n = (perim / period).round().max(1.0);
            let step = perim / n;
            let offset = (step - (tl_arc % step)) % step;
            let pattern = if self.dotted_round() {
                [0.01, (step - 0.01).max(0.01)]
            } else {
                let d = w.min(step * 0.5);
                [d, (step - d).max(0.01)]
            };
            return vello::kurbo::dash(p.iter(), offset, &pattern).collect();
        }
        let period = self.dash[0] + self.dash[1];
        if period <= 0.0 || perim <= period {
            return p;
        }
        let n = (perim / period).round().max(1.0);
        let step = perim / n;
        let offset = (step - (tl_arc % step)) % step;
        let pattern = if step > self.dash[0] + 0.01 {
            [self.dash[0], step - self.dash[0]]
        } else {
            let k = step / period;
            [self.dash[0] * k, (self.dash[1] * k).max(0.01)]
        };
        vello::kurbo::dash(p.iter(), offset, &pattern).collect()
    }

    fn side_dashes(&self, inset: f64) -> BezPath {
        let half = self.stroke_width / 2.0;
        let (x0, y0) = (inset, inset);
        let (x1, y1) = (self.w - inset, self.h - inset);
        let sides = [
            ((x0 - half, y0), (x1 + half, y0)),
            ((x1, y0 - half), (x1, y1 + half)),
            ((x0 - half, y1), (x1 + half, y1)),
            ((x0, y0 - half), (x0, y1 + half)),
        ];
        let mut out = BezPath::new();
        for (a, b) in sides {
            let len = (b.0 - a.0).abs() + (b.1 - a.1).abs();
            let mut line = BezPath::new();
            line.move_to(a);
            line.line_to(b);
            match border_dash(len, self.dash[0], self.dash[1]) {
                Some(pattern) => out.extend(
                    vello::kurbo::dash(line.iter(), 0.0, &pattern).take(MAX_DASH_ELEMENTS / 4),
                ),
                None => out.extend(line),
            }
        }
        out
    }
}

pub fn border_dash(length: f64, dash: f64, gap: f64) -> Option<[f64; 2]> {
    if !length.is_finite() || !dash.is_finite() || !gap.is_finite() {
        return None;
    }
    let dash = dash.max(0.0);
    let gap = gap.max(0.0);
    if dash <= 0.0 || length <= dash * 2.0 {
        return None;
    }
    let (dash, gap) = if dash + gap < MIN_DASH_PERIOD {
        let k = MIN_DASH_PERIOD / (dash + gap);
        (dash * k, gap * k)
    } else {
        (dash, gap)
    };
    if length <= dash * 2.0 {
        return None;
    }
    let two = dash * 2.0 + gap;
    if length <= two {
        let k = length / two;
        return Some([dash * k, (gap * k).max(0.01)]);
    }
    let fewer = ((length + gap) / (dash + gap)).floor();
    let more = fewer + 1.0;
    let fewer_gap = (length - fewer * dash) / (fewer - 1.0);
    let more_gap = (length - more * dash) / fewer;
    let pick = if more_gap <= 0.0 || (fewer_gap - gap).abs() < (more_gap - gap).abs() {
        fewer_gap
    } else {
        more_gap
    };
    Some([dash, pick.max(0.01)])
}

pub fn parse(data: &[f32]) -> Vec<Item> {
    data.as_chunks::<STRIDE>()
        .0
        .iter()
        .map(|raw| {
            let mut c = [0.0f32; STRIDE];
            for (dst, &src) in c.iter_mut().zip(raw.iter()) {
                *dst = finite_f32(src);
            }
            Item {
                kind: match c[0] as u32 {
                    1 => Kind::Ellipse,
                    2 => Kind::PushClip,
                    3 => Kind::PopClip,
                    4 => Kind::Path,
                    5 => Kind::Text,
                    6 => Kind::Shadow,
                    7 => Kind::InnerShadow,
                    8 => Kind::Image,
                    9 => Kind::Filter,
                    10 => Kind::Backdrop,
                    11 => Kind::Blend,
                    _ => Kind::Rect,
                },
                path_index: match c[0] as u32 {
                    4 | 5 => c[5] as usize,
                    8 if c[32] >= 1.0 => c[32] as usize - 1,
                    8 => usize::MAX,
                    _ => 0,
                },
                x: c[1] as f64,
                y: c[2] as f64,
                w: c[3] as f64,
                h: c[4] as f64,
                radius: if matches!(c[0] as u32, 4 | 5) {
                    0.0
                } else {
                    c[5] as f64
                },
                rotation: c[6] as f64,
                opacity: c[7],
                fill: if c[0] as u32 == 8 {
                    [0.0; 4]
                } else {
                    [c[8], c[9], c[10], c[11] * c[7]]
                },
                stroke_width: if matches!(c[0] as u32, 9..=11) {
                    0.0
                } else {
                    c[12] as f64
                },
                stroke: if matches!(c[0] as u32, 9..=11) {
                    [0.0; 4]
                } else {
                    [c[13], c[14], c[15], c[16] * c[7]]
                },
                shadow: (c[24] > 0.0 && !matches!(c[0] as u32, 9..=11)).then(|| Shadow {
                    dx: c[17] as f64,
                    dy: c[18] as f64,
                    blur: c[19] as f64,
                    spread: c[20] as f64,
                    color: [c[21], c[22], c[23], c[24] * c[7]],
                }),
                radii: {
                    let r = if matches!(c[0] as u32, 4 | 5) {
                        0.0
                    } else {
                        c[5] as f64
                    };
                    let corner = |v: f32| if v < 0.0 { r } else { v as f64 };
                    [r, corner(c[25]), corner(c[26]), corner(c[27])]
                },
                stroke_place: (c[28] as f64).clamp(0.0, 2.0),
                dash: [c[29] as f64, c[30] as f64],
                dotted: c[31] > 0.0,
                gradient: (c[32] >= 1.0 && c[0] as u32 != 8).then(|| c[32] as usize - 1),
                fit: if c[0] as u32 == 8 { c[8] as u8 } else { 0 },
                pixelated: c[0] as u32 == 8 && c[9] > 0.0,
                tile_size: if c[0] as u32 == 8 {
                    c[10].max(0.0) as f64
                } else {
                    0.0
                },
                clip_shape: if c[0] as u32 == 8 {
                    c[11].max(0.0) as usize
                } else {
                    0
                },
                blur: if matches!(c[0] as u32, 9 | 10) {
                    c[19] as f64
                } else {
                    0.0
                },
                color_filter: (matches!(c[0] as u32, 9 | 10) && c[12] > 0.0).then_some(
                    ColorFilter {
                        saturate: c[13].max(0.0),
                        grayscale: c[14].clamp(0.0, 1.0),
                        brightness: c[15].max(0.0),
                        sepia: c[16].clamp(0.0, 1.0),
                        invert: c[17].clamp(0.0, 1.0),
                        hue_rotate: c[18],
                    },
                ),
                blend_mode: if c[0] as u32 == 11 {
                    (c[1].max(0.0) as u8).min(15)
                } else {
                    0
                },
            }
        })
        .collect()
}

pub fn parse_paths(table: &str, items: &[Item]) -> Vec<PathData> {
    use std::collections::HashMap;
    use vello::kurbo::Cap;
    let mut boxes = vec![None; table.lines().count()];
    for it in items.iter().filter(|i| i.kind == Kind::Path) {
        if let Some(b) = boxes.get_mut(it.path_index) {
            *b = Some((it.w, it.h));
        }
    }
    let mut parsed: HashMap<&str, BezPath> = HashMap::new();
    table
        .lines()
        .enumerate()
        .map(|(i, line)| {
            let (head, d) = line.split_once('|').unwrap_or(("", line));
            let f: Vec<&str> = head.split_whitespace().collect();
            let num = |k: usize| f.get(k).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
            let mut path = parsed
                .entry(d)
                .or_insert_with(|| BezPath::from_svg(d).unwrap_or_default())
                .clone();
            let (vw, vh) = (num(2), num(3));
            let non_uniform = f.get(7) == Some(&"none");
            let mut scale = 1.0;
            let mut raw = None;
            let mut vb_transform = None;
            if let (true, Some((w, h))) = (vw > 0.0 && vh > 0.0, boxes[i]) {
                if non_uniform {
                    let sx = w / vw;
                    let sy = h / vh;
                    scale = sx.max(sy);
                    let tx = -num(0) * sx;
                    let ty = -num(1) * sy;
                    let af = Affine::new([sx, 0.0, 0.0, sy, tx, ty]);
                    raw = Some(path.clone());
                    vb_transform = Some(af);
                    path.apply_affine(af);
                } else {
                    let s = (w / vw).min(h / vh);
                    scale = s;
                    let tx = (w - vw * s) / 2.0 - num(0) * s;
                    let ty = (h - vh * s) / 2.0 - num(1) * s;
                    path.apply_affine(Affine::new([s, 0.0, 0.0, s, tx, ty]));
                }
            }
            PathData {
                path,
                raw,
                vb_transform,
                scale,
                even_odd: f.get(4) == Some(&"evenodd"),
                cap: match f.get(5) {
                    Some(&"butt") => Cap::Butt,
                    Some(&"square") => Cap::Square,
                    _ => Cap::Round,
                },
                join: match f.get(6) {
                    Some(&"miter") => Join::Miter,
                    Some(&"bevel") => Join::Bevel,
                    _ => Join::Round,
                },
            }
        })
        .collect()
}

pub fn parse_texts(table: &str) -> Vec<TextData> {
    table
        .lines()
        .map(|line| {
            if let Some(rest) = line.strip_prefix("g ") {
                return parse_shaped(rest);
            }
            let mut groups = line.split('|');
            let head: Vec<f32> = groups
                .next()
                .unwrap_or("")
                .split_whitespace()
                .filter_map(|v| v.parse().ok())
                .collect();
            let mut glyphs = Vec::new();
            for g in groups {
                let nums: Vec<f32> = g
                    .split_whitespace()
                    .filter_map(|v| v.parse().ok())
                    .collect();
                let Some((&baseline, rest)) = nums.split_first() else {
                    continue;
                };
                for [cp, x] in rest.as_chunks::<2>().0 {
                    glyphs.push((*cp as u32, *x, baseline));
                }
            }
            TextData {
                weight: head.first().copied().unwrap_or(400.0) as u16,
                size: head.get(1).copied().unwrap_or(16.0),
                glyphs,
                shaped: Vec::new(),
            }
        })
        .collect()
}

fn parse_shaped(line: &str) -> TextData {
    let mut groups = line.split('|');
    let size = groups
        .next()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(16.0);
    let mut shaped = Vec::new();
    for g in groups {
        let nums: Vec<f32> = g
            .split_whitespace()
            .filter_map(|v| v.parse().ok())
            .collect();
        let Some((&baseline, rest)) = nums.split_first() else {
            continue;
        };
        for [font, id, x, y] in rest.as_chunks::<4>().0 {
            if *font < 0.0 || *id < 0.0 {
                continue;
            }
            shaped.push(ShapedGlyph {
                font: *font as usize,
                id: *id as u32,
                x: *x,
                baseline,
                dy: *y - baseline,
            });
        }
    }
    TextData {
        weight: 400,
        size,
        glyphs: Vec::new(),
        shaped,
    }
}

pub fn parse_gradients(table: &str) -> Vec<GradientData> {
    table
        .lines()
        .map(|line| {
            let mut groups = line.split('|');
            let head: Vec<&str> = groups.next().unwrap_or("").split_whitespace().collect();
            let num = |k: usize| {
                head.get(k)
                    .and_then(|v| v.parse::<f64>().ok())
                    .unwrap_or(0.0)
            };
            let stops = groups
                .filter_map(|g| {
                    let v: Vec<f32> = g
                        .split_whitespace()
                        .filter_map(|x| x.parse().ok())
                        .collect();
                    (v.len() == 5).then(|| (v[0], [v[1], v[2], v[3], v[4]]))
                })
                .collect();
            GradientData {
                kind: match head.first() {
                    Some(&"radial") => GradientKind::Radial,
                    Some(&"conic") => GradientKind::Conic,
                    _ => GradientKind::Linear,
                },
                angle: num(1),
                cx: num(2),
                cy: num(3),
                radius: num(4),
                stops,
            }
        })
        .collect()
}

impl Scene {
    pub fn parse(data: &[f32], paths: &str) -> Self {
        Self::parse_tables(data, paths, "", "")
    }

    pub fn parse_with_texts(data: &[f32], paths: &str, texts: &str) -> Self {
        Self::parse_tables(data, paths, texts, "")
    }

    pub fn parse_tables(data: &[f32], paths: &str, texts: &str, gradients: &str) -> Self {
        let items = parse(data);
        let paths = parse_paths(paths, &items);
        let texts = parse_texts(texts);
        let gradients = parse_gradients(gradients);
        Self {
            items,
            paths,
            texts,
            gradients,
            images: Vec::new(),
            fonts: Vec::new(),
        }
    }

    pub fn picture(&self, it: &Item) -> Option<&Picture> {
        self.images.get(it.path_index)?.as_deref()
    }

    pub fn fill_gradient(&self, it: &Item) -> Option<(vello::peniko::Gradient, Affine)> {
        let g = self.gradients.get(it.gradient?)?;
        g.brush(it.w, it.h, it.opacity)
    }
}

/// Finds the index of the matching `Kind::PopClip` for a layer pushed at `start`
/// (`Kind::PushClip`, `Kind::Filter`, or `Kind::Blend`), or `items.len()` if unclosed.
pub fn matching_pop(items: &[Item], start: usize) -> usize {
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

pub fn encode_gpu(scene: &mut vello::Scene, s: &Scene, fonts: &crate::text::Fonts, view: Affine) {
    encode_gpu_with_options(scene, s, fonts, view, true);
}

/// Encodes `s` into `scene` under `view`. When `snap_baselines` is `false`, glyph baselines stay
/// in unrounded world coordinates so a cached scene scaled later via `vello::Scene::append` does
/// not quantize text to 1× world integers before zooming.
pub fn encode_gpu_with_options(
    scene: &mut vello::Scene,
    s: &Scene,
    fonts: &crate::text::Fonts,
    view: Affine,
    snap_baselines: bool,
) {
    let mut layer_depth: usize = 0;
    for it in &s.items {
        match it.kind {
            Kind::PopClip => {
                if layer_depth > 0 {
                    layer_depth -= 1;
                    scene.pop_layer();
                }
            }
            Kind::Filter | Kind::PushClip | Kind::Blend => {
                encode_gpu_item(scene, s, fonts, it, view, snap_baselines);
                layer_depth += 1;
            }
            _ => encode_gpu_item(scene, s, fonts, it, view, snap_baselines),
        }
    }
    for _ in 0..layer_depth {
        scene.pop_layer();
    }
}

pub fn encode_gpu_item(
    scene: &mut vello::Scene,
    s: &Scene,
    fonts: &crate::text::Fonts,
    it: &Item,
    view: Affine,
    snap_baselines: bool,
) {
    use vello::{
        kurbo::Stroke,
        peniko::{Color, Fill},
    };
    let t = view * it.transform();
    match it.kind {
        Kind::Path => {
            let Some(p) = s.paths.get(it.path_index) else {
                return;
            };
            let fill_rule = if p.even_odd {
                Fill::EvenOdd
            } else {
                Fill::NonZero
            };
            if let Some((g, bt)) = s.fill_gradient(it) {
                scene.fill(fill_rule, t, &g, Some(bt), &p.path);
            } else if it.fill[3] > 0.0 {
                scene.fill(fill_rule, t, Color::new(it.fill), None, &p.path);
            }
            if it.stroke_width > 0.0 && it.stroke[3] > 0.0 {
                if let (Some(raw), Some(vbt)) = (&p.raw, p.vb_transform) {
                    let st = Stroke::new(it.stroke_width)
                        .with_caps(p.cap)
                        .with_join(p.join);
                    let line = it.dashed(raw.clone(), 1.0);
                    scene.stroke(&st, t * vbt, Color::new(it.stroke), None, &line);
                } else {
                    let st = Stroke::new(it.stroke_width * p.scale)
                        .with_caps(p.cap)
                        .with_join(p.join);
                    let line = it.dashed(p.path.clone(), p.scale);
                    scene.stroke(&st, t, Color::new(it.stroke), None, &line);
                }
            }
        }
        Kind::Text => {
            let Some(run) = s.texts.get(it.path_index) else {
                return;
            };
            if !run.shaped.is_empty() {
                if it.fill[3] <= 0.0 {
                    return;
                }
                for glyphs in run.font_runs() {
                    let Some(data) = s.fonts.get(glyphs[0].font) else {
                        continue;
                    };
                    scene
                        .draw_glyphs(data)
                        .font_size(run.size)
                        .transform(t)
                        .hint(false)
                        .brush(Color::new(it.fill))
                        .draw(
                            Fill::NonZero,
                            glyphs.iter().map(|g| vello::Glyph {
                                id: g.id,
                                x: g.x,
                                y: if snap_baselines {
                                    crate::text::snap_baseline(t.as_coeffs(), g.baseline)
                                } else {
                                    g.baseline
                                } + g.dy,
                            }),
                        );
                }
                return;
            }
            let Some(face) = fonts.face(run.weight) else {
                return;
            };
            if it.fill[3] <= 0.0 {
                return;
            }
            scene
                .draw_glyphs(&face.data)
                .font_size(run.size)
                .transform(t)
                .hint(false)
                .brush(Color::new(it.fill))
                .draw(
                    Fill::NonZero,
                    run.glyphs.iter().map(|&(cp, x, y)| vello::Glyph {
                        id: face.glyph(cp),
                        x,
                        y: if snap_baselines {
                            crate::text::snap_baseline(t.as_coeffs(), y)
                        } else {
                            y
                        },
                    }),
                );
        }
        Kind::PopClip | Kind::Backdrop => {}
        Kind::Filter => {
            scene.push_layer(
                Fill::NonZero,
                vello::peniko::Mix::Normal,
                1.0,
                Affine::IDENTITY,
                &Rect::new(-1e9, -1e9, 1e9, 1e9),
            );
        }
        Kind::Blend => {
            scene.push_layer(
                Fill::NonZero,
                vello_mix(it.blend_mode),
                1.0,
                Affine::IDENTITY,
                &Rect::new(-1e9, -1e9, 1e9, 1e9),
            );
        }
        Kind::Image => {
            let Some(pic) = s.picture(it) else {
                return;
            };
            let Some((pt, dest)) = it.image_placement(pic.width.into(), pic.height.into()) else {
                return;
            };
            let clip = if it.clip_shape == 1 {
                let el = Item {
                    kind: Kind::Ellipse,
                    ..*it
                };
                scene.push_clip_layer(Fill::NonZero, t, &el.path());
                true
            } else if it.clip_shape >= 2 {
                if let Some(p) = s.paths.get(it.clip_shape - 2) {
                    let rule = if p.even_odd {
                        Fill::EvenOdd
                    } else {
                        Fill::NonZero
                    };
                    scene.push_clip_layer(rule, t, &p.path);
                    true
                } else {
                    false
                }
            } else if it.rounded() {
                scene.push_clip_layer(Fill::NonZero, t, &it.path());
                true
            } else {
                false
            };
            let brush = vello::peniko::ImageBrush {
                image: pic.gpu().clone(),
                sampler: vello::peniko::ImageSampler::new()
                    .with_extend(if it.fit == 3 {
                        vello::peniko::Extend::Repeat
                    } else {
                        vello::peniko::Extend::Pad
                    })
                    .with_quality(if it.pixelated {
                        vello::peniko::ImageQuality::Low
                    } else {
                        vello::peniko::ImageQuality::Medium
                    })
                    .with_alpha(it.opacity),
            };
            scene.fill(Fill::NonZero, t, &brush, Some(pt), &dest);
            if clip {
                scene.pop_layer();
            }
        }
        Kind::InnerShadow => {
            if let Some((shape, rect, radius, std_dev, c)) = it.inner_shadow_geometry() {
                scene.draw_blurred_rounded_rect_in(
                    &shape,
                    t,
                    rect,
                    Color::new(c),
                    radius,
                    std_dev,
                    true,
                );
            }
        }
        Kind::PushClip => {
            paint_gpu(scene, s, it, t, Color::new);
            scene.push_clip_layer(Fill::NonZero, t, &it.clip_path());
        }
        _ => paint_gpu(scene, s, it, t, Color::new),
    }
}

fn paint_gpu(
    scene: &mut vello::Scene,
    s: &Scene,
    it: &Item,
    t: Affine,
    color: fn([f32; 4]) -> vello::peniko::Color,
) {
    use vello::peniko::Fill;
    if let Some((r, radius, std_dev, c)) = it.shadow_geometry() {
        scene.draw_blurred_rounded_rect(t, r, color(c), radius, std_dev);
    }
    if let Some((g, bt)) = s.fill_gradient(it) {
        scene.fill(Fill::NonZero, t, &g, Some(bt), &it.fill_path());
    } else if it.fill[3] > 0.0 {
        scene.fill(Fill::NonZero, t, color(it.fill), None, &it.fill_path());
    }
    if let Some(p) = it.stroke_path() {
        scene.stroke(&it.box_stroke(), t, color(it.stroke), None, &p);
    }
}
