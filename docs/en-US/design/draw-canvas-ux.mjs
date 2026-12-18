#!/usr/bin/env node
// Prancha "Track A · UX do Canvas e Inspetor (PAP-A-090, Modo Foco, Nudge, Alt-arraste, Cores da seleção)":
// 1. Modo foco (Ctrl+\) com pílula de saída + popover de passo de nudge (1/10 px) na barra de zoom.
// 2. Duplicar arrastando com Alt (dica "Duplicar · Alt" sem commits no pointermove).
// 3. Painel Cores da seleção no inspetor com contagens e troca em lote (1 passo de undo).
// 4. Botão Código no replay de construção ao vivo (PAP-A-090) abrindo painel JSX ao vivo.
//
// Uso:
//   node docs/en-US/design/draw-canvas-ux.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { kbd, note, section, THEMES } from "./board-kit.mjs";

export const TICKET = "PAP-A-090";
export const PAGE = "Canvas UX e Código no build replay (PAP-A-090)";

const ACCENT = {
  light: {
    brand: "#C43D27",
    selectInk: "#167683",
    infoBg: "#E0F2F5",
    infoBorder: "#1FA3B5",
    badgeBg: "#EFE6D5",
    badgeInk: "#4E3E35",
    agent: "#167683",
    agentInk: "#FFFFFF",
    codeBg: "#F6EEDF",
  },
  dark: {
    brand: "#C43D27",
    selectInk: "#4CC7D8",
    infoBg: "#274456",
    infoBorder: "#4CC7D8",
    badgeBg: "#2C3350",
    badgeInk: "#C9D0E6",
    agent: "#4CC7D8",
    agentInk: "#141827",
    codeBg: "#141827",
  },
};

const ICON_CODE = "M16 18l6-6-6-6 M8 6l-6 6 6 6";
const ICON_FOCUS = "M8 3H5a2 2 0 0 0-2 2v3 M21 8V5a2 2 0 0 0-2-2h-3 M3 16v3a2 2 0 0 0 2 2h3 M16 21h3a2 2 0 0 0 2-2v-3";
const ICON_COPY = "M8 8h12v12H8Z M4 16V4h12";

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

const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });

function cardShell(c, title, desc, body, w = 590) {
  return col(title, { w, gap: 12, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 } }, [
    T(`${title} · título`, title, { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, `${title} · desc`, desc),
    ...body,
  ]);
}

function colorRow(c, a, name, swatch, label, count) {
  return row(
    name,
    { w: "fill", h: 36, gap: 10, pad: [0, 10, 0, 10], radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } },
    [
      { type: "rect", name: `${name} · swatch`, width: 18, height: 18, radius: 4, fill: swatch, stroke: { color: c.line, width: 1 } },
      T(`${name} · label`, label, { width: "fill", fontSize: 13, fontWeight: 500, color: c.ink }),
      row(`${name} · count`, { h: 20, pad: [0, 7, 0, 7], radius: 999, fill: a.badgeBg }, [
        T(`${name} · count txt`, count, { fontSize: 12, fontWeight: 600, color: a.badgeInk }),
      ]),
    ],
  );
}

