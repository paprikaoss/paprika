#!/usr/bin/env node
/**
 * Design boards for PAP-A-104 (3D Transforms & Perspective for Spatial UI).
 * Draws Light & Dark frames over local Paprika MCP, lints them, and saves screenshots to:
 *   docs/en-US/assets/boards/pap-a-104/3d-transforms-{claro,escuro}.png
 */
import { boardArgs, connectBoard, redrawBoardPage, saveBoardShots, textOf } from "./board-mcp.mjs";

const { url, workspace } = boardArgs("node docs/en-US/design/draw-3d-transforms.mjs --url http://127.0.0.1:4777/mcp --workspace <id>");
const { call, close } = await connectBoard("pap-a-104-boards", url, workspace);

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
        accentSoft: "#3a2220",
        select: "#2563eb",
        selectText: "#80b3ff",
        selectSoft: "#1d2c4a",
        stage: "#0d0e13",
        glass: "#1f2433",
      }
    : {
        bg: "#f4f2ee",
        panel: "#ffffff",
        surface: "#f7f5f1",
        border: "#7a756c",
        fg: "#171923",
        muted: "#4d5260",
        accent: "#a62b17",
        accentSoft: "#fdebe8",
        select: "#1d4ed8",
        selectText: "#1d4ed8",
        selectSoft: "#e0ebff",
        stage: "#ece8e0",
        glass: "#ffffff",
      };
}

function fieldBox(id, label, value, c) {
  return {
    type: "frame",
    id,
    width: "fill",
    height: "hug",
    layout: { mode: "column", gap: 4 },
    children: [
      { type: "text", id: `${id}-l`, text: label, fontSize: 12, fontWeight: 500, color: c.muted },
      {
        type: "frame",
        id: `${id}-v`,
        width: "fill",
        height: 30,
        radius: 6,
        fill: c.surface,
        stroke: { color: c.border, width: 1 },
        layout: { mode: "row", align: "center", padding: [0, 8] },
        children: [{ type: "text", id: `${id}-t`, text: value, fontSize: 12, fontWeight: 500, color: c.fg }],
      },
    ],
  };
}

