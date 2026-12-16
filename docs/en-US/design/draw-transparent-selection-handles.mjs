#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";
import "./settings-kit.mjs";

const args = boardArgs("draw-transparent-selection-handles.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("transparent-selection-handles", args.url, args.workspace);

const ROTATE = "M19 12A7 7 0 1 1 12 5M12 5l3-3M12 5l3 3";

const icon = (name, d, color, size = 10) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d,
  stroke: { color, width: 2.6 },
  strokeCap: "round",
  strokeJoin: "round",
});

/** Draws a mock selected card on a canvas surface with selection box, corner handles, and rotation knob. */
function selectorScene(c, name, { canvasBg, cardFill, cardRadius = 18, handleFill, hotCorner = false, cutCorners = false, title, caption }) {
  const sel = c.select;
  const W = 280;
  const H = 190;
  const bx = 50;
  const by = 64;
  const bw = 180;
  const bh = 96;
  const r = 4; // half of 8px handle
  const edgeColor = sel;

  const outlineChildren = cutCorners
    ? [
        // 4 clean segments stopping at handle borders (matches clip-path polygon)
        { type: "rect", name: `${name} · top`, x: bx + r, y: by, width: bw - r * 2, height: 1.5, fill: edgeColor },
        { type: "rect", name: `${name} · bot`, x: bx + r, y: by + bh - 1.5, width: bw - r * 2, height: 1.5, fill: edgeColor },
        { type: "rect", name: `${name} · left`, x: bx, y: by + r, width: 1.5, height: bh - r * 2, fill: edgeColor },
        { type: "rect", name: `${name} · right`, x: bx + bw - 1.5, y: by + r, width: 1.5, height: bh - r * 2, fill: edgeColor },
      ]
    : [
        { type: "rect", name: `${name} · ring`, x: bx, y: by, width: bw, height: bh, fill: "rgba(0,0,0,0)", stroke: { color: edgeColor, width: 1.5 } },
      ];

  const corners = [
    { key: "nw", x: bx - 4, y: by - 4, hot: hotCorner },
    { key: "ne", x: bx + bw - 4, y: by - 4, hot: false },
    { key: "sw", x: bx - 4, y: by + bh - 4, hot: false },
    { key: "se", x: bx + bw - 4, y: by + bh - 4, hot: false },
  ];

  // Rotate stem: stops at bottom of circle (-15px) when transparent, or runs to center (-22px) in old opaque style
  const stemHeight = cutCorners ? 15 : 22;
  const stemY = by - stemHeight;

  return col(name, { w: W, gap: 8 }, [
    T(`${name} · t`, title, { fontSize: 13, fontWeight: 700, color: c.ink }),
    {
      type: "frame",
      name: `${name} · palco`,
      width: W,
      height: H,
      radius: 12,
      fill: canvasBg,
      stroke: { color: c.line, width: 1 },
      clip: true,
      children: [
        // Selected element underneath (rounded card so the corner contrast against canvas is obvious)
        { type: "rect", name: `${name} · elem`, x: bx, y: by, width: bw, height: bh, radius: cardRadius, fill: cardFill, stroke: { color: c.line, width: 1 } },
        // Selection outline
        ...outlineChildren,
        // Hot edge highlight when hovering NW
        ...(hotCorner
          ? [
              { type: "rect", name: `${name} · hot-t`, x: bx + 4, y: by - 1, width: bw - 8, height: 3, fill: sel },
              { type: "rect", name: `${name} · hot-l`, x: bx - 1, y: by + 4, width: 3, height: bh - 8, fill: sel },
            ]
          : []),
        // Rotate stem
        { type: "rect", name: `${name} · haste`, x: bx + bw / 2 - 0.75, y: stemY, width: 1.5, height: stemHeight, fill: sel },
        // Rotate knob
        {
          type: "frame",
          name: `${name} · rot`,
          x: bx + bw / 2 - 7,
          y: by - 29,
          width: 14,
          height: 14,
          radius: 999,
          fill: handleFill,
          stroke: { color: sel, width: 1.5 },
          layout: { mode: "row", gap: 0, padding: 2, align: "center", justify: "center", wrap: false },
          children: [icon(`${name} · rot · ic`, ROTATE, sel, 9)],
        },
        // 4 corner handles
        ...corners.map((h) => ({
          type: "rect",
          name: `${name} · ${h.key}`,
          x: h.hot ? h.x - 1 : h.x,
          y: h.hot ? h.y - 1 : h.y,
          width: h.hot ? 10 : 8,
          height: h.hot ? 10 : 8,
          radius: 2,
          fill: h.hot ? sel : handleFill,
          stroke: { color: sel, width: 1.5 },
        })),
        // Size pill
        {
          type: "frame",
          name: `${name} · size`,
          x: bx + bw / 2 - 36,
          y: by + bh + 10,
          width: 72,
          height: 20,
          radius: 6,
          fill: sel,
          layout: { mode: "row", gap: 0, padding: [0, 6, 0, 6], align: "center", justify: "center", wrap: false },
          children: [T(`${name} · size · t`, "180 × 96", { fontSize: 11, fontWeight: 700, color: c.onSelect })],
        },
      ],
    },
    note(c, `${name} · cap`, caption, W),
  ]);
}

