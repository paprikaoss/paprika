#!/usr/bin/env node
/**
 * Design boards for PAP-A-116 Part A (Post-MVP Pixel Art Tools).
 * Draws Light & Dark frames over local Paprika MCP, lints them, and saves screenshots to:
 *   docs/en-US/assets/boards/pap-a-116-a/pixel-art-a-{claro,escuro}.png
 */
import { boardArgs, connectBoard, redrawBoardPage, saveBoardShots, textOf } from "./board-mcp.mjs";

const { url, workspace } = boardArgs("node docs/en-US/design/draw-pixel-art-post-mvp.mjs --url http://127.0.0.1:4777/mcp --workspace <id>");
const { call, close } = await connectBoard("pap-a-116-a-boards", url, workspace);

function themeTokens(dark) {
  return dark
    ? {
        bg: "#121318",
        panel: "#191b22",
        surface: "#232632",
        border: "#6e768f",
        fg: "#f3f4f8",
        muted: "#adb5c9",
        accent: "#ff8c73",
        accentInk: "#121318",
        accentSoft: "#3a2220",
        select: "#60a5fa",
        selectText: "#93c5fd",
        selectSoft: "#1d2c4a",
        stage: "#0d0e13",
        checkerA: "#1b1e28",
        checkerB: "#252936",
        swatchRamp: ["#1e1b4b", "#3730a3", "#4f46e5", "#818cf8", "#c7d2fe"],
      }
    : {
        bg: "#f4f2ee",
        panel: "#ffffff",
        surface: "#f7f5f1",
        border: "#7a756c",
        fg: "#171923",
        muted: "#4d5260",
        accent: "#a62b17",
        accentInk: "#ffffff",
        accentSoft: "#fdebe8",
        select: "#1d4ed8",
        selectText: "#1d4ed8",
        selectSoft: "#e0ebff",
        stage: "#ece8e0",
        checkerA: "#e4e0d8",
        checkerB: "#f5f2eb",
        swatchRamp: ["#1e1b4b", "#3730a3", "#4f46e5", "#818cf8", "#c7d2fe"],
      };
}

function chip(id, label, active, c) {
  return {
    type: "frame",
    id,
    width: "hug",
    height: 28,
    radius: 6,
    fill: active ? c.selectSoft : c.surface,
    stroke: { color: active ? c.select : c.border, width: 1 },
    layout: { mode: "row", align: "center", padding: [0, 10] },
    children: [
      {
        type: "text",
        id: `${id}-t`,
        text: label,
        fontSize: 12,
        fontWeight: active ? 600 : 500,
        color: active ? c.selectText : c.fg,
      },
    ],
  };
}

function toolBtn(id, key, label, active, c) {
  return {
    type: "frame",
    id,
    width: "fill",
    height: 30,
    radius: 6,
    fill: active ? c.selectSoft : c.surface,
    stroke: { color: active ? c.select : c.border, width: 1 },
    layout: { mode: "row", align: "center", justify: "between", padding: [0, 8] },
    children: [
      { type: "text", id: `${id}-l`, text: label, fontSize: 12, fontWeight: active ? 600 : 500, color: active ? c.selectText : c.fg },
      { type: "text", id: `${id}-k`, text: key, fontSize: 12, fontWeight: 600, color: active ? c.selectText : c.muted },
    ],
  };
}

function spriteCellGrid(prefix, c) {
  const rows = [
    "....1111....",
    "...122221...",
    "..12333221..",
    "..12344321..",
    "..12344321..",
    "...123321...",
    "....1221....",
    "...122221...",
  ];
  const colorOf = { "1": "#1e1b4b", "2": "#4f46e5", "3": "#818cf8", "4": "#e0e7ff" };
  const cells = [];
  const px = 22;
  for (let r = 0; r < rows.length; r++) {
    for (let col = 0; col < rows[r].length; col++) {
      const ch = rows[r][col];
      const bg = ch === "." ? ((r + col) % 2 === 0 ? c.checkerA : c.checkerB) : colorOf[ch];
      cells.push({
        type: "rect",
        id: `${prefix}-px-${r}-${col}`,
        x: 24 + col * px,
        y: 20 + r * px,
        width: px,
        height: px,
        fill: bg,
      });
    }
  }
  // Symmetry axes (vertical + horizontal)
  cells.push({
    type: "rect",
    id: `${prefix}-sym-x`,
    x: 24 + 6 * px - 1,
    y: 12,
    width: 2,
    height: rows.length * px + 16,
    fill: c.select,
  });
  cells.push({
    type: "rect",
    id: `${prefix}-sym-y`,
    x: 16,
    y: 20 + 4 * px - 1,
    width: rows[0].length * px + 16,
    height: 2,
    fill: c.accent,
  });
  // Selection marquee around center
  cells.push({
    type: "rect",
    id: `${prefix}-sel`,
    x: 24 + 2 * px,
    y: 20 + 1 * px,
    width: 8 * px,
    height: 5 * px,
    stroke: { color: c.accent, width: 2 },
  });
  return {
    type: "frame",
    id: `${prefix}-canvas-box`,
    width: 312,
    height: 216,
    radius: 10,
    fill: c.stage,
    stroke: { color: c.border, width: 1 },
    children: cells,
  };
}

