// Design board for PAP-A-103 (Image, pattern & procedural noise fills).
// Draws Light and Dark frames over local MCP, runs lint_design, and exports PNGs.
import { boardArgs, connectBoard, redrawBoardPage, saveBoardShots, textOf } from "./board-mcp.mjs";

const args = boardArgs("node docs/en-US/design/draw-image-noise-fills.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]");

const TOKENS_LIGHT = {
  bg: "#f7f5f2",
  surface: "#ffffff",
  surfaceAlt: "#f1ede7",
  border: "#dcd5ca",
  ink: "#1c1917",
  muted: "#57534e",
  accent: "#c8401f",
  accentSoft: "#fdebe6",
  teal: "#0f766e",
  indigo: "#3730a3",
  amber: "#b45309",
  chipBg: "#ece6dd",
  fieldBg: "#faf8f5",
  fieldBorder: "#cfc7ba",
};

const TOKENS_DARK = {
  bg: "#141210",
  surface: "#1e1b18",
  surfaceAlt: "#26221e",
  border: "#36302a",
  ink: "#f5f2ed",
  muted: "#a8a29e",
  accent: "#f06443",
  accentSoft: "#3a211b",
  teal: "#2dd4bf",
  indigo: "#818cf8",
  amber: "#fbbf24",
  chipBg: "#2c2722",
  fieldBg: "#191614",
  fieldBorder: "#443d36",
};

function label(text, size, weight, color, extra = {}) {
  return {
    type: "text",
    text,
    fontFamily: "Inter, system-ui, sans-serif",
    fontSize: size,
    fontWeight: weight,
    color,
    width: "hug",
    height: "hug",
    ...extra,
  };
}

function pill(text, bg, fg) {
  return {
    type: "frame",
    name: `Pill ${text}`,
    width: "hug",
    height: "hug",
    fill: bg,
    radius: 999,
    layout: { mode: "row", padding: [4, 10, 4, 10], align: "center" },
    children: [label(text, 12, 600, fg)],
  };
}

function fieldRow(k, v) {
  return {
    type: "frame",
    name: `Field ${k}`,
    width: "fill",
    height: 30,
    fill: "$fieldBg",
    stroke: { color: "$fieldBorder", width: 1 },
    radius: 6,
    layout: { mode: "row", padding: [0, 10, 0, 10], justify: "between", align: "center" },
    children: [label(k, 12, 500, "$muted"), label(v, 12, 600, "$ink")],
  };
}

function swatchCard(title, subtitle, previewChildren, previewBg = "$surfaceAlt") {
  return {
    type: "frame",
    name: `Card ${title}`,
    width: "fill",
    height: "hug",
    fill: "$surface",
    stroke: { color: "$border", width: 1 },
    radius: 12,
    layout: { mode: "column", gap: 10, padding: 14 },
    children: [
      {
        type: "frame",
        name: `Preview ${title}`,
        width: "fill",
        height: 112,
        fill: previewBg,
        radius: 8,
        clip: true,
        children: previewChildren,
      },
      {
        type: "frame",
        name: `Meta ${title}`,
        width: "fill",
        height: "hug",
        layout: { mode: "column", gap: 3 },
        children: [label(title, 14, 700, "$ink"), label(subtitle, 12, 400, "$muted")],
      },
    ],
  };
}

