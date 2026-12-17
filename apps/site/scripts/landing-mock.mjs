// Mock designs shared by the landing page thumbnails (draw-landing.mjs) and the app captures (record-landing-media.mjs):
// an orders dashboard with a component, the pin flow diagram, a sign-up card in dark and light, and exported code.
// Every builder returns Paprika nodes that only use the landing tokens.

export const FONT_MONO = "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace";

const T = (text, o = {}) => ({
  type: "text",
  name: o.name ?? "",
  text,
  width: o.w ?? "hug",
  height: "hug",
  color: o.c ?? "$ink",
  fontSize: o.s ?? 11,
  fontWeight: o.fw ?? 400,
  lineHeight: o.lh ?? 1.2,
  ...(o.mono ? { fontFamily: FONT_MONO } : {}),
  ...(o.align ? { textAlign: o.align } : {}),
  ...(o.runs ? { runs: o.runs } : {}),
  ...(o.extra ?? {}),
});
const R = (w, h, fill, o = {}) => ({ type: "rect", name: o.name ?? "Bar", width: w, height: h, fill, radius: o.r ?? 3, ...(o.extra ?? {}) });
const F = (name, layout, children, o = {}) => ({ type: "frame", name, width: o.w ?? "hug", height: o.h ?? "hug", clip: false, layout, children, ...(o.extra ?? {}) });
const row = (gap, align = "center", extra = {}) => ({ mode: "row", gap, align, ...extra });
const col = (gap, align = "stretch", extra = {}) => ({ mode: "column", gap, align, ...extra });

/** The request a person typed, shown above each thumbnail. */
export const promptChip = (you, text, size = 13) =>
  F("Pedido", row(8, "center", { padding: [6, 10, 6, 8] }), [
    F("Avatar", row(0, "center", { justify: "center" }), [T(you, { s: 12, fw: 700, c: "$on.red" })], { w: "hug", h: 20, extra: { fill: "$red.strong", radius: 999, layout: { mode: "row", gap: 0, align: "center", justify: "center", padding: [0, 7, 0, 7] } } }),
    T(text, { s: size, c: "$muted", w: "fill", lh: 1.3 }),
  ], { w: "fill", extra: { fill: "$surface.2", radius: 14 } });

const button = (label, name = "Button") =>
  F(name, row(0, "center", { padding: [5, 10, 5, 10], justify: "center" }), [T(label, { s: 10, fw: 600, c: "$on.red" })], { extra: { fill: "$red.strong", radius: 6 } });

/** Orders dashboard: header, three stats and a bar chart. */
export function dashboard(m) {
  const stat = ([label, value], color) =>
    F("Stat", col(4, "start", { padding: 8 }), [T(label, { s: 9, c: "$muted" }), T(value, { s: 15, fw: 700 }), R(28, 3, color, { r: 2 })], { w: "fill", extra: { fill: "$surface.2", radius: 6 } });
  const bars = [34, 52, 40, 66, 58, 80, 72, 92, 60, 76, 88, 70];
  return F("Dashboard", col(8, "stretch", { padding: 10 }), [
    F("Header", row(6, "center"), [R(8, 8, "$red", { r: 2, name: "Logo" }), T(m.ordersTitle, { s: 10, fw: 700, w: "fill" }), button(m.newOrder)], { w: "fill" }),
    F("Stats", row(6, "stretch"), m.stats.map((s, i) => stat(s, ["$green", "$yellow", "$select"][i])), { w: "fill" }),
    F("Chart", row(4, "end", { padding: [8, 8, 6, 8] }), bars.map((h, i) => R("fill", Math.round(h * 0.62), i === 7 ? "$red" : "$line.strong", { r: 2 })), { w: "fill", h: 74, extra: { fill: "$surface.2", radius: 6 } }),
  ], { w: "fill", h: "fill", extra: { fill: "$surface", radius: 8, stroke: { color: "$line", width: 1 } } });
}

/** Main component and its instances. */
export function components(m) {
  return F("Components", col(8, "stretch"), [
    T(m.components, { s: 10, fw: 700, c: "$muted" }),
    F("Main component", col(6, "start", { padding: 8 }), [T(`◆ ${m.button}`, { s: 10, fw: 600, c: "$select" }), button(m.signUp, "Button · main")], { w: "fill", extra: { outline: { color: "$select", width: 1, style: "dashed", offset: -1 }, radius: 6 } }),
    T(`◇ ${m.instances}`, { s: 10, c: "$muted" }),
    F("Instances", col(4, "start"), [button(m.newOrder), button(m.signUp), button(m.checkout)], { w: "fill" }),
  ], { w: 112, h: "fill" });
}