export function buildBoard(mode) {
  const c = THEMES[mode];
  const a = ACCENT[mode];

  // Card 1: Focus mode + Nudge step in ZoomBar
  const focusAndNudge = col("Foco + Nudge · palco", { w: "fill", gap: 12, pad: 14, fill: c.canvas, radius: 10, stroke: { color: c.line, width: 1 } }, [
    row("Foco · pílula topo", { w: "fill", gap: 8, pad: [6, 10, 6, 10], radius: 999, fill: c.panel, stroke: { color: c.line, width: 1 }, shadow: { x: 0, y: 6, blur: 18, color: c.shadow } }, [
      icon("Foco · ico", ICON_FOCUS, a.selectInk, 14),
      T("Foco · txt", "Modo foco ativo", { width: "fill", fontSize: 12, fontWeight: 600, color: c.ink }),
      row("Foco · sair", { h: 24, pad: [0, 10, 0, 10], radius: 999, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
        T("Foco · sair txt", "Sair", { fontSize: 12, fontWeight: 600, color: c.ink }),
      ]),
      kbd(c, "Foco · kbd", "Ctrl+\\"),
    ]),
    row("Zoom + Nudge · linha", { w: "fill", gap: 12, align: "end" }, [
      col("Nudge · popover", { w: 232, gap: 10, pad: 12, fill: c.panel, radius: 10, stroke: { color: c.line, width: 1 }, shadow: { x: 0, y: 8, blur: 20, color: c.shadow } }, [
        T("Nudge · titulo", "Passo das setas (nudge)", { fontSize: 12, fontWeight: 700, color: c.ink }),
        row("Nudge · campos", { w: "fill", gap: 8 }, [
          col("Nudge · pequeno", { w: "fill", gap: 4 }, [
            T("Nudge · peq lbl", "Pequeno", { fontSize: 12, color: c.muted }),
            row("Nudge · peq box", { w: "fill", h: 32, pad: [0, 8, 0, 8], radius: 6, fill: c.surface, stroke: { color: c.select, width: 1.5 } }, [
              T("Nudge · peq val", "2", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
              T("Nudge · peq px", "px", { fontSize: 12, color: c.muted }),
            ]),
          ]),
          col("Nudge · grande", { w: "fill", gap: 4 }, [
            T("Nudge · grd lbl", "Shift", { fontSize: 12, color: c.muted }),
            row("Nudge · grd box", { w: "fill", h: 32, pad: [0, 8, 0, 8], radius: 6, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
              T("Nudge · grd val", "8", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
              T("Nudge · grd px", "px", { fontSize: 12, color: c.muted }),
            ]),
          ]),
        ]),
        note(c, "Nudge · nota", "Salvo localmente no navegador (paprika.nudge)."),
      ]),
      col("ZoomBar · barra", { w: "fill", gap: 8 }, [
        row("ZoomBar · controles", { w: "fill", h: 36, gap: 6, pad: [0, 8, 0, 8], radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
          T("ZoomBar · pct", "100%", { fontSize: 12, fontWeight: 600, color: c.ink }),
          row("ZoomBar · nudge btn", { h: 24, pad: [0, 8, 0, 8], radius: 6, fill: c.selectSoft, stroke: { color: c.select, width: 1 } }, [
            T("ZoomBar · nudge txt", "2/8 px", { fontSize: 12, fontWeight: 600, color: c.ink }),
          ]),
          row("ZoomBar · foco btn", { h: 24, pad: [0, 6, 0, 6], radius: 6, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
            icon("ZoomBar · foco ico", ICON_FOCUS, c.ink, 13),
          ]),
        ]),
        note(c, "ZoomBar · desc", "Nudge e foco agrupados na barra de zoom."),
      ]),
    ]),
  ]);

  // Card 2: Alt-drag duplicate
  const altDrag = col("AltDrag · palco", { w: "fill", gap: 12, pad: 14, fill: c.canvas, radius: 10, stroke: { color: c.line, width: 1 } }, [
    row("AltDrag · cena", { w: "fill", gap: 20, pad: [12, 16, 12, 16], align: "center" }, [
      col("AltDrag · original", { w: 150, h: 96, gap: 4, pad: 12, radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
        T("Orig · titulo", "Card original", { fontSize: 12, fontWeight: 600, color: c.ink }),
        note(c, "Orig · sub", "Permanece no lugar"),
      ]),
      col("AltDrag · clone wrap", { w: "fill", gap: 6 }, [
        row("AltDrag · dica", { h: 24, gap: 6, pad: [0, 10, 0, 10], radius: 999, fill: a.agent }, [
          T("AltDrag · dica txt", "Duplicar · Alt", { fontSize: 12, fontWeight: 700, color: a.agentInk }),
        ]),
        col("AltDrag · clone", { w: 180, h: 96, gap: 4, pad: 12, radius: 10, fill: c.selectSoft, stroke: { color: c.select, width: 1.5 } }, [
          T("Clone · titulo", "Cópia ao soltar", { fontSize: 12, fontWeight: 600, color: c.ink }),
          T("Clone · sub", "1 op create · seleciona cópias", { width: "fill", fontSize: 12, lineHeight: 1.45, color: c.ink }),
        ]),
      ]),
    ]),
    note(c, "AltDrag · nota", "Segurar Alt (Option no macOS) antes ou durante o arraste duplica a seleção na posição solta sem mutar os originais e com zero commits React no pointermove."),
  ]);

  // Card 3: Selection colors panel
  const selColors = col("SelectionColors · inspetor", { w: "fill", gap: 0, fill: c.panel, radius: 10, stroke: { color: c.line, width: 1 } }, [
    section(c, "SelectionColors · sec", "CORES DA SELEÇÃO"),
    col("SelectionColors · lista", { w: "fill", gap: 8, pad: [0, 14, 14, 14] }, [
      colorRow(c, a, "Cor 1", "#C43D27", "$brand", "4"),
      colorRow(c, a, "Cor 2", "#1FA3B5", "#1FA3B5", "2"),
      colorRow(c, a, "Cor 3", "#2A1A14", "#2A1A14", "1"),
      note(c, "SelectionColors · nota", "Varre fill, borda, texto, gradiente, sombra e trechos nos nós selecionados e seus filhos. Alterar uma cor atualiza todos os usos em 1 passo de desfazer."),
    ]),
  ]);

  // Card 4: PAP-A-090 Build-replay Code button & live JSX panel
  const buildReplayCode = col("BuildCode · palco", { w: "fill", gap: 12, pad: 14, fill: c.canvas, radius: 10, stroke: { color: c.line, width: 1 } }, [
    row("BuildCode · split", { w: "fill", gap: 14, align: "start" }, [
      col("BuildCode · frame wrap", { w: 210, gap: 6 }, [
        row("BuildCode · header pill", { gap: 6 }, [
          row("BuildCode · working", { h: 24, pad: [0, 8, 0, 8], radius: 6, fill: a.agent }, [
            T("Working · txt", "trabalhando…", { fontSize: 12, fontWeight: 600, color: a.agentInk }),
          ]),
          row("BuildCode · btn", { h: 24, gap: 4, pad: [0, 8, 0, 8], radius: 6, fill: c.panel, stroke: { color: c.select, width: 1.5 } }, [
            icon("Code · ico", ICON_CODE, c.ink, 12),
            T("Code · txt", "Código", { fontSize: 12, fontWeight: 600, color: c.ink }),
          ]),
        ]),
        col("BuildCode · frame", { w: "fill", h: 144, gap: 8, pad: 12, radius: 8, fill: c.panel, stroke: { color: a.agent, width: 2 } }, [
          { type: "rect", name: "Build · bar 1", width: "fill", height: 22, radius: 4, fill: "#3B82F6" },
          T("Build · txt row", "BuildLiveRow", { fontSize: 12, fontWeight: 600, color: c.ink }),
          { type: "rect", name: "Build · bar 2", width: "fill", height: 22, radius: 4, fill: "#10B981" },
        ]),
      ]),
      col("BuildCode · panel", { w: "fill", gap: 0, fill: c.panel, radius: 10, stroke: { color: c.line, width: 1 }, shadow: { x: 0, y: 8, blur: 20, color: c.shadow } }, [
        row("CodePanel · top", { w: "fill", h: 36, gap: 8, pad: [0, 10, 0, 12] }, [
          T("CodePanel · title", "Build live · JSX", { width: "fill", fontSize: 12, fontWeight: 700, color: c.ink }),
          row("CodePanel · copy", { h: 24, gap: 4, pad: [0, 8, 0, 8], radius: 6, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
            icon("Copy · ico", ICON_COPY, c.ink, 12),
            T("Copy · txt", "Copiar", { fontSize: 12, fontWeight: 500, color: c.ink }),
          ]),
        ]),
        hr(c, "CodePanel · hr"),
        col("CodePanel · pre", { w: "fill", gap: 2, pad: 10, fill: a.codeBg }, [
          T("Code · l1", "export function BuildLive() {", { fontSize: 12, color: c.ink }),
          T("Code · l2", "  return <div>BuildLiveRow</div>;", { fontSize: 12, color: a.selectInk }),
          T("Code · l3", "}", { fontSize: 12, color: c.ink }),
        ]),
      ]),
    ]),
    note(c, "BuildCode · nota", "Botão acessível (role=button, fora de aria-hidden) preso ao frame sendo construído pelo agente; painel atualiza ao vivo com o JSX do frame."),
  ]);

  return col(
    `Track A · Canvas UX & Build Code · ${c.suffix}`,
    { w: 1264, gap: 22, pad: 32, fill: c.bg },
    [
      col("Cabeçalho", { w: "fill", gap: 6 }, [
        row("Tags", { gap: 8 }, [
          row("Tag 090", { h: 24, pad: [0, 8, 0, 8], radius: 999, fill: a.badgeBg }, [
            T("Tag 090 · txt", "PAP-A-090", { fontSize: 12, fontWeight: 700, color: a.badgeInk }),
          ]),
          row("Tag UX", { h: 24, pad: [0, 8, 0, 8], radius: 999, fill: a.badgeBg }, [
            T("Tag UX · txt", "Track A · Canvas UX", { fontSize: 12, fontWeight: 700, color: a.badgeInk }),
          ]),
        ]),
        T("Título", "Modo foco, passo de nudge, Alt-arraste, Cores da seleção e Código no build replay", {
          width: "fill",
          fontSize: 22,
          fontWeight: 700,
          color: c.ink,
        }),
        note(
          c,
          "Subtítulo",
          "Fatia 2 da Trilha A: foco sem chrome (Ctrl+\\), passo configurável das setas, duplicação por Alt-arraste, painel Cores da seleção com edição em lote e botão Código ao vivo durante o replay de agentes.",
        ),
      ]),
      row("Linha 1", { w: "fill", gap: 20, align: "start" }, [
        cardShell(c, "1 · Modo foco e passo de nudge", "Oculta barra superior, painéis laterais e toolbar; pílula no topo permite sair. Popover de nudge na barra de zoom.", [focusAndNudge]),
        cardShell(c, "2 · Duplicar arrastando com Alt", "Segurar Alt durante o arraste clona a seleção na posição solta em um único passo de desfazer.", [altDrag]),
      ]),
      row("Linha 2", { w: "fill", gap: 20, align: "start" }, [
        cardShell(c, "3 · Painel Cores da seleção", "Agrupa todas as cores usadas na seleção múltipla, grupo ou quadro e permite trocá-las em lote.", [selColors]),
        cardShell(c, "4 · Botão Código no build replay (PAP-A-090)", "Botão interativo junto ao selo do agente abre a prévia ao vivo em JSX do frame em construção.", [buildReplayCode]),
      ]),
    ],
  );
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));
if (isMain) {
  const args = boardArgs("node docs/en-US/design/draw-canvas-ux.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]");
  const { call, close } = await connectBoard("paprika-design-canvas-ux", args.url, args.workspace);
  try {
    const boards = [
      { mode: "light", suffix: "claro", tree: buildBoard("light"), label: "Track A Canvas UX claro" },
      { mode: "dark", suffix: "escuro", tree: buildBoard("dark"), label: "Track A Canvas UX escuro" },
    ];
    const { roots } = await redrawBoardPage(call, PAGE, boards);
    console.log("Drawn roots:", roots.map((r) => `${r.suffix}=${r.id}`).join(", "));
    for (const r of roots) {
      const lint = await call("lint_design", { rootId: r.id });
      console.log(`lint (${r.suffix}):`, textOf(lint).slice(0, 320));
    }
    if (args.png) {
      await saveBoardShots(call, TICKET, roots, (r) => `canvas-ux-${r.suffix}.png`);
    }
  } finally {
    await close();
  }
}