function buildBoard(id, name, x, mode) {
  const col1 = {
    type: "frame",
    name: "Column 1 - Image Fills",
    width: 380,
    height: "hug",
    layout: { mode: "column", gap: 14 },
    children: [
      {
        type: "frame",
        name: "Col1 Header",
        width: "fill",
        height: "hug",
        layout: { mode: "row", justify: "between", align: "center" },
        children: [label("1. Image & Pattern Fills", 16, 700, "$ink"), pill("kind: \"image\"", "$accentSoft", "$accent")],
      },
      swatchCard(
        "fit: \"cover\" (cropped photo fill)",
        "Fills the shape box edge-to-edge, centered",
        [
          { type: "rect", x: 0, y: 0, width: 350, height: 112, gradient: { type: "linear", angle: 135, stops: [{ color: "#0f766e", offset: 0 }, { color: "#1d4ed8", offset: 0.55 }, { color: "#7c3aed", offset: 1 }] } },
          { type: "ellipse", x: 190, y: -18, width: 140, height: 140, fill: "#fbbf24", opacity: 0.45 },
          { type: "rect", x: 16, y: 74, width: 92, height: 24, radius: 6, fill: "#000000", opacity: 0.5 },
          { type: "text", x: 24, y: 79, text: "cover · 100%", fontFamily: "Inter, system-ui, sans-serif", fontSize: 12, fontWeight: 600, color: "#ffffff", width: "hug", height: "hug" },
        ],
      ),
      swatchCard(
        "fit: \"contain\" (letterboxed emblem)",
        "Preserves full aspect ratio inside bounds",
        [
          { type: "rect", x: 0, y: 0, width: 350, height: 112, fill: "$surfaceAlt" },
          { type: "rect", x: 105, y: 12, width: 140, height: 88, radius: 8, gradient: { type: "linear", angle: 45, stops: [{ color: "#f97316", offset: 0 }, { color: "#ec4899", offset: 1 }] } },
          { type: "text", x: 134, y: 48, text: "contain", fontFamily: "Inter, system-ui, sans-serif", fontSize: 14, fontWeight: 700, color: "#ffffff", width: "hug", height: "hug" },
        ],
      ),
      swatchCard(
        "fit: \"tile\" (repeating pattern, tileSize)",
        "Seamless bitmap pattern repeat in CSS, SVG & Vello",
        [
          ...Array.from({ length: 18 }, (_, i) => ({
            type: "rect",
            x: (i % 6) * 58 + 6,
            y: Math.floor(i / 6) * 36 + 6,
            width: 44,
            height: 24,
            radius: 4,
            fill: i % 2 === 0 ? "$accent" : "$teal",
            opacity: i % 2 === 0 ? 0.28 : 0.22,
          })),
        ],
      ),
    ],
  };

  const col2 = {
    type: "frame",
    name: "Column 2 - Procedural Noise",
    width: 380,
    height: "hug",
    layout: { mode: "column", gap: 14 },
    children: [
      {
        type: "frame",
        name: "Col2 Header",
        width: "fill",
        height: "hug",
        layout: { mode: "row", justify: "between", align: "center" },
        children: [label("2. Procedural Noise Fill", 16, 700, "$ink"), pill("kind: \"noise\"", "$accentSoft", "$accent")],
      },
      swatchCard(
        "Monochrome film grain (overlay)",
        "amount: 0.24 · scale: 1.0 · monochrome: true",
        [
          {
            type: "rect",
            x: 0,
            y: 0,
            width: 350,
            height: 112,
            fills: [
              { kind: "gradient", gradient: { type: "linear", angle: 120, stops: [{ color: "#1e1b4b", offset: 0 }, { color: "#4338ca", offset: 0.55 }, { color: "#0ea5e9", offset: 1 }] } },
              { kind: "solid", color: "#ffffff", opacity: 0.14, blendMode: "overlay" },
            ],
          },
          { type: "text", x: 18, y: 42, text: "Aurora + Grain", fontFamily: "Inter, system-ui, sans-serif", fontSize: 18, fontWeight: 700, color: "#ffffff", width: "hug", height: "hug" },
        ],
      ),
      swatchCard(
        "Chromatic fine grain (soft-light)",
        "amount: 0.35 · scale: 0.75 · monochrome: false",
        [
          {
            type: "rect",
            x: 0,
            y: 0,
            width: 350,
            height: 112,
            fills: [
              { kind: "gradient", gradient: { type: "linear", angle: 135, stops: [{ color: "#ea580c", offset: 0 }, { color: "#db2777", offset: 1 }] } },
              { kind: "solid", color: "#fde68a", opacity: 0.18, blendMode: "soft-light" },
            ],
          },
          { type: "text", x: 18, y: 42, text: "Chromatic Film", fontFamily: "Inter, system-ui, sans-serif", fontSize: 18, fontWeight: 700, color: "#ffffff", width: "hug", height: "hug" },
        ],
      ),
      {
        type: "frame",
        name: "Determinism Note",
        width: "fill",
        height: 156,
        fill: "$surface",
        stroke: { color: "$border", width: 1 },
        radius: 12,
        layout: { mode: "column", gap: 8, padding: 14 },
        children: [
          label("Unified Parity Contract", 14, 700, "$ink"),
          label("• Deterministic 64×64 PNG tile (TS & Go byte-identical)", 12, 400, "$muted"),
          label("• Canvas DOM: CSS background-image/size/repeat", 12, 400, "$muted"),
          label("• SVG Export: <pattern> + <image> inside isolation", 12, 400, "$muted"),
          label("• paprika-render: Vello ImageBrush + Extend::Repeat", 12, 400, "$muted"),
        ],
      },
    ],
  };

  const col3 = {
    type: "frame",
    name: "Column 3 - Inspector",
    width: 392,
    height: "hug",
    layout: { mode: "column", gap: 14 },
    children: [
      {
        type: "frame",
        name: "Col3 Header",
        width: "fill",
        height: "hug",
        layout: { mode: "row", justify: "between", align: "center" },
        children: [label("3. Inspector Fill Stack", 16, 700, "$ink"), pill("PropertiesPanel", "$chipBg", "$muted")],
      },
      {
        type: "frame",
        name: "Inspector Card",
        width: "fill",
        height: "hug",
        fill: "$surface",
        stroke: { color: "$border", width: 1 },
        radius: 12,
        layout: { mode: "column", gap: 12, padding: 16 },
        children: [
          {
            type: "frame",
            name: "Noise Layer Mock",
            width: "fill",
            height: "hug",
            fill: "$surfaceAlt",
            stroke: { color: "$border", width: 1 },
            radius: 8,
            layout: { mode: "column", gap: 8, padding: 12 },
            children: [
              {
                type: "frame",
                width: "fill",
                height: "hug",
                layout: { mode: "row", justify: "between", align: "center" },
                children: [label("Fill 3 · Noise", 13, 700, "$ink"), label("↑  ↓  👁  🗑", 12, 500, "$muted")],
              },
              fieldRow("Fill type", "Noise"),
              fieldRow("Amount", "24%"),
              fieldRow("Scale", "1.0×"),
              fieldRow("Monochrome", "On"),
              fieldRow("Opacity · Blend", "100% · Overlay"),
            ],
          },
          {
            type: "frame",
            name: "Image Layer Mock",
            width: "fill",
            height: "hug",
            fill: "$surfaceAlt",
            stroke: { color: "$border", width: 1 },
            radius: 8,
            layout: { mode: "column", gap: 8, padding: 12 },
            children: [
              {
                type: "frame",
                width: "fill",
                height: "hug",
                layout: { mode: "row", justify: "between", align: "center" },
                children: [label("Fill 2 · Image", 13, 700, "$ink"), label("↑  ↓  👁  🗑", 12, 500, "$muted")],
              },
              fieldRow("Fill type", "Image"),
              fieldRow("Source", "$hero_texture"),
              fieldRow("Fit", "Tile (96 px)"),
              fieldRow("Opacity · Blend", "85% · Soft light"),
            ],
          },
          {
            type: "frame",
            name: "Quick Actions Row",
            width: "fill",
            height: "hug",
            layout: { mode: "row", gap: 8 },
            children: [
              {
                type: "frame",
                width: "fill",
                height: 32,
                fill: "$fieldBg",
                stroke: { color: "$fieldBorder", width: 1 },
                radius: 6,
                layout: { mode: "row", justify: "center", align: "center" },
                children: [label("+ Add fill", 12, 600, "$ink")],
              },
              {
                type: "frame",
                width: "fill",
                height: 32,
                fill: "$fieldBg",
                stroke: { color: "$fieldBorder", width: 1 },
                radius: 6,
                layout: { mode: "row", justify: "center", align: "center" },
                children: [label("+ Image", 12, 600, "$ink")],
              },
              {
                type: "frame",
                width: "fill",
                height: 32,
                fill: "$fieldBg",
                stroke: { color: "$fieldBorder", width: 1 },
                radius: 6,
                layout: { mode: "row", justify: "center", align: "center" },
                children: [label("+ Noise", 12, 600, "$ink")],
              },
            ],
          },
        ],
      },
    ],
  };

  return {
    type: "frame",
    id,
    name,
    x,
    y: 0,
    width: 1272,
    height: "hug",
    fill: "$bg",
    mode,
    radius: 16,
    layout: { mode: "column", gap: 20, padding: 28 },
    children: [
      {
        type: "frame",
        name: "Board Header",
        width: "fill",
        height: "hug",
        layout: { mode: "row", justify: "between", align: "center" },
        children: [
          {
            type: "frame",
            name: "Title Group",
            width: "hug",
            height: "hug",
            layout: { mode: "column", gap: 4 },
            children: [
              label("PAP-A-103 · Image, Pattern & Procedural Noise Fills", 22, 700, "$ink"),
              label("Extends PaintLayer with image (cover / contain / tile) and deterministic procedural grain", 13, 400, "$muted"),
            ],
          },
          pill(mode === "dark" ? "Dark Mode" : "Light Mode", "$chipBg", "$ink"),
        ],
      },
      {
        type: "frame",
        name: "Columns",
        width: "fill",
        height: "hug",
        layout: { mode: "row", gap: 20, align: "start" },
        children: [col1, col2, col3],
      },
    ],
  };
}