const arrow = (d) => ({ type: "path", name: "Arrow", d, stroke: { color: "$muted", width: 1.5 }, x: 0, y: 0, layoutPositioning: "absolute" });
const head = (x, y, dir) => {
  const s = 4;
  return { r: `M${x - s} ${y - s}L${x} ${y}L${x - s} ${y + s}`, d: `M${x - s} ${y - s}L${x} ${y}L${x + s} ${y - s}`, l: `M${x + s} ${y - s}L${x} ${y}L${x + s} ${y + s}`, u: `M${x - s} ${y + s}L${x} ${y}L${x + s} ${y + s}` }[dir];
};
const node = (name, x, y, w, label, o = {}) =>
  F(name, row(0, "center", { justify: "center" }), [T(label, { s: 10, fw: 600, c: o.c ?? "$ink" })], { w, h: 26, extra: { x, y, layoutPositioning: "absolute", fill: o.fill ?? "$surface", stroke: { color: o.stroke ?? "$line.strong", width: 1 }, radius: o.r ?? 6 } });
const label = (text, x, y, c) => T(text, { s: 9, c, extra: { x, y, layoutPositioning: "absolute" } });
const decision = (cx, cy, text) => [
  { type: "rect", name: "Decision", x: cx - 19, y: cy - 19, width: 38, height: 38, rotation: 45, fill: "$surface", stroke: { color: "$yellow", width: 1 }, radius: 4, layoutPositioning: "absolute" },
  T(text, { s: 9, fw: 700, c: "$yellow", w: 60, align: "center", extra: { x: cx - 30, y: cy - 6, layoutPositioning: "absolute" } }),
];

/** The pin flow: pin, claim, edit, lint check with a fix loop, reply and resolve. */
export function pinFlow(d, mobile = false) {
  if (!mobile) {
    return F("Diagram", { mode: "none" }, [
      node("Start", 0, 20, 70, d.start, { fill: "$surface.2", r: 13 }),
      node("Claim", 92, 20, 92, d.claim),
      node("Edit", 206, 20, 84, d.edit),
      ...decision(352, 33, d.check),
      node("Fix", 300, 108, 86, d.fix, { stroke: "$red" }),
      node("Done", 420, 20, 62, d.done, { fill: "$surface.2", stroke: "$green", c: "$green.ink", r: 13 }),
      node("Reply", 390, 108, 92, d.reply),
      node("Resolve", 390, 160, 92, d.resolve, { stroke: "$green" }),
      arrow(`M70 33H92 ${head(92, 33, "r")}`),
      arrow(`M184 33H206 ${head(206, 33, "r")}`),
      arrow(`M290 33H325 ${head(325, 33, "r")}`),
      arrow(`M379 33H420 ${head(420, 33, "r")}`),
      label(d.yes, 388, 18, "$green.ink"),
      arrow(`M352 60V108 ${head(352, 108, "d")}`),
      label(d.no, 358, 78, "$red.ink"),
      arrow(`M300 121C262 121 248 90 248 46 ${head(248, 46, "u")}`),
      label(d.again, 186, 92, "$muted"),
      arrow(`M436 46V108 ${head(436, 108, "d")}`),
      arrow(`M436 134V160 ${head(436, 160, "d")}`),
    ], { w: 482, h: 190 });
  }
  const x = 20, w = 110, cx = x + w / 2;
  return F("Diagram", { mode: "none" }, [
    node("Start", x, 0, w, d.start, { fill: "$surface.2", r: 13 }),
    node("Claim", x, 44, w, d.claim),
    node("Edit", x, 88, w, d.edit),
    ...decision(cx, 160, d.check),
    node("Fix", 156, 147, w, d.fix, { stroke: "$red" }),
    node("Done", x, 210, w, d.done, { fill: "$surface.2", stroke: "$green", c: "$green.ink", r: 13 }),
    node("Reply", x, 254, w, d.reply),
    node("Resolve", x, 298, w, d.resolve, { stroke: "$green" }),
    arrow(`M${cx} 26V44 ${head(cx, 44, "d")}`),
    arrow(`M${cx} 70V88 ${head(cx, 88, "d")}`),
    arrow(`M${cx} 114V133 ${head(cx, 133, "d")}`),
    arrow(`M${cx + 27} 160H156 ${head(156, 160, "r")}`),
    label(d.no, cx + 32, 146, "$red.ink"),
    arrow(`M${cx} 187V210 ${head(cx, 210, "d")}`),
    label(d.yes, cx + 6, 192, "$green.ink"),
    arrow(`M211 147V101H130 ${head(130, 101, "l")}`),
    label(d.again, 150, 86, "$muted"),
    arrow(`M${cx} 236V254 ${head(cx, 254, "d")}`),
    arrow(`M${cx} 280V298 ${head(cx, 298, "d")}`),
  ], { w: 286, h: 324 });
}

