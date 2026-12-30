import { z } from "zod";
import { pathError } from "./path.js";
import { vectorNetworkError } from "./vectorNetwork.js";

export const FORMAT = "paprika/1" as const;

export const GRADIENT_COLOR_MSG =
  'a color cannot be a CSS gradient or url(); use the structured gradient field, e.g. gradient: {type: "linear", angle: 90, stops: [{color: "#fff", offset: 0}, {color: "#000", offset: 1}]}';

export const ColorValue = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => !/[;{}<>]/.test(v), "a color cannot contain ; { } < >");

export const BLEND_MODES = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;

export const BlendMode = z.enum(BLEND_MODES);
export type BlendMode = z.infer<typeof BlendMode>;

export const GradientStop = z.object({
  color: ColorValue,
  offset: z.number().min(0).max(1),
});

export const Gradient = z.object({
  type: z.enum(["linear", "radial", "conic"]),
  angle: z.number().min(-3600).max(3600).default(180),
  cx: z.number().min(0).max(1).default(0.5),
  cy: z.number().min(0).max(1).default(0.5),
  radius: z.number().min(0).max(2).default(0.5),
  stops: z.array(GradientStop).min(2).max(12),
});

const ImageSrc = z
  .string()
  .max(5_000_000)
  .refine((v) => /^(https?:|data:image\/)/.test(v) || /^\$[\w.-]+$/.test(v), "src must be http(s), data:image/ or $asset");

const EmbedSrc = z
  .string()
  .max(5_000_000)
  .refine(
    (v) =>
      /^(https?:|data:video\/|data:application\/json\b|data:application\/octet-stream\b|data:application\/x-rive\b)/.test(v) ||
      (/^\/api\/code-components\/preview\?/.test(v) && !v.includes("..") && !/[\x00-\x1f\x7f]/.test(v)) ||
      /^\$[\w.-]+$/.test(v),
    "src must be http(s), data:video/, data:application/json, data:application/octet-stream, data:application/x-rive, /api/code-components/preview?..., or $asset",
  );

export const EmbedKind = z.enum(["video", "lottie", "rive", "code"]);
export type EmbedKind = z.infer<typeof EmbedKind>;

export const CodePropValue = z.union([z.string().max(4000), z.number(), z.boolean(), z.null()]);
export type CodePropValue = z.infer<typeof CodePropValue>;

const CODE_PREVIEW_PREFIX = "/api/code-components/preview?";

/** Checks whether a string is an accepted code-component preview URL (`http(s)` or Paprika's built-in preview route). */
export function isValidCodePreviewUrl(raw: string): boolean {
  const t = raw.trim();
  if (t.startsWith("http://") || t.startsWith("https://")) return true;
  return t.startsWith(CODE_PREVIEW_PREFIX) && !t.includes("..") && !/[\x00-\x1f\x7f]/.test(t);
}

/** Appends live scalar props to a built-in preview route or Storybook `iframe.html` URL. */
export function buildCodePreviewUrlWithProps(rawSrc: string, props?: Record<string, CodePropValue>): string {
  const trimmed = rawSrc.trim();
  if (!props || Object.keys(props).length === 0) return trimmed;
  if (trimmed.startsWith(CODE_PREVIEW_PREFIX)) {
    const base = new URL(trimmed, "http://paprika.local");
    base.searchParams.set("props", JSON.stringify(props));
    return `${base.pathname}${base.search}`;
  }
  try {
    const u = new URL(trimmed);
    if (u.pathname.endsWith("/iframe.html") && !u.searchParams.has("args")) {
      const pairs = Object.entries(props)
        .filter(([, v]) => v !== null)
        .map(([k, v]) => `${k}:${String(v)}`);
      if (pairs.length > 0) u.searchParams.set("args", pairs.join(";"));
    }
    return u.toString();
  } catch {
    return trimmed;
  }
}

const CodeComponentName = z
  .string()
  .min(1)
  .max(120)
  .refine((v) => /^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(v), "component must be a valid component identifier");

const CodeModulePath = z
  .string()
  .min(1)
  .max(300)
  .refine((v) => !v.includes("..") && !/[\x00-\x1f\x7f\\]/.test(v) && !v.startsWith("/"), "modulePath must be a repo-relative path");

export const CodeProps = z
  .record(z.string().min(1).max(120), CodePropValue)
  .refine((r) => Object.keys(r).length <= 64, "props supports at most 64 entries");

export const ImageFillFit = z.enum(["cover", "contain", "tile"]);
export type ImageFillFit = z.infer<typeof ImageFillFit>;

const PaintLayerBase = {
  opacity: z.number().min(0).max(1).default(1),
  blendMode: BlendMode.default("normal"),
  visible: z.boolean().default(true),
};

export const SolidPaintLayer = z.object({
  kind: z.literal("solid"),
  color: ColorValue,
  ...PaintLayerBase,
});

export const GradientPaintLayer = z.object({
  kind: z.literal("gradient"),
  gradient: Gradient,
  ...PaintLayerBase,
});

export const ImagePaintLayer = z.object({
  kind: z.literal("image"),
  src: ImageSrc,
  fit: ImageFillFit.default("cover"),
  tileSize: z.number().min(4).max(4096).optional(),
  ...PaintLayerBase,
});

export const NoisePaintLayer = z.object({
  kind: z.literal("noise"),
  amount: z.number().min(0).max(1).default(0.25),
  scale: z.number().min(0.25).max(8).default(1),
  monochrome: z.boolean().default(true),
  seed: z.number().int().min(0).max(999_999).default(1),
  ...PaintLayerBase,
});

export const MeshPoint = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  color: ColorValue,
});
export type MeshPoint = z.infer<typeof MeshPoint>;

export const MeshPaintLayer = z.object({
  kind: z.literal("mesh"),
  points: z.array(MeshPoint).min(2).max(16),
  smoothness: z.number().min(0.5).max(6).default(2),
  ...PaintLayerBase,
});

export const HalftoneShape = z.enum(["dot", "line", "diamond"]);
export type HalftoneShape = z.infer<typeof HalftoneShape>;

export const HalftonePaintLayer = z.object({
  kind: z.literal("halftone"),
  color: ColorValue.default("#000000"),
  background: ColorValue.optional(),
  size: z.number().min(4).max(64).default(12),
  density: z.number().min(0.05).max(0.95).default(0.45),
  angle: z.number().min(-180).max(180).default(45),
  shape: HalftoneShape.default("dot"),
  ...PaintLayerBase,
});

export const WarpStyle = z.enum(["fluid", "wave", "swirl"]);
export type WarpStyle = z.infer<typeof WarpStyle>;

export const WarpPaintLayer = z.object({
  kind: z.literal("warp"),
  colors: z.array(ColorValue).min(2).max(4),
  style: WarpStyle.default("fluid"),
  amplitude: z.number().min(0).max(2).default(0.45),
  frequency: z.number().min(0.5).max(8).default(2),
  seed: z.number().int().min(0).max(999_999).default(1),
  ...PaintLayerBase,
});

export const PaintLayer = z.discriminatedUnion("kind", [
  SolidPaintLayer,
  GradientPaintLayer,
  ImagePaintLayer,
  NoisePaintLayer,
  MeshPaintLayer,
  HalftonePaintLayer,
  WarpPaintLayer,
]);
export type SolidPaintLayer = z.infer<typeof SolidPaintLayer>;
export type GradientPaintLayer = z.infer<typeof GradientPaintLayer>;
export type ImagePaintLayer = z.infer<typeof ImagePaintLayer>;
export type NoisePaintLayer = z.infer<typeof NoisePaintLayer>;
export type MeshPaintLayer = z.infer<typeof MeshPaintLayer>;
export type HalftonePaintLayer = z.infer<typeof HalftonePaintLayer>;
export type WarpPaintLayer = z.infer<typeof WarpPaintLayer>;
export type PaintLayer = z.infer<typeof PaintLayer>;
export const PaintLayers = z.array(PaintLayer).min(1).max(8);

const HREF_MSG = "href must be a relative URL, #hash, http(s), mailto: or tel:";

