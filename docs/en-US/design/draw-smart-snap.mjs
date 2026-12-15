#!/usr/bin/env node
// Pranchas "PAP-A-219 — Snap inteligente e guias de alinhamento/espaçamento":
// (1) Alinhamento de bordas e centros ao arrastar (guias 1px em --color-red com marcadores ×);
// (2) Espaçamento igual entre elementos (faixa sutil + linha com ticks + pílula MeasureLabel em px);
// (3) Redimensionamento com snap pelas alças de canto (alinhamento de borda direita/base + tamanho);
// (4) Preferência persistente no ZoomBar (botão Magnet ligado/desligado) e bypass temporário com Ctrl/Cmd.
//
// Uso:
//   node docs/en-US/design/draw-smart-snap.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const TICKET = "PAP-A-219";
const PAGE = "Snap inteligente e guias (PAP-A-219)";
const args = boardArgs("draw-smart-snap.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

const PALETTE = {
  dark: {
    canvas: "#0F1220",
    frame: "#1A1F31",
    block: "#242B42",
    blockBorder: "#323C5C",
    select: "#4CC7D8",
    selectSoft: "#274456",
    selectSoftInk: "#4CC7D8",
    onSelect: "#141827",
    red: "#EE4A35",
    redTint: "#EE4A35",
    pill: "#CC3A27",
    onPill: "#FFFFFF",
    keyBg: "#272D45",
    keyBorder: "#3A4366",
  },
  light: {
    canvas: "#F1E8D5",
    frame: "#FFFFFF",
    block: "#F6EEDF",
    blockBorder: "#DFD3BB",
    select: "#1FA3B5",
    selectSoft: "#E0F2F5",
    selectSoftInk: "#167683",
    onSelect: "#2A1A14",
    red: "#E23B2E",
    redTint: "#E23B2E",
    pill: "#C4321F",
    onPill: "#FFFFFF",
    keyBg: "#F6EEDF",
    keyBorder: "#D9CCB3",
  },
};

const txt = (text, size, color, opts = {}) =>
  T(opts.name ?? text.slice(0, 28), text, {
    fontSize: size,
    color,
    fontWeight: opts.weight ?? 400,
    lineHeight: opts.lh ?? 1.35,
    ...(opts.w !== undefined ? { width: opts.w } : {}),
    ...(opts.grow !== undefined ? { layoutGrow: opts.grow } : {}),
    ...(opts.align !== undefined ? { textAlign: opts.align } : {}),
  });

const abs = (name, x, y, w, h, o = {}) => ({
  type: "frame",
  name,
  x,
  y,
  width: w,
  height: h,
  layout: { mode: "none" },
  ...o,
});

const absTxt = (name, text, x, y, o = {}) => ({
  type: "text",
  name,
  text,
  x,
  y,
  fontFamily: "Inter",
  fontSize: 12,
  ...o,
});

// Guia de alinhamento 1px em --color-red
const vGuide = (p, name, x, y1, y2) =>
  abs(name, x, y1, 1, Math.max(1, y2 - y1), { fill: p.red });

const hGuide = (p, name, x1, x2, y) =>
  abs(name, x1, y, Math.max(1, x2 - x1), 1, { fill: p.red });

// Marcador × (5×5) nos pontos de ancoragem da guia
const snapCross = (p, name, cx, cy) => ({
  type: "path",
  name,
  x: cx - 3,
  y: cy - 3,
  width: 7,
  height: 7,
  viewBox: [0, 0, 10, 10],
  d: "M1.5 1.5 L8.5 8.5 M8.5 1.5 L1.5 8.5",
  stroke: { color: p.red, width: 1.5 },
});

// Pílula de distância em pixels (MeasureLabel)
const gapPill = (p, name, label, cx, cy) => {
  const w = Math.max(24, 12 + label.length * 7);
  return abs(name, cx - w / 2, cy - 10, w, 20, {
    fill: p.pill,
    radius: 999,
    children: [
      absTxt(`${name} val`, label, 0, 3, {
        width: w,
        textAlign: "center",
        fontSize: 11,
        fontWeight: 600,
        color: p.onPill,
      }),
    ],
  });
};

// Vão horizontal com faixa sutil, linha vermelha, ticks nas pontas e pílula
function hGapOverlay(p, name, x1, x2, bandY, bandH, value) {
  const w = Math.max(1, x2 - x1);
  const midY = Math.round(bandY + bandH / 2);
  const midX = Math.round(x1 + w / 2);
  return [
    abs(`${name} band`, x1, bandY, w, bandH, { fill: p.redTint, opacity: 0.1 }),
    abs(`${name} line`, x1, midY, w, 1, { fill: p.red }),
    abs(`${name} tick-l`, x1, midY - 4, 1, 9, { fill: p.red }),
    abs(`${name} tick-r`, x2 - 1, midY - 4, 1, 9, { fill: p.red }),
    gapPill(p, `${name} pill`, String(value), midX, midY),
  ];
}

// Vão vertical com faixa sutil, linha vermelha, ticks nas pontas e pílula
function vGapOverlay(p, name, y1, y2, bandX, bandW, value) {
  const h = Math.max(1, y2 - y1);
  const midX = Math.round(bandX + bandW / 2);
  const midY = Math.round(y1 + h / 2);
  return [
    abs(`${name} band`, bandX, y1, bandW, h, { fill: p.redTint, opacity: 0.1 }),
    abs(`${name} line`, midX, y1, 1, h, { fill: p.red }),
    abs(`${name} tick-t`, midX - 4, y1, 9, 1, { fill: p.red }),
    abs(`${name} tick-b`, midX - 4, y2 - 1, 9, 1, { fill: p.red }),
    gapPill(p, `${name} pill`, String(value), midX, midY),
  ];
}

// Contorno de seleção + 4 alças de canto + selo de tamanho opcional
function selectionOverlay(p, name, x, y, w, h, sizeText = null, activeCorner = null) {
  const kids = [
    abs(`${name} ring`, x, y, w, h, { stroke: { color: p.select, width: 1.5, position: "outside" } }),
  ];
  const corners = [
    ["nw", x, y],
    ["ne", x + w, y],
    ["sw", x, y + h],
    ["se", x + w, y + h],
  ];
  for (const [key, hx, hy] of corners) {
    const hot = activeCorner === key;
    const sz = hot ? 9 : 7;
    kids.push(
      abs(`${name} h-${key}`, hx - Math.floor(sz / 2), hy - Math.floor(sz / 2), sz, sz, {
        fill: hot ? p.select : "#FFFFFF",
        stroke: { color: p.select, width: 1.5 },
        radius: 1,
      }),
    );
  }
  if (sizeText) {
    const bw = 16 + sizeText.length * 6.8;
    kids.push(
      abs(`${name} size`, Math.round(x + w / 2 - bw / 2), y + h + 8, bw, 20, {
        fill: p.select,
        radius: 999,
        children: [
          absTxt(`${name} size-txt`, sizeText, 0, 3, {
            width: bw,
            textAlign: "center",
            fontSize: 11,
            fontWeight: 600,
            color: p.onSelect,
          }),
        ],
      }),
    );
  }
  return kids;
}

const mockCard = (t, p, name, x, y, w, h, title, sub) =>
  abs(name, x, y, w, h, {
    fill: p.block,
    stroke: { color: p.blockBorder, width: 1 },
    radius: 10,
    children: [
      absTxt(`${name} title`, title, 14, 12, { fontSize: 12, fontWeight: 600, color: t.ink, width: w - 28 }),
      ...(sub ? [absTxt(`${name} sub`, sub, 14, 30, { fontSize: 11, color: t.muted, width: w - 28 })] : []),
    ],
  });

const iconMagnet = (color, name, size = 16) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d: "M6 15 V6 A6 6 0 0 1 18 6 V15 M6 11 H10 M14 11 H18 M6 15 H10 V19 H6 Z M14 15 H18 V19 H14 Z",
  stroke: { color, width: 1.8 },
});

