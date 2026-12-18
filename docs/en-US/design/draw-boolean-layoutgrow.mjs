#!/usr/bin/env node
// Prancha "PAP-A-094 & PAP-A-054 — Operações booleanas no canvas e layoutGrow no inspetor":
// 1. Seção Combinar (União, Subtrair, Interseção, Excluir) no MultiPanel do inspetor.
// 2. Submenu Combinar no menu de contexto do canvas ao selecionar 2+ formas combináveis.
// 3. Controle Crescer (layoutGrow, 0–1000) na seção Posição para filhos de auto-layout row/column,
//    com estado ativo e estado desabilitado + nota quando o eixo principal está em "fill".
//
// Uso:
//   node docs/en-US/design/draw-boolean-layoutgrow.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { chevron, menu, menuItem, note, section, sep, THEMES } from "./board-kit.mjs";

export const TICKET = "PAP-A-094";
export const PAGE = "Booleanas e layoutGrow (PAP-A-094, PAP-A-054)";

const ACCENT = {
  light: {
    brand: "#C43D27",
    selectInk: "#167683",
    infoBg: "#E0F2F5",
    infoBorder: "#1FA3B5",
    badgeBg: "#EFE6D5",
    badgeInk: "#4E3E35",
  },
  dark: {
    brand: "#C43D27",
    selectInk: "#4CC7D8",
    infoBg: "#274456",
    infoBorder: "#4CC7D8",
    badgeBg: "#2C3350",
    badgeInk: "#C9D0E6",
  },
};

// Lucide-style 24x24 geometric boolean icons
const ICON_UNION = "M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4h4a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-4H5a2 2 0 0 1-2-2Z";
const ICON_SUBTRACT = "M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4H9v6H5a2 2 0 0 1-2-2Z M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z";
const ICON_INTERSECT = "M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M9 11a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2Z";
const ICON_EXCLUDE = "M4 4h10v10H4Z M10 10h10v10H10Z";
const ICON_RECT = "M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z";
const ICON_CIRCLE = "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20Z";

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

function boolBtn(c, name, label, d, hot = false) {
  return row(
    name,
    {
      w: "fill",
      h: 32,
      gap: 6,
      pad: [0, 10, 0, 10],
      radius: 7,
      fill: hot ? c.selectSoft : c.surface,
      stroke: { color: hot ? c.select : c.line, width: hot ? 1.5 : 1 },
    },
    [
      icon(`${name} · ícone`, d, hot ? c.select : c.ink, 14),
      T(`${name} · texto`, label, { fontSize: 12, fontWeight: hot ? 600 : 500, color: c.ink }),
    ],
  );
}

function fieldBox(c, name, prefix, value, unit = "", { disabled = false, focused = false } = {}) {
  return row(
    name,
    {
      w: "fill",
      h: 34,
      gap: 6,
      pad: [0, 10, 0, 10],
      radius: 8,
      fill: disabled ? c.bg : c.surface,
      stroke: { color: focused ? c.select : c.line, width: focused ? 1.5 : 1 },
      ...(disabled ? { opacity: 0.65 } : {}),
    },
    [
      T(`${name} · prefixo`, prefix, { fontSize: 12, fontWeight: 600, color: c.muted }),
      T(`${name} · valor`, value, { width: "fill", fontSize: 13, fontWeight: 500, color: disabled ? c.muted : c.ink }),
      ...(unit ? [T(`${name} · unidade`, unit, { fontSize: 12, color: c.muted })] : []),
    ],
  );
}

function panelCard(c, title, desc, body, w = 368) {
  return col(title, { w, gap: 12, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 } }, [
    T(`${title} · título`, title, { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, `${title} · desc`, desc),
    ...body,
  ]);
}

function submenuItem(c, name, label, d, hot = false) {
  return row(
    name,
    {
      w: "fill",
      h: 30,
      gap: 8,
      pad: [0, 8, 0, 10],
      radius: 6,
      ...(hot ? { fill: c.selectSoft } : {}),
    },
    [
      icon(`${name} · ícone`, d, hot ? c.select : c.muted, 14),
      T(`${name} · rótulo`, label, { width: "fill", fontSize: 13, fontWeight: hot ? 600 : 400, color: c.ink }),
    ],
  );
}