export function safeHref(v: string): boolean {
  if (!v || /[\x00-\x1f\x7f\s<>"']/.test(v)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return /^(https?:|mailto:|tel:)/i.test(v);
  return true;
}

const Href = z.string().min(1).max(2000).refine(safeHref, HREF_MSG);

function forward(ctx: { issues: unknown[] }, issues: unknown[]): void {
  ctx.issues.push(...issues);
}

const SIZE_MSG =
  'width and height take a number (0..100000), "hug" or "fill"; "$token" values are not accepted here (tokens work for padding, gap, radius, stroke width...)';
const sizeNumber = z.number().min(0).max(100_000);

export const Size = z.unknown().transform((v, ctx): number | "hug" | "fill" => {
  if (v === "hug" || v === "fill") return v;
  if (typeof v === "number") {
    const parsed = sizeNumber.safeParse(v);
    if (parsed.success) return parsed.data;
    forward(ctx, parsed.error.issues);
    return z.NEVER;
  }
  ctx.issues.push({ code: "custom", message: SIZE_MSG, input: v });
  return z.NEVER;
});

const lengthToken = z.string().regex(/^\$[\w.-]+$/);
const fontWeightValue = z.union([z.number().int().min(100).max(900), lengthToken]);

function lengthNumber(min?: number, max?: number) {
  let n = z.number();
  if (min !== undefined) n = n.min(min);
  if (max !== undefined) n = n.max(max);
  return n;
}

function lengthValue(min?: number, max?: number, rangeMsg?: string) {
  const num = lengthNumber(min, max);
  return z.unknown().check((ctx) => {
    const v = ctx.value;
    if (typeof v === "string" && /^\$[\w.-]+$/.test(v)) return;
    const parsed = num.safeParse(v);
    if (!parsed.success) {
      const issues = rangeMsg
        ? parsed.error.issues.map((i) => (i.code === "too_big" || i.code === "too_small" ? { ...i, message: rangeMsg } : i))
        : parsed.error.issues;
      (ctx.issues as typeof parsed.error.issues).push(...issues);
    }
  }).transform((v): number | string => v as number | string);
}

const LINE_HEIGHT_MSG =
  "lineHeight is a unitless multiplier of fontSize between 0 and 10 (e.g. 1.4), not pixels; for a 22px line on 16px text use 1.375";

const lineHeightValue = (() => {
  const base = lengthValue(0, 10, LINE_HEIGHT_MSG);
  return z.unknown().transform((v, ctx): number | string => {
    if (v === "auto") return "auto";
    const parsed = base.safeParse(v);
    if (parsed.success) return parsed.data;
    forward(ctx, parsed.error.issues);
    return z.NEVER;
  });
})();

export const FontStyle = z.enum(["normal", "italic"]);
export type FontStyle = z.infer<typeof FontStyle>;

export const OpenTypeTag = z.string().regex(/^[A-Za-z0-9_ +-]{4}$/, "OpenType tag must be 4 characters in [A-Za-z0-9_ +-]");

export const FontAxes = z
  .record(OpenTypeTag, z.number().min(-10_000).max(10_000))
  .refine((o) => Object.keys(o).length <= 16, "at most 16 variable font axes");
export type FontAxes = z.infer<typeof FontAxes>;

export const FontFeatures = z
  .record(OpenTypeTag, z.union([z.boolean(), z.number().int().min(0).max(99)]))
  .refine((o) => Object.keys(o).length <= 24, "at most 24 OpenType features");
export type FontFeatures = z.infer<typeof FontFeatures>;

const padLength = lengthValue(0);

const PADDING_MSG =
  'layout.padding takes one value (all sides), [vertical, horizontal] or [top, right, bottom, left]; each a number or "$token"';

type Pad = number | string;

const paddingValue = z.unknown().transform((v, ctx): Pad | [Pad, Pad, Pad, Pad] => {
  const fail = (): never => {
    ctx.issues.push({ code: "custom", message: PADDING_MSG, input: v });
    return z.NEVER;
  };
  if (Array.isArray(v)) {
    if (v.length !== 2 && v.length !== 4) return fail();
    const parsed = z.tuple(v.map(() => padLength) as [typeof padLength, typeof padLength]).safeParse(v);
    if (!parsed.success) {
      forward(ctx, parsed.error.issues);
      return z.NEVER;
    }
    const d = parsed.data as [Pad, Pad, Pad, Pad] | [Pad, Pad];
    return d.length === 2 ? [d[0], d[1], d[0], d[1]] : d;
  }
  if (typeof v !== "number" && !(typeof v === "string" && /^\$[\w.-]+$/.test(v))) return fail();
  const parsed = padLength.safeParse(v);
  if (!parsed.success) {
    forward(ctx, parsed.error.issues);
    return z.NEVER;
  }
  return parsed.data;
});
const cornerLength = lengthValue(0);
const cornerRadius = z.union([cornerLength, z.tuple([cornerLength, cornerLength, cornerLength, cornerLength])]).default(0);

export const StrokeStyle = z.enum(["solid", "dashed", "dotted"]);
export const StrokePosition = z.enum(["inside", "center", "outside"]);

export const Stroke = z.object({
  color: ColorValue,
  width: lengthValue(0, 1000),
  style: StrokeStyle.optional(),
  position: StrokePosition.optional(),
});

export const Shadow = z.object({
  x: lengthValue(),
  y: lengthValue(),
  blur: lengthValue(0),
  spread: lengthValue().default(0),
  color: ColorValue,
  inner: z.boolean().optional(),
});

export const ShadowTokenRef = z.string().regex(/^\$[\w.-]+$/, "a shadow token reference must be $name");
export const ShadowValue = z.union([Shadow, z.array(Shadow).min(1).max(8), ShadowTokenRef]);

export const Outline = z.object({
  color: ColorValue,
  width: lengthValue(0, 1000),
  style: StrokeStyle.optional(),
  offset: lengthValue(-1000, 1000).optional(),
});

const FILTER_KEYS = [
  "blur",
  "saturate",
  "grayscale",
  "brightness",
  "sepia",
  "invert",
  "hueRotate",
  "texture",
  "glass",
  "distortion",
] as const;

export const FilterEffects = z
  .object({
    blur: lengthValue(0, 1000).optional(),
    saturate: z.number().min(0).max(10).optional(),
    grayscale: z.number().min(0).max(1).optional(),
    brightness: z.number().min(0).max(10).optional(),
    sepia: z.number().min(0).max(1).optional(),
    invert: z.number().min(0).max(1).optional(),
    hueRotate: z.number().min(-360).max(360).optional(),
    texture: z.number().min(0).max(1).optional(),
    glass: z.number().min(0).max(1).optional(),
    distortion: z.number().min(0).max(1).optional(),
  })
  .check((ctx) => {
    const v = ctx.value as Record<string, unknown> | undefined;
    if (!v || FILTER_KEYS.every((k) => v[k] === undefined)) {
      ctx.issues.push({
        code: "custom",
        message:
          "filter needs at least one of blur, saturate, grayscale, brightness, sepia, invert, hueRotate, texture, glass, distortion",
        input: ctx.value,
      });
    }
  });

export type ShadowSpec = z.infer<typeof Shadow>;

export function listShadows(shadow: ShadowSpec | readonly ShadowSpec[] | string | undefined | null): ShadowSpec[] {
  if (shadow == null || typeof shadow === "string") return [];
  if (Array.isArray(shadow)) return shadow.slice();
  return [shadow as ShadowSpec];
}

export const PropName = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/, "prop name must be [A-Za-z][A-Za-z0-9_]{0,31}");

export const VariantOption = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,40}$/, "variant option must be [A-Za-z0-9_-]{1,40}");

export const ComponentProp = z.object({
  name: PropName,
  type: z.enum(["text", "boolean", "variant"]),
  default: z.union([z.string().max(2000), z.boolean()]).optional(),
  options: z.array(VariantOption).min(1).max(24).optional(),
});

export const Bind = z.object({
  text: PropName.optional(),
  visible: PropName.optional(),
  variant: z.record(PropName, z.union([VariantOption, z.array(VariantOption).min(1).max(24)])).optional(),
});

