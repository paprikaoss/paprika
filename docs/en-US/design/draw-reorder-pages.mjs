#!/usr/bin/env node
// Prancha "PAP-A-225 — Reordenar páginas no workspace":
// Drag-and-drop de linhas no PagesPanel com DragOverlay e prévia flutuante,
// ações acessíveis por teclado (Alt+↑/↓) e menu de contexto (Mover para cima /
// Mover para baixo), e proteções com Sistema de design fixo e filtro de busca ativo.
//
// Uso:
//   node docs/en-US/design/draw-reorder-pages.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { chevron, kbd, menu, menuItem, note, sep, THEMES } from "./board-kit.mjs";

export const TICKET = "PAP-A-225";
export const PAGE = "Reordenar páginas no workspace (PAP-A-225)";

const ACCENT = {
  light: { selectInk: "#167683", infoBg: "#E0F2F5", infoBorder: "#1FA3B5", badgeBg: "#EFE6D5", badgeInk: "#4E3E35", red: "#E05A4F" },
  dark: { selectInk: "#4CC7D8", infoBg: "#274456", infoBorder: "#4CC7D8", badgeBg: "#2C3350", badgeInk: "#C9D0E6", red: "#E05A4F" },
};

const FILE = "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z M14 2v6h6";
const DS = "M12 2l5 5-5 5-5-5Z M12 12l5 5-5 5-5-5Z";
const PLUS = "M12 5v14 M5 12h14";
const SEARCH = "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z M21 21l-4.3-4.3";
const LOCK = "M7 11V7a5 5 0 0 1 10 0v4 M5 11h14v10H5Z";

const icon = (name, d, color, size = 14) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d,
  stroke: { color, width: 2 },
  strokeCap: "round",
  strokeJoin: "round",
});

const spacer = (name) => ({ type: "frame", name, width: "fill", height: "fill" });
const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });

function countPill(c, a, name, text) {
  return row(name, { h: 20, pad: [0, 7, 0, 7], radius: 999, fill: a.badgeBg }, [
    T(`${name} · texto`, text, { fontSize: 12, fontWeight: 600, color: a.badgeInk }),
  ]);
}

function sectionBar(c, a, name, title, { count = "", plus = false } = {}) {
  return row(name, { w: "fill", h: 34, gap: 6, pad: [0, 10, 0, 10] }, [
    chevron(c, `${name} · seta`, true),
    T(`${name} · título`, title, { fontSize: 12, fontWeight: 700, color: c.muted, letterSpacing: 0.6 }),
    ...(count ? [countPill(c, a, `${name} · contagem`, count)] : []),
    spacer(`${name} · espaço`),
    ...(plus ? [icon(`${name} · novo`, PLUS, c.muted, 14)] : []),
  ]);
}

function pageRow(c, a, name, label, { active = false, ds = false, dragging = false, focused = false } = {}) {
  return {
    type: "frame",
    name,
    width: "fill",
    height: 30,
    radius: 6,
    ...(active ? { fill: c.surface } : focused ? { fill: c.selectSoft, stroke: { color: a.infoBorder, width: 1.5 } } : {}),
    ...(dragging ? { opacity: 0.4 } : {}),
    layout: { mode: "row", gap: 8, padding: [0, 10, 0, active ? 7 : 10], align: "center", justify: "start", wrap: false },
    children: [
      ...(active ? [{ type: "rect", name: `${name} · barra ativa`, width: 3, height: 16, radius: 2, fill: a.red }] : []),
      icon(`${name} · ícone`, ds ? DS : FILE, ds ? a.selectInk : active ? c.ink : c.muted, 13),
      T(`${name} · nome`, label, {
        width: "fill",
        fontSize: 13,
        fontWeight: active ? 600 : 400,
        color: c.ink,
      }),
      ...(ds ? [T(`${name} · fixo`, "fixo", { fontSize: 12, color: c.muted })] : []),
    ],
  };
}

function dropLine(c, a, name) {
  return row(name, { w: "fill", h: 6, pad: [0, 6, 0, 8] }, [
    { type: "ellipse", name: `${name} · ponto`, width: 6, height: 6, fill: a.infoBorder },
    { type: "rect", name: `${name} · linha`, width: "fill", height: 2, radius: 1, fill: a.infoBorder },
  ]);
}

function panelShell(c, title, desc, body) {
  return col(title, { w: 356, gap: 12, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 } }, [
    T(`${title} · título`, title, { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, `${title} · desc`, desc),
    col(`${title} · painel`, { w: "fill", h: 456, gap: 0, fill: c.panel, radius: 10, stroke: { color: c.line, width: 1 }, clip: true }, body),
  ]);
}