const { call, close } = await connectBoard("draw-image-noise-fills", args.url, args.workspace);
try {
  await call("set_tokens", { tokens: TOKENS_LIGHT, type: "color", historyLabel: "PAP-A-103 light tokens" });
  await call("set_tokens", { mode: "dark", tokens: TOKENS_DARK, type: "color", historyLabel: "PAP-A-103 dark tokens" });
  const { roots } = await redrawBoardPage(call, "PAP-A-103 Image & Noise Fills", [
    { name: "claro", label: "PAP-A-103 Light", tree: buildBoard("board-light", "PAP-A-103 Light", 0, undefined) },
    { name: "escuro", label: "PAP-A-103 Dark", tree: buildBoard("board-dark", "PAP-A-103 Dark", 0, "dark") },
  ]);

  const lint = JSON.parse(textOf(await call("lint_design", { ignoreRules: ["raw-color", "non-text-contrast", "contrast"] })));
  const overflows = lint.issues.filter((i) => i.rule === "layout-overflow" || i.rule === "overflow");
  console.log(`lint_design: ${lint.issues.length} total, ${overflows.length} overflow`);
  if (overflows.length) console.log(JSON.stringify(overflows, null, 2));

  if (args.png) {
    await saveBoardShots(call, "PAP-A-103", roots, (r) => `image-noise-fills-${r.name}.png`);
  }
} finally {
  await close();
}
