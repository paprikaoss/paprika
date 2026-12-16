#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";
import { wrapped } from "./settings-kit.mjs";

const args = boardArgs("draw-setup-local-link.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("setup-local-link", args.url, args.workspace);

const EXT = "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6 M15 3h6v6 M10 14L21 3";
const COPY = "M8 4h12v12H8z M4 8v12h12";

const BRAND_STEM = "M47 0.899 H53 Q56.5 0.899 56.5 4.399 V10.399 Q56.5 13.899 53 13.899 H47 Q43.5 13.899 43.5 10.399 V4.399 Q43.5 0.899 47 0.899 Z";
const BRAND_YELLOW = "M19 16.4 H19 Q25.5 16.4 25.5 22.9 V22.9 Q25.5 29.4 19 29.4 H19 Q12.5 29.4 12.5 22.9 V22.9 Q12.5 16.4 19 16.4 Z M16 31.9 H22 Q25.5 31.9 25.5 35.4 V41.4 Q25.5 44.9 22 44.9 H16 Q12.5 44.9 12.5 41.4 V35.4 Q12.5 31.9 16 31.9 Z M16 47.4 H22 Q25.5 47.4 25.5 50.9 V56.9 Q25.5 60.4 22 60.4 H16 Q12.5 60.4 12.5 56.9 V50.9 Q12.5 47.4 16 47.4 Z M16 62.9 H22 Q25.5 62.9 25.5 66.4 V72.4 Q25.5 75.9 22 75.9 H16 Q12.5 75.9 12.5 72.4 V66.4 Q12.5 62.9 16 62.9 Z M19 78.4 H19 Q25.5 78.4 25.5 84.9 V84.9 Q25.5 91.4 19 91.4 H19 Q12.5 91.4 12.5 84.9 V84.9 Q12.5 78.4 19 78.4 Z";
const BRAND_RED = "M31.5 16.4 H37.5 Q41 16.4 41 19.9 V25.9 Q41 29.4 37.5 29.4 H31.5 Q28 29.4 28 25.9 V19.9 Q28 16.4 31.5 16.4 Z M47 16.4 H53 Q56.5 16.4 56.5 19.9 V25.9 Q56.5 29.4 53 29.4 H47 Q43.5 29.4 43.5 25.9 V19.9 Q43.5 16.4 47 16.4 Z M62.5 16.4 H68.5 Q72 16.4 72 19.9 V25.9 Q72 29.4 68.5 29.4 H62.5 Q59 29.4 59 25.9 V19.9 Q59 16.4 62.5 16.4 Z M47 31.9 H53 Q56.5 31.9 56.5 35.4 V41.4 Q56.5 44.9 53 44.9 H47 Q43.5 44.9 43.5 41.4 V35.4 Q43.5 31.9 47 31.9 Z M62.5 31.9 H68.5 Q72 31.9 72 35.4 V41.4 Q72 44.9 68.5 44.9 H62.5 Q59 44.9 59 41.4 V35.4 Q59 31.9 62.5 31.9 Z M31.5 47.4 H37.5 Q41 47.4 41 50.9 V56.9 Q41 60.4 37.5 60.4 H31.5 Q28 60.4 28 56.9 V50.9 Q28 47.4 31.5 47.4 Z M47 47.4 H53 Q56.5 47.4 56.5 50.9 V56.9 Q56.5 60.4 53 60.4 H47 Q43.5 60.4 43.5 56.9 V50.9 Q43.5 47.4 47 47.4 Z M62.5 47.4 H68.5 Q72 47.4 72 50.9 V56.9 Q72 60.4 68.5 60.4 H62.5 Q59 60.4 59 56.9 V50.9 Q59 47.4 62.5 47.4 Z M31.5 62.9 H37.5 Q41 62.9 41 66.4 V72.4 Q41 75.9 37.5 75.9 H31.5 Q28 75.9 28 72.4 V66.4 Q28 62.9 31.5 62.9 Z M47 62.9 H53 Q56.5 62.9 56.5 66.4 V72.4 Q56.5 75.9 53 75.9 H47 Q43.5 75.9 43.5 72.4 V66.4 Q43.5 62.9 47 62.9 Z M62.5 62.9 H68.5 Q72 62.9 72 66.4 V72.4 Q72 75.9 68.5 75.9 H62.5 Q59 75.9 59 72.4 V66.4 Q59 62.9 62.5 62.9 Z M50 78.4 H50 Q56.5 78.4 56.5 84.9 V84.9 Q56.5 91.4 50 91.4 H50 Q43.5 91.4 43.5 84.9 V84.9 Q43.5 78.4 50 78.4 Z";
const BRAND_GREEN = "M81 16.4 H81 Q87.5 16.4 87.5 22.9 V22.9 Q87.5 29.4 81 29.4 H81 Q74.5 29.4 74.5 22.9 V22.9 Q74.5 16.4 81 16.4 Z M78 31.9 H84 Q87.5 31.9 87.5 35.4 V41.4 Q87.5 44.9 84 44.9 H78 Q74.5 44.9 74.5 41.4 V35.4 Q74.5 31.9 78 31.9 Z M78 47.4 H84 Q87.5 47.4 87.5 50.9 V56.9 Q87.5 60.4 84 60.4 H78 Q74.5 60.4 74.5 56.9 V50.9 Q74.5 47.4 78 47.4 Z M78 62.9 H84 Q87.5 62.9 87.5 66.4 V72.4 Q87.5 75.9 84 75.9 H78 Q74.5 75.9 74.5 72.4 V66.4 Q74.5 62.9 78 62.9 Z M81 78.4 H81 Q87.5 78.4 87.5 84.9 V84.9 Q87.5 91.4 81 91.4 H81 Q74.5 91.4 74.5 84.9 V84.9 Q74.5 78.4 81 78.4 Z";
const BRAND_GLOW = "M31.5 31.9 H37.5 Q41 31.9 41 35.4 V41.4 Q41 44.9 37.5 44.9 H31.5 Q28 44.9 28 41.4 V35.4 Q28 31.9 31.5 31.9 Z";

const icon = (name, d, color, size = 15) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 24, 24],
  d,
  stroke: { color, width: 1.9 },
  strokeCap: "round",
  strokeJoin: "round",
});