const iconMinus = (color, name) => ({
  type: "path",
  name,
  width: 14,
  height: 14,
  viewBox: [0, 0, 24, 24],
  d: "M5 12 H19",
  stroke: { color, width: 2 },
});

const iconPlus = (color, name) => ({
  type: "path",
  name,
  width: 14,
  height: 14,
  viewBox: [0, 0, 24, 24],
  d: "M12 5 V19 M5 12 H19",
  stroke: { color, width: 2 },
});

const iconFit = (color, name) => ({
  type: "path",
  name,
  width: 14,
  height: 14,
  viewBox: [0, 0, 24, 24],
  d: "M4 8 V5 A1 1 0 0 1 5 4 H8 M16 4 H19 A1 1 0 0 1 20 5 V8 M20 16 V19 A1 1 0 0 1 19 20 H16 M8 20 H5 A1 1 0 0 1 4 19 V16",
  stroke: { color, width: 1.8 },
});

const iconMonitor = (color, name) => ({
  type: "path",
  name,
  width: 14,
  height: 14,
  viewBox: [0, 0, 24, 24],
  d: "M3 5 H21 V16 H3 Z M8 20 H16 M12 16 V20",
  stroke: { color, width: 1.8 },
});

const iconChevDown = (color, name) => ({
  type: "path",
  name,
  width: 12,
  height: 12,
  viewBox: [0, 0, 24, 24],
  d: "M6 9 L12 15 L18 9",
  stroke: { color, width: 2 },
});

