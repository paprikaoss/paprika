#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";
import "./settings-kit.mjs";

const args = boardArgs("draw-linux-desktop-chrome.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("linux-desktop-chrome", args.url, args.workspace);

const MINUS = "M5 12h14";
const SQUARE = "M5 5h14v14H5z";
const CLOSE_X = "M6 6l12 12 M18 6L6 18";

const BRAND_STEM = "M47 0.899 H53 Q56.5 0.899 56.5 4.399 V10.399 Q56.5 13.899 53 13.899 H47 Q43.5 13.899 43.5 10.399 V4.399 Q43.5 0.899 47 0.899 Z";
const BRAND_YELLOW = "M19 16.4 H19 Q25.5 16.4 25.5 22.9 V22.9 Q25.5 29.4 19 29.4 H19 Q12.5 29.4 12.5 22.9 V22.9 Q12.5 16.4 19 16.4 Z M16 31.9 H22 Q25.5 31.9 25.5 35.4 V41.4 Q25.5 44.9 22 44.9 H16 Q12.5 44.9 12.5 41.4 V35.4 Q12.5 31.9 16 31.9 Z M16 47.4 H22 Q25.5 47.4 25.5 50.9 V56.9 Q25.5 60.4 22 60.4 H16 Q12.5 60.4 12.5 56.9 V50.9 Q12.5 47.4 16 47.4 Z M16 62.9 H22 Q25.5 62.9 25.5 66.4 V72.4 Q25.5 75.9 22 75.9 H16 Q12.5 75.9 12.5 72.4 V66.4 Q12.5 62.9 16 62.9 Z M19 78.4 H19 Q25.5 78.4 25.5 84.9 V84.9 Q25.5 91.4 19 91.4 H19 Q12.5 91.4 12.5 84.9 V84.9 Q12.5 78.4 19 78.4 Z";
const BRAND_RED = "M31.5 16.4 H37.5 Q41 16.4 41 19.9 V25.9 Q41 29.4 37.5 29.4 H31.5 Q28 29.4 28 25.9 V19.9 Q28 16.4 31.5 16.4 Z M47 16.4 H53 Q56.5 16.4 56.5 19.9 V25.9 Q56.5 29.4 53 29.4 H47 Q43.5 29.4 43.5 25.9 V19.9 Q43.5 16.4 47 16.4 Z M62.5 16.4 H68.5 Q72 16.4 72 19.9 V25.9 Q72 29.4 68.5 29.4 H62.5 Q59 29.4 59 25.9 V19.9 Q59 16.4 62.5 16.4 Z M47 31.9 H53 Q56.5 31.9 56.5 35.4 V41.4 Q56.5 44.9 53 44.9 H47 Q43.5 44.9 43.5 41.4 V35.4 Q43.5 31.9 47 31.9 Z M62.5 31.9 H68.5 Q72 31.9 72 35.4 V41.4 Q72 44.9 68.5 44.9 H62.5 Q59 44.9 59 41.4 V35.4 Q59 31.9 62.5 31.9 Z M31.5 47.4 H37.5 Q41 47.4 41 50.9 V56.9 Q41 60.4 37.5 60.4 H31.5 Q28 60.4 28 56.9 V50.9 Q28 47.4 31.5 47.4 Z M47 47.4 H53 Q56.5 47.4 56.5 50.9 V56.9 Q56.5 60.4 53 60.4 H47 Q43.5 60.4 43.5 56.9 V50.9 Q43.5 47.4 47 47.4 Z M62.5 47.4 H68.5 Q72 47.4 72 50.9 V56.9 Q72 60.4 68.5 60.4 H62.5 Q59 60.4 59 56.9 V50.9 Q59 47.4 62.5 47.4 Z M31.5 62.9 H37.5 Q41 62.9 41 66.4 V72.4 Q41 75.9 37.5 75.9 H31.5 Q28 75.9 28 72.4 V66.4 Q28 62.9 31.5 62.9 Z M47 62.9 H53 Q56.5 62.9 56.5 66.4 V72.4 Q56.5 75.9 53 75.9 H47 Q43.5 75.9 43.5 72.4 V66.4 Q43.5 62.9 47 62.9 Z M62.5 62.9 H68.5 Q72 62.9 72 66.4 V72.4 Q72 75.9 68.5 75.9 H62.5 Q59 75.9 59 72.4 V66.4 Q59 62.9 62.5 62.9 Z M50 78.4 H50 Q56.5 78.4 56.5 84.9 V84.9 Q56.5 91.4 50 91.4 H50 Q43.5 91.4 43.5 84.9 V84.9 Q43.5 78.4 50 78.4 Z";
const BRAND_GREEN = "M81 16.4 H81 Q87.5 16.4 87.5 22.9 V22.9 Q87.5 29.4 81 29.4 H81 Q74.5 29.4 74.5 22.9 V22.9 Q74.5 16.4 81 16.4 Z M78 31.9 H84 Q87.5 31.9 87.5 35.4 V41.4 Q87.5 44.9 84 44.9 H78 Q74.5 44.9 74.5 41.4 V35.4 Q74.5 31.9 78 31.9 Z M78 47.4 H84 Q87.5 47.4 87.5 50.9 V56.9 Q87.5 60.4 84 60.4 H78 Q74.5 60.4 74.5 56.9 V50.9 Q74.5 47.4 78 47.4 Z M78 62.9 H84 Q87.5 62.9 87.5 66.4 V72.4 Q87.5 75.9 84 75.9 H78 Q74.5 75.9 74.5 72.4 V66.4 Q74.5 62.9 78 62.9 Z M81 78.4 H81 Q87.5 78.4 87.5 84.9 V84.9 Q87.5 91.4 81 91.4 H81 Q74.5 91.4 74.5 84.9 V84.9 Q74.5 78.4 81 78.4 Z";
const BRAND_GLOW = "M31.5 31.9 H37.5 Q41 31.9 41 35.4 V41.4 Q41 44.9 37.5 44.9 H31.5 Q28 44.9 28 41.4 V35.4 Q28 31.9 31.5 31.9 Z";

const icon = (name, d, color, size = 14, width = 1.9) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d,
  stroke: { color, width },
  strokeCap: "round",
  strokeJoin: "round",
});

