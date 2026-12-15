#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { card, note, THEMES } from "./board-kit.mjs";
import { wrapped } from "./settings-kit.mjs";

const args = boardArgs("draw-sidebar-profile-settings.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("sidebar-profile-settings", args.url, args.workspace);

const CHEVRONS = "M7 15l5 5 5-5 M7 9l5-5 5 5";
const GEAR = "M12 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6 M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z";
const LANG = "M5 8l6 6 M4 14l6-6 2-3 M2 5h12 M7 2h1 M22 22l-5-10-5 10 M14 18h6";
const MONITOR = "M2 4h20v12H2z M8 20h8 M12 16v4";
const SUN = "M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M12 2v2 M12 20v2 M4.93 4.93l1.41 1.41 M17.66 17.66l1.41 1.41 M2 12h2 M20 12h2 M6.34 17.66l-1.41 1.41 M19.07 4.93l-1.41 1.41";
const MOON = "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z";

const icon = (name, d, color, size = 15) => ({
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

const avatar = (c, name) => ({
  type: "frame",
  name,
  width: 32,
  height: 32,
  radius: 999,
  fill: c.select,
  layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
  children: [T(`${name} · txt`, "LM", { fontSize: 12, fontWeight: 700, color: c.onSelect })],
});

const themeSwitch = (c, name) =>
  row(name, { h: 28, gap: 2, pad: 2, radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
    row(`${name} · sys`, { w: 24, h: 22, radius: 6, align: "center", pad: [0, 5, 0, 5] }, [icon(`${name} · m`, MONITOR, c.muted, 13)]),
    row(`${name} · light`, { w: 24, h: 22, radius: 6, align: "center", pad: [0, 5, 0, 5] }, [icon(`${name} · s`, SUN, c.muted, 13)]),
    row(`${name} · dark`, { w: 24, h: 22, radius: 6, fill: c.surface, stroke: { color: c.line, width: 1 }, align: "center", pad: [0, 5, 0, 5] }, [icon(`${name} · d`, MOON, c.ink, 13)]),
  ]);

const iconBtn = (c, name, d, { hover = false, color } = {}) => ({
  type: "frame",
  name,
  width: 28,
  height: 28,
  radius: 6,
  fill: hover ? c.surface : "rgba(0,0,0,0)",
  layout: { mode: "row", gap: 0, padding: 6, align: "center", justify: "center", wrap: false },
  children: [icon(`${name} · ic`, d, color ?? (hover ? c.ink : c.muted), 15)],
});

function utilityRow(c, name, { withGear = false } = {}) {
  return row(name, { w: "fill", gap: 8, pad: [0, 4, 0, 4] }, [
    row(`${name} · lang`, { h: 24, gap: 5, pad: [0, 8, 0, 8], radius: 999, fill: c.panel }, [
      icon(`${name} · lang · ic`, LANG, c.muted, 13),
      T(`${name} · lang · txt`, "PT", { fontSize: 12, fontWeight: 600, color: c.muted }),
    ]),
    T(`${name} · ver`, "v1.3.0", { fontSize: 12, fontWeight: 600, color: c.muted }),
    { type: "frame", name: `${name} · vão`, width: "fill", height: 1 },
    themeSwitch(c, `${name} · tema`),
    ...(withGear ? [iconBtn(c, `${name} · gear`, GEAR)] : []),
  ]);
}

function footerFrame(c, name, profileNode, utilNode, { tooltip } = {}) {
  return col(name, { w: 276, gap: 10, pad: [14, 10, 12, 10], radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    T(`${name} · topo`, "… itens da barra lateral", { fontSize: 12, color: c.muted }),
    hr(c, `${name} · linha`),
    ...(tooltip
      ? [
          row(`${name} · tip-wrap`, { w: "fill", gap: 0 }, [
            { type: "frame", name: `${name} · tip-sp`, width: "fill", height: 1 },
            row(`${name} · tip`, { h: 24, pad: [0, 8, 0, 8], radius: 6, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
              T(`${name} · tip · txt`, tooltip, { fontSize: 12, fontWeight: 600, color: c.ink }),
            ]),
          ]),
        ]
      : []),
    profileNode,
    utilNode,
  ]);
}

function beforeScene(c) {
  const profileBefore = row("Antes · perfil", { w: "fill", h: 48, gap: 10, pad: [0, 10, 0, 8], radius: 8, fill: c.surface }, [
    avatar(c, "Antes · av"),
    col("Antes · textos", { w: "fill", gap: 2 }, [
      T("Antes · nome", "Leonardo Moraes", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
      T("Antes · det", "Dono · Configurações", { width: "fill", fontSize: 12, color: c.muted }),
    ]),
    icon("Antes · chevrons", CHEVRONS, c.muted, 15),
  ]);
  return col("Cena 1 · Antes", { w: 300, gap: 10 }, [
    T("Cena 1 · título", "Antes (duplicado)", { fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Cena 1 · texto", "Card inteiro clicável com setas <> + engrenagem duplicada na barra de baixo, ambos indo para Configurações."),
    footerFrame(c, "Antes · caixa", profileBefore, utilityRow(c, "Antes · util", { withGear: true })),
  ]);
}

function afterDefaultScene(c) {
  const profileAfter = row("Depois · perfil", { w: "fill", h: 48, gap: 10, pad: [0, 6, 0, 8], radius: 8 }, [
    avatar(c, "Depois · av"),
    col("Depois · textos", { w: "fill", gap: 2 }, [
      T("Depois · nome", "Leonardo Moraes", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
      T("Depois · det", "Dono", { width: "fill", fontSize: 12, color: c.muted }),
    ]),
    iconBtn(c, "Depois · gear", GEAR),
  ]);
  return col("Cena 2 · Depois (repouso)", { w: 300, gap: 10 }, [
    T("Cena 2 · título", "Depois · repouso", { fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Cena 2 · texto", "Identidade estática (Dono) + ícone de Configurações no lugar das setas <>. Barra inferior fica mais limpa e equilibrada."),
    footerFrame(c, "Depois · caixa", profileAfter, utilityRow(c, "Depois · util", { withGear: false })),
  ]);
}

function afterHoverScene(c) {
  const profileHover = row("Hover · perfil", { w: "fill", h: 48, gap: 10, pad: [0, 6, 0, 8], radius: 8 }, [
    avatar(c, "Hover · av"),
    col("Hover · textos", { w: "fill", gap: 2 }, [
      T("Hover · nome", "Leonardo Moraes", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
      T("Hover · det", "Dono", { width: "fill", fontSize: 12, color: c.muted }),
    ]),
    iconBtn(c, "Hover · gear", GEAR, { hover: true }),
  ]);
  return col("Cena 3 · Depois (hover na engrenagem)", { w: 300, gap: 10 }, [
    T("Cena 3 · título", "Depois · hover/foco no ícone", { fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Cena 3 · texto", "Apenas o IconButton de engrenagem reage ao hover/foco e exibe o tooltip com o atalho Ctrl+,."),
    footerFrame(c, "Hover · caixa", profileHover, utilityRow(c, "Hover · util", { withGear: false }), { tooltip: "Configurações (Ctrl+,)" }),
  ]);
}

function board(c) {
  return col(`Rodapé do perfil · ${c.suffix}`, { gap: 28, pad: 32, fill: c.bg, radius: 16 }, [
    col("Cabeçalho", { gap: 6 }, [
      T("Cabeçalho · título", "Visão geral · rodapé do menu (perfil + configurações)", { fontSize: 20, fontWeight: 700, color: c.ink }),
      wrapped(
        "Cabeçalho · texto",
        "Remove a duplicação de entradas para Configurações no rodapé da barra lateral: o bloco de perfil deixa de ser um botão com setas <> e exibe a engrenagem como única ação clicável.",
        { width: 960, fontSize: 13, color: c.muted, chars: 130 },
      ),
    ]),
    row("Linha 1", { gap: 28, align: "start" }, [beforeScene(c), afterDefaultScene(c), afterHoverScene(c)]),
    card(
      c,
      "Regras",
      "Mudanças",
      "Resumo do ajuste no componente Profile e na Sidebar da Visão geral.",
      [
        note(c, "R1", "1. Profile (ui/profile.tsx) passa a ser um container estático com slot opcional `action` à direita, sem setas ChevronsUpDown."),
        note(c, "R2", "2. A engrenagem de Configurações (IconButton com Tooltip e aria-keyshortcuts Control+Comma) fica no slot `action` do Profile."),
        note(c, "R3", "3. Remove a engrenagem duplicada da barra de utilidades inferior quando o Profile está visível (mantém como fallback se não houver Profile)."),
        note(c, "R4", "4. Subtítulo simplificado de 'Dono · Configurações' / 'Owner · Settings' para 'Dono' / 'Owner'."),
      ],
      956,
    ),
  ]);
}

const { pageId, roots } = await redrawBoardPage(
  call,
  "Visão geral · rodapé do perfil",
  ["dark", "light"].map((key) => ({ tree: board(THEMES[key]), label: `Rodapé do perfil ${THEMES[key].suffix}`, suffix: THEMES[key].suffix })),
);
console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id), issues: false })));
if (args.png === "sim") await saveBoardShots(call, "sidebar-profile-settings", roots, (r) => `sidebar-profile-settings-${r.suffix}.png`);
console.log(JSON.stringify({ pageId, roots }));
await close();