/** The same sign-up card in the dark and the light theme. */
export function themeCard(t, mode) {
  const L = mode === "light";
  const c = L
    ? { bg: "$paper", ink: "$paper.ink", muted: "$paper.muted", line: "$paper.line", field: "$paper.field" }
    : { bg: "$surface", ink: "$ink", muted: "$muted", line: "$line.strong", field: "$surface.2" };
  const field = (lab, v) =>
    F("Field", col(3, "stretch"), [T(lab, { s: 8, c: c.muted }), F("Input", row(0, "center", { padding: [4, 6, 4, 6] }), [T(v, { s: 9, c: c.ink })], { w: "fill", extra: { fill: c.field, stroke: { color: c.line, width: 1 }, radius: 4 } })], { w: "fill" });
  return F(L ? t.light : t.dark, col(7, "stretch", { padding: 12 }), [
    F("Header", row(6, "center"), [R(14, 14, "$red", { r: 999, name: "Logo" }), T("Bean & Co.", { s: 9, fw: 700, c: c.ink, w: "fill" }), T(L ? t.light : t.dark, { s: 8, fw: 600, c: c.muted })], { w: "fill" }),
    T(t.title, { s: 13, fw: 800, c: c.ink, w: "fill" }),
    field(t.email, "ana@bean.co"),
    field(t.password, "••••••••"),
    F("Remember me", row(6, "center"), [F("Switch", row(0, "center", { padding: 2, justify: "end" }), [R(8, 8, "$on.red", { r: 999, name: "Knob" })], { w: 20, h: 12, extra: { fill: "$green", radius: 999 } }), T(t.remember, { s: 8, c: c.muted })], { w: "fill" }),
    F("Button", row(0, "center", { padding: [6, 0, 6, 0], justify: "center" }), [T(t.signUp, { s: 10, fw: 700, c: "$on.red" })], { w: "fill", extra: { fill: "$red.strong", radius: 6 } }),
  ], { w: "fill", extra: { fill: c.bg, radius: 10, stroke: { color: c.line, width: 1 } } });
}

const SWAP = { type: "path", name: "Swap", width: 16, height: 16, viewBox: [0, 0, 24, 24], d: "M16 3l4 4-4 4 M20 7H4 M8 21l-4-4 4-4 M4 17h16", stroke: { color: "$select", width: 2 } };

export function themePair(t) {
  return F("Themes", row(14, "center"), [
    themeCard(t, "dark"),
    F("Tokens", col(5, "center"), [T("$bg", { s: 9, mono: true, c: "$muted" }), SWAP, T("mode", { s: 9, mono: true, c: "$muted" })], { w: 36 }),
    themeCard(t, "light"),
  ], { w: "fill", h: "fill" });
}

const SYNTAX = { kw: "$red.ink", tag: "$select", attr: "$yellow", str: "$green.ink" };
/** Code with light syntax colors: each line is a list of [text, kind?] pieces. */
export function codeBlock(tabs, active, tool, lines, size = 11) {
  let text = "";
  const runs = [];
  for (const pieces of lines) {
    for (const [piece, kind] of pieces) {
      if (kind) runs.push({ start: text.length, end: text.length + piece.length, color: SYNTAX[kind] });
      text += piece;
    }
    text += "\n";
  }
  text = text.slice(0, -1);
  const tab = (lab) =>
    F("Tab", row(0, "center", { padding: [4, 10, 4, 10] }), [T(lab, { s: 10, fw: lab === active ? 700 : 500, c: lab === active ? "$ink" : "$muted" })], { extra: lab === active ? { fill: "$surface", radius: 6 } : {} });
  return F("Code", col(10, "stretch"), [
    F("Tabs", row(4, "center", { wrap: true }), [...tabs.map(tab), F("Spacer", row(0), [], { w: 0, h: 0, extra: { layoutGrow: 1 } }), T(tool, { s: 10, mono: true, c: "$muted" })], { w: "fill" }),
    T(text, { s: size, mono: true, c: "$code", lh: 1.5, w: "fill", runs }),
  ], { w: "fill", h: "fill" });
}