const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });

const brandColors = (c) => {
  const isDark = c.suffix === "escuro";
  return {
    stem: isDark ? "#4F9A5A" : "#1F5E33",
    yellow: isDark ? "#FFC233" : "#F4B41A",
    red: isDark ? "#EE4A35" : "#E23B2E",
    green: isDark ? "#3FA75B" : "#2E8B4A",
    glow: "#FF9A7C",
    onYellow: "#2A1A14",
    onGreen: isDark ? "#141827" : "#FFFFFF",
    onRed: isDark ? "#141827" : "#FFFFFF",
  };
};

const brandSymbol = (c, name, size = 18) => {
  const b = brandColors(c);
  const layer = (k, d, fill) => ({ type: "path", name: `${name} · ${k}`, x: 0, y: 0, width: size, height: size, viewBox: [0, 0, 100, 100], d, fill });
  return {
    type: "frame",
    name,
    width: size,
    height: size,
    fill: "rgba(0,0,0,0)",
    children: [
      layer("stem", BRAND_STEM, b.stem),
      layer("yellow", BRAND_YELLOW, b.yellow),
      layer("red", BRAND_RED, b.red),
      layer("green", BRAND_GREEN, b.green),
      layer("glow", BRAND_GLOW, b.glow),
    ],
  };
};

/** Paprika's 3-color pixel-inspired window controls: yellow (minimize), green (maximize), red (close). */
const paprikaCtrl = (name, fill, glyphColor, d, showGlyph) => ({
  type: "frame",
  name,
  width: 22,
  height: 22,
  radius: 6,
  fill: "rgba(0,0,0,0)",
  layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
  children: [
    {
      type: "frame",
      name: `${name} · dot`,
      width: 14,
      height: 14,
      radius: 4,
      fill,
      layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
      children: showGlyph ? [icon(`${name} · ic`, d, glyphColor, 9, 2.6)] : [],
    },
  ],
});

const MENUS = ["Arquivo", "Editar", "Exibir", "Ajuda"];

