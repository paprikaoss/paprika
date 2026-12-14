#!/usr/bin/env node
// Pranchas "PAP-A-162..164 — Motion & micro-interações":
// (1) PAP-A-162: escala de tokens --motion-* (durações, curvas cubic-bezier e deslocamentos);
// (2) PAP-A-162: política de prefers-reduced-motion: reduce (o que desliga vs o que permanece);
// (3) PAP-A-163: motion nos primitives da UI (Popover, Menu/Select/Combobox, Dialog, Toast, PanelSection, Tabs);
// (4) PAP-A-164: micro-interações no canvas (BuildReplay sem atrasar conteúdo, Pins, Selection/Hover, Handles/Hints).
//
// Uso:
//   node docs/en-US/design/draw-motion.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const TICKET = "PAP-A-162";
const PAGE = "Motion e micro-interações (PAP-A-162..164)";
const args = boardArgs("draw-motion.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

const ACCENT = {
  light: {
    action: "#C4321F",
    onAction: "#FFFFFF",
    selectInk: "#136C78",
    selectFill: "#1FA3B5",
    infoBg: "#E0F2F5",
    infoBorder: "#1FA3B5",
    greenBg: "#E3F5EC",
    greenInk: "#196745",
    greenBar: "#2E8B4A",
    warnBg: "#FDF2D8",
    warnInk: "#7A4B06",
    warnBar: "#F4B41A",
    dangerBg: "#FCE7E6",
    dangerInk: "#B4261B",
    agent1: "#F4B41A",
    agent1Ink: "#2A1A14",
    agent2: "#2C8547",
    canvasGrid: "#DFD3BB",
    canvasBg: "#F1E8D5",
    codeBg: "#F6EEDF",
  },
  dark: {
    action: "#CC3A27",
    onAction: "#FFFFFF",
    selectInk: "#4CC7D8",
    selectFill: "#4CC7D8",
    infoBg: "#1F3B4B",
    infoBorder: "#4CC7D8",
    greenBg: "#183328",
    greenInk: "#6AD6A5",
    greenBar: "#3FA75B",
    warnBg: "#362A14",
    warnInk: "#F5C970",
    warnBar: "#FFC233",
    dangerBg: "#482B36",
    dangerInk: "#F27766",
    agent1: "#FFC233",
    agent1Ink: "#141827",
    agent2: "#3FA75B",
    canvasGrid: "#20263D",
    canvasBg: "#0F1220",
    codeBg: "#141827",
  },
};

const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });

function pill(name, label, bg, fg, border) {
  return row(
    name,
    {
      h: 24,
      pad: [0, 9, 0, 9],
      radius: 999,
      fill: bg,
      ...(border ? { stroke: { color: border, width: 1 } } : {}),
    },
    [T(`${name} · t`, label, { fontSize: 12, fontWeight: 600, color: fg })],
  );
}

function sectionCard(c, a, name, tag, title, subtitle, body, w = 720, h = "hug") {
  return col(
    name,
    {
      w,
      h,
      gap: 14,
      pad: 22,
      fill: c.tile,
      radius: 14,
      stroke: { color: c.line, width: 1 },
      shadow: { x: 0, y: 10, blur: 28, color: c.shadow },
    },
    [
      row(`${name} · topo`, { w: "fill", gap: 10 }, [
        pill(`${name} · tag`, tag, a.infoBg, a.selectInk, a.infoBorder),
        T(`${name} · titulo`, title, { width: "fill", fontSize: 16, fontWeight: 700, color: c.ink }),
      ]),
      note(c, `${name} · subtitulo`, subtitle, w - 46),
      hr(c, `${name} · div`),
      ...body,
    ],
  );
}

