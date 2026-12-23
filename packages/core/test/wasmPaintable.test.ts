import { describe, expect, it } from "vitest";
import { applyOps, createDocument, WASM_FALLBACK_RULES, wasmFallbackRule, wasmPaintable, type Document } from "../src/index.js";

type Spec = Record<string, unknown>;

function build(node: Spec, wrap?: Spec): Document {
  const root = wrap ? { type: "frame", id: "wrap", width: 200, height: 200, ...wrap, children: [{ id: "n", ...node }] } : { id: "n", ...node };
  return applyOps(createDocument("t", "d"), [{ op: "create", node: root as never }]).doc;
}

const rect = (extra: Spec = {}): Spec => ({ type: "rect", width: 40, height: 40, fill: "#fff", ...extra });
const solid = { color: "#000", width: 2 };

const fallbacks: Array<[string, string, Spec, Spec?]> = [
  ["non-shape", "connector", { type: "connector", from: { x: 0, y: 0 }, to: { x: 20, y: 20 } }],
  ["text-font", "text in a serif family", { type: "text", text: "hi", fontFamily: "Georgia" }],
  ["text-runs", "rich text", { type: "text", text: "hi there", runs: [{ start: 0, end: 2, fontWeight: 700 }] }],
  ["text-opentype", "italic variable/OpenType text", { type: "text", text: "hi", fontStyle: "italic", fontFeatures: { tnum: true } }],
  ["text-link", "linked text", { type: "text", text: "hi", href: "https://example.com" }],
  ["text-color", "text in hsl", { type: "text", text: "hi", color: "hsl(200 50% 40%)" }],
  ["image-source", "remote image", { type: "image", src: "https://example.com/a.png", width: 20, height: 20 }],
  ["image-source", "GIF image", { type: "image", src: "data:image/gif;base64,aaaa", width: 20, height: 20 }],
  ["image-source", "SVG image", { type: "image", src: "data:image/svg+xml;base64,aaaa", width: 20, height: 20 }],
  ["inner-shadow", "inset shadow on a path", { type: "path", d: "M0 0 L10 10", width: 10, height: 10, fill: "#fff", shadow: { x: 0, y: 2, blur: 4, color: "#0008", inner: true } }],
  ["non-shape", "group", { type: "group", children: [] }],
  ["uneven-corner-shadow", "shadow under four radii", rect({ radius: [4, 0, 4, 0], shadow: { x: 0, y: 2, blur: 4, color: "#0008" } })],
  ["oval-frame", "frame with an ellipse contour", { type: "frame", width: 60, height: 40, fill: "#fff", contour: "ellipse" }],
  ["under-oval-frame", "child of a clipping oval frame", rect(), { fill: "#fff", contour: "ellipse", clip: true }],
  ["path-contour-frame", "frame with a path contour", { type: "frame", width: 60, height: 40, fill: "#fff", contour: "path", contourPath: { d: "M0 0L10 0L5 10Z", viewBox: [0, 0, 10, 10] } }],
  ["under-path-contour-frame", "child of a clipping path-contour frame", rect(), { fill: "#fff", contour: "path", contourPath: { d: "M0 0L10 0L5 10Z", viewBox: [0, 0, 10, 10] }, clip: true }],
  ["under-rotated-ancestor", "child of a rotated frame", rect(), { fill: "#fff", rotation: 12 }],
  ["gradient", "gradient on a path", { type: "path", d: "M0 0 L10 10", width: 10, height: 10, gradient: { type: "linear", angle: 90, stops: [{ color: "#000", offset: 0 }, { color: "#fff", offset: 1 }] } }],
  ["gradient", "hsl gradient stop", rect({ gradient: { type: "linear", angle: 90, stops: [{ color: "hsl(200 50% 40%)", offset: 0 }, { color: "#fff", offset: 1 }] } })],
  ["non-solid-fill", "hsl fill", rect({ fill: "hsl(200 50% 40%)" })],
  ["non-solid-stroke-color", "hsl stroke", rect({ stroke: { color: "hsl(200 50% 40%)", width: 2 } })],
  ["outline", "outline on a path", { type: "path", d: "M0 0 L10 10", width: 10, height: 10, outline: { color: "#f00", width: 2 } }],
  ["non-solid-outline-color", "hsl outline", rect({ outline: { color: "hsl(200 50% 40%)", width: 2 } })],
  ["backdrop-filter", "backdrop blur with saturate", rect({ backdropFilter: { blur: 8, saturate: 1.6 } })],
  ["backdrop-filter", "backdrop blur on an ellipse", { type: "ellipse", width: 40, height: 40, backdropFilter: { blur: 8 } }],
  ["inner-shadow", "inset shadow on an ellipse", { type: "ellipse", width: 40, height: 40, fill: "#fff", shadow: { x: 0, y: 2, blur: 4, color: "#0008", inner: true } }],
  ["path-shadow", "shadow on a path", { type: "path", d: "M0 0 L10 10", width: 10, height: 10, fill: "#fff", shadow: { x: 0, y: 2, blur: 4, color: "#0008" } }],
  ["non-solid-shadow-color", "hsl shadow", rect({ shadow: { x: 0, y: 2, blur: 4, color: "hsl(200 50% 40%)" } })],
  ["non-solid-shadow-color", "hsl second shadow", rect({ shadow: [{ x: 0, y: 2, blur: 4, color: "#0008" }, { x: 0, y: 8, blur: 16, color: "hsl(200 50% 40%)" }] })],
  ["stroke-position", "inside path stroke", { type: "path", d: "M0 0 L10 10", width: 10, height: 10, stroke: { ...solid, position: "inside" } }],
  ["blend-mode", "multiply blendMode on a rect", rect({ blendMode: "multiply" })],
  ["multi-fill", "layered fills[] on a rect", rect({ fills: [{ kind: "solid", color: "#111" }, { kind: "solid", color: "#f00", opacity: 0.5, blendMode: "overlay" }] })],
  ["transform-3d", "rect with rotateX", rect({ rotateX: 20 })],
  ["transform-3d", "child under perspective frame", rect(), { perspective: 800 }],
  ["hand-drawn", "hand-drawn path", { type: "path", d: "M0 0 L10 10", width: 10, height: 10, stroke: solid, handDrawn: true }],
  ["shader-filter", "rect with glass surface filter", rect({ filter: { glass: 0.5 } })],
];