function brandedTitlebar(c, name, { activeMenu = null, showCtrlGlyphs = false } = {}) {
  const b = brandColors(c);
  return row(name, { w: "fill", h: 36, gap: 4, pad: [0, 10, 0, 12], fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    brandSymbol(c, `${name} · mark`, 18),
    { type: "frame", name: `${name} · sp`, width: 6, height: 1, fill: "rgba(0,0,0,0)", children: [] },
    row(
      `${name} · menus`,
      { gap: 2 },
      MENUS.map((label) => {
        const active = activeMenu === label;
        return row(`${name} · m · ${label}`, { h: 26, pad: [0, 8, 0, 8], radius: 6, fill: active ? c.surface : "rgba(0,0,0,0)" }, [
          T(`${name} · m · ${label} · t`, label, { fontSize: 12, fontWeight: active ? 600 : 500, color: active ? c.ink : c.muted }),
        ]);
      }),
    ),
    { type: "frame", name: `${name} · drag`, width: "fill", height: 26, fill: "rgba(0,0,0,0)", children: [] },
    row(`${name} · ctrls`, { gap: 4 }, [
      paprikaCtrl(`${name} · min`, b.yellow, b.onYellow, MINUS, showCtrlGlyphs),
      paprikaCtrl(`${name} · max`, b.green, b.onGreen, SQUARE, showCtrlGlyphs),
      paprikaCtrl(`${name} · close`, b.red, b.onRed, CLOSE_X, showCtrlGlyphs),
    ]),
  ]);
}

function appBodyMock(c, name, openMenu = null) {
  const nav = col(`${name} · side`, { w: 165, h: "fill", gap: 6, pad: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    row(`${name} · search`, { w: "fill", h: 28, pad: [0, 8, 0, 8], radius: 6, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
      T(`${name} · st`, "Buscar workspaces", { width: "fill", fontSize: 12, color: c.muted }),
    ]),
    row(`${name} · nav1`, { w: "fill", h: 28, pad: [0, 8, 0, 8], radius: 6, fill: c.surface }, [
      T(`${name} · n1t`, "Workspaces", { fontSize: 12, fontWeight: 700, color: c.ink }),
    ]),
    row(`${name} · nav2`, { w: "fill", h: 28, pad: [0, 8, 0, 8], radius: 6 }, [
      T(`${name} · n2t`, "Bibliotecas", { fontSize: 12, color: c.muted }),
    ]),
    row(`${name} · nav3`, { w: "fill", h: 28, pad: [0, 8, 0, 8], radius: 6 }, [
      T(`${name} · n3t`, "Arquivados", { fontSize: 12, color: c.muted }),
    ]),
  ]);

  const content = col(`${name} · main`, { w: "fill", h: "fill", gap: 12, pad: 20, fill: c.bg }, [
    row(`${name} · top`, { w: "fill", gap: 12 }, [
      T(`${name} · h1`, "Workspaces", { width: "fill", fontSize: 18, fontWeight: 800, color: c.ink }),
      row(`${name} · cta`, { h: 28, pad: [0, 12, 0, 12], radius: 6, fill: c.accent }, [
        T(`${name} · ctat`, "Novo workspace", { fontSize: 12, fontWeight: 700, color: "#FFFFFF" }),
      ]),
    ]),
    row(`${name} · cards`, { w: "fill", gap: 12 }, [
      col(`${name} · c1`, { w: "fill", h: 108, pad: 12, gap: 6, radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
        T(`${name} · c1t`, "Paprika", { fontSize: 13, fontWeight: 700, color: c.ink }),
        T(`${name} · c1m`, "61.567 nós · há 9 horas", { fontSize: 12, color: c.muted }),
      ]),
      col(`${name} · c2`, { w: "fill", h: 108, pad: 12, gap: 6, radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
        T(`${name} · c2t`, "Suflex", { fontSize: 13, fontWeight: 700, color: c.ink }),
        T(`${name} · c2m`, "6.104 nós · há 3 dias", { fontSize: 12, color: c.muted }),
      ]),
    ]),
  ]);

  if (!openMenu) {
    return row(name, { w: "fill", h: 230, gap: 0, align: "start" }, [nav, content]);
  }

  const menuItem = (id, label, shortcut) =>
    row(`${name} · m · ${id}`, { w: "fill", h: 28, gap: 8, pad: [0, 10, 0, 10], radius: 6 }, [
      T(`${name} · m · ${id} · t`, label, { width: "fill", fontSize: 12, color: c.ink }),
      ...(shortcut ? [T(`${name} · m · ${id} · k`, shortcut, { fontSize: 12, color: c.muted })] : []),
    ]);

  const popoverItems =
    openMenu === "Arquivo"
      ? [
          menuItem("mcp", "Conectar agente (MCP)…", "Ctrl+⇧M"),
          menuItem("dir", "Abrir pasta de dados"),
          hr(c, `${name} · m · hr1`),
          menuItem("cfg", "Configurações", "Ctrl+,"),
          hr(c, `${name} · m · hr2`),
          menuItem("quit", "Sair", "Ctrl+Q"),
        ]
      : [
          menuItem("upd", "Verificar atualizações…"),
          hr(c, `${name} · m · hr1`),
          menuItem("about", "Sobre o Paprika"),
        ];

  return {
    type: "frame",
    name,
    width: "fill",
    height: 230,
    fill: c.bg,
    clip: true,
    children: [
      { ...row(`${name} · bg`, { w: 620, h: 230, gap: 0, align: "start" }, [nav, content]), x: 0, y: 0 },
      {
        ...col(`${name} · popover`, { w: 268, gap: 2, pad: 6, radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 }, shadow: { x: 0, y: 10, blur: 24, color: c.shadow } }, popoverItems),
        x: openMenu === "Arquivo" ? 38 : 210,
        y: 6,
      },
    ],
  };
}

