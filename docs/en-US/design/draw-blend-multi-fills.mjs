#!/usr/bin/env node
// Prancha "PAP-A-102 — Modos de mesclagem e múltiplos preenchimentos por nó":
// 1. Seção Posição: campo Modo de mesclagem (mix-blend-mode) logo abaixo de Rotação e Opacidade.
// 2. Seção Preenchimento (estado simples): preenchimento único compacto + botão "+ Adicionar preenchimento".
// 3. Seção Preenchimento (pilha múltipla): camadas ordenadas (topo → base) com tipo (Sólido/Gradiente),
//    cor/paradas, opacidade %, modo de mesclagem por camada, visibilidade (olho), reordenar ↑/↓ e remover.
//
// Uso:
//   node docs/en-US/design/draw-blend-multi-fills.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { chevron, note, section, THEMES } from "./board-kit.mjs";

export const TICKET = "PAP-A-102";
export const PAGE = "Modos de mesclagem e múltiplos preenchimentos (PAP-A-102)";

const ACCENT = {
  light: {
    brand: "#C43D27",
    selectInk: "#167683",
    badgeBg: "#EFE6D5",
    badgeInk: "#4E3E35",
  },
  dark: {
    brand: "#C43D27",
    selectInk: "#4CC7D8",
    badgeBg: "#2C3350",
    badgeInk: "#C9D0E6",
  },
};

const ICON_PLUS = "M12 5v14 M5 12h14";
const ICON_EYE = "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z";
const ICON_EYE_OFF = "M3 3l18 18 M10.6 10.6a2 2 0 0 0 2.8 2.8 M6.6 6.6C4 8.3 2 12 2 12s3.5 7 10 7c1.9 0 3.6-.5 5-1.3 M14.5 5.4A10 10 0 0 1 22 12s-1.2 2.4-3.4 4.4";
const ICON_UP = "M18 15l-6-6-6 6";
const ICON_DOWN = "M6 9l6 6 6-6";
const ICON_TRASH = "M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6";
const ICON_BLEND = "M9 9a6 6 0 1 0 0.01 0Z M15 15a6 6 0 1 0 0.01 0Z";

const icon = (name, d, color, size = 14) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d,
  stroke: { color, width: 1.8 },
  strokeCap: "round",
  strokeJoin: "round",
});

function inspectorSection(c, name, title, children) {
  return col(name, { w: "fill", gap: 8, pad: [0, 0, 10, 0], radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    section(c, `${name} · cabeçalho`, title),
    col(`${name} · corpo`, { w: "fill", gap: 8, pad: [0, 12, 0, 12] }, children),
  ]);
}

function fieldBox(c, name, prefix, value, unit = "", { focused = false } = {}) {
  return row(
    name,
    {
      w: "fill",
      h: 34,
      gap: 6,
      pad: [0, 10, 0, 10],
      radius: 8,
      fill: c.surface,
      stroke: { color: focused ? c.select : c.line, width: focused ? 1.5 : 1 },
    },
    [
      ...(prefix ? [T(`${name} · prefixo`, prefix, { fontSize: 12, fontWeight: 600, color: c.muted })] : []),
      T(`${name} · valor`, value, { width: "fill", fontSize: 12, fontWeight: 500, color: c.ink }),
      ...(unit ? [T(`${name} · unidade`, unit, { fontSize: 12, color: c.muted })] : []),
    ],
  );
}

function selectBox(c, name, labelText, value, { focused = false } = {}) {
  return col(name, { w: "fill", gap: 4 }, [
    ...(labelText ? [T(`${name} · rotulo`, labelText, { fontSize: 11, fontWeight: 600, color: c.muted })] : []),
    row(
      `${name} · controle`,
      {
        w: "fill",
        h: 34,
        gap: 6,
        pad: [0, 10, 0, 10],
        radius: 8,
        fill: c.surface,
        stroke: { color: focused ? c.select : c.line, width: focused ? 1.5 : 1 },
      },
      [
        T(`${name} · valor`, value, { width: "fill", fontSize: 12, fontWeight: 500, color: c.ink }),
        chevron(c, `${name} · seta`, true),
      ],
    ),
  ]);
}

function swatchField(c, name, swatchFill, text, swatchGradient) {
  return row(
    name,
    {
      w: "fill",
      h: 34,
      gap: 8,
      pad: [0, 8, 0, 8],
      radius: 8,
      fill: c.surface,
      stroke: { color: c.line, width: 1 },
    },
    [
      {
        type: "rect",
        name: `${name} · amostra`,
        width: 18,
        height: 18,
        radius: 4,
        ...(swatchGradient ? { gradient: swatchGradient } : { fill: swatchFill }),
        stroke: { color: c.line, width: 1 },
      },
      T(`${name} · texto`, text, { width: "fill", fontSize: 12, fontWeight: 500, color: c.ink }),
    ],
  );
}