const paintable: Array<[string, Spec, Spec?]> = [
  ["a sprite (its composed frame, pixelated)", { type: "sprite", width: 32, height: 32, gridWidth: 2, gridHeight: 2 }],
  ["plain rect", rect()],
  ["rect with normal blendMode", rect({ blendMode: "normal" })],
  ["plain Inter text", { type: "text", text: "hi", fontFamily: "Inter", fontWeight: 600 }],
  ["text in the default family", { type: "text", text: "hi" }],
  ["uniform radius", rect({ radius: 8 })],
  ["four equal radii", rect({ radius: [8, 8, 8, 8] })],
  ["ellipse", { type: "ellipse", width: 40, height: 40, fill: "#fff" }],
  ["frame", { type: "frame", width: 40, height: 40, fill: "#fff", clip: true }],
  ["inside stroke on a rect", rect({ stroke: solid })],
  ["zero-width stroke at any position", rect({ stroke: { color: "#000", width: 0, position: "outside" } })],
  ["centered stroke on a path", { type: "path", d: "M0 0 L10 10", width: 10, height: 10, stroke: { ...solid, position: "center" } }],
  ["one outer shadow", rect({ shadow: { x: 0, y: 2, blur: 4, color: "#0008" } })],
  ["linear gradient on a rect", rect({ gradient: { type: "linear", angle: 90, stops: [{ color: "#000", offset: 0 }, { color: "#fff", offset: 1 }] } })],
  ["radial gradient on an ellipse", { type: "ellipse", width: 40, height: 40, gradient: { type: "radial", stops: [{ color: "#000", offset: 0 }, { color: "#fff0", offset: 1 }] } }],
  ["conic gradient on a frame", { type: "frame", width: 40, height: 40, gradient: { type: "conic", angle: 30, stops: [{ color: "#f00", offset: 0 }, { color: "#00f", offset: 1 }] } }],
  ["layer blur", rect({ filter: { blur: 4 } })],
  ["layer blur with saturate", rect({ filter: { blur: 4, saturate: 1.2 } })],
  ["layer grayscale", rect({ filter: { grayscale: 1 } })],
  ["image with brightness filter", { type: "image", src: "data:image/png;base64,aaaa", width: 20, height: 20, filter: { brightness: 1.1 } }],
  ["backdrop blur", rect({ radius: 6, backdropFilter: { blur: 8 } })],
  ["PNG image", { type: "image", src: "data:image/png;base64,aaaa", width: 20, height: 20 }],
  ["JPEG image with stroke, radius and inset shadow", { type: "image", src: "data:image/jpeg;base64,aaaa", width: 20, height: 20, radius: 4, stroke: solid, shadow: { x: 0, y: 2, blur: 4, color: "#0008", inner: true } }],
  ["outline on a rect", rect({ outline: { color: "#f00", width: 2, offset: 3, style: "dashed" } })],
  ["outline next to an outside stroke", rect({ stroke: { ...solid, position: "outside" }, outline: { color: "#f00", width: 2 } })],
  ["oklch fill", rect({ fill: "oklch(0.7 0.1 200)" })],
  ["color-mix fill", rect({ fill: "color-mix(in srgb, #f00 50%, #00f)" })],
  ["Display P3 stroke", rect({ stroke: { color: "color(display-p3 1 0 0)", width: 2 } })],
  ["text in oklch", { type: "text", text: "hi", color: "oklch(0.6 0.2 30)" }],
  ["two outer shadows", rect({ shadow: [{ x: 0, y: 2, blur: 4, color: "#0008" }, { x: 0, y: 8, blur: 16, color: "#0004" }] })],
  ["inset shadow on a rect", rect({ shadow: { x: 0, y: 2, blur: 4, color: "#0008", inner: true } })],
  ["inset shadow on a frame with an inside stroke", { type: "frame", width: 40, height: 40, fill: "#fff", stroke: solid, shadow: [{ x: 4, y: 4, blur: 8, color: "#0004", inner: true }, { x: -4, y: -4, blur: 8, color: "#fff8", inner: true }] }],
  ["hex, rgb and rgba fills", rect({ fill: "rgba(10, 20, 30, 0.5)" })],
  ["child of a plain frame", rect(), { fill: "#123", radius: 8 }],
  ["child of a frame with equal corners", rect(), { fill: "#123", radius: [6, 6, 6, 6] }],
  ["frame with a rect contour", { type: "frame", width: 40, height: 40, fill: "#fff", contour: "rect" }],
  ["child of an oval frame that does not clip", rect(), { fill: "#123", contour: "ellipse", clip: false }],
  ["frame with four radii", { type: "frame", width: 40, height: 40, fill: "#fff", radius: [1, 2, 3, 4] }],
  ["rect with four radii", rect({ radius: [4, 0, 4, 0] })],
  ["child of a clipping frame with uneven corners", rect(), { fill: "#fff", radius: [8, 0, 8, 0], clip: true }],
  ["dashed stroke", rect({ stroke: { ...solid, style: "dashed" } })],
  ["dotted stroke", rect({ stroke: { ...solid, style: "dotted" } })],
  ["centered rect stroke", rect({ stroke: { ...solid, position: "center" } })],
  ["outside ellipse stroke", { type: "ellipse", width: 40, height: 40, fill: "#fff", stroke: { ...solid, position: "outside" } }],
  ["dashed path stroke", { type: "path", d: "M0 0 L10 10", width: 10, height: 10, stroke: { ...solid, style: "dashed" } }],
];

describe("wasmPaintable: explicit fallback rules", () => {
  it("lists every rule once, with a reason", () => {
    const ids = WASM_FALLBACK_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of WASM_FALLBACK_RULES) expect(r.reason.length).toBeGreaterThan(10);
  });

  it("every rule has at least one failing case below", () => {
    expect(new Set(fallbacks.map(([id]) => id))).toEqual(new Set(WASM_FALLBACK_RULES.map((r) => r.id)));
  });

  it.each(fallbacks)("%s: %s falls back to the DOM", (id, _name, node, wrap) => {
    const doc = build(node, wrap);
    const n = doc.nodes.n!;
    expect(wasmPaintable(doc, n)).toBe(false);
    expect(wasmFallbackRule(doc, n)?.id).toBe(id);
  });

  it.each(paintable)("%s stays on the WASM layer", (_name, node, wrap) => {
    const doc = build(node, wrap);
    expect(wasmFallbackRule(doc, doc.nodes.n!)).toBeNull();
    expect(wasmPaintable(doc, doc.nodes.n!)).toBe(true);
  });
});
