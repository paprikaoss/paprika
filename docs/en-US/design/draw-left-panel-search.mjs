#!/usr/bin/env node
// Prancha "PAP-A-213 — Pesquisa de páginas e camadas no painel esquerdo":
// Barra de busca rápida no topo do painel esquerdo do editor cobrindo Páginas e Camadas,
// com atalho Ctrl/Cmd+K (e Ctrl/Cmd+F no editor), botão limpar, Esc para resetar,
// expansão temporária de ramos na árvore virtualizada sem alterar o estado salvo,
// e salto rápido para resultados em outras páginas.
//
// Uso:
//   node docs/en-US/design/draw-left-panel-search.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { chevron, kbd, note, THEMES } from "./board-kit.mjs";

const TICKET = "PAP-A-213";
const PAGE = "Pesquisa páginas e camadas (PAP-A-213)";
const args = boardArgs("draw-left-panel-search.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

const ACCENT = {
  light: { selectInk: "#167683", infoBg: "#E0F2F5", infoBorder: "#1FA3B5", badgeBg: "#EFE6D5", badgeInk: "#4E3E35" },
  dark: { selectInk: "#4CC7D8", infoBg: "#274456", infoBorder: "#4CC7D8", badgeBg: "#2C3350", badgeInk: "#C9D0E6" },
};

const SEARCH = "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z M21 21l-4.3-4.3";
const CLOSE = "M18 6 L6 18 M6 6 L18 18";
const PLUS = "M12 5v14 M5 12h14";
const FILE = "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z M14 2v6h6";
const FRAME = "M4 8h16 M4 16h16 M8 4v16 M16 4v16";
const TYPE = "M4 7V4h16v3 M9 20h6 M12 4v16";
const SQUARE = "M4 4h16v16H4z";
const COMP = "M12 2l5 5-5 5-5-5Z M12 12l5 5-5 5-5-5Z";
const JUMP = "M7 17L17 7 M8 7h9v9";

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

const spacer = (name) => ({ type: "frame", name, width: "fill", height: 1 });
const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });

function countPill(c, a, name, text) {
  return row(name, { h: 20, pad: [0, 7, 0, 7], radius: 999, fill: a.badgeBg }, [
    T(`${name} · texto`, text, { fontSize: 12, fontWeight: 600, color: a.badgeInk }),
  ]);
}

function searchBox(c, a, { name, query = "", focused = false }) {
  return col(`${name} · área busca`, { w: "fill", pad: [10, 10, 10, 10], fill: c.panel }, [
    row(
      `${name} · campo`,
      {
        w: "fill",
        h: 34,
        gap: 8,
        pad: [0, 8, 0, 10],
        radius: 8,
        fill: c.bg,
        stroke: { color: focused ? a.infoBorder : c.line, width: focused ? 2 : 1 },
      },
      [
        icon(`${name} · lupa`, SEARCH, focused ? a.selectInk : c.muted, 14),
        T(`${name} · valor`, query || "Buscar páginas e camadas…", {
          width: "fill",
          fontSize: 13,
          color: query ? c.ink : c.muted,
        }),
        ...(query
          ? [
              {
                type: "frame",
                name: `${name} · limpar`,
                width: 22,
                height: 22,
                radius: 4,
                fill: c.surface,
                layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
                children: [icon(`${name} · x`, CLOSE, c.muted, 12)],
              },
            ]
          : [kbd(c, `${name} · atalho`, "Ctrl K")]),
      ],
    ),
  ]);
}

function sectionBar(c, a, name, title, { count = "", plus = false, open = true } = {}) {
  return row(name, { w: "fill", h: 34, gap: 6, pad: [0, 10, 0, 10] }, [
    chevron(c, `${name} · seta`, open),
    T(`${name} · título`, title, { fontSize: 12, fontWeight: 700, color: c.muted, letterSpacing: 0.6 }),
    ...(count ? [countPill(c, a, `${name} · contagem`, count)] : []),
    spacer(`${name} · espaço`),
    ...(plus ? [icon(`${name} · novo`, PLUS, c.muted, 14)] : []),
  ]);
}

function pageRow(c, a, name, label, { active = false, highlighted = false } = {}) {
  return row(
    name,
    {
      w: "fill",
      h: 30,
      gap: 8,
      pad: [0, 10, 0, 10],
      radius: 6,
      ...(active ? { fill: c.selectSoft } : highlighted ? { fill: c.surface } : {}),
    },
    [
      icon(`${name} · icone`, FILE, active ? a.selectInk : c.muted, 13),
      T(`${name} · texto`, label, {
        width: "fill",
        fontSize: 13,
        fontWeight: active ? 600 : 400,
        color: c.ink,
      }),
    ],
  );
}