export const PropValues = z.record(PropName, z.union([z.string().max(2000), z.boolean()]));

const NodeId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "id must be [A-Za-z0-9_-]{1,64}");
export const SlotFills = z.record(PropName, z.array(NodeId).max(40));

const TRACK_MSG = 'a grid track is a number (px), a length "$token", "<n>fr" (like "1fr") or "hug"';
const FR_TRACK = /^(\d+(\.\d+)?|\.\d+)fr$/;

export const GridTrack = z.unknown().transform((v, ctx): number | string => {
  if (v === "hug") return v;
  if (typeof v === "string" && /^\$[\w.-]+$/.test(v)) return v;
  if (typeof v === "string" && FR_TRACK.test(v)) {
    const f = Number.parseFloat(v);
    if (f > 0 && f <= 1000) return v;
  }
  if (typeof v === "number") {
    const parsed = sizeNumber.safeParse(v);
    if (parsed.success) return parsed.data;
    forward(ctx, parsed.error.issues);
    return z.NEVER;
  }
  ctx.issues.push({ code: "custom", message: TRACK_MSG, input: v });
  return z.NEVER;
});

const GridTracks = z.array(GridTrack).min(1).max(24);

export const GridPlace = z.object({
  start: z.number().int().min(1).max(25).optional(),
  span: z.number().int().min(1).max(24).optional(),
});

const GRID_COLUMNS_MSG = 'layout.mode "grid" needs layout.columns, a list of 1 to 24 tracks (like ["1fr", "1fr"])';

export const Layout = z
  .object({
    mode: z.enum(["none", "row", "column", "grid"]).default("none"),
    gap: lengthValue(0).default(0),
    padding: paddingValue.default(0),
    align: z.enum(["start", "center", "end", "stretch"]).default("start"),
    justify: z.enum(["start", "center", "end", "between"]).default("start"),
    wrap: z.boolean().default(false),
    columns: GridTracks.optional(),
    rows: GridTracks.optional(),
    columnGap: lengthValue(0).optional(),
    rowGap: lengthValue(0).optional(),
  })
  .check((ctx) => {
    const v = ctx.value as { mode?: string; columns?: unknown } | undefined;
    if (v?.mode === "grid" && v.columns === undefined) ctx.issues.push({ code: "custom", message: GRID_COLUMNS_MSG, input: ctx.value });
  });

export const InteractionTrigger = z.enum(["click", "hover", "press", "key"]);
export type InteractionTrigger = z.infer<typeof InteractionTrigger>;

export const InteractionAction = z.enum(["navigate", "back", "open-overlay", "close-overlay", "swap-variant", "scroll-to"]);
export type InteractionAction = z.infer<typeof InteractionAction>;

export const OverlayPosition = z.enum(["center", "top", "bottom", "top-left", "top-right"]);
export type OverlayPosition = z.infer<typeof OverlayPosition>;

export const AnimationEasing = z.enum(["linear", "ease-out", "ease-in", "ease-in-out", "spring"]);
export type AnimationEasing = z.infer<typeof AnimationEasing>;

export const FlowTransitionKind = z.enum(["instant", "dissolve", "slide-left", "slide-right", "push-left", "push-right", "smart-animate"]);
export type FlowTransitionKind = z.infer<typeof FlowTransitionKind>;

export const FlowTransition = z.object({
  kind: FlowTransitionKind,
  durationMs: z.number().min(0).max(5000).optional(),
  easing: AnimationEasing.optional(),
});
export type FlowTransition = z.infer<typeof FlowTransition>;

const AnimationTrackId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "track id must be [A-Za-z0-9_-]{1,64}");

export const AnimationKeyframe = z.object({
  atMs: z.number().min(0).max(60_000),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().min(0).max(100_000).optional(),
  height: z.number().min(0).max(100_000).optional(),
  rotation: z.number().min(-3600).max(3600).optional(),
  opacity: z.number().min(0).max(1).optional(),
  scale: z.number().min(0.01).max(10).optional(),
  easing: AnimationEasing.optional(),
});
export type AnimationKeyframe = z.infer<typeof AnimationKeyframe>;

export const AnimationTrack = z.object({
  id: AnimationTrackId,
  nodeId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "nodeId must be [A-Za-z0-9_-]{1,64}"),
  keyframes: z.array(AnimationKeyframe).min(1).max(32),
});
export type AnimationTrack = z.infer<typeof AnimationTrack>;

export const FrameAnimation = z.object({
  durationMs: z.number().min(100).max(60_000),
  loop: z.boolean().optional(),
  tracks: z.array(AnimationTrack).max(64).default([]),
});
export type FrameAnimation = z.infer<typeof FrameAnimation>;

const InteractionId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "interaction id must be [A-Za-z0-9_-]{1,64}");

export const Interaction = z.object({
  id: InteractionId,
  trigger: InteractionTrigger,
  key: z.string().min(1).max(32).optional(),
  action: InteractionAction,
  targetId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "targetId must be [A-Za-z0-9_-]{1,64}").optional(),
  overlayPosition: OverlayPosition.optional(),
  closeOnOutsideClick: z.boolean().optional(),
  variantProps: z.record(z.string().min(1).max(64), z.string().max(120)).optional(),
  transition: FlowTransition.optional(),
});
export type Interaction = z.infer<typeof Interaction>;

export const FlowStart = z.object({
  name: z.string().max(120).optional(),
});
export type FlowStart = z.infer<typeof FlowStart>;

export const TransformStyle = z.enum(["flat", "preserve-3d"]);
export type TransformStyle = z.infer<typeof TransformStyle>;

const Base = {
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "id must be [A-Za-z0-9_-]{1,64}"),
  name: z.string().max(200).default(""),
  parentId: z.string().nullable().default(null),
  x: z.number().default(0),
  y: z.number().default(0),
  width: Size.default(100),
  height: Size.default(100),
  rotation: z.number().default(0),
  rotateX: z.number().min(-3600).max(3600).optional(),
  rotateY: z.number().min(-3600).max(3600).optional(),
  translateZ: z.number().min(-10_000).max(10_000).optional(),
  backfaceVisible: z.boolean().optional(),
  opacity: z.number().min(0).max(1).default(1),
  blendMode: BlendMode.optional(),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
  layoutPositioning: z.enum(["auto", "absolute"]).optional(),
  layoutGrow: z.number().min(0).max(1000).optional(),
  gridColumn: GridPlace.optional(),
  gridRow: GridPlace.optional(),
  constraints: z
    .object({
      horizontal: z.enum(["left", "right", "center", "scale"]).default("left"),
      vertical: z.enum(["top", "bottom", "center", "scale"]).default("top"),
    })
    .optional(),
  fill: ColorValue.optional(),
  gradient: Gradient.optional(),
  fills: PaintLayers.optional(),
  stroke: Stroke.optional(),
  radius: lengthValue(0).default(0),
  shadow: ShadowValue.optional(),
  outline: Outline.optional(),
  filter: FilterEffects.optional(),
  backdropFilter: FilterEffects.optional(),
  notes: z.string().max(4000).optional(),
  sourceId: z.string().optional(),
  lintIgnore: z.array(z.string().regex(/^[a-z0-9-]{1,40}$/, "lint rule must be [a-z0-9-]{1,40}")).max(20).optional(),
  bind: Bind.optional(),
  interactions: z.array(Interaction).max(16).optional(),
};

export const ModeName = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,40}$/, "mode name must be [A-Za-z0-9_-]{1,40}")
  .refine((v) => v !== "__proto__", "mode name cannot be __proto__");

export const TokenTypeName = z.enum([
  "color",
  "length",
  "fontFamily",
  "fontWeight",
  "fontSize",
  "lineHeight",
  "letterSpacing",
  "shadow",
  "container",
  "breakpoint",
]);

export const CollectionName = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,40}$/, "collection name must be [A-Za-z0-9_-]{1,40}")
  .refine((v) => v !== "__proto__", "collection name cannot be __proto__");