function miniBtn(c, name, d, { disabled = false, active = false } = {}) {
  return row(
    name,
    {
      w: 28,
      h: 28,
      pad: 7,
      radius: 6,
      fill: active ? c.selectSoft : c.surface,
      stroke: { color: active ? c.select : c.line, width: 1 },
      ...(disabled ? { opacity: 0.45 } : {}),
    },
    [icon(`${name} · ic`, d, active ? c.select : c.muted, 14)],
  );
}

function segControl(c, name, items, activeIdx) {
  return row(
    name,
    {
      w: "fill",
      h: 30,
      gap: 2,
      pad: 3,
      radius: 8,
      fill: c.bg,
      stroke: { color: c.line, width: 1 },
    },
    items.map((label, i) =>
      row(
        `${name} · ${label}`,
        {
          w: "fill",
          h: 24,
          pad: [0, 6, 0, 6],
          radius: 6,
          ...(i === activeIdx ? { fill: c.surface, stroke: { color: c.line, width: 1 } } : {}),
        },
        [
          T(`${name} · ${label} txt`, label, {
            width: "fill",
            textAlign: "center",
            fontSize: 11,
            fontWeight: i === activeIdx ? 600 : 500,
            color: i === activeIdx ? c.ink : c.muted,
          }),
        ],
      ),
    ),
  );
}

function panelCard(c, title, desc, body, w = 384) {
  return col(title, { w, gap: 12, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 } }, [
    T(`${title} · título`, title, { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, `${title} · desc`, desc),
    ...body,
  ]);
}

function fillLayerCard(c, { idx, title, kindIdx, swatchFill, swatchGradient, valueText, opacityText, blendText, visible = true, expanded = false, canUp = true, canDown = true }) {
  return col(
    `Camada ${idx}`,
    {
      w: "fill",
      gap: 8,
      pad: 10,
      radius: 8,
      fill: c.bg,
      stroke: { color: expanded ? c.select : c.line, width: expanded ? 1.5 : 1 },
      ...(visible ? {} : { opacity: 0.65 }),
    },
    [
      row(`Camada ${idx} · cabeçalho`, { w: "fill", gap: 6 }, [
        T(`Camada ${idx} · nome`, title, { width: "fill", fontSize: 11, fontWeight: 700, color: c.muted }),
        miniBtn(c, `Camada ${idx} · subir`, ICON_UP, { disabled: !canUp }),
        miniBtn(c, `Camada ${idx} · descer`, ICON_DOWN, { disabled: !canDown }),
        miniBtn(c, `Camada ${idx} · vis`, visible ? ICON_EYE : ICON_EYE_OFF, { active: !visible }),
        miniBtn(c, `Camada ${idx} · remover`, ICON_TRASH),
      ]),
      ...(expanded ? [segControl(c, `Camada ${idx} · tipo`, ["Sólido", "Linear", "Radial", "Cônico"], kindIdx)] : []),
      swatchField(c, `Camada ${idx} · cor`, swatchFill, valueText, swatchGradient),
      row(`Camada ${idx} · mistura`, { w: "fill", gap: 6, align: "end" }, [
        col(`Camada ${idx} · opacidade`, { w: 92, gap: 4 }, [
          T(`Camada ${idx} · op rot`, "Opacidade", { fontSize: 11, fontWeight: 600, color: c.muted }),
          fieldBox(c, `Camada ${idx} · op val`, "", opacityText, "%"),
        ]),
        selectBox(c, `Camada ${idx} · blend`, "Mesclagem", blendText, { focused: expanded }),
      ]),
    ],
  );
}