/** Interactive prototype with phone bezel, flow arrow, smart-animate pill, and Present badge. */
export function prototypeFlow(p) {
  const pill = (txt, color, fill) =>
    F("Pill", row(0, "center", { padding: [3, 8, 3, 8] }), [T(txt, { s: 9, fw: 700, c: color, mono: true })], { extra: { fill, radius: 999 } });
  const phone = (title, btnLabel, accent, btnTextColor, active) =>
    F(
      title,
      col(6, "stretch", { padding: [8, 8, 8, 8] }),
      [
        F("Notch", row(0, "center", { justify: "center" }), [R(28, 4, "$line.strong", { r: 2, name: "Island" })], { w: "fill" }),
        T(title, { s: 9, fw: 700, c: "$ink", w: "fill" }),
        F("Card", col(4, "stretch", { padding: 6 }), [R("fill", 22, "$surface.2", { r: 4, name: "Hero" }), R(46, 5, "$line.strong", { r: 2 }), R(34, 4, "$line", { r: 2 })], { w: "fill", extra: { fill: "$bg", radius: 6, stroke: { color: "$line", width: 1 } } }),
        F("CTA", row(0, "center", { padding: [5, 0, 5, 0], justify: "center" }), [T(btnLabel, { s: 9, fw: 700, c: btnTextColor })], { w: "fill", extra: { fill: accent, radius: 6, ...(active ? { outline: { color: "$select", width: 1.5, style: "solid", offset: 2 } } : {}) } }),
      ],
      { w: 122, h: 162, extra: { fill: "$surface", radius: 16, stroke: { color: "$line.strong", width: 2 } } },
    );
  return F("Prototype", col(10, "stretch"), [
    F("Topbar", row(8, "center", { justify: "between" }), [
      pill(`▶ ${p.start}`, "$on.red", "$red.strong"),
      pill(p.transition, "$select", "$surface.2"),
      pill(p.present, "$green.ink", "$surface.2"),
    ], { w: "fill" }),
    F("Screens", row(14, "center", { justify: "center" }), [
      phone(p.screen1, p.cta1, "$red.strong", "$on.red", true),
      F("Link", col(4, "center"), [
        T(p.trigger, { s: 8.5, mono: true, c: "$select" }),
        { type: "path", name: "FlowArrow", width: 42, height: 14, viewBox: [0, 0, 42, 14], d: "M2 7H38 M33 2L39 7L33 12", stroke: { color: "$select", width: 1.8 } },
        T(p.duration, { s: 8.5, mono: true, c: "$muted" }),
      ], { w: "hug" }),
      phone(p.screen2, p.cta2, "$green", "$bg", false),
    ], { w: "fill" }),
  ], { w: "fill", h: "fill" });
}

/** Pixel art sprite canvas (7×7 Trio pepper sprite), palette swatches, and animation frames strip. */
export function pixelSprite(px) {
  const G = [
    [0, 0, 0, 3, 3, 0, 0],
    [0, 0, 3, 0, 0, 0, 0],
    [0, 1, 1, 1, 2, 0, 0],
    [1, 1, 4, 1, 1, 2, 0],
    [1, 1, 1, 1, 2, 2, 0],
    [0, 1, 1, 2, 2, 0, 0],
    [0, 0, 1, 2, 0, 0, 0],
  ];
  const PAL = [null, "$red", "$red.strong", "$green", "$yellow"];
  const cell = (v) => R(14, 14, v ? PAL[v] : "$surface.2", { r: 2, name: "Px" });
  const grid = F("SpriteGrid", col(2, "start", { padding: 8 }), G.map((r, ri) => F(`R${ri}`, row(2, "center"), r.map(cell))), { extra: { fill: "$bg", radius: 8, stroke: { color: "$line.strong", width: 1 } } });
  const swatch = (c, active) => R(16, 16, c, { r: 4, extra: active ? { outline: { color: "$select", width: 1.5, style: "solid", offset: 1 } } : {} });
  const frameChip = (label, active) =>
    F("Frame", row(0, "center", { padding: [4, 7, 4, 7], justify: "center" }), [T(label, { s: 9, mono: true, fw: active ? 700 : 500, c: active ? "$ink" : "$muted" })], {
      extra: { fill: active ? "$surface" : "$bg", radius: 5, stroke: { color: active ? "$select" : "$line", width: 1 } },
    });
  return F("PixelArt", row(14, "center", { justify: "center" }), [
    grid,
    F("Meta", col(10, "stretch"), [
      F("Header", row(6, "center", { justify: "between" }), [T(px.title, { s: 10, fw: 700 }), T(px.size, { s: 9, mono: true, c: "$muted" })], { w: "fill" }),
      F("Palette", row(5, "center"), [swatch("$red", true), swatch("$red.strong", false), swatch("$yellow", false), swatch("$green", false), swatch("$select", false)]),
      F("Timeline", col(5, "stretch", { padding: 8 }), [
        T(px.tag, { s: 9, mono: true, c: "$green.ink", fw: 600 }),
        F("Frames", row(4, "center"), [frameChip("1", false), frameChip("2", true), frameChip("3", false), frameChip("4", false)]),
        T(px.meta, { s: 8.5, c: "$muted" }),
      ], { w: "fill", extra: { fill: "$surface.2", radius: 8, stroke: { color: "$line", width: 1 } } }),
    ], { w: "fill" }),
  ], { w: "fill", h: "fill" });
}