const hr = (c, name) => ({ type: "rect", name, width: "fill", height: 1, fill: c.line });

const brand = (c, name) => {
  const isDark = c.suffix === "escuro";
  const layer = (k, d, fill) => ({ type: "path", name: `${name} · ${k}`, x: 0, y: 0, width: 26, height: 26, viewBox: [0, 0, 100, 100], d, fill });
  return row(name, { gap: 8, align: "center" }, [
    {
      type: "frame",
      name: `${name} · mark`,
      width: 26,
      height: 26,
      fill: "rgba(0,0,0,0)",
      children: [
        layer("stem", BRAND_STEM, isDark ? "#4F9A5A" : "#1F5E33"),
        layer("yellow", BRAND_YELLOW, isDark ? "#FFC233" : "#F4B41A"),
        layer("red", BRAND_RED, isDark ? "#EE4A35" : "#E23B2E"),
        layer("green", BRAND_GREEN, isDark ? "#3FA75B" : "#2E8B4A"),
        layer("glow", BRAND_GLOW, "#FF9A7C"),
      ],
    },
    T(`${name} · word`, "paprika", { fontSize: 19, fontWeight: 700, color: c.ink }),
  ]);
};

const primaryBtn = (c, name, label) => ({
  type: "frame",
  name,
  width: "fill",
  height: 38,
  radius: 8,
  fill: c.accent,
  layout: { mode: "row", gap: 8, padding: [0, 14, 0, 14], align: "center", justify: "center", wrap: false },
  children: [
    T(`${name} · txt`, label, { fontSize: 13, fontWeight: 700, color: "#FFFFFF" }),
    icon(`${name} · ic`, EXT, "#FFFFFF", 14),
  ],
});

const secondaryBtn = (c, name, label) => ({
  type: "frame",
  name,
  width: "fill",
  height: 36,
  radius: 8,
  fill: c.bg,
  stroke: { color: c.line, width: 1 },
  layout: { mode: "row", gap: 8, padding: [0, 14, 0, 14], align: "center", justify: "center", wrap: false },
  children: [
    icon(`${name} · ic`, COPY, c.ink, 14),
    T(`${name} · txt`, label, { fontSize: 13, fontWeight: 600, color: c.ink }),
  ],
});