function restingWindow(c) {
  return col(`Repouso · ${c.suffix}`, { w: 620, gap: 8 }, [
    T(`Repouso · t · ${c.suffix}`, "1 · Em repouso (logo à esquerda + menus por nome + trio amarelo/verde/vermelho)", { fontSize: 13, fontWeight: 700, color: c.ink }),
    col(`Repouso · win · ${c.suffix}`, { w: 620, radius: 10, fill: c.bg, stroke: { color: c.line, width: 1 }, clip: true }, [
      brandedTitlebar(c, `Repouso · bar · ${c.suffix}`, { activeMenu: null, showCtrlGlyphs: false }),
      appBodyMock(c, `Repouso · body · ${c.suffix}`, null),
    ]),
    note(c, `Repouso · nota · ${c.suffix}`, "Logo Paprika fixo à esquerda seguido por Arquivo · Editar · Exibir · Ajuda. À direita, os 3 pixels arredondados nas cores da marca: amarelo (minimizar), verde (maximizar) e vermelho (fechar).", 620),
  ]);
}

function activeWindow(c) {
  return col(`Ativo · ${c.suffix}`, { w: 620, gap: 8 }, [
    T(`Ativo · t · ${c.suffix}`, "2 · Menu aberto (Arquivo) + hover nos controles revelando os símbolos", { fontSize: 13, fontWeight: 700, color: c.ink }),
    col(`Ativo · win · ${c.suffix}`, { w: 620, radius: 10, fill: c.bg, stroke: { color: c.line, width: 1 }, clip: true }, [
      brandedTitlebar(c, `Ativo · bar · ${c.suffix}`, { activeMenu: "Arquivo", showCtrlGlyphs: true }),
      appBodyMock(c, `Ativo · body · ${c.suffix}`, "Arquivo"),
    ]),
    note(c, `Ativo · nota · ${c.suffix}`, "Menus: Arquivo (Conectar agente, Pasta de dados, Configurações, Sair), Editar (Desfazer, Refazer, Recortar, Copiar, Colar, Selecionar tudo), Exibir (Recarregar, Tela cheia) e Ajuda (Atualizações, Sobre). No hover dos botões à direita, aparecem —, □ e ×.", 620),
  ]);
}

function themeBoard(c) {
  return col(`Aro Linux v2 · ${c.suffix}`, { gap: 20, pad: 28, fill: c.bg, stroke: { color: c.line, width: 1 }, radius: 14 }, [
    col(`Topo · ${c.suffix}`, { gap: 4 }, [
      T(`H1 · ${c.suffix}`, `App desktop Linux · aro da marca v2 (${c.suffix})`, { fontSize: 20, fontWeight: 800, color: c.ink }),
      T(`Sub · ${c.suffix}`, "Incorporando os 2 pins: símbolo Paprika à esquerda + menus separados (Arquivo, Editar, Exibir, Ajuda) e controles de janela no trio amarelo, verde e vermelho.", { fontSize: 13, color: c.muted }),
    ]),
    row(`Cenas · ${c.suffix}`, { gap: 24, align: "start" }, [restingWindow(c), activeWindow(c)]),
  ]);
}

const { pageId, roots } = await redrawBoardPage(
  call,
  "Desktop Linux · aro da marca",
  ["dark", "light"].map((key) => ({ tree: themeBoard(THEMES[key]), label: `Desktop Linux v2 ${THEMES[key].suffix}`, suffix: THEMES[key].suffix })),
);
console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id), issues: false })));
if (args.png === "sim") await saveBoardShots(call, "linux-desktop-chrome", roots, (r) => `linux-desktop-chrome-${r.suffix}.png`);
console.log(JSON.stringify({ pageId, roots }));
await close();