// 1) PAP-A-162: Tokens --motion-* (durações + curvas + geometria)
function tokensCard(c, a) {
  const durations = [
    ["--motion-instant", "0ms", 6, a.selectFill, "Arraste direto, resize, zoom, fallback reduced-motion"],
    ["--motion-fast", "120ms", 92, a.greenBar, "Hover, foco, tooltip, switch, abas, alças e hover no canvas"],
    ["--motion-base", "160ms", 124, a.selectFill, "Popover, menu, select, combobox, segmented control, pins"],
    ["--motion-slow", "220ms", 170, a.warnBar, "Dialog, alert dialog, seções de painel, FLIP reorder, build replay"],
    ["--motion-deliberate", "280ms", 216, a.action, "Pilha de toasts, transição home -> canvas, padrão da marca"],
  ];

  const durationRows = durations.map(([tok, ms, barW, barColor, use]) =>
    col(`Duracao · ${tok}`, { w: "fill", gap: 5, pad: [8, 12, 8, 12], radius: 8, fill: c.surface }, [
      row(`Duracao · ${tok} · topo`, { w: "fill", gap: 10 }, [
        T(`Duracao · ${tok} · nome`, tok, { width: 175, fontSize: 12, fontWeight: 700, color: c.ink }),
        T(`Duracao · ${tok} · ms`, ms, { width: 52, fontSize: 12, fontWeight: 700, color: a.selectInk }),
        row(`Duracao · ${tok} · trilha`, { w: 224, h: 10, radius: 999, fill: c.panel, pad: 1 }, [
          { type: "rect", name: `Duracao · ${tok} · barra`, width: barW, height: 8, radius: 999, fill: barColor },
        ]),
      ]),
      T(`Duracao · ${tok} · uso`, use, { width: "fill", fontSize: 12, lineHeight: 1.4, color: c.muted }),
    ]),
  );

  const curves = [
    ["--motion-ease-out", "cubic-bezier(0.2, 0, 0, 1)", "M4 44 C12 4, 18 4, 52 4", "Entradas e respostas diretas"],
    ["--motion-ease-in", "cubic-bezier(0.4, 0, 1, 1)", "M4 44 C26 44, 48 34, 52 4", "Saídas e descartes rápidos"],
    ["--motion-ease-standard", "cubic-bezier(0.2, 0, 0, 1)", "M4 44 C16 8, 22 4, 52 4", "Morphs: altura, FLIP, abas"],
    ["--motion-ease-linear", "linear", "M4 44 L52 4", "Barra de tempo e spinner"],
  ];

  const curveCards = row(
    "Curvas · grade",
    { w: "fill", gap: 10, align: "start" },
    curves.map(([name, fn, d, desc]) =>
      col(`Curva · ${name}`, { w: 161, gap: 6, pad: 10, radius: 10, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
        row(`Curva · ${name} · grafico`, { w: "fill", h: 52, pad: 4, radius: 6, fill: c.panel }, [
          {
            type: "path",
            name: `Curva · ${name} · path`,
            width: 56,
            height: 44,
            viewBox: [0, 0, 56, 48],
            d,
            stroke: { color: a.selectFill, width: 2.5 },
            strokeCap: "round",
          },
        ]),
        T(`Curva · ${name} · tok`, name.replace("--motion-", ""), { width: "fill", fontSize: 12, fontWeight: 700, color: c.ink }),
        T(`Curva · ${name} · fn`, fn, { width: "fill", fontSize: 12, color: a.selectInk }),
        T(`Curva · ${name} · desc`, desc, { width: "fill", fontSize: 12, lineHeight: 1.35, color: c.muted }),
      ]),
    ),
  );

  const geoStrip = row(
    "Geometria · tokens",
    { w: "fill", gap: 10, pad: [8, 12, 8, 12], radius: 8, fill: a.codeBg, stroke: { color: c.line, width: 1 } },
    [
      T("Geo · 1", "--motion-scale-enter: 0.96", { fontSize: 12, fontWeight: 600, color: c.ink }),
      T("Geo · sep1", "|", { fontSize: 12, color: c.muted }),
      T("Geo · 2", "--motion-offset-sm: 4px", { fontSize: 12, fontWeight: 600, color: c.ink }),
      T("Geo · sep2", "|", { fontSize: 12, color: c.muted }),
      T("Geo · 3", "--motion-offset-md: 6px", { fontSize: 12, fontWeight: 600, color: c.ink }),
    ],
  );

  return sectionCard(
    c,
    a,
    "Card 1 · PAP-A-162 Tokens",
    "PAP-A-162",
    "Tokens --motion-* no tema (@theme static)",
    "Uma única escala de tempo e curvas em styles.css, compartilhada entre primitives de UI, hooks FLIP e overlays do canvas. Nada de durações soltas.",
    [...durationRows, curveCards, geoStrip],
  );
}