export const LibraryTokenSource = z.object({
  libraryId: z.string().min(1).max(64),
  version: z.number().int().min(1),
});
export type LibraryTokenSource = z.infer<typeof LibraryTokenSource>;

export const TokenMeta = z
  .object({
    type: TokenTypeName.optional(),
    collection: CollectionName.optional(),
    library: LibraryTokenSource.optional(),
  })
  .refine(
    (m) => m.type !== undefined || m.collection !== undefined || m.library !== undefined,
    "token meta needs a type, a collection or a library",
  );

export const LibraryRef = z.object({
  libraryId: z.string().min(1).max(64),
  key: z.string().min(1).max(64),
  version: z.number().int().min(1),
  removed: z.boolean().optional(),
});
export type LibraryRef = z.infer<typeof LibraryRef>;

const OverrideSource = z.string().regex(
  /^[A-Za-z0-9_-]{1,64}(\/[A-Za-z0-9_-]{1,64}){0,6}$/,
  "override path must be an id or id/id (up to 7 ids)",
);
const OverrideField = z.string().regex(/^[A-Za-z]{1,32}$/, "field must be [A-Za-z]{1,32}");
export const Overrides = z.record(OverrideSource, z.record(OverrideField, z.unknown()));

function pathData() {
  return z
    .string()
    .min(1)
    .max(200_000)
    .superRefine((v, ctx) => {
      const err = pathError(v);
      if (err) ctx.addIssue({ code: "custom", message: `invalid d: ${err}` });
    });
}

export const ContourPath = z.object({
  d: pathData(),
  viewBox: z.tuple([z.number(), z.number(), z.number().positive(), z.number().positive()]),
  fillRule: z.enum(["nonzero", "evenodd"]).default("nonzero"),
  strokeCap: z.enum(["butt", "round", "square"]).default("round"),
  strokeJoin: z.enum(["miter", "round", "bevel"]).default("round"),
});
export type ContourPath = z.infer<typeof ContourPath>;

export const DeviceFrameKind = z.enum([
  "ios-phone",
  "android-phone",
  "ios-tablet",
  "android-tablet",
  "notebook",
  "desktop-mac",
  "desktop-pc",
  "custom",
]);
export type DeviceFrameKind = z.infer<typeof DeviceFrameKind>;

export const DeviceFrameInset = z.object({
  top: z.number().min(0).max(1000),
  right: z.number().min(0).max(1000),
  bottom: z.number().min(0).max(1000),
  left: z.number().min(0).max(1000),
});
export type DeviceFrameInset = z.infer<typeof DeviceFrameInset>;

export const DeviceFrame = z.object({
  kind: DeviceFrameKind,
  safeArea: z.boolean().optional(),
  assetId: z.string().min(1).max(200).optional(),
  inset: DeviceFrameInset.optional(),
});
export type DeviceFrameSpec = z.infer<typeof DeviceFrame>;

export const ContainerName = z
  .string()
  .regex(/^[A-Za-z_][\w-]{0,63}$/, "containerName must be a valid CSS identifier ([A-Za-z_][\\w-]{0,63})");

export const ResponsiveChildOverride = z.object({
  visible: z.boolean().optional(),
  width: Size.optional(),
  height: Size.optional(),
  fontSize: z.union([z.number().min(1).max(1000), lengthToken]).optional(),
  layoutGrow: z.number().min(0).max(1000).optional(),
});
export type ResponsiveChildOverride = z.infer<typeof ResponsiveChildOverride>;

export const ResponsiveRule = z
  .object({
    name: z.string().min(1).max(64).optional(),
    minWidth: lengthValue(1, 100_000).optional(),
    maxWidth: lengthValue(1, 100_000).optional(),
    layout: Layout.optional(),
    children: z.record(z.string().min(1).max(64), ResponsiveChildOverride).optional(),
  })
  .refine((r) => r.minWidth !== undefined || r.maxWidth !== undefined, "responsive rule must define minWidth or maxWidth");
export type ResponsiveRule = z.infer<typeof ResponsiveRule>;

export const FrameNode = z.object({
  ...Base,
  radius: cornerRadius,
  type: z.literal("frame"),
  children: z.array(z.string()).default([]),
  clip: z.boolean().default(true),
  perspective: z.number().min(1).max(100_000).optional(),
  transformStyle: TransformStyle.optional(),
  contour: z.enum(["rect", "ellipse", "path"]).optional(),
  contourPath: ContourPath.optional(),
  deviceFrame: DeviceFrame.optional(),
  flowStart: FlowStart.optional(),
  animation: FrameAnimation.optional(),
  layout: Layout.optional(),
  containerName: ContainerName.optional(),
  responsive: z.array(ResponsiveRule).max(8).optional(),
  component: z.boolean().optional(),
  instanceOf: z.string().optional(),
  scale: z.number().min(0.01).max(100).optional(),
  overrides: Overrides.optional(),
  mode: ModeName.optional(),
  scaledMock: z.boolean().optional(),
  href: Href.optional(),
  minWidth: lengthValue(0, 100_000).optional(),
  maxWidth: lengthValue(0, 100_000).optional(),
  slot: PropName.optional(),
  componentProps: z.array(ComponentProp).max(24).optional(),
  propValues: PropValues.optional(),
  slots: SlotFills.optional(),
  libraryHidden: z.boolean().optional(),
  libraryRef: LibraryRef.optional(),
});

export const RectNode = z.object({ ...Base, radius: cornerRadius, type: z.literal("rect") });
export const EllipseNode = z.object({ ...Base, type: z.literal("ellipse") });

const TextFontFamily = z
  .string()
  .max(200)
  .refine((v) => !/[;{}<>()]/.test(v), "fontFamily cannot contain ; { } < > ( )")
  .default("Inter, system-ui, sans-serif");