export function buildBoard(mode) {
  const c = THEMES[mode];
  const a = ACCENT[mode];

  const dragPanel = panelShell(
    c,
    "1 · Arrastar e soltar no PagesPanel",
    "Arrastar uma página acima do limiar mostra a linha de inserção (DragOverlay) e uma prévia flutuante. Sistema de design fica fixo no topo.",
    [
      sectionBar(c, a, "Drag · Páginas", "PÁGINAS", { plus: true }),
      col("Drag · lista", { w: "fill", gap: 2, pad: [0, 8, 8, 8] }, [
        pageRow(c, a, "D0", "Sistema de design", { ds: true }),
        pageRow(c, a, "D1", "Capa"),
        dropLine(c, a, "Drag · indicador"),
        pageRow(c, a, "D2", "Onboarding", { active: true }),
        pageRow(c, a, "D3", "Checkout", { dragging: true }),
        pageRow(c, a, "D4", "Configurações"),
      ]),
      col("Drag · prévia wrap", { w: "fill", pad: [12, 24, 12, 34] }, [
        row(
          "Drag · prévia flutuante",
          {
            w: 224,
            h: 30,
            gap: 8,
            pad: [0, 10, 0, 10],
            radius: 6,
            fill: c.surface,
            stroke: { color: a.infoBorder, width: 1 },
            shadow: { x: 0, y: 8, blur: 18, color: c.shadow },
          },
          [
            icon("Drag · prévia ícone", FILE, c.muted, 13),
            T("Drag · prévia texto", "Checkout", { width: "fill", fontSize: 13, fontWeight: 500, color: c.ink }),
            T("Drag · prévia pos", "2º lugar", { fontSize: 12, fontWeight: 600, color: a.selectInk }),
          ],
        ),
      ]),
      spacer("Drag · fim"),
      hr(c, "Drag · hr"),
      row("Drag · dica", { w: "fill", pad: [10, 12, 10, 12], fill: a.infoBg }, [
        T("Drag · dica texto", "Soltar grava 1 passo no histórico (applyOps move). Esc cancela sem mutar o documento.", { width: "fill", fontSize: 12, lineHeight: 1.4, color: c.ink }),
      ]),
    ],
  );

  const menuPanel = panelShell(
    c,
    "2 · Menu de contexto e teclado",
    "Clique direito (ou Shift+F10) oferece Mover para cima/baixo. Alt+↑ / Alt+↓ reordena direto a página focada preservando o foco.",
    [
      sectionBar(c, a, "Menu · Páginas", "PÁGINAS", { plus: true }),
      col("Menu · lista", { w: "fill", gap: 2, pad: [0, 8, 8, 8] }, [
        pageRow(c, a, "M0", "Sistema de design", { ds: true }),
        pageRow(c, a, "M1", "Capa"),
        pageRow(c, a, "M2", "Onboarding", { active: true }),
        pageRow(c, a, "M3", "Checkout", { focused: true }),
      ]),
      col("Menu · popover wrap", { w: "fill", pad: [4, 14, 12, 44] }, [
        menu(c, "Menu · ações página", [
          menuItem(c, "MI1", "Renomear", ["F2"]),
          sep(c, "MS1"),
          menuItem(c, "MI2", "Mover para cima", ["Alt", "↑"], true),
          menuItem(c, "MI3", "Mover para baixo", ["Alt", "↓"]),
          sep(c, "MS2"),
          menuItem(c, "MI4", "Copiar link da página"),
          menuItem(c, "MI5", "Mover para uma nova biblioteca…"),
        ], 254),
      ]),
      spacer("Menu · fim"),
      hr(c, "Menu · hr"),
      row("Menu · dica", { w: "fill", pad: [10, 12, 10, 12], fill: c.surface }, [
        T("Menu · dica texto", "Desabilita Mover para cima na 1ª página e Mover para baixo na última.", { width: "fill", fontSize: 12, lineHeight: 1.4, color: c.muted }),
      ]),
    ],
  );

  const guardPanel = panelShell(
    c,
    "3 · Proteções (busca ativa e página única)",
    "Quando a busca do painel esquerdo está ativa ou há apenas uma página, a reordenação é bloqueada para evitar índices ambíguos.",
    [
      col("Guard · busca wrap", { w: "fill", pad: [10, 10, 10, 10] }, [
        row("Guard · campo busca", { w: "fill", h: 32, gap: 8, pad: [0, 10, 0, 10], radius: 8, fill: c.bg, stroke: { color: a.infoBorder, width: 1.5 } }, [
          icon("Guard · lupa", SEARCH, a.selectInk, 14),
          T("Guard · termo", "login", { width: "fill", fontSize: 13, color: c.ink }),
          kbd(c, "Guard · esc", "Esc"),
        ]),
      ]),
      hr(c, "Guard · hr1"),
      sectionBar(c, a, "Guard · Páginas filtradas", "PÁGINAS", { count: "2 / 5", plus: true }),
      col("Guard · lista filtrada", { w: "fill", gap: 2, pad: [0, 8, 10, 8] }, [
        pageRow(c, a, "G1", "Login · mobile", { active: true }),
        pageRow(c, a, "G2", "Login · recuperar senha"),
      ]),
      row("Guard · aviso filtro", { w: "fill", gap: 8, pad: [8, 12, 8, 12], fill: c.surface }, [
        icon("Guard · cadeado", LOCK, c.muted, 13),
        T("Guard · aviso texto", "Reordenação pausada durante filtro ativo.", { width: "fill", fontSize: 12, color: c.muted }),
      ]),
      hr(c, "Guard · hr2"),
      sectionBar(c, a, "Guard · Página única", "PÁGINA ÚNICA", { plus: true }),
      col("Guard · lista unica", { w: "fill", gap: 2, pad: [0, 8, 10, 8] }, [
        pageRow(c, a, "G3", "Sistema de design", { ds: true }),
        pageRow(c, a, "G4", "Página 1", { active: true }),
      ]),
      spacer("Guard · fim"),
      hr(c, "Guard · hr3"),
      row("Guard · rodapé", { w: "fill", pad: [10, 12, 10, 12], fill: a.infoBg }, [
        T("Guard · rodapé texto", "A página aberta continua ativa após reordenar; páginas ocultas de sistema (node.system) são preservadas.", { width: "fill", fontSize: 12, lineHeight: 1.4, color: c.ink }),
      ]),
    ],
  );

  const rulesBar = row("Regras de arquitetura", { w: "fill", gap: 20, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 }, align: "start" }, [
    col("Regra · drag", { w: 346, gap: 6 }, [
      T("Regra · drag título", "Arraste e animação (UI SDK)", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "Regra · drag desc", "Usa bindDrag, bindDragPreview e createAutoScroll do @ui-sdk/core + DragOverlay via variáveis CSS (0 setState por pointermove). Transição suave via useReorderMotion respeitando prefers-reduced-motion."),
    ]),
    col("Regra · teclado", { w: 346, gap: 6 }, [
      T("Regra · teclado título", "Teclado, menu e foco", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "Regra · teclado desc", "Alt+↑ e Alt+↓ no botão focado da página e itens Mover para cima/baixo no menu de contexto. O foco permanece na página movida; clique normal continua abrindo a página sem conflito com o arraste."),
    ]),
    col("Regra · core", { w: 346, gap: 6 }, [
      T("Regra · core título", "applyOps, sync e MCP", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "Regra · core desc", "Emite { op: \"move\", id, parentId: null, index } em 1 passo de desfazer nos cores TS e Go, propagado por /ws e Loro. Agentes reordenam páginas pelo mesmo caminho usando move_nodes com parentId: null."),
    ]),
  ]);

  return col(`Prancha · Reordenar páginas · ${c.suffix}`, { w: 1180, gap: 24, pad: 32, fill: c.bg }, [
    col("Cabeçalho da prancha", { w: "fill", gap: 6 }, [
      T("Rótulo", `PAP-A-225 · REORDENAR PÁGINAS NO WORKSPACE · ${c.suffix.toUpperCase()}`, { fontSize: 12, fontWeight: 700, letterSpacing: 0.8, color: a.selectInk }),
      T("Título", "Reordenação de páginas no painel esquerdo (arraste, teclado e menu)", { fontSize: 22, fontWeight: 700, color: c.ink }),
      note(c, "Resumo", "Permite organizar páginas no workspace por arrastar e soltar, atalhos Alt+↑/↓ ou menu de contexto, mantendo Sistema de design fixo e sincronizando a ordem de doc.rootIds entre humanos, agentes MCP e modo time."),
    ]),
    row("Estados do painel", { w: "fill", gap: 24, align: "start" }, [dragPanel, menuPanel, guardPanel]),
    rulesBar,
  ]);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = boardArgs("draw-reorder-pages.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
  const { call, close } = await connectBoard(TICKET, args.url, args.workspace);
  const { roots } = await redrawBoardPage(call, PAGE, [
    { tree: buildBoard("light"), label: "Prancha PAP-A-225 (claro)", suffix: "claro" },
    { tree: buildBoard("dark"), label: "Prancha PAP-A-225 (escuro)", suffix: "escuro" },
  ]);

  for (const r of roots) {
    const lint = await call("lint_design", { rootIds: [r.id] });
    console.log(`lint ${r.suffix}:`, textOf(lint).slice(0, 500));
  }

  if (args.png === "sim") {
    await saveBoardShots(call, TICKET, roots, (r) => `${r.suffix}.png`);
  }

  await close();
}