function kbdChip(t, p, label) {
  return row(`Kbd ${label}`, { pad: [2, 7], radius: 5, fill: p.keyBg, stroke: { color: p.keyBorder, width: 1 } }, [
    txt(label, 11, t.ink, { weight: 600 }),
  ]);
}

// Cenário 1: Alinhamento de borda esquerda + centro horizontal ao arrastar
function sceneAlignDrag(t, p) {
  const W = 640;
  const H = 290;
  // Frame da tela dentro do canvas
  const fx = 24, fy = 22, fw = 592, fh = 246;
  // Card de topo (referência de borda esquerda x=64)
  const topCard = { x: 64, y: 48, w: 300, h: 64 };
  // Card à esquerda na linha de baixo (referência de centro vertical y=194)
  const leftCard = { x: 400, y: 144, w: 184, h: 100 };
  // Card sendo arrastado: encaixou em x=64 (borda esquerda de topCard) e cy=194 (centro Y de leftCard -> y=156, h=76)
  const drag = { x: 64, y: 156, w: 236, h: 76 };

  return abs("Cena 1 · Canvas", 0, 0, W, H, {
    fill: p.canvas,
    radius: 10,
    stroke: { color: t.line, width: 1 },
    clip: true,
    children: [
      absTxt("Cena 1 · Frame label", "Dashboard", fx, fy - 16, { fontSize: 11, fontWeight: 500, color: t.muted }),
      abs("Cena 1 · Frame", fx, fy, fw, fh, { fill: p.frame, radius: 8, stroke: { color: t.line, width: 1 } }),
      mockCard(t, p, "Header Card", topCard.x, topCard.y, topCard.w, topCard.h, "Resumo do dia", "x: 64 · borda esquerda de referência"),
      mockCard(t, p, "Side Card", leftCard.x, leftCard.y, leftCard.w, leftCard.h, "Métricas", "cy: 194 · centro vertical"),
      mockCard(t, p, "Dragged Card", drag.x, drag.y, drag.w, drag.h, "Atividades recentes", "encaixado em x=64 e cy=194"),
      // Guia vertical alinhando borda esquerda do topCard com drag
      vGuide(p, "Guia borda esquerda", 64, topCard.y - 8, drag.y + drag.h + 8),
      snapCross(p, "Cross top-card-tl", 64, topCard.y),
      snapCross(p, "Cross top-card-bl", 64, topCard.y + topCard.h),
      // Guia horizontal alinhando centro vertical do drag com leftCard
      hGuide(p, "Guia centro Y", drag.x - 8, leftCard.x + leftCard.w + 8, 194),
      snapCross(p, "Cross drag-cy", drag.x + drag.w / 2, 194),
      snapCross(p, "Cross side-cy", leftCard.x + leftCard.w / 2, 194),
      // Seleção sobre o card arrastado
      ...selectionOverlay(p, "Drag sel", drag.x, drag.y, drag.w, drag.h, "236 × 76"),
    ],
  });
}