const hrefValue = z
  .string()
  .max(2000)
  .refine((v) => /^(https?:\/\/|mailto:|[#/])/.test(v) && !/[\x00-\x1f\x7f\s<>"']/.test(v), "href must be http(s), mailto, or a path starting with / or #");

export const TextRun = z.object({
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  fontWeight: fontWeightValue.optional(),
  color: ColorValue.optional(),
  fontSize: z.union([z.number().min(1).max(1000), lengthToken]).optional(),
  italic: z.boolean().optional(),
  href: hrefValue.optional(),
});

function textRunIssues(text: string, runs: z.infer<typeof TextRun>[] | undefined): { path: (string | number)[]; message: string }[] {
  if (!runs?.length) return [];
  const issues: { path: (string | number)[]; message: string }[] = [];
  let prev = 0;
  let overlap = false;
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!;
    if (run.start >= run.end) issues.push({ path: ["runs", i], message: "run start must be before end" });
    if (run.end > text.length) issues.push({ path: ["runs", i, "end"], message: "run ends past the text" });
    const styled = run.fontWeight !== undefined || run.color !== undefined || run.fontSize !== undefined || run.italic === true || run.href !== undefined;
    if (!styled) issues.push({ path: ["runs", i], message: "run has no style" });
    if (!overlap && run.start < prev) {
      issues.push({ path: ["runs"], message: "runs overlap or are out of order" });
      overlap = true;
    }
    if (run.start >= prev && run.start < run.end) prev = run.end;
  }
  return issues;
}

export const TextNode = z
  .object({
    ...Base,
    type: z.literal("text"),
    text: z.string().max(20_000).default(""),
    color: ColorValue.default("#111111"),
    fontFamily: TextFontFamily,
    fontSize: z.union([z.number().min(1).max(1000), lengthToken]).default(16),
    fontWeight: fontWeightValue.default(400),
    fontStyle: FontStyle.optional(),
    lineHeight: lineHeightValue.default(1.4),
    letterSpacing: lengthValue().default(0),
    fontAxes: FontAxes.optional(),
    fontFeatures: FontFeatures.optional(),
    textAlign: z.enum(["left", "center", "right"]).default("left"),
    href: Href.optional(),
    runs: z.array(TextRun).max(200).optional(),
  })
  .superRefine((node, ctx) => {
    for (const issue of textRunIssues(node.text, node.runs)) ctx.addIssue({ code: "custom", message: issue.message, path: issue.path });
  });

export const ImageNode = z.object({
  ...Base,
  radius: cornerRadius,
  type: z.literal("image"),
  src: ImageSrc,
  fit: z.enum(["cover", "contain", "fill"]).default("cover"),
  alt: z.string().max(1000).default(""),
  decorative: z.boolean().optional(),
  rendering: z.enum(["smooth", "pixelated"]).optional(),
});

export const EmbedNode = z.object({
  ...Base,
  radius: cornerRadius,
  type: z.literal("embed"),
  kind: EmbedKind,
  src: EmbedSrc,
  poster: ImageSrc.optional(),
  fit: z.enum(["cover", "contain", "fill"]).default("cover"),
  autoplay: z.boolean().default(true),
  loop: z.boolean().default(true),
  muted: z.boolean().default(true),
  controls: z.boolean().default(false),
  speed: z.number().min(0.1).max(4).default(1),
  artboard: z.string().max(120).optional(),
  stateMachine: z.string().max(120).optional(),
  title: z.string().max(240).default(""),
  component: CodeComponentName.optional(),
  modulePath: CodeModulePath.optional(),
  props: CodeProps.optional(),
});

export const VectorTangentSchema = z.object({
  x: z.number(),
  y: z.number(),
});

export const VectorVertexSchema = z.object({
  x: z.number(),
  y: z.number(),
  cornerRadius: z.number().min(0).max(10_000).optional(),
});

export const VectorSegmentSchema = z.object({
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  tangentStart: VectorTangentSchema.optional(),
  tangentEnd: VectorTangentSchema.optional(),
});

export const VectorRegionSchema = z.object({
  loops: z.array(z.array(z.number().int().min(0)).min(2).max(2000)).min(1).max(64),
  fillRule: z.enum(["nonzero", "evenodd"]).optional(),
});

export const VectorNetworkSchema = z
  .object({
    vertices: z.array(VectorVertexSchema).min(2).max(2000),
    segments: z.array(VectorSegmentSchema).min(1).max(4000),
    regions: z.array(VectorRegionSchema).max(256).optional(),
  })
  .superRefine((v, ctx) => {
    const err = vectorNetworkError(v);
    if (err) ctx.addIssue({ code: "custom", message: `invalid vector network: ${err}` });
  });

export const PathNode = z.object({
  ...Base,
  type: z.literal("path"),
  d: pathData(),
  fillRule: z.enum(["nonzero", "evenodd"]).default("nonzero"),
  strokeCap: z.enum(["butt", "round", "square"]).default("round"),
  strokeJoin: z.enum(["miter", "round", "bevel"]).default("round"),
  viewBox: z
    .tuple([z.number(), z.number(), z.number().positive(), z.number().positive()])
    .optional(),
  preserveAspectRatio: z.enum(["xMidYMid meet", "none"]).optional(),
  network: VectorNetworkSchema.optional(),
  handDrawn: z.boolean().optional(),
  roughness: z.number().min(0.2).max(3).optional(),
});

export const ShapeKind = z.enum(["rect", "ellipse", "diamond", "triangle", "cylinder", "parallelogram", "cloud", "note"]);

export const ShapeNode = z.object({
  ...Base,
  type: z.literal("shape"),
  width: z.number().min(1).max(100_000).default(160),
  height: z.number().min(1).max(100_000).default(80),
  shape: ShapeKind.default("rect"),
  text: z.string().max(20_000).default(""),
  color: ColorValue.default("#1e2336"),
  fontFamily: TextFontFamily,
  fontSize: z.union([z.number().min(1).max(1000), lengthToken]).default(16),
  fontWeight: fontWeightValue.default(500),
  fontStyle: FontStyle.optional(),
  lineHeight: lineHeightValue.default(1.3),
  fontAxes: FontAxes.optional(),
  fontFeatures: FontFeatures.optional(),
  textAlign: z.enum(["left", "center", "right"]).default("center"),
  handDrawn: z.boolean().optional(),
  roughness: z.number().min(0.2).max(3).optional(),
});

export const ConnectorSide = z.enum(["auto", "top", "right", "bottom", "left"]);

export const ConnectorEnd = z.object({
  nodeId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "nodeId must be [A-Za-z0-9_-]{1,64}").optional(),
  side: ConnectorSide.optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});

export const ConnectorNode = z.object({
  id: Base.id,
  name: Base.name,
  parentId: Base.parentId,
  type: z.literal("connector"),
  x: Base.x,
  y: Base.y,
  width: z.number().min(0).default(0),
  height: z.number().min(0).default(0),
  opacity: Base.opacity,
  blendMode: Base.blendMode,
  visible: Base.visible,
  locked: Base.locked,
  notes: Base.notes,
  sourceId: Base.sourceId,
  lintIgnore: Base.lintIgnore,
  layoutPositioning: Base.layoutPositioning,
  from: ConnectorEnd,
  to: ConnectorEnd,
  route: z.enum(["straight", "elbow", "rounded", "curve"]).default("straight"),
  radius: z.number().min(0).max(1000).default(0),
  control: z.object({ x: z.number(), y: z.number() }).optional(),
  startArrow: z.enum(["none", "arrow"]).default("none"),
  endArrow: z.enum(["none", "arrow"]).default("arrow"),
  stroke: Stroke.default({ color: "#1e2336", width: 2 }),
  dashed: z.boolean().default(false),
  label: z.string().max(200).optional(),
  d: z.string().max(10_000).default(""),
  handDrawn: z.boolean().optional(),
  roughness: z.number().min(0.2).max(3).optional(),
  bind: Bind.optional(),
});

export const GroupNode = z.object({
  id: Base.id,
  name: Base.name,
  parentId: Base.parentId,
  type: z.literal("group"),
  x: Base.x,
  y: Base.y,
  width: z.number().min(0).default(0),
  height: z.number().min(0).default(0),
  opacity: Base.opacity,
  blendMode: Base.blendMode,
  visible: Base.visible,
  locked: Base.locked,
  notes: Base.notes,
  sourceId: Base.sourceId,
  lintIgnore: Base.lintIgnore,
  layoutPositioning: Base.layoutPositioning,
  layoutGrow: Base.layoutGrow,
  gridColumn: Base.gridColumn,
  gridRow: Base.gridRow,
  constraints: Base.constraints,
  children: z.array(z.string()).default([]),
  bind: Bind.optional(),
  interactions: Base.interactions,
  slot: PropName.optional(),
});

export const PageNode = z.object({
  id: Base.id,
  name: Base.name,
  parentId: Base.parentId,
  type: z.literal("page"),
  fill: ColorValue.optional(),
  gradient: Gradient.optional(),
  fills: PaintLayers.optional(),
  mode: ModeName.optional(),
  notes: Base.notes,
  lintIgnore: Base.lintIgnore,
  children: z.array(z.string()).default([]),
  system: z.enum(["libraries"]).optional(),
});

export const SPRITE_MAX_GRID = 1024;
export const SPRITE_MAX_FRAMES = 512;
export const SPRITE_MAX_LAYERS = 64;
export const SPRITE_MAX_PALETTE = 256;
export const SPRITE_MAX_LAYER_DATA = 4_000_000;
export const SPRITE_MAX_BONES = 64;

const spriteInt = (min: number, max: number) => z.number().int().min(min).max(max);

export const BoneId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "bone id must be [A-Za-z0-9_-]{1,64}")
  .refine((v) => v !== "__proto__", "bone id cannot be __proto__");

export const SpriteBone = z.object({
  id: BoneId,
  name: z.string().min(1).max(100),
  parentId: BoneId.nullable().default(null),
  x: z.number().min(-10_000).max(10_000).default(0),
  y: z.number().min(-10_000).max(10_000).default(0),
  rotation: z.number().min(-3600).max(3600).default(0),
  length: z.number().min(0).max(SPRITE_MAX_GRID).default(0),
});

export const SpriteBonePose = z.object({
  dx: z.number().min(-10_000).max(10_000).optional(),
  dy: z.number().min(-10_000).max(10_000).optional(),
  rotation: z.number().min(-3600).max(3600).optional(),
});