function layerRow(c, a, name, label, { depth = 0, kind = "frame", expanded = null, selected = false, dimmed = false, sub = "" } = {}) {
  const glyph = kind === "text" ? TYPE : kind === "rect" ? SQUARE : kind === "component" ? COMP : FRAME;
  const padLeft = 10 + depth * 16;
  return row(
    name,
    {
      w: "fill",
      h: 28,
      gap: 6,
      pad: [0, 10, 0, padLeft],
      radius: 6,
      ...(selected ? { fill: c.selectSoft } : {}),
    },
    [
      ...(expanded !== null ? [chevron(c, `${name} · chev`, expanded)] : [{ type: "frame", name: `${name} · vazio`, width: 12, height: 12 }]),
      icon(`${name} · tipo`, glyph, selected ? a.selectInk : c.muted, 13),
      T(`${name} · nome`, label, {
        width: "fill",
        fontSize: 13,
        fontWeight: selected ? 600 : 400,
        color: dimmed ? c.muted : c.ink,
      }),
      ...(sub ? [T(`${name} · sub`, sub, { fontSize: 12, color: c.muted })] : []),
    ],
  );
}

function otherPageRow(c, a, name, layerName, pageName, kind = "frame") {
  const glyph = kind === "text" ? TYPE : kind === "component" ? COMP : FRAME;
  return row(
    name,
    {
      w: "fill",
      h: 34,
      gap: 8,
      pad: [0, 10, 0, 10],
      radius: 6,
      fill: c.surface,
    },
    [
      icon(`${name} · tipo`, glyph, a.selectInk, 13),
      T(`${name} · camada`, layerName, { width: "fill", fontSize: 13, fontWeight: 500, color: c.ink }),
      countPill(c, a, `${name} · pagina`, pageName),
      icon(`${name} · ir`, JUMP, c.muted, 12),
    ],
  );
}

function panelShell(c, title, desc, body) {
  return col(title, { w: 356, gap: 12, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 } }, [
    T(`${title} · título`, title, { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, `${title} · desc`, desc),
    col(`${title} · painel`, { w: "fill", h: 492, gap: 0, fill: c.panel, radius: 10, stroke: { color: c.line, width: 1 }, clip: true }, body),
  ]);
}

