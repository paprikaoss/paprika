#!/usr/bin/env node
/**
 * Design boards for PAP-A-116 Part B (Layer Groups, Slices/Hitboxes, Tilesets/Tilemaps & .ase Export).
 * Draws Light & Dark frames over local Paprika MCP, lints them, and saves screenshots to:
 *   docs/en-US/assets/boards/pap-a-116-b/pixel-art-b-{claro,escuro}.png
 */
import { boardArgs, connectBoard, redrawBoardPage, saveBoardShots, textOf } from "./board-mcp.mjs";

const { url, workspace } = boardArgs("node docs/en-US/design/draw-pixel-art-game-dev.mjs --url http://127.0.0.1:4777/mcp --workspace <id>");
const { call, close } = await connectBoard("pap-a-116-b-boards", url, workspace);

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
        select: "#60a5fa",
        selectText: "#93c5fd",
        selectSoft: "#1d2c4a",
        hit: "#f87171",
        hitSoft: "#3a1e24",
        ok: "#34d399",
        okSoft: "#16332a",
        stage: "#0d0e13",
        checkerA: "#1b1e28",
        checkerB: "#252936",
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
        select: "#1d4ed8",
        selectText: "#1d4ed8",
        selectSoft: "#e0ebff",
        hit: "#b91c1c",
        hitSoft: "#fee2e2",
        ok: "#047857",
        okSoft: "#d1fae5",
        stage: "#ece8e0",
        checkerA: "#e4e0d8",
        checkerB: "#f5f2eb",
      };
}

function pill(id, label, tone, c) {
  const fill = tone === "select" ? c.selectSoft : tone === "hit" ? c.hitSoft : tone === "ok" ? c.okSoft : c.surface;
  const stroke = tone === "select" ? c.select : tone === "hit" ? c.hit : tone === "ok" ? c.ok : c.border;
  const color = tone === "select" ? c.selectText : tone === "hit" ? c.hit : tone === "ok" ? c.ok : c.fg;
  return {
    type: "frame",
    id,
    width: "hug",
    height: 26,
    radius: 6,
    fill,
    stroke: { color, width: 1 },
    layout: { mode: "row", align: "center", padding: [0, 9] },
    children: [{ type: "text", id: `${id}-t`, text: label, fontSize: 12, fontWeight: 600, color }],
  };
}