export const SpriteFramePose = z.record(BoneId, SpriteBonePose);

export const SpritePaletteEntry = z.object({
  color: z
    .string()
    .regex(/^(#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?|\$[\w.-]+)$/, 'a palette color is "#rrggbb", "#rrggbbaa" or "$token"'),
  name: z.string().max(100).optional(),
});

export const SpriteFrame = z.object({ duration: spriteInt(1, 65_535).default(100) });

export const SpriteTag = z.object({
  name: z.string().min(1).max(100),
  from: spriteInt(0, SPRITE_MAX_FRAMES - 1),
  to: spriteInt(0, SPRITE_MAX_FRAMES - 1),
  direction: z.enum(["forward", "reverse", "pingpong", "pingpong_reverse"]).default("forward"),
  repeat: spriteInt(0, 65_535).optional(),
});

const CEL_SHAPE_MSG = "a cel is {x, y, w, h, data} or {link: frame}";

export const SpriteCel = z
  .object({
    x: spriteInt(0, SPRITE_MAX_GRID - 1).optional(),
    y: spriteInt(0, SPRITE_MAX_GRID - 1).optional(),
    w: spriteInt(1, SPRITE_MAX_GRID).optional(),
    h: spriteInt(1, SPRITE_MAX_GRID).optional(),
    data: z.string().max(SPRITE_MAX_LAYER_DATA).optional(),
    link: spriteInt(0, SPRITE_MAX_FRAMES - 1).optional(),
  })
  .check((ctx) => {
    const c = ctx.value as Record<string, unknown>;
    const pixels = ["x", "y", "w", "h", "data"].filter((k) => c[k] !== undefined).length;
    const ok = c.link !== undefined ? pixels === 0 : pixels === 5;
    if (!ok) ctx.issues.push({ code: "custom", message: CEL_SHAPE_MSG, input: ctx.value });
  });

export const SpriteFrameKey = z.string().regex(/^(0|[1-9][0-9]{0,2})$/, "a cel key is a frame index (0, 1, 2...)");

export const SpriteRigRotationFilter = z.enum(["nearest", "rotsprite"]);

export const SpriteRig = z.object({
  bones: z.array(SpriteBone).max(SPRITE_MAX_BONES).default([]),
  poses: z.record(SpriteFrameKey, SpriteFramePose).default({}),
  rotationFilter: SpriteRigRotationFilter.optional(),
});

export const SPRITE_MAX_GROUPS = 32;
export const SPRITE_MAX_SLICES = 128;
export const SPRITE_MAX_TILESETS = 16;
export const SPRITE_MAX_TILES = 512;

export const SpriteLayerGroup = z.object({
  id: BoneId,
  name: z.string().min(1).max(100),
  parentId: BoneId.nullable().default(null),
  visible: z.boolean().default(true),
  collapsed: z.boolean().optional(),
});
export type SpriteLayerGroup = z.infer<typeof SpriteLayerGroup>;

export const SpriteSliceKind = z.enum(["slice", "hitbox", "hurtbox", "anchor"]);
export type SpriteSliceKind = z.infer<typeof SpriteSliceKind>;

export const SpriteSlice = z.object({
  id: BoneId,
  name: z.string().min(1).max(100),
  x: spriteInt(-SPRITE_MAX_GRID, SPRITE_MAX_GRID),
  y: spriteInt(-SPRITE_MAX_GRID, SPRITE_MAX_GRID),
  w: spriteInt(1, SPRITE_MAX_GRID),
  h: spriteInt(1, SPRITE_MAX_GRID),
  pivot: z
    .object({
      x: spriteInt(-SPRITE_MAX_GRID, SPRITE_MAX_GRID),
      y: spriteInt(-SPRITE_MAX_GRID, SPRITE_MAX_GRID),
    })
    .optional(),
  nineSlice: z
    .object({
      x: spriteInt(0, SPRITE_MAX_GRID),
      y: spriteInt(0, SPRITE_MAX_GRID),
      w: spriteInt(1, SPRITE_MAX_GRID),
      h: spriteInt(1, SPRITE_MAX_GRID),
    })
    .optional(),
  kind: SpriteSliceKind.optional(),
  color: ColorValue.optional(),
});
export type SpriteSlice = z.infer<typeof SpriteSlice>;

export const SpriteTileset = z.object({
  id: BoneId,
  name: z.string().min(1).max(100),
  tileWidth: spriteInt(1, 256),
  tileHeight: spriteInt(1, 256),
  tiles: z.array(z.string().max(SPRITE_MAX_LAYER_DATA)).max(SPRITE_MAX_TILES).default([]),
});
export type SpriteTileset = z.infer<typeof SpriteTileset>;

export const SpriteTilemap = z
  .object({
    tilesetId: BoneId,
    cols: spriteInt(1, 256),
    rows: spriteInt(1, 256),
    cells: z.array(spriteInt(0, SPRITE_MAX_TILES - 1)).max(256 * 256),
  })
  .superRefine((tm, ctx) => {
    if (tm.cells.length !== tm.cols * tm.rows) {
      ctx.addIssue({
        code: "custom",
        message: `tilemap cells has ${tm.cells.length} entries; expected ${tm.cols * tm.rows} (${tm.cols}×${tm.rows})`,
        path: ["cells"],
      });
    }
  });
export type SpriteTilemap = z.infer<typeof SpriteTilemap>;

export const SpriteNode = z
  .object({
    ...Base,
    radius: cornerRadius,
    type: z.literal("sprite"),
    children: z.array(z.string()).max(SPRITE_MAX_LAYERS).default([]),
    gridWidth: spriteInt(1, SPRITE_MAX_GRID).default(16),
    gridHeight: spriteInt(1, SPRITE_MAX_GRID).default(16),
    colorMode: z.enum(["indexed", "rgba"]).default("indexed"),
    palette: z.array(SpritePaletteEntry).max(SPRITE_MAX_PALETTE).default([]),
    transparentIndex: spriteInt(0, SPRITE_MAX_PALETTE - 1).nullable().default(0),
    frames: z.array(SpriteFrame).min(1).max(SPRITE_MAX_FRAMES).default([{ duration: 100 }]),
    tags: z.array(SpriteTag).max(256).default([]),
    rig: SpriteRig.optional(),
    layerGroups: z.array(SpriteLayerGroup).max(SPRITE_MAX_GROUPS).optional(),
    slices: z.array(SpriteSlice).max(SPRITE_MAX_SLICES).optional(),
    tilesets: z.array(SpriteTileset).max(SPRITE_MAX_TILESETS).optional(),
    component: z.boolean().optional(),
    instanceOf: z.string().optional(),
    scale: z.number().min(0.01).max(100).optional(),
    overrides: Overrides.optional(),
    libraryHidden: z.boolean().optional(),
    libraryRef: LibraryRef.optional(),
  })
  .superRefine((node, ctx) => {
    node.tags.forEach((t, k) => {
      if (t.from > t.to) ctx.addIssue({ code: "custom", message: `tag "${t.name}" starts after it ends (from ${t.from}, to ${t.to})`, path: ["tags", k] });
      else if (t.to >= node.frames.length)
        ctx.addIssue({ code: "custom", message: `tag "${t.name}" ends at frame ${t.to}; the sprite has ${node.frames.length} frame(s)`, path: ["tags", k] });
    });
    if (node.rig) {
      const byId = new Map<string, (typeof node.rig.bones)[number]>();
      node.rig.bones.forEach((b, k) => {
        if (byId.has(b.id)) ctx.addIssue({ code: "custom", message: `duplicate bone id "${b.id}"`, path: ["rig", "bones", k, "id"] });
        else byId.set(b.id, b);
      });
      node.rig.bones.forEach((b, k) => {
        if (b.parentId !== null && !byId.has(b.parentId)) {
          ctx.addIssue({ code: "custom", message: `bone "${b.id}" references missing parent bone "${b.parentId}"`, path: ["rig", "bones", k, "parentId"] });
        } else if (b.parentId !== null) {
          const seen = new Set<string>([b.id]);
          let cur: string | null = b.parentId;
          while (cur !== null) {
            if (cur === b.id) {
              ctx.addIssue({ code: "custom", message: `bone "${b.id}" is part of a cycle`, path: ["rig", "bones", k, "parentId"] });
              break;
            }
            if (seen.has(cur)) break;
            seen.add(cur);
            cur = byId.get(cur)?.parentId ?? null;
          }
        }
      });
      for (const [key, framePose] of Object.entries(node.rig.poses)) {
        if (Number(key) >= node.frames.length) {
          ctx.addIssue({
            code: "custom",
            message: `pose for frame ${key} is past the last frame (the sprite has ${node.frames.length} frame(s))`,
            path: ["rig", "poses", key],
          });
        }
        for (const bid of Object.keys(framePose)) {
          if (!byId.has(bid)) {
            ctx.addIssue({ code: "custom", message: `pose for frame ${key} references unknown bone "${bid}"`, path: ["rig", "poses", key, bid] });
          }
        }
      }
    }
    if (node.layerGroups) {
      const byId = new Map<string, (typeof node.layerGroups)[number]>();
      node.layerGroups.forEach((g, k) => {
        if (byId.has(g.id)) ctx.addIssue({ code: "custom", message: `duplicate layer group id "${g.id}"`, path: ["layerGroups", k, "id"] });
        else byId.set(g.id, g);
      });
      node.layerGroups.forEach((g, k) => {
        if (g.parentId !== null && !byId.has(g.parentId)) {
          ctx.addIssue({ code: "custom", message: `layer group "${g.id}" references missing parent group "${g.parentId}"`, path: ["layerGroups", k, "parentId"] });
        } else if (g.parentId !== null) {
          const seen = new Set<string>([g.id]);
          let cur: string | null = g.parentId;
          while (cur !== null) {
            if (cur === g.id) {
              ctx.addIssue({ code: "custom", message: `layer group "${g.id}" is part of a cycle`, path: ["layerGroups", k, "parentId"] });
              break;
            }
            if (seen.has(cur)) break;
            seen.add(cur);
            cur = byId.get(cur)?.parentId ?? null;
          }
        }
      });
    }
    if (node.slices) {
      const seen = new Set<string>();
      node.slices.forEach((sl, k) => {
        if (seen.has(sl.id)) ctx.addIssue({ code: "custom", message: `duplicate slice id "${sl.id}"`, path: ["slices", k, "id"] });
        else seen.add(sl.id);
      });
    }
    if (node.tilesets) {
      const seen = new Set<string>();
      node.tilesets.forEach((ts, k) => {
        if (seen.has(ts.id)) ctx.addIssue({ code: "custom", message: `duplicate tileset id "${ts.id}"`, path: ["tilesets", k, "id"] });
        else seen.add(ts.id);
      });
    }
  });

export const SpriteLayerNode = z.object({
  id: Base.id,
  name: Base.name,
  parentId: Base.parentId,
  type: z.literal("sprite_layer"),
  opacity: Base.opacity,
  blendMode: Base.blendMode,
  visible: Base.visible,
  locked: Base.locked,
  sourceId: Base.sourceId,
  reference: z.boolean().optional(),
  boneId: BoneId.optional(),
  groupId: BoneId.optional(),
  tilemap: SpriteTilemap.optional(),
  cels: z.record(SpriteFrameKey, SpriteCel).default({}),
});

export const Node = z.discriminatedUnion("type", [FrameNode, RectNode, EllipseNode, TextNode, ImageNode, EmbedNode, PathNode, GroupNode, PageNode, ShapeNode, ConnectorNode, SpriteNode, SpriteLayerNode]);

export const NodeType = z.enum(["frame", "rect", "ellipse", "text", "image", "embed", "path", "group", "page", "shape", "connector", "sprite", "sprite_layer"]);

export const TokenValue = z.union([z.string().max(500), z.number()]);
export const TokenName = z
  .string()
  .regex(/^[\w.-]{1,100}$/, "token name must be [\\w.-]{1,100}")
  .refine((v) => v !== "__proto__", "token name cannot be __proto__");

export const AssetName = z
  .string()
  .regex(/^[\w.-]{1,100}$/, "asset name must be [\\w.-]{1,100}")
  .refine((v) => v !== "__proto__", "asset name cannot be __proto__");

export const AssetSrc = z
  .string()
  .max(5_000_000)
  .refine(
    (v) => /^(https?:|data:image\/|data:video\/|data:application\/json\b|data:application\/octet-stream\b|data:application\/x-rive\b)/.test(v),
    "asset must be http(s), data:image/, data:video/, data:application/json, data:application/octet-stream, or data:application/x-rive",
  );

export const FontAssetName = z
  .string()
  .regex(/^[\w.-]{1,100}$/, "font asset name must be [\\w.-]{1,100}")
  .refine((v) => v !== "__proto__", "font asset name cannot be __proto__");

export const FontFormat = z.enum(["ttf", "otf", "woff", "woff2"]);

export const FontEmbedding = z.enum(["installable", "editable", "preview-print", "restricted", "bitmap-only"]);

export const FontSrc = z
  .string()
  .max(10_000_000)
  .refine((v) => /^data:font\/(ttf|otf|woff|woff2);base64,[A-Za-z0-9+/=]+$/.test(v), "font src must be a base64 data:font/(ttf|otf|woff|woff2) URI");

export const FontAsset = z.object({
  family: z.string().min(1).max(120),
  weight: z.number().int().min(100).max(900).default(400),
  italic: z.boolean().default(false),
  format: FontFormat,
  src: FontSrc,
  fsType: z.number().int().min(0).max(65535).optional(),
  embedding: FontEmbedding.optional(),
  noSubsetting: z.boolean().optional(),
  fileName: z.string().min(1).max(160).optional(),
});

export const DesignRuleId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,40}$/, "rule id must be [A-Za-z0-9_-]{1,40}")
  .refine((v) => v !== "__proto__", "rule id cannot be __proto__");