// 2) PAP-A-162: Política prefers-reduced-motion
function reducedMotionCard(c, a) {
  const rows = [
    ["Tokens --motion-*", "120 / 160 / 220 / 280ms", "Todos viram 0ms; scale 1; offset 0px", true],
    ["Popover, Menu, Select, Dialog", "Opacidade + scale 0.96 + offset", "Aparece e sai sem escala nem deslocamento", true],
    ["Toast (pilha e tempo)", "Glide 280ms + barra linear", "Apenas fade de opacidade; barra de tempo oculta", false],
    ["Seções do painel + FLIP", "Altura 220ms + deslize Y", "Troca imediata de ordem; foco preservado no título", true],
    ["Home -> Canvas", "Card compartilhado 250ms + padrão", "Cross-fade curto (150ms), sem padrão animado", false],
    ["Canvas (Build, Pins, Alças)", "Pulso do anel, pop de pin, escala", "Sem pulso nem escala; foco/seleção instantâneos", true],
  ];

  const header = row("RM · cabecalho", { w: "fill", gap: 12, pad: [8, 12, 8, 12], radius: 8, fill: c.surface }, [
    T("RM · c1", "Superfície", { width: 185, fontSize: 12, fontWeight: 700, color: c.muted }),
    T("RM · c2", "Movimento padrão", { width: 185, fontSize: 12, fontWeight: 700, color: c.muted }),
    T("RM · c3", "prefers-reduced-motion: reduce", { width: 256, fontSize: 12, fontWeight: 700, color: a.selectInk }),
  ]);

  const tableRows = rows.map(([area, normal, reduced, zeroed], idx) =>
    row(
      `RM · linha ${idx + 1}`,
      { w: "fill", gap: 12, align: "start", pad: [10, 12, 10, 12], radius: 8, fill: idx % 2 === 0 ? c.panel : c.surface, stroke: { color: c.line, width: 1 } },
      [
        T(`RM · l${idx} · area`, area, { width: 185, fontSize: 12, fontWeight: 600, lineHeight: 1.35, color: c.ink }),
        T(`RM · l${idx} · norm`, normal, { width: 185, fontSize: 12, lineHeight: 1.35, color: c.muted }),
        col(`RM · l${idx} · red`, { w: 256, gap: 6 }, [
          T(`RM · l${idx} · redt`, reduced, { width: 256, fontSize: 12, lineHeight: 1.35, color: c.ink }),
          pill(
            `RM · l${idx} · badge`,
            zeroed ? "0ms · desligado" : "fade essencial apenas",
            zeroed ? a.greenBg : a.warnBg,
            zeroed ? a.greenInk : a.warnInk,
          ),
        ]),
      ],
    ),
  );

  const ruleBox = col(
    "RM · regra",
    { w: "fill", gap: 6, pad: 12, radius: 10, fill: a.infoBg, stroke: { color: a.infoBorder, width: 1 } },
    [
      T("RM · regra · t", "Regra de ouro (Guia da marca · Movimento)", { width: "fill", fontSize: 12, fontWeight: 700, color: a.selectInk }),
      T(
        "RM · regra · d",
        "1) Conteúdo nunca espera animação para aparecer (PAP-A-064). 2) Movimentos de entrada são sempre curtos (120-280ms) e sem rebote. 3) prefers-reduced-motion zera os tokens no :root e ativa motion-reduce:transition-none / animate-none.",
        { width: "fill", fontSize: 12, lineHeight: 1.45, color: c.ink },
      ),
    ],
  );

  return sectionCard(
    c,
    a,
    "Card 2 · PAP-A-162 Reduced Motion",
    "ACESSIBILIDADE",
    "Política de prefers-reduced-motion e Guia de Movimento",
    "Desliga tudo que não é essencial direto nos tokens do :root e nos wrappers de UI, mantendo legibilidade, foco e feedback de estado.",
    [header, ...tableRows, ruleBox],
    720,
    892,
  );
}