export function buildBoard(mode) {
  const c = THEMES[mode];
  const a = ACCENT[mode];

  // Panel 1: MultiPanel Boolean section (PAP-A-094)
  const multiInspector = col(
    "MultiPanel · inspetor",
    { w: "fill", gap: 0, fill: c.panel, radius: 10, stroke: { color: c.line, width: 1 }, clip: true },
    [
      col("MultiPanel · topo", { w: "fill", gap: 8, pad: [12, 14, 12, 14] }, [
        T("MultiPanel · contagem", "2 selecionados", { fontSize: 14, fontWeight: 600, color: c.ink }),
        row("MultiPanel · ações", { w: "fill", gap: 6 }, [
          row("Btn Agrupar", { h: 28, pad: [0, 10, 0, 10], radius: 6, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
            T("Btn Agrupar · txt", "Agrupar", { fontSize: 12, fontWeight: 500, color: c.ink }),
          ]),
          row("Btn Envolver", { h: 28, pad: [0, 10, 0, 10], radius: 6, fill: a.brand }, [
            T("Btn Envolver · txt", "Envolver em quadro", { fontSize: 12, fontWeight: 600, color: "#FFFFFF" }),
          ]),
        ]),
      ]),
      hr(c, "MultiPanel · hr1"),
      section(c, "MultiPanel · sec combinar", "COMBINAR"),
      col("MultiPanel · boolean grid", { w: "fill", gap: 8, pad: [0, 14, 14, 14] }, [
        row("MultiPanel · bool row 1", { w: "fill", gap: 8 }, [
          boolBtn(c, "Bool União", "União", ICON_UNION, true),
          boolBtn(c, "Bool Subtrair", "Subtrair", ICON_SUBTRACT),
        ]),
        row("MultiPanel · bool row 2", { w: "fill", gap: 8 }, [
          boolBtn(c, "Bool Interseção", "Interseção", ICON_INTERSECT),
          boolBtn(c, "Bool Excluir", "Excluir", ICON_EXCLUDE),
        ]),
        note(c, "MultiPanel · bool nota", "Subtrair remove as formas seguintes da primeira selecionada. Um único passo de desfazer."),
      ]),
      hr(c, "MultiPanel · hr2"),
      section(c, "MultiPanel · sec alinhar", "ALINHAR"),
      row("MultiPanel · alinhar preview", { w: "fill", gap: 6, pad: [0, 14, 14, 14] }, [
        T("MultiPanel · alinhar txt", "Esquerda · Centro · Direita · Distribuir", { fontSize: 12, color: c.muted }),
      ]),
    ],
  );

  // Panel 2: Canvas Context Menu with Combine submenu (PAP-A-094)
  const canvasMenuStage = col(
    "ContextMenu · palco",
    { w: "fill", h: 368, gap: 10, pad: 14, fill: c.canvas, radius: 10, stroke: { color: c.line, width: 1 }, clip: true },
    [
      row("ContextMenu · preview shapes", { w: "fill", h: "hug", gap: 10, pad: [10, 12, 10, 12], radius: 8, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
        row("Preview · sobreposição", { w: 72, h: 48, gap: 0 }, [
          { type: "rect", name: "Preview · rect", width: 34, height: 34, radius: 6, fill: a.selectInk, opacity: 0.85 },
          { type: "ellipse", name: "Preview · ellipse", width: 34, height: 34, fill: a.brand, opacity: 0.85 },
        ]),
        col("Preview · info", { w: "fill", gap: 2 }, [
          T("Preview · titulo", "2 formas com o mesmo pai", { fontSize: 12, fontWeight: 600, color: c.ink }),
          note(c, "Preview · sub", "Retângulo, elipse, path ou shape fora de cópia vinculada"),
        ]),
      ]),
      row("ContextMenu · menus", { w: "fill", gap: 8, align: "start" }, [
        menu(
          c,
          "Menu principal",
          [
            menuItem(c, "M1 · centralizar", "Centralizar conteúdo", ["Alt+C"]),
            menuItem(c, "M2 · link", "Copiar link", ["Alt+L"]),
            row("M3 · combinar", { w: "fill", h: 30, gap: 8, pad: [0, 8, 0, 10], radius: 6, fill: c.selectSoft }, [
              T("M3 · rótulo", "Combinar", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
              chevron(c, "M3 · seta", false),
            ]),
            sep(c, "Menu · sep"),
            submenuItem(c, "M4 · camada 1", "Elipse 1", ICON_CIRCLE),
            submenuItem(c, "M5 · camada 2", "Retângulo 1", ICON_RECT),
          ],
          210,
        ),
        menu(
          c,
          "Submenu Combinar",
          [
            submenuItem(c, "S1 · união", "União", ICON_UNION, true),
            submenuItem(c, "S2 · subtrair", "Subtrair", ICON_SUBTRACT),
            submenuItem(c, "S3 · interseção", "Interseção", ICON_INTERSECT),
            submenuItem(c, "S4 · excluir", "Excluir", ICON_EXCLUDE),
          ],
          136,
        ),
      ]),
    ],
  );

  // Panel 3: PositionSection layoutGrow (PAP-A-054)
  const growInspector = col(
    "Position · inspetor",
    { w: "fill", gap: 0, fill: c.panel, radius: 10, stroke: { color: c.line, width: 1 } },
    [
      section(c, "Position · título", "POSIÇÃO"),
      col("Position · campos ativos", { w: "fill", gap: 10, pad: [0, 14, 14, 14] }, [
        row("Position · XY", { w: "fill", gap: 8 }, [
          fieldBox(c, "Campo X", "X", "0", "px"),
          fieldBox(c, "Campo Y", "Y", "0", "px"),
        ]),
        row("Position · WH", { w: "fill", gap: 8 }, [
          fieldBox(c, "Campo L", "L", "120", "px"),
          fieldBox(c, "Campo A", "A", "hug"),
        ]),
        col("Position · crescer ativo", { w: "fill", gap: 4 }, [
          T("Grow · rótulo", "Crescer (flex-grow)", { fontSize: 12, fontWeight: 600, color: c.muted }),
          fieldBox(c, "Campo Grow", "G", "2", "", { focused: true }),
          note(c, "Grow · nota ativo", "Filho de auto-layout linha/coluna. 0 = não cresce; 1–1000 = proporção do espaço livre."),
        ]),
      ]),
      hr(c, "Position · hr"),
      col("Position · estado fill", { w: "fill", gap: 8, pad: [12, 14, 16, 14] }, [
        T("Grow fill · título", "Quando o eixo principal está em \"fill\"", { fontSize: 12, fontWeight: 600, color: c.ink }),
        fieldBox(c, "Campo Grow desabilitado", "G", "0", "", { disabled: true }),
        row("Grow fill · aviso", { w: "fill", pad: [8, 10, 8, 10], radius: 8, fill: a.infoBg, stroke: { color: a.infoBorder, width: 1 } }, [
          T("Grow fill · aviso txt", "Largura está em \"fill\" e já ocupa o espaço disponível no eixo principal.", {
            width: "fill",
            fontSize: 12,
            lineHeight: 1.4,
            color: c.ink,
          }),
        ]),
      ]),
    ],
  );

  return col(
    `PAP-A-094 & PAP-A-054 · ${c.suffix}`,
    { w: 1272, gap: 22, pad: 32, fill: c.bg },
    [
      col("Cabeçalho", { w: "fill", gap: 6 }, [
        row("Cabeçalho · tags", { gap: 8 }, [
          row("Tag 094", { h: 22, pad: [0, 8, 0, 8], radius: 999, fill: a.badgeBg }, [
            T("Tag 094 · txt", "PAP-A-094", { fontSize: 12, fontWeight: 700, color: a.badgeInk }),
          ]),
          row("Tag 054", { h: 22, pad: [0, 8, 0, 8], radius: 999, fill: a.badgeBg }, [
            T("Tag 054 · txt", "PAP-A-054", { fontSize: 12, fontWeight: 700, color: a.badgeInk }),
          ]),
        ]),
        T("Título", "Operações booleanas no canvas e layoutGrow no inspetor", {
          width: "fill",
          fontSize: 22,
          fontWeight: 700,
          color: c.ink,
        }),
        note(
          c,
          "Subtítulo",
          "Operações booleanas (combine_paths) acessíveis no inspetor de seleção múltipla e no menu de contexto do canvas em um passo de desfazer; controle Crescer (layoutGrow) na seção Posição para filhos em fluxo de quadros row/column.",
        ),
      ]),
      row("Colunas", { w: "fill", gap: 20, align: "start" }, [
        panelCard(
          c,
          "1 · Inspetor — seleção múltipla",
          "Aparece quando 2+ nós selecionados são path/rect/ellipse/shape com o mesmo pai e fora de cópia vinculada.",
          [multiInspector],
          360,
        ),
        panelCard(
          c,
          "2 · Canvas — menu de contexto",
          "Submenu Combinar com as mesmas 4 operações sobre a seleção combinável atual.",
          [canvasMenuStage],
          444,
        ),
        panelCard(
          c,
          "3 · Inspetor — layoutGrow",
          "Visível em filhos de auto-layout row/column (não absolutos). Desabilitado com aviso quando o eixo principal é fill.",
          [growInspector],
          360,
        ),
      ]),
    ],
  );
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));
if (isMain) {
  const args = boardArgs("node docs/en-US/design/draw-boolean-layoutgrow.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]");
  const { call, close } = await connectBoard("paprika-design-boolean-layoutgrow", args.url, args.workspace);
  try {
    const boards = [
      { mode: "light", suffix: "claro", tree: buildBoard("light"), label: "PAP-A-094/054 claro" },
      { mode: "dark", suffix: "escuro", tree: buildBoard("dark"), label: "PAP-A-094/054 escuro" },
    ];
    const { roots } = await redrawBoardPage(call, PAGE, boards);
    console.log("Drawn roots:", roots.map((r) => `${r.suffix}=${r.id}`).join(", "));
    for (const r of roots) {
      const lint = await call("lint_design", { rootId: r.id });
      console.log(`lint (${r.suffix}):`, textOf(lint).slice(0, 300));
    }
    if (args.png) {
      await saveBoardShots(call, TICKET, roots, (r) => `boolean-layoutgrow-${r.suffix}.png`);
    }
  } finally {
    await close();
  }
}
