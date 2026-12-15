#!/usr/bin/env node
// Pranchas "PAP-A-220 — Trava de proporção ao criar e redimensionar elementos":
// (1) Criar formas, frames e elipses segurando Shift no canvas (trava 1:1 com CreateGhost + selo 1:1 e tamanho ao vivo);
// (2) Botão persistente "Travar proporção" ao lado de W × H no inspetor (estados ligado/desligado, salvo em paprika.ratioLock);
// (3) Redimensionamento pelas alças de canto integrado à trava (sem precisar segurar Shift quando travado; Shift solta temporariamente);
// (4) Preservação da proporção natural em imagens/mídia e sinergia com o Snap inteligente (PAP-A-219).
//
// Uso:
//   node docs/en-US/design/draw-aspect-ratio-lock.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const TICKET = "PAP-A-220";
const PAGE = "Trava de proporção (PAP-A-220)";
const args = boardArgs("draw-aspect-ratio-lock.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

const PALETTE = {
  dark: {
    canvas: "#0F1220",
    frame: "#1A1F31",
    block: "#242B42",
    blockBorder: "#323C5C",
    fieldBg: "#141827",
    fieldBorder: "#686E84",
    select: "#4CC7D8",
    selectSoft: "#274456",
    selectSoftInk: "#4CC7D8",
    onSelect: "#141827",
    red: "#EE4A35",
    keyBg: "#272D45",
    keyBorder: "#3A4366",
    mediaA: "#274456",
    mediaB: "#34596E",
  },
  light: {
    canvas: "#F1E8D5",
    frame: "#FFFFFF",
    block: "#F6EEDF",
    blockBorder: "#DFD3BB",
    fieldBg: "#FBF4E6",
    fieldBorder: "#978A7B",
    select: "#1FA3B5",
    selectSoft: "#E0F2F5",
    selectSoftInk: "#167683",
    onSelect: "#2A1A14",
    red: "#E23B2E",
    keyBg: "#F6EEDF",
    keyBorder: "#D9CCB3",
    mediaA: "#D7ECEF",
    mediaB: "#B5DCE2",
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

function kbdChip(t, p, label) {
  return row(`Kbd ${label}`, { pad: [2, 7], radius: 5, fill: p.keyBg, stroke: { color: p.keyBorder, width: 1 } }, [
    txt(label, 11, t.ink, { weight: 600 }),
  ]);
}

function pillBadge(p, name, label, cx, y, bg = p.select, fg = p.onSelect) {
  const w = Math.max(36, 16 + label.length * 6.8);
  return abs(name, Math.round(cx - w / 2), y, w, 20, {
    fill: bg,
    radius: 999,
    children: [
      absTxt(`${name} txt`, label, 0, 3, {
        width: w,
        textAlign: "center",
        fontSize: 11,
        fontWeight: 600,
        color: fg,
      }),
    ],
  });
}

function selectionOverlay(p, name, x, y, w, h, activeCorner = null) {
  const kids = [
    abs(`${name} ring`, x, y, w, h, { stroke: { color: p.select, width: 1.5, position: "outside" } }),
  ];
  for (const [key, hx, hy] of [
    ["nw", x, y],
    ["ne", x + w, y],
    ["sw", x, y + h],
    ["se", x + w, y + h],
  ]) {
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
  return kids;
}

const iconLink = (color, name) => ({
  type: "path",
  name,
  width: 15,
  height: 15,
  viewBox: [0, 0, 24, 24],
  d: "M9 17 H7 A5 5 0 0 1 7 7 H9 M15 7 H17 A5 5 0 0 1 17 17 H15 M8 12 H16",
  stroke: { color, width: 2 },
});

const iconUnlink = (color, name) => ({
  type: "path",
  name,
  width: 15,
  height: 15,
  viewBox: [0, 0, 24, 24],
  d: "M9 17 H7 A5 5 0 0 1 7 7 H9 M15 7 H17 A5 5 0 0 1 17 17 H15 M4 4 L20 20",
  stroke: { color, width: 2 },
});

const iconImage = (color, name) => ({
  type: "path",
  name,
  width: 24,
  height: 24,
  viewBox: [0, 0, 24, 24],
  d: "M3 5 H21 V19 H3 Z M3 15 L8 10 L13 15 L16 12 L21 17",
  stroke: { color, width: 1.6 },
});

function numField(t, p, name, prefix, val) {
  return row(
    name,
    {
      h: 34,
      pad: [0, 10],
      gap: 6,
      radius: 6,
      fill: p.fieldBg,
      stroke: { color: p.fieldBorder, width: 1 },
      align: "center",
      grow: 1,
    },
    [
      txt(prefix, 11, t.muted, { weight: 600 }),
      txt(val, 12, t.ink, { weight: 600, grow: 1 }),
      txt("px", 11, t.muted),
    ],
  );
}

// Cenário 1: Criar forma/elipse/frame segurando Shift (1:1) no canvas
function sceneCreateShift(t, p) {
  const W = 640;
  const H = 280;
  return abs("Cena 1 · Canvas", 0, 0, W, H, {
    fill: p.canvas,
    radius: 10,
    stroke: { color: t.line, width: 1 },
    clip: true,
    children: [
      abs("Cena 1 · Frame", 20, 18, 600, 244, { fill: p.frame, radius: 8, stroke: { color: t.line, width: 1 } }),
      // Exemplo A: Elipse 1:1 (círculo perfeito) sendo desenhada com Shift
      abs("Drag box elipse", 68, 42, 136, 136, {
        fill: p.select,
        opacity: 0.08,
        stroke: { color: p.select, width: 1, style: "dashed" },
      }),
      {
        type: "ellipse",
        name: "Ghost elipse",
        x: 68,
        y: 42,
        width: 136,
        height: 136,
        fill: p.select,
        opacity: 0.35,
      },
      // Diagonal 45° indicando trava 1:1
      {
        type: "path",
        name: "Diag elipse",
        x: 68,
        y: 42,
        width: 136,
        height: 136,
        viewBox: [0, 0, 136, 136],
        d: "M0 0 L136 136",
        stroke: { color: p.select, width: 1, style: "dashed" },
      },
      pillBadge(p, "Pill elipse", "136 × 136 · 1:1", 136, 186),
      absTxt("Cap elipse", "Elipse + Shift = círculo perfeito", 44, 214, { fontSize: 11, color: t.muted, width: 186, textAlign: "center" }),

      // Exemplo B: Retângulo / Frame 1:1 sendo desenhado com Shift
      abs("Drag box rect", 344, 42, 136, 136, {
        fill: p.select,
        opacity: 0.08,
        stroke: { color: p.select, width: 1, style: "dashed" },
      }),
      abs("Ghost rect", 344, 42, 136, 136, {
        fill: p.block,
        opacity: 0.65,
        stroke: { color: p.select, width: 1.5 },
        radius: 8,
      }),
      {
        type: "path",
        name: "Diag rect",
        x: 344,
        y: 42,
        width: 136,
        height: 136,
        viewBox: [0, 0, 136, 136],
        d: "M0 0 L136 136",
        stroke: { color: p.select, width: 1, style: "dashed" },
      },
      pillBadge(p, "Pill rect", "136 × 136 · 1:1", 412, 186),
      absTxt("Cap rect", "Retângulo / Frame / Forma + Shift = quadrado", 282, 214, { fontSize: 11, color: t.muted, width: 260, textAlign: "center" }),
    ],
  });
}

// Cenário 2: Botão persistente "Travar proporção" ao lado de W × H no inspetor
function sceneInspectorLock(t, p) {
  const inspectorCard = (title, wVal, hVal, locked, hint) =>
    col(
      `Inspector · ${title}`,
      {
        w: "fill",
        pad: 14,
        gap: 10,
        radius: 10,
        fill: t.panel,
        stroke: { color: t.line, width: 1 },
      },
      [
        row(`Header ${title}`, { w: "fill", align: "center" }, [
          txt(title, 12, t.ink, { weight: 700, grow: 1 }),
          row(`Badge ${title}`, { pad: [2, 8], radius: 999, fill: locked ? p.selectSoft : p.keyBg }, [
            txt(locked ? "Travada (16:9)" : "Livre", 11, locked ? p.selectSoftInk : t.muted, { weight: 600 }),
          ]),
        ]),
        row(`Size row ${title}`, { w: "fill", gap: 8, align: "center" }, [
          numField(t, p, `W ${title}`, "L", wVal),
          numField(t, p, `H ${title}`, "A", hVal),
          row(
            `Toggle ${title}`,
            {
              w: 34,
              h: 34,
              radius: 6,
              pad: [0, 9],
              align: "center",
              fill: locked ? p.selectSoft : p.fieldBg,
              stroke: { color: locked ? p.select : p.fieldBorder, width: 1 },
            },
            [locked ? iconLink(p.selectSoftInk, `Link ${title}`) : iconUnlink(t.muted, `Unlink ${title}`)],
          ),
        ]),
        txt(hint, 11, t.muted, { w: "fill" }),
      ],
    );

  return col(
    "Cena 2 · Inspetor",
    {
      w: 640,
      h: 280,
      pad: 14,
      gap: 10,
      radius: 10,
      fill: p.canvas,
      stroke: { color: t.line, width: 1 },
    },
    [
      inspectorCard(
        "Trava ligada (persistente em paprika.ratioLock)",
        "480",
        "270",
        true,
        "Alterar L de 320 para 480 recalcula A para 270 automaticamente — e arrastar cantos no canvas mantém 16:9 sem segurar Shift.",
      ),
      inspectorCard(
        "Trava desligada (padrão)",
        "480",
        "180",
        false,
        "L e A editam de forma independente; no canvas, segure Shift para travar a proporção ou Shift+Alt para 1:1.",
      ),
    ],
  );
}

// Cenário 3: Redimensionamento no canvas com a trava persistente ativa
function sceneCanvasResize(t, p) {
  const W = 640;
  const H = 276;
  // Caixa original fantasma (160 × 90) crescendo para 288 × 162 mantendo 16:9
  const orig = { x: 64, y: 42, w: 160, h: 90 };
  const next = { x: 64, y: 42, w: 288, h: 162 };

  return abs("Cena 3 · Canvas", 0, 0, W, H, {
    fill: p.canvas,
    radius: 10,
    stroke: { color: t.line, width: 1 },
    clip: true,
    children: [
      abs("Cena 3 · Frame", 20, 18, 600, 240, { fill: p.frame, radius: 8, stroke: { color: t.line, width: 1 } }),
      // Caixa nova (288×162)
      abs("Card novo", next.x, next.y, next.w, next.h, {
        fill: p.block,
        stroke: { color: p.blockBorder, width: 1 },
        radius: 10,
        children: [
          absTxt("Card title", "Banner Hero · 16:9", 14, 12, { fontSize: 12, fontWeight: 600, color: t.ink, width: 240 }),
          absTxt("Card sub", "Redimensionando pela alça SE com trava ligada", 14, 30, { fontSize: 11, color: t.muted, width: 250 }),
        ],
      }),
      // Contorno tracejado da caixa original (160×90)
      abs("Orig ghost", orig.x, orig.y, orig.w, orig.h, {
        stroke: { color: t.muted, width: 1, style: "dashed" },
        radius: 8,
      }),
      // Diagonal de proporção constante
      {
        type: "path",
        name: "Diagonal 16:9",
        x: next.x,
        y: next.y,
        width: next.w,
        height: next.h,
        viewBox: [0, 0, next.w, next.h],
        d: `M0 0 L${next.w} ${next.h}`,
        stroke: { color: p.select, width: 1, style: "dashed" },
      },
      ...selectionOverlay(p, "Resize sel", next.x, next.y, next.w, next.h, "se"),
      // Selo de tamanho + hint label
      pillBadge(p, "Resize size", "288 × 162", next.x + next.w / 2, next.y + next.h + 6),
      pillBadge(p, "Hint locked", "Proporção travada · Shift solta", next.x + next.w + 104, next.y + next.h - 10, p.selectSoft, p.selectSoftInk),
      // Nota de combinação com tecla Shift
      absTxt("Note resize", "Quando a trava do inspetor está ativa, Shift inverte temporariamente (redimensionamento livre) e Shift+Alt força 1:1.", 382, 46, {
        fontSize: 11,
        color: t.muted,
        width: 218,
        lineHeight: 1.45,
      }),
    ],
  });
}

// Cenário 4: Imagens / mídia e tabela de modificadores
function sceneMediaAndKeys(t, p) {
  const rowRule = (keys, desc) =>
    row(`Rule ${desc.slice(0, 14)}`, { w: "fill", gap: 8, align: "center" }, [
      row(`Keys ${desc.slice(0, 10)}`, { w: 122, gap: 4, align: "center" }, keys),
      txt(desc, 11, t.muted, { w: "fill", grow: 1 }),
    ]);

  return col(
    "Cena 4 · Mídia e atalhos",
    {
      w: 640,
      h: 276,
      pad: 14,
      gap: 10,
      radius: 10,
      fill: p.canvas,
      stroke: { color: t.line, width: 1 },
    },
    [
      row(
        "Media card",
        {
          w: "fill",
          pad: 12,
          gap: 14,
          radius: 10,
          fill: t.panel,
          stroke: { color: t.line, width: 1 },
          align: "center",
        },
        [
          row(
            "Thumb 16:9",
            {
              w: 112,
              h: 63,
              radius: 6,
              fill: p.mediaA,
              stroke: { color: p.select, width: 1.5 },
              align: "center",
              pad: [0, 44],
            },
            [iconImage(p.selectSoftInk, "Img icon")],
          ),
          col("Media copy", { w: 454, gap: 3 }, [
            txt("Imagens e mídia preservam proporção natural", 12, t.ink, { weight: 700, w: "fill" }),
            txt("Ao soltar/colar uma imagem ou redimensionar um nó image com a trava ativa, a razão natural (ex.: 16:9) nunca distorce — compatível com o snap de bordas (PAP-A-219).", 11, t.muted, { w: "fill" }),
          ]),
        ],
      ),
      col(
        "Shortcut table",
        {
          w: "fill",
          pad: 12,
          gap: 8,
          radius: 10,
          fill: t.panel,
          stroke: { color: t.line, width: 1 },
        },
        [
          txt("Resumo de modificadores", 12, t.ink, { weight: 700, w: "fill" }),
          rowRule([kbdChip(t, p, "Shift")], "Criar elemento: trava 1:1 (quadrado / círculo perfeito) em tempo real."),
          rowRule([kbdChip(t, p, "Shift")], "Redimensionar: trava proporção (ou solta temporariamente se o elo do inspetor estiver ligado)."),
          rowRule([kbdChip(t, p, "Shift"), txt("+", 11, t.muted), kbdChip(t, p, "Alt")], "Redimensionar: força quadrado 1:1 mantendo o canto oposto fixo."),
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
    `PAP-A-220 · Trava de proporção (${label})`,
    {
      w: 1440,
      pad: 36,
      gap: 24,
      fill: t.bg,
    },
    [
      row("Cabeçalho", { w: "fill", gap: 16, align: "center" }, [
        col("Títulos", { w: 1260, gap: 4 }, [
          txt("PAP-A-220 · Trava de proporção ao criar e redimensionar elementos", 22, t.ink, { weight: 700, w: "fill" }),
          txt("Estende o PAP-B-042: Shift trava 1:1 ao criar elementos no canvas com feedback ao vivo, e o elo Travar proporção ao lado de L × A no inspetor persiste e coordena edições numéricas + redimensionamento no canvas.", 13, t.muted, { w: "fill" }),
        ]),
        row("Tag modo", { pad: [5, 12], radius: 999, fill: p.selectSoft }, [
          txt(label, 12, p.selectSoftInk, { weight: 600 }),
        ]),
      ]),
      row("Linha superior", { w: "fill", gap: 24, align: "start" }, [
        cardWrap(
          t,
          "1 · Criar com Shift (1:1) no canvas",
          "Segurar Shift durante o arraste de criação trava largura e altura iguais (1:1) em tempo real, com pílula de tamanho + selo 1:1 no CreateGhost.",
          sceneCreateShift(t, p),
        ),
        cardWrap(
          t,
          "2 · Elo persistente Travar proporção no inspetor",
          "O botão ao lado de L × A sai do useState local para o editor-store + paprika.ratioLock, mantendo o estado entre seleções e recargas.",
          sceneInspectorLock(t, p),
        ),
      ]),
      row("Linha inferior", { w: "fill", gap: 24, align: "start" }, [
        cardWrap(
          t,
          "3 · Redimensionamento no canvas respeita a trava",
          "Com o elo ligado, arrastar alças de canto preserva a proporção automaticamente (e Shift solta temporariamente); o HintLabel anuncia o estado.",
          sceneCanvasResize(t, p),
        ),
        cardWrap(
          t,
          "4 · Mídia natural e mapa de modificadores",
          "Imagens preservam razão natural sem distorcer e o redimensionamento travado combina perfeitamente com o snap inteligente (PAP-A-219).",
          sceneMediaAndKeys(t, p),
        ),
      ]),
      note(
        t,
        "Nota de arquitetura",
        "100% compatível com 1.x (sem alterar o formato do documento): preferência local salva em paprika.ratioLock via persist.ts, lida pelo editor-store e entregue ao Canvas pelo CanvasFeed sem causar re-render do palco. Zero custo extra por pointermove.",
        "fill",
      ),
    ],
  );
}

try {
  const { roots } = await redrawBoardPage(call, PAGE, [
    { mode: "dark", suffix: "escuro", tree: board("dark"), label: "PAP-A-220 escuro" },
    { mode: "light", suffix: "claro", tree: board("light"), label: "PAP-A-220 claro" },
  ]);

  for (const r of roots) {
    const lint = await call("lint_design", { rootId: r.id });
    console.log(`lint ${r.suffix}:`, textOf(lint).slice(0, 600));
  }

  if (args.png === "sim") {
    await saveBoardShots(call, TICKET, roots, (r) => `ratio-lock-${r.suffix}.png`);
  }
} finally {
  await close();
}