function zoomCorner(c, name, { canvasBg, cardFill, handleFill, cutCorners, label }) {
  const sel = c.select;
  const W = 280;
  const H = 136;
  // 4× zoom of NE corner at (150, 56)
  const cx = 150;
  const cy = 56;
  const hs = 32; // 8px × 4
  const half = hs / 2;
  const sw = 6; // 1.5px × 4

  return col(name, { w: W, gap: 6 }, [
    T(`${name} · l`, label, { fontSize: 12, fontWeight: 700, color: c.ink }),
    {
      type: "frame",
      name: `${name} · box`,
      width: W,
      height: H,
      radius: 12,
      fill: canvasBg,
      stroke: { color: c.line, width: 1 },
      clip: true,
      children: [
        // Rounded light element bottom-left
        { type: "rect", name: `${name} · elem`, x: -40, y: cy, width: cx + 40, height: 140, radius: 76, fill: cardFill, stroke: { color: c.line, width: 2 } },
        // Horizontal and vertical selection border
        { type: "rect", name: `${name} · h`, x: 0, y: cy, width: cutCorners ? cx - half : cx, height: sw, fill: sel },
        { type: "rect", name: `${name} · v`, x: cx - sw, y: cutCorners ? cy + half : cy, width: sw, height: H - cy, fill: sel },
        // Corner handle (4× zoomed)
        {
          type: "rect",
          name: `${name} · hnd`,
          x: cx - half,
          y: cy - half,
          width: hs,
          height: hs,
          radius: 8,
          fill: handleFill,
          stroke: { color: sel, width: sw },
        },
      ],
    },
  ]);
}

function themeBoard(c) {
  const isDark = c.suffix === "escuro";
  return col(`Seletor · ${c.suffix}`, { gap: 20, pad: 28, fill: c.bg, stroke: { color: c.line, width: 1 }, radius: 14 }, [
    col(`Topo · ${c.suffix}`, { gap: 4 }, [
      T(`H1 · ${c.suffix}`, `Seletor de elementos · nós transparentes (${c.suffix})`, { fontSize: 20, fontWeight: 800, color: c.ink }),
      T(`Sub · ${c.suffix}`, "Remove o preenchimento opaco (bg-panel) dos nós de canto e do botão de rotação, recortando a borda de seleção e a haste nos limites exatos do nó.", { fontSize: 13, color: c.muted }),
    ]),
    row(`Zoom · ${c.suffix}`, { gap: 20, align: "start" }, [
      zoomCorner(c, `Z1 · ${c.suffix}`, {
        canvasBg: "#FBF4E6",
        cardFill: "#FFFFFF",
        handleFill: isDark ? "#1E2336" : "#FFFFFF",
        cutCorners: false,
        label: "Antes (4×) · fundo opaco bg-panel",
      }),
      zoomCorner(c, `Z2 · ${c.suffix}`, {
        canvasBg: "#FBF4E6",
        cardFill: "#FFFFFF",
        handleFill: "rgba(0,0,0,0)",
        cutCorners: true,
        label: "Depois (4×) · transparente + recorte nos cantos",
      }),
      zoomCorner(c, `Z3 · ${c.suffix}`, {
        canvasBg: "#141827",
        cardFill: "#1E2336",
        handleFill: "rgba(0,0,0,0)",
        cutCorners: true,
        label: "Depois (4×) · sobre fundo escuro",
      }),
    ]),
    row(`Cenas · ${c.suffix}`, { gap: 20, align: "start" }, [
      selectorScene(c, `C1 · ${c.suffix}`, {
        canvasBg: "#FBF4E6",
        cardFill: "#FFFFFF",
        handleFill: isDark ? "#1E2336" : "#FFFFFF",
        cutCorners: false,
        title: "1 · Antes (frame claro)",
        caption: "No tema escuro, o bg-panel (#1E2336) cria 4 quadrados escuros pesados sobre elementos claros.",
      }),
      selectorScene(c, `C2 · ${c.suffix}`, {
        canvasBg: "#FBF4E6",
        cardFill: "#FFFFFF",
        handleFill: "rgba(0,0,0,0)",
        cutCorners: true,
        title: "2 · Depois (transparente)",
        caption: "Fundo transparente nos cantos e na rotação; borda e haste param na borda externa de cada nó.",
      }),
      selectorScene(c, `C3 · ${c.suffix}`, {
        canvasBg: isDark ? "#10131F" : "#F1E8D5",
        cardFill: isDark ? "#1E2336" : "#FFFFFF",
        handleFill: "rgba(0,0,0,0)",
        cutCorners: true,
        hotCorner: true,
        title: "3 · Depois (hover / ativo)",
        caption: "Ao passar o mouse (data-hot), o nó continua preenchendo em ciano sólido com a aresta ativa.",
      }),
    ]),
  ]);
}

const { pageId, roots } = await redrawBoardPage(
  call,
  "Seletor de elementos · nós transparentes",
  ["dark", "light"].map((key) => ({ tree: themeBoard(THEMES[key]), label: `Seletor ${THEMES[key].suffix}`, suffix: THEMES[key].suffix })),
);
console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id), issues: false })));
if (args.png === "sim") await saveBoardShots(call, "transparent-selection-handles", roots, (r) => `selection-handles-${r.suffix}.png`);
console.log(JSON.stringify({ pageId, roots }));
await close();