function switchRow(id, label, on, c) {
  return {
    type: "frame",
    id,
    width: "fill",
    height: "hug",
    layout: { mode: "row", align: "center", justify: "between" },
    children: [
      { type: "text", id: `${id}-l`, text: label, fontSize: 12, fontWeight: 500, color: c.fg },
      {
        type: "frame",
        id: `${id}-track`,
        width: 34,
        height: 20,
        radius: 10,
        fill: on ? c.accent : c.surface,
        stroke: { color: on ? c.accent : c.border, width: 1 },
        layout: { mode: "row", align: "center", justify: on ? "end" : "start", padding: 2 },
        children: [{ type: "ellipse", id: `${id}-knob`, width: 14, height: 14, fill: "#ffffff" }],
      },
    ],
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
    width: 1160,
    height: 620,
    radius: 16,
    fill: c.bg,
    stroke: { color: c.border, width: 1 },
    layout: { mode: "column", gap: 20, padding: 28 },
    children: [
      {
        type: "frame",
        id: `${prefix}-hdr`,
        width: "fill",
        height: "hug",
        layout: { mode: "row", align: "center", justify: "between" },
        children: [
          {
            type: "frame",
            id: `${prefix}-hdr-left`,
            width: "hug",
            height: "hug",
            layout: { mode: "column", gap: 4 },
            children: [
              { type: "text", id: `${prefix}-title`, text: title, fontSize: 20, fontWeight: 700, color: c.fg },
              {
                type: "text",
                id: `${prefix}-sub`,
                text: "PAP-A-104 · ADR 0029 · rotateX / rotateY / translateZ, frame perspective, preserve-3d & projected bounds",
                fontSize: 12,
                color: c.muted,
              },
            ],
          },
          {
            type: "frame",
            id: `${prefix}-badge`,
            width: "hug",
            height: 26,
            radius: 13,
            fill: c.accentSoft,
            layout: { mode: "row", align: "center", padding: [0, 12] },
            children: [{ type: "text", id: `${prefix}-badge-t`, text: dark ? "Dark" : "Light", fontSize: 12, fontWeight: 600, color: c.accent }],
          },
        ],
      },
      {
        type: "frame",
        id: `${prefix}-body`,
        width: "fill",
        height: "fill",
        layout: { mode: "row", gap: 24 },
        children: [
          // Left: Spatial UI canvas preview with projected selection box & handles
          {
            type: "frame",
            id: `${prefix}-stage`,
            width: "fill",
            height: "fill",
            radius: 12,
            fill: c.stage,
            stroke: { color: c.border, width: 1 },
            clip: true,
            children: [
              {
                type: "text",
                id: `${prefix}-stage-lbl`,
                x: 20,
                y: 16,
                text: "Spatial Stage  ·  perspective: 900px  ·  transformStyle: preserve-3d",
                fontSize: 12,
                fontWeight: 600,
                color: c.muted,
              },
              // Back layer (translateZ: -40px)
              {
                type: "frame",
                id: `${prefix}-back-card`,
                x: 96,
                y: 108,
                width: 300,
                height: 210,
                radius: 16,
                opacity: 0.85,
                fill: c.surface,
                stroke: { color: c.border, width: 1 },
                layout: { mode: "column", gap: 8, padding: 20 },
                children: [
                  { type: "text", id: `${prefix}-back-t1`, text: "Ambient Layer", fontSize: 13, fontWeight: 600, color: c.muted },
                  { type: "text", id: `${prefix}-back-t2`, text: "translateZ: -40px · rotateY: 16°", fontSize: 12, color: c.muted },
                ],
              },
              // Projected selection outline around hero spatial card
              {
                type: "frame",
                id: `${prefix}-proj-box`,
                x: 206,
                y: 134,
                width: 356,
                height: 248,
                radius: 4,
                stroke: { color: c.select, width: 1.5, style: "dashed" },
                children: [
                  { type: "rect", id: `${prefix}-h-nw`, x: 0, y: 0, width: 8, height: 8, radius: 2, fill: "#ffffff", stroke: { color: c.select, width: 1.5 } },
                  { type: "rect", id: `${prefix}-h-ne`, x: 348, y: 0, width: 8, height: 8, radius: 2, fill: "#ffffff", stroke: { color: c.select, width: 1.5 } },
                  { type: "rect", id: `${prefix}-h-sw`, x: 0, y: 240, width: 8, height: 8, radius: 2, fill: "#ffffff", stroke: { color: c.select, width: 1.5 } },
                  { type: "rect", id: `${prefix}-h-se`, x: 348, y: 240, width: 8, height: 8, radius: 2, fill: "#ffffff", stroke: { color: c.select, width: 1.5 } },
                ],
              },
              // Front tilted card (projected polygon + content)
              {
                type: "frame",
                id: `${prefix}-hero-card`,
                x: 222,
                y: 150,
                width: 324,
                height: 216,
                radius: 16,
                fill: c.glass,
                stroke: { color: c.select, width: 1.5 },
                shadow: { x: 0, y: 18, blur: 36, spread: 0, color: "rgba(0,0,0,0.22)" },
                layout: { mode: "column", justify: "between", padding: 22 },
                children: [
                  {
                    type: "frame",
                    id: `${prefix}-hero-top`,
                    width: "fill",
                    height: "hug",
                    layout: { mode: "row", align: "center", justify: "between" },
                    children: [
                      { type: "text", id: `${prefix}-hero-kicker`, text: "SPATIAL CARD", fontSize: 12, fontWeight: 700, color: c.accent },
                      { type: "text", id: `${prefix}-hero-z`, text: "Z +32px", fontSize: 12, fontWeight: 600, color: c.selectText },
                    ],
                  },
                  {
                    type: "frame",
                    id: `${prefix}-hero-mid`,
                    width: "fill",
                    height: "hug",
                    layout: { mode: "column", gap: 6 },
                    children: [
                      { type: "text", id: `${prefix}-hero-h`, text: "Perspective Projection", fontSize: 20, fontWeight: 700, color: c.fg },
                      {
                        type: "text",
                        id: `${prefix}-hero-p`,
                        width: "fill",
                        text: "rotateX: 12° · rotateY: -18° · Handles and hit testing follow the projected box.",
                        fontSize: 12,
                        color: c.muted,
                      },
                    ],
                  },
                  {
                    type: "frame",
                    id: `${prefix}-hero-bar`,
                    width: "fill",
                    height: 8,
                    radius: 4,
                    fill: c.selectSoft,
                    children: [{ type: "rect", id: `${prefix}-hero-prog`, x: 0, y: 0, width: 190, height: 8, radius: 4, fill: c.select }],
                  },
                ],
              },
              {
                type: "frame",
                id: `${prefix}-size-pill`,
                x: 334,
                y: 392,
                width: 100,
                height: 24,
                radius: 6,
                fill: c.select,
                layout: { mode: "row", align: "center", justify: "center" },
                children: [{ type: "text", id: `${prefix}-size-t`, text: "356 × 248", fontSize: 12, fontWeight: 600, color: "#ffffff" }],
              },
              {
                type: "text",
                id: `${prefix}-stage-foot`,
                x: 20,
                y: 444,
                text: "WASM fallback: transform-3d → browser DOM · SVG: 2D affine matrix + warning · get_bounds: 3D projected corners",
                fontSize: 12,
                color: c.muted,
              },
            ],
          },
          // Right: Inspector Position & 3D panel
          {
            type: "frame",
            id: `${prefix}-insp`,
            width: 310,
            height: "fill",
            radius: 12,
            fill: c.panel,
            stroke: { color: c.border, width: 1 },
            layout: { mode: "column", gap: 14, padding: 18 },
            children: [
              { type: "text", id: `${prefix}-insp-t`, text: "Position & 3D", fontSize: 13, fontWeight: 700, color: c.fg },
              {
                type: "frame",
                id: `${prefix}-row-xy`,
                width: "fill",
                height: "hug",
                layout: { mode: "row", gap: 8 },
                children: [
                  fieldBox(`${prefix}-fx`, "X", "222 px", c),
                  fieldBox(`${prefix}-fy`, "Y", "150 px", c),
                ],
              },
              {
                type: "frame",
                id: `${prefix}-row-ro`,
                width: "fill",
                height: "hug",
                layout: { mode: "row", gap: 8 },
                children: [
                  fieldBox(`${prefix}-fr`, "Rotation", "0°", c),
                  fieldBox(`${prefix}-fo`, "Opacity", "100%", c),
                ],
              },
              { type: "rect", id: `${prefix}-div1`, width: "fill", height: 1, fill: c.border },
              { type: "text", id: `${prefix}-3d-t`, text: "3D transform", fontSize: 12, fontWeight: 700, color: c.fg },
              {
                type: "frame",
                id: `${prefix}-row-3d1`,
                width: "fill",
                height: "hug",
                layout: { mode: "row", gap: 8 },
                children: [
                  fieldBox(`${prefix}-rx`, "Rotate X", "12°", c),
                  fieldBox(`${prefix}-ry`, "Rotate Y", "-18°", c),
                ],
              },
              {
                type: "frame",
                id: `${prefix}-row-3d2`,
                width: "fill",
                height: "hug",
                layout: { mode: "row", gap: 8 },
                children: [
                  fieldBox(`${prefix}-tz`, "Depth Z", "32 px", c),
                  fieldBox(`${prefix}-persp`, "Perspective", "900 px", c),
                ],
              },
              switchRow(`${prefix}-p3d`, "Preserve 3D children", true, c),
              switchRow(`${prefix}-bf`, "Hide backface", true, c),
            ],
          },
        ],
      },
    ],
  };
}

try {
  const { pageId, roots } = await redrawBoardPage(call, "PAP-A-104 · 3D Transforms", [
    { tree: boardFrame("lt", "3D Transforms & Perspective (Light)", false, 0), label: "board light", theme: "claro" },
    { tree: boardFrame("dk", "3D Transforms & Perspective (Dark)", true, 0), label: "board dark", theme: "escuro" },
  ]);

  const lint = await call("lint_design", { rootId: pageId });
  console.log("lint_design:", textOf(lint));

  await saveBoardShots(call, "pap-a-104", roots, (r) => `3d-transforms-${r.theme}.png`);
} finally {
  await close();
}