// 3) PAP-A-163: Primitives da UI
function primitivesCard(c, a) {
  const item = (title, token, detail, preview) =>
    col(`Prim · ${title}`, { w: "fill", gap: 8, pad: 12, radius: 10, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
      row(`Prim · ${title} · topo`, { w: "fill", gap: 8 }, [
        T(`Prim · ${title} · t`, title, { width: "fill", fontSize: 13, fontWeight: 700, color: c.ink }),
        pill(`Prim · ${title} · tok`, token, c.panel, a.selectInk, c.line),
      ]),
      T(`Prim · ${title} · d`, detail, { width: "fill", fontSize: 12, lineHeight: 1.35, color: c.muted }),
      preview,
    ]);

  // Mini visual 1: Popover / Menu / Select / Combobox
  const popupPreview = row("Prev · popup", { w: "fill", gap: 12, pad: 10, radius: 8, fill: c.panel }, [
    col("Prev · popup · start", { w: 210, gap: 4, pad: 10, radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
      T("Prev · p1 · l", "data-starting-style", { fontSize: 12, fontWeight: 600, color: c.muted }),
      T("Prev · p1 · v", "opacity: 0 · scale 0.96", { fontSize: 12, color: c.muted }),
      T("Prev · p1 · o", "offset 4px (data-side)", { fontSize: 12, color: c.muted }),
    ]),
    T("Prev · seta1", "->", { fontSize: 14, fontWeight: 700, color: a.selectInk }),
    col("Prev · popup · open", { w: "fill", gap: 4, pad: 8, radius: 8, fill: c.tile, stroke: { color: a.selectFill, width: 1.5 }, shadow: { x: 0, y: 6, blur: 16, color: c.shadow } }, [
      row("Prev · m1", { w: "fill", h: 24, pad: [0, 8, 0, 8], radius: 4, fill: c.surface }, [
        T("Prev · m1t", "Duplicar nó", { width: "fill", fontSize: 12, fontWeight: 600, color: c.ink }),
        T("Prev · m1k", "Ctrl+D", { fontSize: 12, color: c.muted }),
      ]),
      row("Prev · m2", { w: "fill", h: 24, pad: [0, 8, 0, 8], radius: 4 }, [
        T("Prev · m2t", "Agrupar seleção", { width: "fill", fontSize: 12, color: c.ink }),
        T("Prev · m2k", "Ctrl+G", { fontSize: 12, color: c.muted }),
      ]),
    ]),
  ]);

  // Mini visual 2: Dialog & AlertDialog
  const dialogPreview = row("Prev · dialog", { w: "fill", gap: 12, align: "start", pad: 10, radius: 8, fill: c.panel }, [
    col("Prev · dlg · card", { w: 230, gap: 6, pad: 10, radius: 10, fill: c.tile, stroke: { color: c.line, width: 1 }, shadow: { x: 0, y: 8, blur: 20, color: c.shadow } }, [
      T("Prev · dlg · t", "Exportar prancha", { fontSize: 12, fontWeight: 700, color: c.ink }),
      T("Prev · dlg · d", "Backdrop + card scale 0.96 -> 1 e Y 6px -> 0", { width: 208, fontSize: 12, lineHeight: 1.35, color: c.muted }),
    ]),
    col("Prev · dlg · notas", { w: 380, gap: 4 }, [
      T("Prev · dlg · n1", "DialogBackdrop: opacity 220ms ease-out", { width: 380, fontSize: 12, color: c.ink }),
      T("Prev · dlg · n2", "DialogContent: opacity, scale, Y 220ms ease-out", { width: 380, fontSize: 12, color: c.ink }),
      T("Prev · dlg · n3", "AlertDialog compartilha dialogSurfaceClasses", { width: 380, fontSize: 12, color: c.muted }),
    ]),
  ]);

  // Mini visual 3: Panel sections + Tabs + Toast
  const sectionsAndTabs = row("Prev · stack", { w: "fill", gap: 10, align: "start" }, [
    col("Prev · sec", { w: 332, gap: 6, pad: 10, radius: 8, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
      row("Prev · sec · h", { w: "fill", gap: 6 }, [
        { type: "path", name: "Prev · chev", width: 12, height: 12, viewBox: [0, 0, 24, 24], d: "M6 9 L12 15 L18 9", stroke: { color: a.selectInk, width: 2 } },
        T("Prev · sec · t", "APARÊNCIA", { width: "fill", fontSize: 12, fontWeight: 700, color: c.ink }),
        T("Prev · sec · r", "90deg · 120ms", { fontSize: 12, color: a.selectInk }),
      ]),
      T("Prev · sec · b", "Altura --collapsible-panel-height em 220ms + FLIP reorder (220ms).", { width: 310, fontSize: 12, lineHeight: 1.35, color: c.muted }),
    ]),
    col("Prev · tabs", { w: 332, gap: 6, pad: 10, radius: 8, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
      row("Prev · tabs · list", { w: "fill", h: 28, pad: 2, gap: 2, radius: 6, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
        row("Prev · t1", { w: "fill", h: 22, radius: 4, fill: c.tile, stroke: { color: c.line, width: 1 }, pad: [0, 8, 0, 8] }, [
          T("Prev · t1l", "Design", { fontSize: 12, fontWeight: 600, color: c.ink }),
        ]),
        row("Prev · t2", { w: "fill", h: 22, radius: 4, pad: [0, 8, 0, 8] }, [
          T("Prev · t2l", "Código", { fontSize: 12, color: c.muted }),
        ]),
      ]),
      T("Prev · tabs · b", "Indicador desliza em 160ms; TabsPanel entra com fade curto (120ms).", { width: 310, fontSize: 12, lineHeight: 1.35, color: c.muted }),
    ]),
  ]);

  const toastAndPerf = row("Prev · toast-perf", { w: "fill", gap: 10, align: "start" }, [
    col("Prev · toast", { w: 416, gap: 6, pad: 10, radius: 8, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
      row("Prev · toast · r", { w: "fill", gap: 8 }, [
        { type: "ellipse", name: "Prev · toast · dot", width: 8, height: 8, fill: a.greenBar },
        T("Prev · toast · t", "Toast stack: 280ms ease-standard", { width: "fill", fontSize: 12, fontWeight: 600, color: c.ink }),
      ]),
      row("Prev · toast · barbg", { w: "fill", h: 3, radius: 999, fill: c.surface }, [
        { type: "rect", name: "Prev · toast · bar", width: 180, height: 3, radius: 999, fill: a.greenBar },
      ]),
      T("Prev · toast · d", "Arraste desliga transição (data-swiping); barra pausa no hover.", { width: 394, fontSize: 12, lineHeight: 1.35, color: c.muted }),
    ]),
    col("Prev · perf", { w: 248, gap: 4, pad: 10, radius: 8, fill: a.greenBg }, [
      T("Prev · perf · t", "Custo extra de render: 0", { fontSize: 12, fontWeight: 700, color: a.greenInk }),
      T("Prev · perf · d", "100% CSS em ui/*.tsx. Validado por editor.perf.test.tsx.", { width: 228, fontSize: 12, lineHeight: 1.35, color: c.ink }),
    ]),
  ]);

  return sectionCard(
    c,
    a,
    "Card 3 · PAP-A-163 Primitives UI",
    "PAP-A-163",
    "Motion nos primitives da UI (Popover, Menu, Dialog, Toast, Seções, Tabs)",
    "Todas as superfícies passam a consumir os tokens --motion-*, incluindo Menu, Select e Combobox que antes não tinham transição de entrada/saída.",
    [
      item("Popover, Menu, Select e Combobox", "--motion-base (160ms)", "Entrada com opacity + scale(0.96) + 4px na direção do data-side; saída suave sem atrasar cliques.", popupPreview),
      item("Dialog e AlertDialog", "--motion-slow (220ms)", "Backdrop e superfície sincronizados em --motion-slow com ease-out e assentamento vertical de 6px.", dialogPreview),
      sectionsAndTabs,
      toastAndPerf,
    ],
  );
}