function setupCard(c, label, withLink) {
  return col(`Card · ${label}`, { w: 420, gap: 16, pad: 28, radius: 14, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    brand(c, `Logo · ${label}`),
    col(`Cab · ${label}`, { w: "fill", gap: 6 }, [
      T(`H1 · ${label}`, "Configure neste computador", { width: "fill", fontSize: 20, fontWeight: 800, color: c.ink }),
      wrapped(`Intro · ${label}`, "A primeira configuração só começa num navegador no mesmo computador do Paprika. Abra por lá, em localhost.", { fontSize: 13, color: c.muted, chars: 50 }),
    ]),
    ...(withLink
      ? [
          col(`Ação · ${label}`, { w: "fill", gap: 6 }, [
            primaryBtn(c, `Abrir · ${label}`, "Abrir em localhost"),
            T(`Url · ${label}`, "http://localhost:4777/", { width: "fill", textAlign: "center", fontSize: 12, fontFamily: "JetBrains Mono", color: c.muted }),
          ]),
          hr(c, `Div · ${label}`),
        ]
      : []),
    col(`Cmd · ${label}`, { w: "fill", gap: 10 }, [
      T(`Cmd · rot · ${label}`, "Ou peça um link no terminal desse computador", { width: "fill", fontSize: 12, fontWeight: 700, color: c.ink }),
      row(`Cmd · box · ${label}`, { w: "fill", h: 42, pad: [0, 12, 0, 12], radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
        T(`Cmd · val · ${label}`, "paprika setup-link", { width: "fill", fontSize: 12, fontFamily: "JetBrains Mono", color: c.ink }),
      ]),
      secondaryBtn(c, `Copiar · ${label}`, "Copiar comando"),
    ]),
    wrapped(`Nota · ${label}`, "No Docker: docker compose restart paprika. No app desktop: feche e abra o app.", { fontSize: 12, color: c.muted, chars: 52 }),
  ]);
}

function themeBoard(c) {
  return col(`Configuração local · ${c.suffix}`, { gap: 20, pad: 28, fill: c.bg, stroke: { color: c.line, width: 1 }, radius: 14 }, [
    col(`Topo · ${c.suffix}`, { gap: 4 }, [
      T(`H1 · ${c.suffix}`, `Configure neste computador · link para o navegador padrão (${c.suffix})`, { fontSize: 19, fontWeight: 800, color: c.ink }),
      T(`Sub · ${c.suffix}`, "Adiciona ação principal 'Abrir em localhost' (http://localhost:<porta>/) com abertura em nova aba no navegador e no navegador padrão do SO pelo app desktop (Tauri).", { fontSize: 13, color: c.muted }),
    ]),
    row(`Comparação · ${c.suffix}`, { gap: 24, align: "start" }, [
      col(`Antes · ${c.suffix}`, { gap: 8 }, [
        T(`Antes · t · ${c.suffix}`, "Antes (sem link clicável)", { fontSize: 13, fontWeight: 700, color: c.muted }),
        setupCard(c, `Antes · ${c.suffix}`, false),
      ]),
      col(`Depois · ${c.suffix}`, { gap: 8 }, [
        T(`Depois · t · ${c.suffix}`, "Depois (com botão 'Abrir em localhost' + separador)", { fontSize: 13, fontWeight: 700, color: c.ink }),
        setupCard(c, `Depois · ${c.suffix}`, true),
        note(c, `Nota · ${c.suffix}`, "No app desktop (Tauri), o clique abre a URL no navegador padrão do SO via xdg-open / open / rundll32 sem abrir popup interno.", 420),
      ]),
    ]),
  ]);
}

const { pageId, roots } = await redrawBoardPage(
  call,
  "Configuração local · link no navegador",
  ["dark", "light"].map((key) => ({ tree: themeBoard(THEMES[key]), label: `Configuração local ${THEMES[key].suffix}`, suffix: THEMES[key].suffix })),
);
console.log(textOf(await call("lint_design", { rootIds: roots.map((r) => r.id), issues: false })));
if (args.png === "sim") await saveBoardShots(call, "setup-local-link", roots, (r) => `setup-local-link-${r.suffix}.png`);
console.log(JSON.stringify({ pageId, roots }));
await close();