const DesignNodeId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "id must be [A-Za-z0-9_-]{1,64}");

export const DESIGN_TOKEN_PROPS = [
  "fill",
  "stroke",
  "color",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "letterSpacing",
  "radius",
  "gap",
  "padding",
  "shadow",
] as const;
export const DESIGN_SCALE_PROPS = ["gap", "padding", "radius", "fontSize", "lineHeight", "letterSpacing", "strokeWidth"] as const;

export const DesignCheck = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("token-only"), props: z.array(z.enum(DESIGN_TOKEN_PROPS)).min(1).max(12) }),
  z
    .object({
      kind: z.literal("scale"),
      props: z.array(z.enum(DESIGN_SCALE_PROPS)).min(1).max(7),
      collection: CollectionName.optional(),
      tokens: z.array(TokenName).min(1).max(100).optional(),
    })
    .refine((c) => c.collection !== undefined || c.tokens !== undefined, "scale check needs a collection or tokens"),
  z.object({ kind: z.literal("font"), tokens: z.array(TokenName).min(1).max(40) }),
  z.object({ kind: z.literal("prefer-component"), component: DesignNodeId, match: z.string().min(1).max(80) }),
]);

export const DesignRule = z.object({
  id: DesignRuleId,
  text: z.string().min(1).max(500),
  check: DesignCheck.optional(),
});

export const DesignGroup = z.object({
  name: z.string().min(1).max(80),
  components: z.array(DesignNodeId).max(200),
});

export const DesignFontProvider = z.enum(["workspace", "google", "system"]);

export const DesignFont = z.object({
  id: DesignRuleId,
  family: z.string().min(1).max(200),
  role: z.string().min(1).max(60).optional(),
  token: TokenName.optional(),
  fontKeys: z.array(FontAssetName).max(16).optional(),
  fallback: z.string().max(200).optional(),
  provider: DesignFontProvider.optional(),
});

export const DesignSystem = z
  .object({
    pages: z.array(DesignNodeId).max(50).optional(),
    groups: z.array(DesignGroup).max(50).optional(),
    rules: z.array(DesignRule).max(200).optional(),
    fonts: z.array(DesignFont).max(50).optional(),
  })
  .refine((d) => new Set((d.rules ?? []).map((r) => r.id)).size === (d.rules ?? []).length, "rule ids must be unique")
  .refine((d) => new Set((d.fonts ?? []).map((f) => f.id)).size === (d.fonts ?? []).length, "font ids must be unique");