// 4) PAP-A-164: Micro-interações no canvas
function canvasCard(c, a) {
  const miniCanvas = (name, title, badgeLabel, badgeBg, badgeFg, scene, desc) =>
    col(name, { w: "fill", gap: 8, pad: 12, radius: 10, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
      row(`${name} · topo`, { w: "fill", gap: 8 }, [
        T(`${name} · t`, title, { width: "fill", fontSize: 13, fontWeight: 700, color: c.ink }),
        pill(`${name} · b`, badgeLabel, badgeBg, badgeFg),
      ]),
      row(`${name} · cena`, { w: "fill", align: "start", gap: 14, pad: 14, radius: 8, fill: a.canvasBg, stroke: { color: a.canvasGrid, width: 1 } }, scene),
      T(`${name} · d`, desc, { width: "fill", fontSize: 12, lineHeight: 1.35, color: c.muted }),
    ]);

  // 1) BuildReplay: node at opacity 1 + animated agent outline ring
  const buildScene = [
    col("Canvas · build · outer", { w: 226, pad: 4, radius: 10, stroke: { color: a.agent1, width: 2 } }, [
      col("Canvas · build · node", { w: "fill", pad: 10, gap: 4, radius: 6, fill: c.tile, stroke: { color: c.line, width: 1 } }, [
        T("Canvas · build · nt", "Card criado pelo agente", { fontSize: 12, fontWeight: 700, color: c.ink }),
        T("Canvas · build · ns", "opacity: 1 imediato (DOM + WASM)", { fontSize: 12, color: c.muted }),
      ]),
    ]),
    col("Canvas · build · label", { w: 380, gap: 6 }, [
      pill("Canvas · build · ag", "claude", a.agent1, a.agent1Ink),
      T("Canvas · build · note", "Só o overlay [data-build-outline] pulsa (220ms ease-out). Zero atraso no nó.", { width: 380, fontSize: 12, lineHeight: 1.35, color: c.ink }),
    ]),
  ];

  // 2) Pins: pop-in, hover/press, claimed pulse
  const pinScene = [
    col("Canvas · pin · open", { w: 170, gap: 6, pad: 10, radius: 8, fill: c.tile, stroke: { color: a.action, width: 1.5 } }, [
      row("Canvas · pin · otop", { w: "fill", gap: 8 }, [
        row("Canvas · pin · b1", { w: 24, h: 24, radius: 999, fill: a.action, pad: [0, 8, 0, 8] }, [
          T("Canvas · pin · b1t", "1", { fontSize: 12, fontWeight: 700, color: a.onAction }),
        ]),
        T("Canvas · pin · o1", "Novo pin", { fontSize: 12, fontWeight: 600, color: c.ink }),
      ]),
      T("Canvas · pin · o2", "pop 0.88 -> 1 (160ms)", { fontSize: 12, color: c.muted }),
    ]),
    col("Canvas · pin · claim", { w: 176, gap: 6, pad: 10, radius: 8, fill: c.tile, stroke: { color: a.agent1, width: 1.5 } }, [
      row("Canvas · pin · ctop", { w: "fill", gap: 8 }, [
        row("Canvas · pin · b2", { w: 24, h: 24, radius: 999, fill: a.agent1, pad: [0, 8, 0, 8] }, [
          T("Canvas · pin · b2t", "2", { fontSize: 12, fontWeight: 700, color: a.agent1Ink }),
        ]),
        T("Canvas · pin · c1", "Em edição", { fontSize: 12, fontWeight: 600, color: c.ink }),
      ]),
      T("Canvas · pin · c2", "halo suave (off RM)", { fontSize: 12, color: c.muted }),
    ]),
    col("Canvas · pin · sel", { w: 246, gap: 4 }, [
      T("Canvas · pin · s1", "Hover: scale 1.10 (120ms)", { width: 246, fontSize: 12, fontWeight: 600, color: c.ink }),
      T("Canvas · pin · s2", "Active: scale 0.95 (120ms)", { width: 246, fontSize: 12, color: c.muted }),
      T("Canvas · pin · s3", "Selecionado: anel ciano suave", { width: 246, fontSize: 12, color: a.selectInk }),
    ]),
  ];

  // 3) Selection + Hover outline
  const selectionScene = [
    col("Canvas · hover · box", { w: 162, pad: 10, gap: 4, radius: 6, fill: c.tile, stroke: { color: a.infoBorder, width: 1 } }, [
      T("Canvas · hover · t", "HoverOutline", { fontSize: 12, fontWeight: 600, color: a.selectInk }),
      T("Canvas · hover · d", "fade 120ms ao entrar", { fontSize: 12, color: c.muted }),
    ]),
    col("Canvas · select · box", { w: 186, pad: 10, gap: 4, radius: 6, fill: c.tile, stroke: { color: a.selectFill, width: 2 } }, [
      T("Canvas · select · t", "SelectionOutline", { fontSize: 12, fontWeight: 700, color: c.ink }),
      T("Canvas · select · d", "posição 0ms · fade 0.55->1", { fontSize: 12, color: c.muted }),
    ]),
    col("Canvas · sel · note", { w: 244, gap: 4 }, [
      T("Canvas · sel · n1", "Nunca interpola x/y/w/h", { width: 244, fontSize: 12, fontWeight: 700, color: c.ink }),
      T("Canvas · sel · n2", "Arraste e zoom seguem o ponteiro em 0ms.", { width: 244, fontSize: 12, lineHeight: 1.35, color: c.muted }),
    ]),
  ];

  // 4) Handles + Handle hints
  const handlesScene = [
    col("Canvas · h · box", { w: 178, pad: 10, gap: 6, radius: 4, fill: c.tile, stroke: { color: a.selectFill, width: 1.5 } }, [
      row("Canvas · h · top", { w: "fill", gap: 6 }, [
        { type: "rect", name: "Canvas · h · nw", width: 10, height: 10, radius: 2, fill: a.selectFill },
        T("Canvas · h · hot", "alça ativa (1.25x)", { fontSize: 12, fontWeight: 700, color: a.selectInk }),
      ]),
      row("Canvas · h · bot", { w: "fill", gap: 6 }, [
        { type: "rect", name: "Canvas · h · se", width: 8, height: 8, radius: 2, fill: c.panel, stroke: { color: a.selectFill, width: 1.5 } },
        T("Canvas · h · idle", "repouso (1.0x)", { fontSize: 12, color: c.muted }),
      ]),
    ]),
    col("Canvas · h · pillcol", { w: 426, gap: 6 }, [
      row("Canvas · h · pill", { h: 24, pad: [0, 8, 0, 8], radius: 6, fill: a.selectFill }, [
        T("Canvas · h · pillt", "320 × 180", { fontSize: 12, fontWeight: 700, color: c.onSelect }),
      ]),
      T("Canvas · h · desc", "Alças (canto e rotação) escalam para 1.25x com preenchimento ciano em 120ms; arco de rotação e pílula HintLabel entram com fade + 2px.", { width: 426, fontSize: 12, lineHeight: 1.35, color: c.ink }),
    ]),
  ];

  return sectionCard(
    c,
    a,
    "Card 4 · PAP-A-164 Canvas",
    "PAP-A-164",
    "Micro-interações no canvas (nunca atrasar conteúdo — PAP-A-064)",
    "Todas rodam na camada de overlays do canvas via CSS puro (sem setState em hot paths e sem atrasar a pintura DOM/WASM dos nós).",
    [
      miniCanvas(
        "Micro · build",
        "1. Nós criados por agentes (BuildReplay)",
        "PAP-A-064 intacto",
        a.greenBg,
        a.greenInk,
        buildScene,
        "O nó criado aparece pronto no mesmo frame. Apenas o anel de overlay [data-build-outline] faz o pulso de chegada na cor do agente.",
      ),
      miniCanvas(
        "Micro · pins",
        "2. Pins no canvas (Pin + Pins overlay)",
        "120ms / 160ms",
        a.infoBg,
        a.selectInk,
        pinScene,
        "Entrada pop-in ao criar, feedback táctil no hover/clique e pulso discreto no estado claimed enquanto o agente trabalha.",
      ),
      miniCanvas(
        "Micro · sel",
        "3. Seleção e contorno de hover",
        "0ms posição · 120ms fade",
        a.infoBg,
        a.selectInk,
        selectionScene,
        "Apenas opacidade na entrada; coordenadas x/y/largura/altura nunca usam transição para manter arraste e zoom colados ao cursor.",
      ),
      miniCanvas(
        "Micro · handles",
        "4. Alças de redimensionamento, rotação e dicas",
        "120ms ease-out",
        a.infoBg,
        a.selectInk,
        handlesScene,
        "Escala e preenchimento no data-hot de cantos/rotação; revelação suave do arco de rotação e da pílula HintLabel.",
      ),
    ],
    720,
    996,
  );
}