function buildBoard(mode) {
  const c = THEMES[mode];
  const a = ACCENT[mode];

  const defaultPanel = panelShell(
    c,
    "1 · Estado padrão (sem filtro)",
    "Campo compacto no topo do painel esquerdo com dica de atalho Ctrl/Cmd+K. Mantém Páginas, Camadas e Bibliotecas intactos.",
    [
      searchBox(c, a, { name: "Padrão · busca" }),
      hr(c, "Padrão · hr1"),
      sectionBar(c, a, "Padrão · Páginas", "PÁGINAS", { plus: true }),
      col("Padrão · lista páginas", { w: "fill", gap: 2, pad: [0, 8, 8, 8] }, [
        pageRow(c, a, "P1", "Design system"),
        pageRow(c, a, "P2", "Onboarding"),
        pageRow(c, a, "P3", "Login · mobile", { active: true }),
        pageRow(c, a, "P4", "Login · recuperar senha"),
        pageRow(c, a, "P5", "Checkout"),
      ]),
      hr(c, "Padrão · hr2"),
      sectionBar(c, a, "Padrão · Camadas", "CAMADAS"),
      col("Padrão · lista camadas", { w: "fill", gap: 2, pad: [0, 8, 8, 8] }, [
        layerRow(c, a, "L1", "Login · mobile", { depth: 0, expanded: true }),
        layerRow(c, a, "L2", "Cabeçalho", { depth: 1, expanded: false }),
        layerRow(c, a, "L3", "Formulário", { depth: 1, expanded: false }),
        layerRow(c, a, "L4", "Botão entrar", { depth: 1, kind: "component" }),
        layerRow(c, a, "L5", "Rodapé", { depth: 1, kind: "frame" }),
      ]),
      spacer("Padrão · fim"),
      hr(c, "Padrão · hr3"),
      sectionBar(c, a, "Padrão · Bibliotecas", "BIBLIOTECAS", { open: false }),
    ],
  );

  const activePanel = panelShell(
    c,
    "2 · Busca ativa (páginas + camadas)",
    "Filtra páginas por nome e camadas por nome, tipo ou texto. Expande ramos com resultado sem mutar o estado salvo.",
    [
      searchBox(c, a, { name: "Ativa · busca", query: "login", focused: true }),
      hr(c, "Ativa · hr1"),
      sectionBar(c, a, "Ativa · Páginas", "PÁGINAS", { count: "2 / 14", plus: true }),
      col("Ativa · lista páginas", { w: "fill", gap: 2, pad: [0, 8, 8, 8] }, [
        pageRow(c, a, "AP1", "Login · mobile", { active: true }),
        pageRow(c, a, "AP2", "Login · recuperar senha", { highlighted: true }),
      ]),
      hr(c, "Ativa · hr2"),
      sectionBar(c, a, "Ativa · Camadas", "CAMADAS", { count: "3" }),
      col("Ativa · lista camadas", { w: "fill", gap: 2, pad: [0, 8, 8, 8] }, [
        layerRow(c, a, "AL1", "Login · mobile", { depth: 0, expanded: true }),
        layerRow(c, a, "AL2", "Formulário", { depth: 1, expanded: true, dimmed: true, sub: "ancestral" }),
        layerRow(c, a, "AL3", "Título · \"Entrar no login\"", { depth: 2, kind: "text" }),
        layerRow(c, a, "AL4", "Botão login", { depth: 2, kind: "component", selected: true }),
      ]),
      spacer("Ativa · fim"),
      hr(c, "Ativa · hr3"),
      row("Ativa · dica foco", { w: "fill", pad: [8, 12, 8, 12], fill: a.infoBg }, [
        T("Ativa · dica texto", "Clicar numa camada seleciona e centraliza no canvas.", { width: "fill", fontSize: 12, color: c.ink }),
      ]),
    ],
  );

  const crossPagePanel = panelShell(
    c,
    "3 · Achados em outras páginas",
    "Quando o termo está em camadas de outras páginas, uma lista compacta permite saltar direto para a página e focar o nó.",
    [
      searchBox(c, a, { name: "Outra · busca", query: "fatura", focused: true }),
      hr(c, "Outra · hr1"),
      sectionBar(c, a, "Outra · Páginas", "PÁGINAS", { count: "0 / 14", plus: true }),
      col("Outra · páginas vazio", { w: "fill", pad: [2, 12, 10, 12] }, [
        T("Outra · páginas msg", "Nenhuma página encontrada", { width: "fill", fontSize: 12, color: c.muted }),
      ]),
      hr(c, "Outra · hr2"),
      sectionBar(c, a, "Outra · Camadas", "CAMADAS", { count: "0" }),
      col("Outra · camadas vazio", { w: "fill", pad: [2, 12, 10, 12] }, [
        T("Outra · camadas msg", "Nenhuma camada nesta página", { width: "fill", fontSize: 12, color: c.muted }),
      ]),
      hr(c, "Outra · hr3"),
      sectionBar(c, a, "Outra · Outras páginas", "EM OUTRAS PÁGINAS", { count: "2" }),
      col("Outra · lista outras", { w: "fill", gap: 6, pad: [2, 8, 10, 8] }, [
        otherPageRow(c, a, "OP1", "Card fatura", "Checkout", "frame"),
        otherPageRow(c, a, "OP2", "Baixar fatura PDF", "Histórico", "text"),
      ]),
      spacer("Outra · fim"),
      hr(c, "Outra · hr4"),
      sectionBar(c, a, "Outra · Bibliotecas", "BIBLIOTECAS", { open: false }),
    ],
  );

  const rulesBar = row("Regras de interação", { w: "fill", gap: 20, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 }, align: "start" }, [
    col("Regra · teclado", { w: 346, gap: 6 }, [
      T("Regra · teclado título", "Atalhos e teclado", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "Regra · teclado desc", "Ctrl/Cmd+K (e Ctrl/Cmd+F no editor) abre o painel esquerdo se recolhido e foca a busca. Enter salta para o 1º resultado; Esc limpa o filtro e devolve o foco."),
    ]),
    col("Regra · critérios", { w: 346, gap: 6 }, [
      T("Regra · critérios título", "Critérios de busca", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "Regra · critérios desc", "Sem acento e case-insensitive: Páginas por nome; Camadas por nome, tipo do nó (frame, texto, componente, sprite…) ou conteúdo de texto completo."),
    ]),
    col("Regra · desempenho", { w: 346, gap: 6 }, [
      T("Regra · desempenho título", "Estado e desempenho", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "Regra · desempenho desc", "Expansão temporária nunca sobrescreve pages.open nem collapsedIds salvos. Índice linear < 16 ms em documento de 2.000 nós (Regra 7)."),
    ]),
  ]);

  return col(`Prancha · Pesquisa no painel esquerdo · ${c.suffix}`, { w: 1180, gap: 24, pad: 32, fill: c.bg }, [
    col("Cabeçalho da prancha", { w: "fill", gap: 6 }, [
      T("Rótulo", `PAP-A-213 · PESQUISA DE PÁGINAS E CAMADAS · ${c.suffix.toUpperCase()}`, { fontSize: 12, fontWeight: 700, letterSpacing: 0.8, color: a.selectInk }),
      T("Título", "Barra de pesquisa unificada no painel esquerdo do canvas", { fontSize: 22, fontWeight: 700, color: c.ink }),
      note(c, "Resumo", "Reaproveita o componente SearchField da visão geral no topo do painel esquerdo para encontrar páginas em canvas grandes e localizar camadas com foco automático no viewport."),
    ]),
    row("Estados do painel", { w: "fill", gap: 24, align: "start" }, [defaultPanel, activePanel, crossPagePanel]),
    rulesBar,
  ]);
}

const { roots } = await redrawBoardPage(call, PAGE, [
  { tree: buildBoard("light"), label: "Prancha PAP-A-213 (claro)", suffix: "claro" },
  { tree: buildBoard("dark"), label: "Prancha PAP-A-213 (escuro)", suffix: "escuro" },
]);

for (const r of roots) {
  const lint = await call("lint_design", { rootIds: [r.id] });
  console.log(`lint ${r.suffix}:`, textOf(lint).slice(0, 500));
}

if (args.png === "sim") {
  await saveBoardShots(call, TICKET, roots, (r) => `${r.suffix}.png`);
}

await close();