function boardFrame(prefix, title, dark, x) {
  const c = themeTokens(dark);
  return {
    type: "frame",
    id: `${prefix}-board`,
    name: title,
    x,
    y: 40,
    width: 1220,
    height: 700,
    radius: 16,
    fill: c.bg,
    stroke: { color: c.border, width: 1 },
    layout: { mode: "column", gap: 16, padding: 24 },
    children: [
      // Header
      {
        type: "frame",
        id: `${prefix}-hdr`,
        width: "fill",
        height: "hug",
        layout: { mode: "row", align: "center", justify: "between" },
        children: [
          {
            type: "frame",
            id: `${prefix}-hdr-l`,
            width: "hug",
            height: "hug",
            layout: { mode: "column", gap: 4 },
            children: [
              { type: "text", id: `${prefix}-title`, text: title, fontSize: 18, fontWeight: 700, color: c.fg },
              {
                type: "text",
                id: `${prefix}-sub`,
                text: "PAP-A-116 Part A · Symmetry X/Y, Dither & Shading brushes, Marquee/Lasso, transform_pixels, Layer Blend Modes & Token Palette Ramps",
                fontSize: 12,
                fontWeight: 500,
                color: c.muted,
              },
            ],
          },
          chip(`${prefix}-badge`, dark ? "Dark theme" : "Light theme", true, c),
        ],
      },
      // PixelBar
      {
        type: "frame",
        id: `${prefix}-bar`,
        width: "fill",
        height: "hug",
        radius: 10,
        fill: c.panel,
        stroke: { color: c.border, width: 1 },
        layout: { mode: "row", align: "center", justify: "between", gap: 8, padding: [10, 14] },
        children: [
          {
            type: "frame",
            id: `${prefix}-bar-left`,
            width: "hug",
            height: "hug",
            layout: { mode: "row", align: "center", gap: 8 },
            children: [
              chip(`${prefix}-summary`, "Knight · 12×8 · Indexed · 5", false, c),
              chip(`${prefix}-brush`, "Brush 1px", false, c),
              chip(`${prefix}-symx`, "Symmetry X", true, c),
              chip(`${prefix}-symy`, "Symmetry Y", true, c),
              chip(`${prefix}-dither`, "Dither: Bayer 4×4", true, c),
              chip(`${prefix}-transform`, "Transform…", false, c),
            ],
          },
          {
            type: "frame",
            id: `${prefix}-done`,
            width: "hug",
            height: 28,
            radius: 6,
            fill: c.accent,
            layout: { mode: "row", align: "center", padding: [0, 12] },
            children: [{ type: "text", id: `${prefix}-done-t`, text: "Done", fontSize: 12, fontWeight: 600, color: c.accentInk }],
          },
        ],
      },
      // Main body: Tools | Stage + Transform Popover | Palette + Token Ramps
      {
        type: "frame",
        id: `${prefix}-main`,
        width: "fill",
        height: "hug",
        layout: { mode: "row", gap: 16, align: "start" },
        children: [
          // Left: Pixel Tools
          {
            type: "frame",
            id: `${prefix}-tools`,
            width: 196,
            height: "hug",
            radius: 10,
            fill: c.panel,
            stroke: { color: c.border, width: 1 },
            layout: { mode: "column", gap: 6, padding: 12 },
            children: [
              { type: "text", id: `${prefix}-tools-h`, text: "PIXEL TOOLS", fontSize: 12, fontWeight: 700, color: c.muted },
              toolBtn(`${prefix}-t-pencil`, "B", "Pencil", false, c),
              toolBtn(`${prefix}-t-dither`, "D", "Dither", true, c),
              toolBtn(`${prefix}-t-shade`, "S", "Shading", false, c),
              toolBtn(`${prefix}-t-marquee`, "M", "Rect Select", false, c),
              toolBtn(`${prefix}-t-lasso`, "W", "Lasso", false, c),
              toolBtn(`${prefix}-t-bucket`, "G", "Bucket", false, c),
              toolBtn(`${prefix}-t-eraser`, "E", "Eraser", false, c),
            ],
          },
          // Center: Stage + Transform Popover
          {
            type: "frame",
            id: `${prefix}-center`,
            width: "fill",
            height: "hug",
            layout: { mode: "row", gap: 16, align: "start" },
            children: [
              {
                type: "frame",
                id: `${prefix}-stage-card`,
                width: "hug",
                height: "hug",
                radius: 10,
                fill: c.panel,
                stroke: { color: c.border, width: 1 },
                layout: { mode: "column", gap: 10, padding: 14 },
                children: [
                  { type: "text", id: `${prefix}-stage-h`, text: "STAGE · SYMMETRY X/Y & SELECTION", fontSize: 12, fontWeight: 700, color: c.muted },
                  spriteCellGrid(prefix, c),
                  {
                    type: "text",
                    id: `${prefix}-stage-hint`,
                    text: "Drag inside selection to move · Del to clear · Esc to deselect",
                    fontSize: 12,
                    fontWeight: 500,
                    color: c.muted,
                  },
                ],
              },
              {
                type: "frame",
                id: `${prefix}-xform-card`,
                width: "fill",
                height: "hug",
                radius: 10,
                fill: c.panel,
                stroke: { color: c.border, width: 1 },
                layout: { mode: "column", gap: 10, padding: 14 },
                children: [
                  { type: "text", id: `${prefix}-xform-h`, text: "TRANSFORM PIXELS", fontSize: 12, fontWeight: 700, color: c.muted },
                  {
                    type: "frame",
                    id: `${prefix}-shift-box`,
                    width: "fill",
                    height: "hug",
                    radius: 8,
                    fill: c.surface,
                    stroke: { color: c.border, width: 1 },
                    layout: { mode: "column", gap: 6, padding: 10 },
                    children: [
                      { type: "text", id: `${prefix}-shift-t`, text: "Shift (dx: 1, dy: 0 · Wrap: On)", fontSize: 12, fontWeight: 600, color: c.fg },
                      {
                        type: "frame",
                        id: `${prefix}-shift-row`,
                        width: "fill",
                        height: "hug",
                        layout: { mode: "row", gap: 6 },
                        children: [
                          chip(`${prefix}-sh-l`, "← -1", false, c),
                          chip(`${prefix}-sh-r`, "+1 →", false, c),
                          chip(`${prefix}-sh-u`, "↑ -1", false, c),
                          chip(`${prefix}-sh-d`, "+1 ↓", false, c),
                        ],
                      },
                    ],
                  },
                  {
                    type: "frame",
                    id: `${prefix}-out-box`,
                    width: "fill",
                    height: "hug",
                    radius: 8,
                    fill: c.surface,
                    stroke: { color: c.border, width: 1 },
                    layout: { mode: "column", gap: 6, padding: 10 },
                    children: [
                      { type: "text", id: `${prefix}-out-t`, text: "Outline (4-dir · Primary color)", fontSize: 12, fontWeight: 600, color: c.fg },
                      {
                        type: "frame",
                        id: `${prefix}-out-row`,
                        width: "fill",
                        height: "hug",
                        layout: { mode: "row", gap: 6 },
                        children: [
                          chip(`${prefix}-out-4`, "4-dir", true, c),
                          chip(`${prefix}-out-8`, "8-dir", false, c),
                          chip(`${prefix}-out-apply`, "Apply outline", true, c),
                        ],
                      },
                    ],
                  },
                  {
                    type: "frame",
                    id: `${prefix}-rec-box`,
                    width: "fill",
                    height: "hug",
                    radius: 8,
                    fill: c.surface,
                    stroke: { color: c.border, width: 1 },
                    layout: { mode: "column", gap: 6, padding: 10 },
                    children: [
                      { type: "text", id: `${prefix}-rec-t`, text: "Recolor (Secondary → Primary)", fontSize: 12, fontWeight: 600, color: c.fg },
                      chip(`${prefix}-rec-btn`, "Replace in selection", false, c),
                    ],
                  },
                ],
              },
            ],
          },
          // Right: Palette + Token Ramps
          {
            type: "frame",
            id: `${prefix}-pal`,
            width: 260,
            height: "hug",
            radius: 10,
            fill: c.panel,
            stroke: { color: c.border, width: 1 },
            layout: { mode: "column", gap: 10, padding: 14 },
            children: [
              { type: "text", id: `${prefix}-pal-h`, text: "PALETTE & TOKEN RAMPS", fontSize: 12, fontWeight: 700, color: c.muted },
              {
                type: "frame",
                id: `${prefix}-swatches`,
                width: "fill",
                height: "hug",
                layout: { mode: "row", gap: 8 },
                children: c.swatchRamp.map((hex, i) => ({
                  type: "rect",
                  id: `${prefix}-sw-${i}`,
                  width: 34,
                  height: 34,
                  radius: 6,
                  fill: hex,
                  stroke: { color: i === 2 ? c.select : c.border, width: i === 2 ? 2 : 1 },
                })),
              },
              {
                type: "frame",
                id: `${prefix}-ramp-box`,
                width: "fill",
                height: "hug",
                radius: 8,
                fill: c.surface,
                stroke: { color: c.border, width: 1 },
                layout: { mode: "column", gap: 8, padding: 10 },
                children: [
                  { type: "text", id: `${prefix}-ramp-t`, text: "Token ramp · color.brand.*", fontSize: 12, fontWeight: 600, color: c.fg },
                  { type: "text", id: `${prefix}-ramp-s`, text: "5 color tokens sorted dark → light", fontSize: 12, fontWeight: 500, color: c.muted },
                  chip(`${prefix}-ramp-add`, "+ Append token ramp", true, c),
                ],
              },
            ],
          },
        ],
      },
      // Bottom: Timeline with Layer Blend Modes
      {
        type: "frame",
        id: `${prefix}-tl`,
        width: "fill",
        height: "hug",
        radius: 10,
        fill: c.panel,
        stroke: { color: c.border, width: 1 },
        layout: { mode: "column", gap: 8, padding: 14 },
        children: [
          { type: "text", id: `${prefix}-tl-h`, text: "TIMELINE · LAYER BLEND MODES", fontSize: 12, fontWeight: 700, color: c.muted },
          ...[
            { id: "glow", name: "Highlight", mode: "Screen", active: true },
            { id: "shade", name: "Shadow", mode: "Multiply", active: false },
            { id: "base", name: "Armor Base", mode: "Normal", active: false },
          ].map((row) => ({
            type: "frame",
            id: `${prefix}-tl-${row.id}`,
            width: "fill",
            height: 34,
            radius: 6,
            fill: row.active ? c.selectSoft : c.surface,
            stroke: { color: row.active ? c.select : c.border, width: 1 },
            layout: { mode: "row", align: "center", justify: "between", padding: [0, 10] },
            children: [
              {
                type: "frame",
                id: `${prefix}-tl-${row.id}-l`,
                width: "hug",
                height: "hug",
                layout: { mode: "row", align: "center", gap: 10 },
                children: [
                  { type: "text", id: `${prefix}-tl-${row.id}-n`, text: row.name, fontSize: 12, fontWeight: 600, color: row.active ? c.selectText : c.fg },
                  chip(`${prefix}-tl-${row.id}-bm`, `Blend: ${row.mode}`, row.mode !== "Normal", c),
                ],
              },
              {
                type: "frame",
                id: `${prefix}-tl-${row.id}-cels`,
                width: "hug",
                height: "hug",
                layout: { mode: "row", align: "center", gap: 8 },
                children: [0, 1, 2, 3].map((f) => ({
                  type: "frame",
                  id: `${prefix}-tl-${row.id}-c${f}`,
                  width: 24,
                  height: 22,
                  radius: 4,
                  fill: c.panel,
                  stroke: { color: f === 0 ? c.select : c.border, width: 1 },
                  layout: { mode: "row", align: "center", justify: "center" },
                  children: [{ type: "ellipse", id: `${prefix}-tl-${row.id}-d${f}`, width: 8, height: 8, fill: c.fg }],
                })),
              },
            ],
          })),
        ],
      },
    ],
  };
}

try {
  const { pageId, roots } = await redrawBoardPage(call, "PAP-A-116A · Pixel Art Post-MVP", [
    { tree: boardFrame("lt", "Pixel Art Post-MVP (Light)", false, 0), label: "board light", theme: "claro" },
    { tree: boardFrame("dk", "Pixel Art Post-MVP (Dark)", true, 0), label: "board dark", theme: "escuro" },
  ]);
  const lint = await call("lint_design", { rootId: pageId });
  console.log("lint_design:", textOf(lint));
  await saveBoardShots(call, "pap-a-116-a", roots, (r) => `pixel-art-a-${r.theme}.png`);
} finally {
  await close();
}