// Cenário 2: Espaçamento igual entre 3 elementos (horizontal e vertical)
function sceneEqualSpacing(t, p) {
  const W = 640;
  const H = 290;
  const fx = 24, fy = 22, fw = 592, fh = 246;

  // Três cards horizontais com vãos idênticos de 24px
  const a = { x: 46, y: 56, w: 124, h: 120 };
  const b = { x: 194, y: 56, w: 124, h: 120 }; // arrastado: 46+124=170 -> +24 = 194; 194+124=318 -> +24 = 342
  const c = { x: 342, y: 56, w: 124, h: 120 };

  // Coluna de 3 pills/itens verticais à direita com vãos idênticos de 16px
  const v1 = { x: 494, y: 56, w: 98, h: 44 };
  const v2 = { x: 494, y: 116, w: 98, h: 44 }; // 56+44=100 -> +16 = 116
  const v3 = { x: 494, y: 176, w: 98, h: 44 }; // 116+44=160 -> +16 = 176

  return abs("Cena 2 · Canvas", 0, 0, W, H, {
    fill: p.canvas,
    radius: 10,
    stroke: { color: t.line, width: 1 },
    clip: true,
    children: [
      absTxt("Cena 2 · Frame label", "Grade de cartões", fx, fy - 16, { fontSize: 11, fontWeight: 500, color: t.muted }),
      abs("Cena 2 · Frame", fx, fy, fw, fh, { fill: p.frame, radius: 8, stroke: { color: t.line, width: 1 } }),
      mockCard(t, p, "Card A", a.x, a.y, a.w, a.h, "Plano Base", "R$ 0"),
      mockCard(t, p, "Card B", b.x, b.y, b.w, b.h, "Plano Pro", "arrastando"),
      mockCard(t, p, "Card C", c.x, c.y, c.w, c.h, "Equipe", "P2P"),
      // Faixas + linhas + pílulas de vão igual (24)
      ...hGapOverlay(p, "Gap AB", a.x + a.w, b.x, a.y, a.h, 24),
      ...hGapOverlay(p, "Gap BC", b.x + b.w, c.x, b.y, b.h, 24),
      // Guia de topo alinhado dos 3 cards
      hGuide(p, "Guia topo cards", a.x - 6, c.x + c.w + 6, a.y),
      snapCross(p, "Cross a-top", a.x, a.y),
      snapCross(p, "Cross c-top", c.x, c.y),
      ...selectionOverlay(p, "Card B sel", b.x, b.y, b.w, b.h, "124 × 120"),
      // Mini-exemplo vertical à direita (vãos 16)
      mockCard(t, p, "Item 1", v1.x, v1.y, v1.w, v1.h, "Item 1"),
      mockCard(t, p, "Item 2", v2.x, v2.y, v2.w, v2.h, "Item 2"),
      mockCard(t, p, "Item 3", v3.x, v3.y, v3.w, v3.h, "Item 3"),
      ...vGapOverlay(p, "VGap 12", v1.y + v1.h, v2.y, v1.x, v1.w, 16),
      ...vGapOverlay(p, "VGap 23", v2.y + v2.h, v3.y, v2.x, v2.w, 16),
      absTxt("Cena 2 · nota", "Vãos horizontais (24 px) e verticais (16 px) encaixam com pílula MeasureLabel.", 46, 232, {
        fontSize: 11,
        color: t.muted,
        width: 440,
      }),
    ],
  });
}

// Cenário 3: Redimensionamento com snap pelas alças de canto
function sceneResizeSnap(t, p) {
  const W = 640;
  const H = 260;
  const fx = 24, fy = 22, fw = 592, fh = 216;

  // Cabeçalho largo de referência (x=54..366, w=312)
  const head = { x: 54, y: 42, w: 312, h: 42 };
  // Coluna direita de referência (y=104..216, base em y=216)
  const side = { x: 394, y: 104, w: 190, h: 112 };
  // Bloco sendo redimensionado pelo canto SE: x=54, y=104 -> esticado até right=366 (w=312) e bottom=216 (h=112)
  const resized = { x: 54, y: 104, w: 312, h: 112 };

  return abs("Cena 3 · Canvas", 0, 0, W, H, {
    fill: p.canvas,
    radius: 10,
    stroke: { color: t.line, width: 1 },
    clip: true,
    children: [
      absTxt("Cena 3 · Frame label", "Formulário", fx, fy - 16, { fontSize: 11, fontWeight: 500, color: t.muted }),
      abs("Cena 3 · Frame", fx, fy, fw, fh, { fill: p.frame, radius: 8, stroke: { color: t.line, width: 1 } }),
      mockCard(t, p, "Form Header", head.x, head.y, head.w, head.h, "Cabeçalho · largura 312 px"),
      mockCard(t, p, "Aside Ref", side.x, side.y, side.w, side.h, "Prévia lateral", "base em y: 216"),
      mockCard(t, p, "Resized Box", resized.x, resized.y, resized.w, resized.h, "Área de conteúdo", "alça SE encaixou na direita e na base"),
      // Guia vertical direita (x=366)
      vGuide(p, "Guia borda direita", 366, head.y - 6, resized.y + resized.h + 8),
      snapCross(p, "Cross head-r", 366, head.y + head.h),
      // Guia horizontal base (y=216)
      hGuide(p, "Guia base", resized.x - 6, side.x + side.w + 6, 216),
      snapCross(p, "Cross side-b", side.x, 216),
      // Seleção com alça SE ativa
      ...selectionOverlay(p, "Resize sel", resized.x, resized.y, resized.w, resized.h, "312 × 112", "se"),
    ],
  });
}