function buildBoard(theme) {
  const c = THEMES[theme];
  const a = ACCENT[theme];

  // Column 1: Position section with Blend Mode + Single Fill compact state
  const positionAndSingle = col("Coluna 1 · inspetor", { w: "fill", gap: 12 }, [
    inspectorSection(c, "Posição", "POSIÇÃO", [
      row("Pos · XY", { w: "fill", gap: 8 }, [
        fieldBox(c, "Pos · X", "X", "120"),
        fieldBox(c, "Pos · Y", "Y", "84"),
      ]),
      row("Pos · WH", { w: "fill", gap: 8 }, [
        fieldBox(c, "Pos · L", "L", "320"),
        fieldBox(c, "Pos · A", "A", "200"),
      ]),
      row("Pos · RO", { w: "fill", gap: 8 }, [
        fieldBox(c, "Pos · R", "R", "0", "°"),
        fieldBox(c, "Pos · Op", "Op", "92", "%"),
      ]),
      selectBox(c, "Pos · Mesclagem", "Modo de mesclagem", "Multiplicar", { focused: true }),
    ]),
    inspectorSection(c, "Preenchimento simples", "PREENCHIMENTO", [
      segControl(c, "Simples · tipo", ["Sólido", "Linear", "Radial", "Cônico"], 0),
      swatchField(c, "Simples · cor", "#C43D27", "$accent-primary"),
      row(
        "Simples · adicionar",
        {
          w: "fill",
          h: 32,
          gap: 6,
          pad: [0, 10, 0, 10],
          radius: 8,
          fill: c.surface,
          stroke: { color: c.line, width: 1 },
        },
        [
          icon("Simples · plus", ICON_PLUS, c.ink, 14),
          T("Simples · add txt", "Adicionar preenchimento", { fontSize: 12, fontWeight: 600, color: c.ink }),
        ],
      ),
    ]),
  ]);

  // Column 2: Multi-fill stack inside AppearanceSection (3 stacked layers, top to bottom)
  const multiFillInspector = inspectorSection(c, "Preenchimento múltiplo", "PREENCHIMENTO · 3 CAMADAS", [
    fillLayerCard(c, {
      idx: 3,
      title: "Topo · camada 3",
      kindIdx: 0,
      swatchFill: "#F59E0B",
      valueText: "#F59E0B",
      opacityText: "35",
      blendText: "Sobrepor",
      visible: true,
      expanded: true,
      canUp: false,
      canDown: true,
    }),
    fillLayerCard(c, {
      idx: 2,
      title: "Meio · camada 2",
      kindIdx: 2,
      swatchGradient: {
        type: "radial",
        angle: 90,
        cx: 0.3,
        cy: 0.3,
        radius: 0.7,
        stops: [
          { color: "#4CC7D8", offset: 0 },
          { color: "rgba(76, 199, 216, 0)", offset: 1 },
        ],
      },
      valueText: "Radial · 2 paradas",
      opacityText: "80",
      blendText: "Tela",
      visible: true,
      expanded: false,
      canUp: true,
      canDown: true,
    }),
    fillLayerCard(c, {
      idx: 1,
      title: "Base · camada 1",
      kindIdx: 1,
      swatchGradient: {
        type: "linear",
        angle: 135,
        cx: 0.5,
        cy: 0.5,
        radius: 0.5,
        stops: [
          { color: "#1A1F31", offset: 0 },
          { color: "#7C2D12", offset: 1 },
        ],
      },
      valueText: "Linear 135° · 2 paradas",
      opacityText: "100",
      blendText: "Normal",
      visible: true,
      expanded: false,
      canUp: true,
      canDown: false,
    }),
    row(
      "Multi · adicionar",
      {
        w: "fill",
        h: 32,
        gap: 6,
        pad: [0, 10, 0, 10],
        radius: 8,
        fill: c.surface,
        stroke: { color: c.line, width: 1 },
      },
      [
        icon("Multi · plus", ICON_PLUS, c.ink, 14),
        T("Multi · add txt", "Adicionar preenchimento", { fontSize: 12, fontWeight: 600, color: c.ink }),
      ],
    ),
  ]);

  // Column 3: Visual stage showing aurora multi-fill card + architecture summary
  const auroraCard = {
    type: "frame",
    name: "Stage · quadro",
    width: "fill",
    height: 176,
    radius: 12,
    gradient: {
      type: "linear",
      angle: 135,
      cx: 0.5,
      cy: 0.5,
      radius: 0.5,
      stops: [
        { color: "#1A1F31", offset: 0 },
        { color: "#4C1D95", offset: 0.55 },
        { color: "#9A3412", offset: 1 },
      ],
    },
    stroke: { color: c.line, width: 1 },
    layout: { mode: "column", gap: 10, padding: 20, align: "start", justify: "start", wrap: false },
    children: [
      row("Stage · selo", { gap: 6, pad: [4, 10, 4, 10], radius: 999, fill: "rgba(0,0,0,0.32)" }, [
        icon("Stage · ic", ICON_BLEND, "#FFFFFF", 13),
        T("Stage · selo txt", "3 preenchimentos · screen + overlay", { fontSize: 11, fontWeight: 600, color: "#FFFFFF" }),
      ]),
      T("Stage · titulo", "Superfície Aurora", { width: "fill", fontSize: 20, fontWeight: 700, color: "#FFFFFF" }),
      T("Stage · sub", "Gradiente base + brilho radial (screen) + veladura quente (overlay) em um único nó.", {
        width: "fill",
        fontSize: 12,
        lineHeight: 1.45,
        color: "#F3F4F6",
      }),
    ],
  };

  const rulesBox = col("Stage · regras", { w: "fill", h: 254, gap: 8, pad: 14, radius: 10, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
    T("Regras · titulo", "Contrato e retrocompatibilidade", { width: "fill", fontSize: 12, fontWeight: 700, color: c.ink }),
    T("Regra 1", "• blendMode no nó (16 modos CSS/Vello) — omitido quando normal.", { width: "fill", fontSize: 12, lineHeight: 1.4, color: c.muted }),
    T("Regra 2", "• fills: PaintLayer[] (até 8 camadas, base → topo); fill e gradient continuam válidos sem migração.", { width: "fill", fontSize: 12, lineHeight: 1.4, color: c.muted }),
    T("Regra 3", "• Pronto para Slice 2 (PAP-A-103): kind image e noise entram na mesma pilha.", { width: "fill", fontSize: 12, lineHeight: 1.4, color: c.muted }),
    T("Regra 4", "• DOM pinta no canvas (wasmPaintable = false) e paprika-render compõe tudo em vello_cpu.", { width: "fill", fontSize: 12, lineHeight: 1.4, color: c.muted }),
  ]);

  return col(
    `PAP-A-102 · ${c.suffix}`,
    { w: 1272, gap: 22, pad: 32, fill: c.bg },
    [
      col("Cabeçalho", { w: "fill", gap: 6 }, [
        row("Cabeçalho · tags", { gap: 8 }, [
          row("Tag 102", { h: 22, pad: [0, 8, 0, 8], radius: 999, fill: a.badgeBg }, [
            T("Tag 102 · txt", "PAP-A-102", { fontSize: 12, fontWeight: 700, color: a.badgeInk }),
          ]),
          row("Tag blend", { h: 22, pad: [0, 8, 0, 8], radius: 999, fill: a.badgeBg }, [
            T("Tag blend · txt", "Modos de mesclagem", { fontSize: 12, fontWeight: 600, color: a.badgeInk }),
          ]),
        ]),
        T("Título", "Modos de mesclagem e múltiplos preenchimentos por nó", {
          width: "fill",
          fontSize: 22,
          fontWeight: 700,
          color: c.ink,
        }),
        note(
          c,
          "Subtítulo",
          "Modo de mesclagem por nó em Posição (16 modos padrão CSS/Vello) e pilha ordenada de camadas de preenchimento em Preenchimento, mantendo o modo simples intacto para nós com 1 preenchimento.",
        ),
      ]),
      row("Colunas", { w: "fill", gap: 20, align: "start" }, [
        panelCard(
          c,
          "1 · Posição + preenchimento simples",
          "Mesclagem do nó abaixo de Rotação/Opacidade. Com 1 preenchimento padrão, o fluxo continua compacto com botão para empilhar camadas.",
          [positionAndSingle],
          376,
        ),
        panelCard(
          c,
          "2 · Pilha de múltiplos preenchimentos",
          "Ao adicionar camadas (ou ajustar opacidade/mesclagem por camada), cada preenchimento exibe controles de ordem, visibilidade, tipo, cor e mesclagem.",
          [multiFillInspector],
          412,
        ),
        panelCard(
          c,
          "3 · Composição e paridade",
          "Paridade entre CSS (nodeStyle), exportação SVG/HTML/React e screenshots/exports do paprika-render (vello_cpu).",
          [auroraCard, rulesBox],
          380,
        ),
      ]),
    ],
  );
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));
if (isMain) {
  const args = boardArgs("node docs/en-US/design/draw-blend-multi-fills.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]");
  const { call, close } = await connectBoard("paprika-design-blend-multi-fills", args.url, args.workspace);
  try {
    const boards = [
      { mode: "light", suffix: "claro", tree: buildBoard("light"), label: "PAP-A-102 claro" },
      { mode: "dark", suffix: "escuro", tree: buildBoard("dark"), label: "PAP-A-102 escuro" },
    ];
    const { roots } = await redrawBoardPage(call, PAGE, boards);
    console.log("Drawn roots:", roots.map((r) => `${r.suffix}=${r.id}`).join(", "));
    for (const r of roots) {
      const lint = await call("lint_design", { rootId: r.id });
      console.log(`lint (${r.suffix}):`, textOf(lint).slice(0, 600));
    }
    if (args.png) {
      await saveBoardShots(call, TICKET, roots, (r) => `blend-multi-fills-${r.suffix}.png`);
    }
  } finally {
    await close();
  }
}