export const Document = z.object({
  format: z.literal(FORMAT),
  id: z.string(),
  name: z.string().default("Untitled"),
  tokens: z.record(TokenName, TokenValue).default({}),
  modes: z.record(ModeName, z.record(TokenName, TokenValue)).optional(),
  tokenMeta: z.record(TokenName, TokenMeta).optional(),
  assets: z.record(AssetName, AssetSrc).optional(),
  fonts: z.record(FontAssetName, FontAsset).optional(),
  designSystem: DesignSystem.optional(),
  rootIds: z.array(z.string()).default([]),
  nodes: z.record(z.string(), Node).default({}),
});

export type ColorValue = z.infer<typeof ColorValue>;
export type FontFormat = z.infer<typeof FontFormat>;
export type FontEmbedding = z.infer<typeof FontEmbedding>;
export type FontAsset = z.infer<typeof FontAsset>;
export type Gradient = z.infer<typeof Gradient>;
export type GradientStop = z.infer<typeof GradientStop>;
export type Size = z.infer<typeof Size>;
export type Stroke = z.infer<typeof Stroke>;
export type StrokeStyle = z.infer<typeof StrokeStyle>;
export type StrokePosition = z.infer<typeof StrokePosition>;
export type Layout = z.infer<typeof Layout>;
export type GridPlace = z.infer<typeof GridPlace>;
export type FrameNode = z.infer<typeof FrameNode>;
export type RectNode = z.infer<typeof RectNode>;
export type EllipseNode = z.infer<typeof EllipseNode>;
export type TextRun = z.infer<typeof TextRun>;
export type TextNode = z.infer<typeof TextNode>;
export type ImageNode = z.infer<typeof ImageNode>;
export type EmbedNode = z.infer<typeof EmbedNode>;
export type PathNode = z.infer<typeof PathNode>;
export type GroupNode = z.infer<typeof GroupNode>;
export type PageNode = z.infer<typeof PageNode>;
export type ShapeNode = z.infer<typeof ShapeNode>;
export type ConnectorNode = z.infer<typeof ConnectorNode>;
export type SpriteNode = z.infer<typeof SpriteNode>;
export type SpriteLayerNode = z.infer<typeof SpriteLayerNode>;
export type SpriteCel = z.infer<typeof SpriteCel>;
export type SpriteBone = z.infer<typeof SpriteBone>;
export type SpriteBonePose = z.infer<typeof SpriteBonePose>;
export type SpriteFramePose = z.infer<typeof SpriteFramePose>;
export type SpriteRig = z.infer<typeof SpriteRig>;
export type ConnectorEnd = z.infer<typeof ConnectorEnd>;
export type ShapeKind = z.infer<typeof ShapeKind>;
export type ContainerNode = FrameNode | GroupNode | PageNode;
export type SceneNode = Exclude<Node, PageNode | SpriteLayerNode>;
export type Node = z.infer<typeof Node>;
export type NodeType = z.infer<typeof NodeType>;
export type Document = z.infer<typeof Document>;
export type TokenValue = z.infer<typeof TokenValue>;
export type TokenTypeName = z.infer<typeof TokenTypeName>;
export type TokenMeta = z.infer<typeof TokenMeta>;
export type DesignSystem = z.infer<typeof DesignSystem>;
export type DesignRule = z.infer<typeof DesignRule>;
export type DesignCheck = z.infer<typeof DesignCheck>;
export type DesignGroup = z.infer<typeof DesignGroup>;
export type DesignFont = z.infer<typeof DesignFont>;
export type DesignFontProvider = z.infer<typeof DesignFontProvider>;

export const IMMUTABLE_KEYS = new Set(["id", "type", "parentId", "children"]);

export const NODE_SCHEMAS = {
  frame: FrameNode,
  rect: RectNode,
  ellipse: EllipseNode,
  text: TextNode,
  image: ImageNode,
  embed: EmbedNode,
  path: PathNode,
  group: GroupNode,
  page: PageNode,
  shape: ShapeNode,
  connector: ConnectorNode,
  sprite: SpriteNode,
  sprite_layer: SpriteLayerNode,
} as const;

export function isContainer(n: Node | undefined): n is ContainerNode {
  return n?.type === "frame" || n?.type === "group" || n?.type === "page";
}

export function contourPathOf(n: Node | undefined): ContourPath | undefined {
  return n?.type === "frame" && n.contour === "path" ? n.contourPath : undefined;
}

export function isOval(n: Node | undefined): boolean {
  return n?.type === "ellipse" || (n?.type === "frame" && n.contour === "ellipse");
}

export function isScene(n: Node | undefined): n is SceneNode {
  return !!n && n.type !== "page" && n.type !== "sprite_layer";
}

export function paintRootId(doc: Document, id: string): string {
  const n = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
  return n?.type === "sprite_layer" && n.parentId ? n.parentId : id;
}

export function treeChildren(n: Node | undefined): string[] {
  return isContainer(n) || n?.type === "sprite" ? n.children : [];
}

export function ignoresLayout(n: Node): boolean {
  return "layoutPositioning" in n && n.layoutPositioning === "absolute";
}

export function firstPage(doc: Document): PageNode | undefined {
  const n = doc.nodes[doc.rootIds[0] ?? ""];
  return n?.type === "page" ? n : undefined;
}

export function pageRoots(doc: Document, pageId?: string | null): string[] {
  const page = pageId ? doc.nodes[pageId] : firstPage(doc);
  if (pageId && page?.type !== "page") throw new Error(`page "${pageId}" does not exist`);
  return page?.type === "page" ? page.children : doc.rootIds;
}

export function isRootFrame(doc: Document, node: Node): boolean {
  if (node.type !== "frame") return false;
  if (node.parentId == null) return true;
  return doc.nodes[node.parentId]?.type === "page";
}

export function resolveAsset(doc: Document, src: string): string {
  if (!src.startsWith("$")) return src;
  const v = doc.assets?.[src.slice(1)];
  return typeof v === "string" ? v : src;
}

function resolveTokenNumber(doc: Document | undefined, v: number | string | undefined, mode?: string): number | undefined {
  if (typeof v === "number") return v;
  if (!doc || typeof v !== "string" || !v.startsWith("$")) return undefined;
  let cur: string | number | undefined = v;
  for (let depth = 0; depth < 8 && typeof cur === "string" && cur.startsWith("$"); depth++) {
    const tokName: string = cur.slice(1);
    const m = mode && doc.modes && Object.hasOwn(doc.modes, mode) ? doc.modes[mode] : undefined;
    const next: string | number | undefined = m && Object.hasOwn(m, tokName) ? m[tokName] : Object.hasOwn(doc.tokens, tokName) ? doc.tokens[tokName] : undefined;
    if (next === undefined) return undefined;
    cur = next;
  }
  return typeof cur === "number" && Number.isFinite(cur) ? cur : undefined;
}

export function frameFluid(node: Node, doc?: Document): { min: number; max: number } | null {
  if (node.type !== "frame" || (node.minWidth == null && node.maxWidth == null)) return null;
  const w = typeof node.width === "number" ? node.width : 0;
  let mode: string | undefined;
  if (doc) {
    for (let cur: Node | undefined = node, depth = 0; cur && depth < 200; cur = cur.parentId ? doc.nodes[cur.parentId] : undefined, depth++) {
      if ((cur.type === "frame" || cur.type === "page") && cur.mode) {
        mode = cur.mode;
        break;
      }
    }
  }
  const minVal = resolveTokenNumber(doc, node.minWidth, mode);
  const maxVal = resolveTokenNumber(doc, node.maxWidth, mode);
  if (minVal === undefined && maxVal === undefined) return null;
  const min = minVal ?? w;
  const max = maxVal ?? Math.max(w, min);
  return { min, max };
}

export function knownKeys(type: NodeType): Set<string> {
  return new Set(Object.keys(NODE_SCHEMAS[type].shape));
}