// ZoomBar fiel ao ZoomControl + botão ToolbarToggle de Snap (Magnet)
function zoomBarMock(t, p, name, snapOn) {
  const sep = () => abs(`${name} sep`, 0, 0, 1, 18, { fill: t.line });
  const btn = (bName, icon, active = false) =>
    row(
      bName,
      {
        w: 28,
        h: 28,
        radius: 6,
        align: "center",
        fill: active ? p.selectSoft : undefined,
        pad: [0, 6],
      },
      [icon],
    );

  return row(
    name,
    {
      pad: 4,
      gap: 4,
      radius: 10,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
      shadow: { x: 0, y: 4, blur: 14, color: "rgba(0,0,0,0.16)" },
    },
    [
      btn(`${name} out`, iconMinus(t.ink, `${name} -`)),
      row(`${name} pct`, { w: 48, h: 28, pad: [0, 4], align: "center" }, [
        txt("100%", 12, t.ink, { weight: 600, align: "center", w: 40 }),
      ]),
      btn(`${name} in`, iconPlus(t.ink, `${name} +`)),
      sep(),
      btn(`${name} fit`, iconFit(t.ink, `${name} fit-i`)),
      sep(),
      btn(`${name} snap`, iconMagnet(snapOn ? p.selectSoftInk : t.muted, `${name} mag`), snapOn),
      sep(),
      row(
        `${name} renderer`,
        {
          h: 28,
          pad: [0, 10],
          gap: 6,
          radius: 6,
          stroke: { color: t.line, width: 1 },
          align: "center",
        },
        [
          iconMonitor(t.ink, `${name} mon`),
          txt("DOM", 12, t.ink, { weight: 600 }),
          iconChevDown(t.muted, `${name} chv`),
        ],
      ),
    ],
  );
}

// Cenário 4: Controle no ZoomBar + Bypass com Ctrl/Cmd
function sceneControls(t, p) {
  return col(
    "Cena 4 · Controles",
    {
      w: 640,
      h: 260,
      pad: 20,
      gap: 16,
      radius: 10,
      fill: p.canvas,
      stroke: { color: t.line, width: 1 },
    },
    [
      col("Estado ligado", { w: "fill", gap: 8 }, [
        row("Linha ligado", { w: "fill", gap: 12, align: "center" }, [
          zoomBarMock(t, p, "ZoomBar ON", true),
          col("Tooltip ON", { pad: [6, 10], radius: 8, fill: t.panel, stroke: { color: t.line, width: 1 }, gap: 2, grow: 1 }, [
            txt("Snap ligado (padrão)", 12, t.ink, { weight: 600, w: "fill" }),
            txt("Encaixa bordas, centros e vãos iguais", 11, t.muted, { w: "fill" }),
          ]),
        ]),
      ]),
      col("Estado desligado", { w: "fill", gap: 8 }, [
        row("Linha desligado", { w: "fill", gap: 12, align: "center" }, [
          zoomBarMock(t, p, "ZoomBar OFF", false),
          col("Tooltip OFF", { pad: [6, 10], radius: 8, fill: t.panel, stroke: { color: t.line, width: 1 }, gap: 2, grow: 1 }, [
            txt("Snap desligado", 12, t.ink, { weight: 600, w: "fill" }),
            txt("Preferência salva no navegador (paprika.snap)", 11, t.muted, { w: "fill" }),
          ]),
        ]),
      ]),
      row(
        "Bypass bar",
        {
          w: "fill",
          pad: [10, 12],
          gap: 10,
          radius: 8,
          fill: t.panel,
          stroke: { color: t.line, width: 1 },
          align: "center",
        },
        [
          kbdChip(t, p, "Ctrl"),
          txt("/", 11, t.muted),
          kbdChip(t, p, "Cmd"),
          txt("Segure durante o arrasto ou redimensionamento para soltar o snap temporariamente e ocultar as guias em tempo real.", 11, t.muted, { w: "fill", grow: 1 }),
        ],
      ),
    ],
  );
}