function stagePreview(prefix, c, dark) {
  const children = [];
  const px = 22;
  const occupied = new Set();
  const body = [
    [3, 1, 4, 2, "#3730a3"],
    [2, 3, 6, 3, "#4f46e5"],
    [3, 6, 4, 1, "#1e1b4b"],
    [7, 2, 2, 3, dark ? "#1e1b4b" : "#e0e7ff"],
  ];
  for (const [bx, by, bw, bh] of body) {
    for (let r = by; r < by + bh; r++) {
      for (let col = bx; col < bx + bw; col++) occupied.add(`${r},${col}`);
    }
  }
  for (let r = 0; r < 8; r++) {
    for (let col = 0; col < 10; col++) {
      if (occupied.has(`${r},${col}`)) continue;
      children.push({
        type: "rect",
        id: `${prefix}-bg-${r}-${col}`,
        x: 20 + col * px,
        y: 16 + r * px,
        width: px,
        height: px,
        fill: (r + col) % 2 === 0 ? c.checkerA : c.checkerB,
      });
    }
  }
  // Character silhouette blocks
  body.forEach(([x, y, w, h, fill], i) => {
    children.push({
      type: "rect",
      id: `${prefix}-sp-${i}`,
      x: 20 + x * px,
      y: 16 + y * px,
      width: w * px,
      height: h * px,
      fill,
    });
  });
  // Hurtbox slice
  children.push({
    type: "rect",
    id: `${prefix}-sl-hurt`,
    x: 20 + 2 * px,
    y: 16 + 1 * px,
    width: 5 * px,
    height: 6 * px,
    stroke: { color: c.ok, width: 2 },
  });
  // Hitbox slice (sword)
  children.push({
    type: "rect",
    id: `${prefix}-sl-hit`,
    x: 20 + 7 * px,
    y: 16 + 2 * px,
    width: 2 * px,
    height: 3 * px,
    stroke: { color: c.hit, width: 2 },
  });
  // Pivot crosshair at (5, 7)
  children.push({
    type: "rect",
    id: `${prefix}-piv-h`,
    x: 20 + 5 * px - 8,
    y: 16 + 7 * px - 1,
    width: 16,
    height: 2,
    fill: c.select,
  });
  children.push({
    type: "rect",
    id: `${prefix}-piv-v`,
    x: 20 + 5 * px - 1,
    y: 16 + 7 * px - 8,
    width: 2,
    height: 16,
    fill: c.select,
  });
  return {
    type: "frame",
    id: `${prefix}-stage-box`,
    width: 260,
    height: 208,
    radius: 10,
    fill: c.stage,
    stroke: { color: c.border, width: 1 },
    children,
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
                text: "PAP-A-116 Part B · Layer Groups, Slices with Pivot & Hitbox, Tilesets/Tilemaps & Aseprite (.aseprite) Round-Trip Export",
                fontSize: 12,
                fontWeight: 500,
                color: c.muted,
              },
            ],
          },
          pill(`${prefix}-theme`, dark ? "Dark theme" : "Light theme", "select", c),
        ],
      },
      // Top row: Stage (Slices + Pivot) | Slices & Tiles Inspector | Export Dialog (.aseprite)
      {
        type: "frame",
        id: `${prefix}-row1`,
        width: "fill",
        height: "hug",
        layout: { mode: "row", gap: 16, align: "start" },
        children: [
          // Stage with slices overlay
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
              { type: "text", id: `${prefix}-st-h`, text: "STAGE · SLICES, HITBOXES & PIVOT", fontSize: 12, fontWeight: 700, color: c.muted },
              stagePreview(prefix, c, dark),
              {
                type: "frame",
                id: `${prefix}-st-legend`,
                width: "fill",
                height: "hug",
                layout: { mode: "row", gap: 6 },
                children: [
                  pill(`${prefix}-lg-hurt`, "Hurtbox", "ok", c),
                  pill(`${prefix}-lg-hit`, "Hitbox", "hit", c),
                  pill(`${prefix}-lg-piv`, "Pivot (5,7)", "select", c),
                ],
              },
            ],
          },
          // Slices & Tilesets Right Panel Tab
          {
            type: "frame",
            id: `${prefix}-meta-card`,
            width: "fill",
            height: "hug",
            radius: 10,
            fill: c.panel,
            stroke: { color: c.border, width: 1 },
            layout: { mode: "column", gap: 10, padding: 14 },
            children: [
              {
                type: "frame",
                id: `${prefix}-tabs`,
                width: "fill",
                height: "hug",
                layout: { mode: "row", gap: 6 },
                children: [
                  pill(`${prefix}-tab-pal`, "Palette", "neutral", c),
                  pill(`${prefix}-tab-rig`, "Rig", "neutral", c),
                  pill(`${prefix}-tab-meta`, "Slices & Tiles", "select", c),
                ],
              },
              {
                type: "frame",
                id: `${prefix}-sl-box`,
                width: "fill",
                height: "hug",
                radius: 8,
                fill: c.surface,
                stroke: { color: c.border, width: 1 },
                layout: { mode: "column", gap: 8, padding: 10 },
                children: [
                  {
                    type: "frame",
                    id: `${prefix}-sl-top`,
                    width: "fill",
                    height: "hug",
                    layout: { mode: "row", align: "center", justify: "between" },
                    children: [
                      { type: "text", id: `${prefix}-sl-h`, text: "SLICES & HITBOXES (2)", fontSize: 12, fontWeight: 700, color: c.fg },
                      pill(`${prefix}-sl-add`, "+ Slice", "select", c),
                    ],
                  },
                  {
                    type: "frame",
                    id: `${prefix}-sl-1`,
                    width: "fill",
                    height: 30,
                    radius: 6,
                    fill: c.panel,
                    stroke: { color: c.border, width: 1 },
                    layout: { mode: "row", align: "center", justify: "between", padding: [0, 8] },
                    children: [
                      { type: "text", id: `${prefix}-sl-1t`, text: "sword_hit · 7,2 2×3", fontSize: 12, fontWeight: 600, color: c.fg },
                      pill(`${prefix}-sl-1b`, "Hitbox", "hit", c),
                    ],
                  },
                  {
                    type: "frame",
                    id: `${prefix}-sl-2`,
                    width: "fill",
                    height: 30,
                    radius: 6,
                    fill: c.panel,
                    stroke: { color: c.border, width: 1 },
                    layout: { mode: "row", align: "center", justify: "between", padding: [0, 8] },
                    children: [
                      { type: "text", id: `${prefix}-sl-2t`, text: "body · 2,1 5×6 · pivot 5,7", fontSize: 12, fontWeight: 600, color: c.fg },
                      pill(`${prefix}-sl-2b`, "Hurtbox", "ok", c),
                    ],
                  },
                ],
              },
              {
                type: "frame",
                id: `${prefix}-ts-box`,
                width: "fill",
                height: "hug",
                radius: 8,
                fill: c.surface,
                stroke: { color: c.border, width: 1 },
                layout: { mode: "column", gap: 8, padding: 10 },
                children: [
                  {
                    type: "frame",
                    id: `${prefix}-ts-top`,
                    width: "fill",
                    height: "hug",
                    layout: { mode: "row", align: "center", justify: "between" },
                    children: [
                      { type: "text", id: `${prefix}-ts-h`, text: "TILESET · 8×8 (4 unique tiles)", fontSize: 12, fontWeight: 700, color: c.fg },
                      pill(`${prefix}-ts-ext`, "Extract tiles", "select", c),
                    ],
                  },
                  {
                    type: "frame",
                    id: `${prefix}-ts-row`,
                    width: "fill",
                    height: "hug",
                    layout: { mode: "row", gap: 8 },
                    children: ["#1e1b4b", "#3730a3", "#4f46e5", "#818cf8"].map((hex, i) => ({
                      type: "rect",
                      id: `${prefix}-tile-${i}`,
                      width: 32,
                      height: 32,
                      radius: 4,
                      fill: hex,
                      stroke: { color: i === 1 ? c.select : c.border, width: i === 1 ? 2 : 1 },
                    })),
                  },
                ],
              },
            ],
          },
          // Export Dialog Card (.aseprite round-trip)
          {
            type: "frame",
            id: `${prefix}-exp-card`,
            width: 310,
            height: "hug",
            radius: 10,
            fill: c.panel,
            stroke: { color: c.border, width: 1 },
            layout: { mode: "column", gap: 10, padding: 14 },
            children: [
              { type: "text", id: `${prefix}-exp-h`, text: "EXPORT SPRITE · ROUND-TRIP", fontSize: 12, fontWeight: 700, color: c.muted },
              ...[
                { id: "sheet", name: "Sprite sheet (PNG + JSON)", active: false },
                { id: "ase", name: "Aseprite (.aseprite)", active: true },
                { id: "gif", name: "Animated GIF (.gif)", active: false },
                { id: "webp", name: "Animated WebP (.webp)", active: false },
              ].map((opt) => ({
                type: "frame",
                id: `${prefix}-exp-${opt.id}`,
                width: "fill",
                height: 30,
                radius: 6,
                fill: opt.active ? c.selectSoft : c.surface,
                stroke: { color: opt.active ? c.select : c.border, width: 1 },
                layout: { mode: "row", align: "center", padding: [0, 10] },
                children: [
                  {
                    type: "text",
                    id: `${prefix}-exp-${opt.id}-t`,
                    text: opt.name,
                    fontSize: 12,
                    fontWeight: opt.active ? 700 : 500,
                    color: opt.active ? c.selectText : c.fg,
                  },
                ],
              })),
              {
                type: "text",
                id: `${prefix}-exp-note`,
                text: "Preserves layers, groups, blend modes, linked cels, tags, palette names & slices.",
                fontSize: 12,
                fontWeight: 500,
                color: c.muted,
                width: 280,
              },
              {
                type: "frame",
                id: `${prefix}-exp-btn`,
                width: "fill",
                height: 32,
                radius: 6,
                fill: c.accent,
                layout: { mode: "row", align: "center", justify: "center" },
                children: [{ type: "text", id: `${prefix}-exp-bt`, text: "Export knight.aseprite", fontSize: 12, fontWeight: 600, color: c.accentInk }],
              },
            ],
          },
        ],
      },
      // Bottom: Timeline with Layer Groups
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
          {
            type: "frame",
            id: `${prefix}-tl-top`,
            width: "fill",
            height: "hug",
            layout: { mode: "row", align: "center", justify: "between" },
            children: [
              { type: "text", id: `${prefix}-tl-h`, text: "TIMELINE · LAYER GROUPS & TILEMAP LAYERS", fontSize: 12, fontWeight: 700, color: c.muted },
              pill(`${prefix}-tl-addg`, "+ New group", "select", c),
            ],
          },
          // Group header row
          {
            type: "frame",
            id: `${prefix}-grp-1`,
            width: "fill",
            height: 32,
            radius: 6,
            fill: c.surface,
            stroke: { color: c.border, width: 1 },
            layout: { mode: "row", align: "center", justify: "between", padding: [0, 10] },
            children: [
              { type: "text", id: `${prefix}-grp-1t`, text: "Group: Character (2 layers · Visible)", fontSize: 12, fontWeight: 700, color: c.fg },
              pill(`${prefix}-grp-1b`, "Group", "neutral", c),
            ],
          },
          // Child layers indented
          ...[
            { id: "fx", name: "Sword FX", badge: "Screen", tone: "select", child: true },
            { id: "body", name: "Knight Body", badge: "Normal", tone: "neutral", child: true },
            { id: "ground", name: "Ground Tiles", badge: "Tilemap 8×8", tone: "ok", child: false },
          ].map((row) => ({
            type: "frame",
            id: `${prefix}-row-${row.id}`,
            width: "fill",
            height: 32,
            radius: 6,
            fill: row.id === "fx" ? c.selectSoft : c.panel,
            stroke: { color: row.id === "fx" ? c.select : c.border, width: 1 },
            layout: { mode: "row", align: "center", justify: "between", padding: row.child ? [0, 10, 0, 26] : [0, 10] },
            children: [
              { type: "text", id: `${prefix}-row-${row.id}-n`, text: row.name, fontSize: 12, fontWeight: 600, color: row.id === "fx" ? c.selectText : c.fg },
              pill(`${prefix}-row-${row.id}-b`, row.badge, row.tone, c),
            ],
          })),
        ],
      },
    ],
  };
}

try {
  const { pageId, roots } = await redrawBoardPage(call, "PAP-A-116B · Pixel Art Game Dev", [
    { tree: boardFrame("lt", "Pixel Art Game Dev & .ase Round-Trip (Light)", false, 0), label: "board light", theme: "claro" },
    { tree: boardFrame("dk", "Pixel Art Game Dev & .ase Round-Trip (Dark)", true, 0), label: "board dark", theme: "escuro" },
  ]);
  const lint = await call("lint_design", { rootId: pageId });
  console.log("lint_design:", textOf(lint));
  await saveBoardShots(call, "pap-a-116-b", roots, (r) => `pixel-art-b-${r.theme}.png`);
} finally {
  await close();
}