function boardOf(themeName) {
  const c = THEMES[themeName];
  const a = ACCENT[themeName];
  return col(`${PAGE} · ${c.suffix}`, { w: "hug", gap: 28, pad: 48, fill: c.bg }, [
    col("Cabeçalho", { w: 1480, gap: 8 }, [
      T("Cabeçalho · rótulo", `PAP-A-162 · PAP-A-163 · PAP-A-164 · ${c.suffix.toUpperCase()}`, {
        fontSize: 12,
        fontWeight: 700,
        color: a.selectInk,
        letterSpacing: 1,
      }),
      T("Cabeçalho · título", "Motion & micro-interações — Tokens, Primitives e Canvas", {
        fontSize: 28,
        fontWeight: 700,
        color: c.ink,
      }),
      note(
        c,
        "Cabeçalho · texto",
        "Sistema unificado de movimento do Paprika: tokens --motion-* no tema, respeito estrito a prefers-reduced-motion, transições CSS com zero custo extra nos primitives da UI e micro-interações no canvas que nunca atrasam conteúdo.",
      ),
    ]),
    row("Linha 1 · PAP-A-162", { gap: 40, align: "start" }, [tokensCard(c, a), reducedMotionCard(c, a)]),
    row("Linha 2 · PAP-A-163 e PAP-A-164", { gap: 40, align: "start" }, [primitivesCard(c, a), canvasCard(c, a)]),
  ]);
}

try {
  const { pageId, roots } = await redrawBoardPage(call, PAGE, [
    { tree: boardOf("light"), label: `${PAGE} claro`, suffix: "claro" },
    { tree: boardOf("dark"), label: `${PAGE} escuro`, suffix: "escuro" },
  ]);
  console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id) })).slice(0, 4000));
  if (args.png === "sim") await saveBoardShots(call, TICKET, roots, (r) => `01-motion-${r.suffix}.png`);
  console.log(JSON.stringify({ pageId, roots }));
} finally {
  await close();
}