function cardWrap(t, title, subtitle, content) {
  return col(
    `Bloco · ${title}`,
    {
      w: 672,
      pad: 16,
      gap: 10,
      radius: 12,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
    },
    [
      col(`Head · ${title}`, { w: "fill", gap: 3 }, [
        txt(title, 14, t.ink, { weight: 700, w: "fill" }),
        txt(subtitle, 12, t.muted, { w: "fill" }),
      ]),
      content,
    ],
  );
}

function board(mode) {
  const t = THEMES[mode];
  const p = PALETTE[mode];
  const label = mode === "dark" ? "Escuro" : "Claro";

  return col(
    `PAP-A-219 · Snap inteligente (${label})`,
    {
      w: 1440,
      pad: 36,
      gap: 24,
      fill: t.bg,
    },
    [
      row("Cabeçalho", { w: "fill", gap: 16, align: "center" }, [
        col("Títulos", { gap: 4, grow: 1 }, [
          txt("PAP-A-219 · Snap inteligente e guias de alinhamento/espaçamento", 22, t.ink, { weight: 700 }),
          txt("Bordas, centros horizontais/verticais e vãos iguais em tempo real ao arrastar ou redimensionar, usando o mesmo vermelho semântico (--color-red) e MeasureLabel da medição.", 13, t.muted),
        ]),
        row("Tag modo", { pad: [5, 12], radius: 999, fill: p.selectSoft }, [
          txt(label, 12, p.selectSoftInk, { weight: 600 }),
        ]),
      ]),
      row("Linha superior", { w: "fill", gap: 24, align: "start" }, [
        cardWrap(
          t,
          "1 · Alinhamento de bordas e centros ao arrastar",
          "Encaixa bordas (esq/dir/topo/base) e centros contra irmãos, pai e elementos da página; marcadores × indicam as âncoras alinhadas.",
          sceneAlignDrag(t, p),
        ),
        cardWrap(
          t,
          "2 · Espaçamento igual entre elementos (vãos)",
          "Detecta distâncias iguais entre elementos adjacentes (X ou Y), pintando a faixa sutil, ticks e pílulas MeasureLabel em px do documento.",
          sceneEqualSpacing(t, p),
        ),
      ]),
      row("Linha inferior", { w: "fill", gap: 24, align: "start" }, [
        cardWrap(
          t,
          "3 · Redimensionamento com snap nas alças",
          "As bordas móveis de nós retos encaixam em bordas, centros e vãos de referência mantendo a alça oposta fixa (respeita Shift para proporção).",
          sceneResizeSnap(t, p),
        ),
        cardWrap(
          t,
          "4 · Controle persistente no ZoomBar e bypass",
          "ToolbarToggle com ícone Magnet ao lado do Fit (ligado por padrão, salvo em paprika.snap). Ctrl/Cmd solta o snap sem sair do gesto.",
          sceneControls(t, p),
        ),
      ]),
      note(
        t,
        "Nota de performance",
        "Performance (orçamento 0 commits por pointermove): candidatos de snap são coletados uma vez no início do gesto (move/resize); durante o movimento, SmartGuidesOverlay recebe as guias via overlay-bus e escreve direto em um pool fixo de refs DOM com espessura 1px / var(--view-zoom). Sem re-render React por frame.",
        "fill",
      ),
    ],
  );
}

try {
  const { roots } = await redrawBoardPage(call, PAGE, [
    { mode: "dark", suffix: "escuro", tree: board("dark"), label: "PAP-A-219 escuro" },
    { mode: "light", suffix: "claro", tree: board("light"), label: "PAP-A-219 claro" },
  ]);

  for (const r of roots) {
    const lint = await call("lint_design", { rootId: r.id });
    console.log(`lint ${r.suffix}:`, textOf(lint).slice(0, 600));
  }

  if (args.png === "sim") {
    await saveBoardShots(call, TICKET, roots, (r) => `snap-${r.suffix}.png`);
  }
} finally {
  await close();
}
