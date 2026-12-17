#!/usr/bin/env node
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const args = boardArgs("draw-desktop-header-logo.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard("desktop-header-logo", args.url, args.workspace);

const BRAND_STEM = "M47 0.899 H53 Q56.5 0.899 56.5 4.399 V10.399 Q56.5 13.899 53 13.899 H47 Q43.5 13.899 43.5 10.399 V4.399 Q43.5 0.899 47 0.899 Z";
const BRAND_YELLOW = "M19 16.4 H19 Q25.5 16.4 25.5 22.9 V22.9 Q25.5 29.4 19 29.4 H19 Q12.5 29.4 12.5 22.9 V22.9 Q12.5 16.4 19 16.4 Z M16 31.9 H22 Q25.5 31.9 25.5 35.4 V41.4 Q25.5 44.9 22 44.9 H16 Q12.5 44.9 12.5 41.4 V35.4 Q12.5 31.9 16 31.9 Z M16 47.4 H22 Q25.5 47.4 25.5 50.9 V56.9 Q25.5 60.4 22 60.4 H16 Q12.5 60.4 12.5 56.9 V50.9 Q12.5 47.4 16 47.4 Z M16 62.9 H22 Q25.5 62.9 25.5 66.4 V72.4 Q25.5 75.9 22 75.9 H16 Q12.5 75.9 12.5 72.4 V66.4 Q12.5 62.9 16 62.9 Z M19 78.4 H19 Q25.5 78.4 25.5 84.9 V84.9 Q25.5 91.4 19 91.4 H19 Q12.5 91.4 12.5 84.9 V84.9 Q12.5 78.4 19 78.4 Z";
const BRAND_RED = "M31.5 16.4 H37.5 Q41 16.4 41 19.9 V25.9 Q41 29.4 37.5 29.4 H31.5 Q28 29.4 28 25.9 V19.9 Q28 16.4 31.5 16.4 Z M47 16.4 H53 Q56.5 16.4 56.5 19.9 V25.9 Q56.5 29.4 53 29.4 H47 Q43.5 29.4 43.5 25.9 V19.9 Q43.5 16.4 47 16.4 Z M62.5 16.4 H68.5 Q72 16.4 72 19.9 V25.9 Q72 29.4 68.5 29.4 H62.5 Q59 29.4 59 25.9 V19.9 Q59 16.4 62.5 16.4 Z M47 31.9 H53 Q56.5 31.9 56.5 35.4 V41.4 Q56.5 44.9 53 44.9 H47 Q43.5 44.9 43.5 41.4 V35.4 Q43.5 31.9 47 31.9 Z M62.5 31.9 H68.5 Q72 31.9 72 35.4 V41.4 Q72 44.9 68.5 44.9 H62.5 Q59 44.9 59 41.4 V35.4 Q59 31.9 62.5 31.9 Z M31.5 47.4 H37.5 Q41 47.4 41 50.9 V56.9 Q41 60.4 37.5 60.4 H31.5 Q28 60.4 28 56.9 V50.9 Q28 47.4 31.5 47.4 Z M47 47.4 H53 Q56.5 47.4 56.5 50.9 V56.9 Q56.5 60.4 53 60.4 H47 Q43.5 60.4 43.5 56.9 V50.9 Q43.5 47.4 47 47.4 Z M62.5 47.4 H68.5 Q72 47.4 72 50.9 V56.9 Q72 60.4 68.5 60.4 H62.5 Q59 60.4 59 56.9 V50.9 Q59 47.4 62.5 47.4 Z M31.5 62.9 H37.5 Q41 62.9 41 66.4 V72.4 Q41 75.9 37.5 75.9 H31.5 Q28 75.9 28 72.4 V66.4 Q28 62.9 31.5 62.9 Z M47 62.9 H53 Q56.5 62.9 56.5 66.4 V72.4 Q56.5 75.9 53 75.9 H47 Q43.5 75.9 43.5 72.4 V66.4 Q43.5 62.9 47 62.9 Z M62.5 62.9 H68.5 Q72 62.9 72 66.4 V72.4 Q72 75.9 68.5 75.9 H62.5 Q59 75.9 59 72.4 V66.4 Q59 62.9 62.5 62.9 Z M50 78.4 H50 Q56.5 78.4 56.5 84.9 V84.9 Q56.5 91.4 50 91.4 H50 Q43.5 91.4 43.5 84.9 V84.9 Q43.5 78.4 50 78.4 Z";
const BRAND_GREEN = "M81 16.4 H81 Q87.5 16.4 87.5 22.9 V22.9 Q87.5 29.4 81 29.4 H81 Q74.5 29.4 74.5 22.9 V22.9 Q74.5 16.4 81 16.4 Z M78 31.9 H84 Q87.5 31.9 87.5 35.4 V41.4 Q87.5 44.9 84 44.9 H78 Q74.5 44.9 74.5 41.4 V35.4 Q74.5 31.9 78 31.9 Z M78 47.4 H84 Q87.5 47.4 87.5 50.9 V56.9 Q87.5 60.4 84 60.4 H78 Q74.5 60.4 74.5 56.9 V50.9 Q74.5 47.4 78 47.4 Z M78 62.9 H84 Q87.5 62.9 87.5 66.4 V72.4 Q87.5 75.9 84 75.9 H78 Q74.5 75.9 74.5 72.4 V66.4 Q74.5 62.9 78 62.9 Z M81 78.4 H81 Q87.5 78.4 87.5 84.9 V84.9 Q87.5 91.4 81 91.4 H81 Q74.5 91.4 74.5 84.9 V84.9 Q74.5 78.4 81 78.4 Z";
const BRAND_GLOW = "M31.5 31.9 H37.5 Q41 31.9 41 35.4 V41.4 Q41 44.9 37.5 44.9 H31.5 Q28 44.9 28 41.4 V35.4 Q28 31.9 31.5 31.9 Z";
const CHEVRON_RIGHT = "M9 18l6-6-6-6";
const LIBRARY_ICON = "M16 6l4 14 M12 6v14 M8 8v12 M4 4v16";

const palette = (c) => {
  const isDark = c.suffix === "escuro";
  return {
    ...c,
    stem: isDark ? "#4F9A5A" : "#1F5E33",
    yellow: isDark ? "#FFC233" : "#F4B41A",
    red: isDark ? "#EE4A35" : "#E23B2E",
    green: isDark ? "#3FA75B" : "#2E8B4A",
    glow: "#FF9A7C",
    greenBg: isDark ? "#243B3D" : "#E2EFE6",
    greenText: isDark ? "#45B663" : "#287840",
    redBg: isDark ? "#482B36" : "#FCE7E6",
    redText: isDark ? "#F27766" : "#CD291D",
    selectBg: isDark ? "#274456" : "#E0F2F5",
    selectInk: isDark ? "#4CC7D8" : "#167683",
  };
};

const icon = (name, d, color, size = 14, width = 1.8) => ({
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

const brandSymbol = (p, name, size = 18) => {
  const layer = (k, d, fill) => ({ type: "path", name: `${name} · ${k}`, x: 0, y: 0, width: size, height: size, viewBox: [0, 0, 100, 100], d, fill });
  return {
    type: "frame",
    name,
    width: size,
    height: size,
    children: [
      layer("stem", BRAND_STEM, p.stem),
      layer("yellow", BRAND_YELLOW, p.yellow),
      layer("red", BRAND_RED, p.red),
      layer("green", BRAND_GREEN, p.green),
      layer("glow", BRAND_GLOW, p.glow),
    ],
  };
};

const spreadRow = (name, o, children) => ({
  type: "frame",
  name,
  width: o.w ?? "fill",
  height: o.h ?? "hug",
  ...(o.fill !== undefined ? { fill: o.fill } : {}),
  ...(o.stroke !== undefined ? { stroke: o.stroke } : {}),
  ...(o.radius !== undefined ? { radius: o.radius } : {}),
  layout: { mode: "row", gap: o.gap ?? 8, padding: o.pad ?? 0, align: o.align ?? "center", justify: "between", wrap: false },
  children,
});

const titlebar = (p, name) =>
  spreadRow(name, { h: 36, pad: [0, 12], fill: p.panel }, [
    row(`${name} · esq`, { gap: 10, align: "center" }, [
      brandSymbol(p, `${name} · marca`, 18),
      row(`${name} · menus`, { gap: 14, align: "center" }, [
        T("m1", "Arquivo", { fontSize: 12, fontWeight: 500, color: p.muted, lineHeight: 1.2 }),
        T("m2", "Editar", { fontSize: 12, fontWeight: 500, color: p.muted, lineHeight: 1.2 }),
        T("m3", "Exibir", { fontSize: 12, fontWeight: 500, color: p.muted, lineHeight: 1.2 }),
        T("m4", "Ajuda", { fontSize: 12, fontWeight: 500, color: p.muted, lineHeight: 1.2 }),
      ]),
    ]),
    row(`${name} · dir`, { gap: 8, align: "center" }, [
      { type: "rect", name: "min", width: 14, height: 14, radius: 4, fill: p.yellow },
      { type: "rect", name: "max", width: 14, height: 14, radius: 4, fill: p.green },
      { type: "rect", name: "close", width: 14, height: 14, radius: 4, fill: p.red },
    ]),
  ]);

const editorHeader = (p, name, { showBrand = true, library = false } = {}) =>
  spreadRow(name, { h: 48, pad: [0, 14], fill: p.panel }, [
    row(`${name} · esq`, { gap: 10, align: "center" }, [
      ...(library
        ? [
            icon("lib-icon", LIBRARY_ICON, p.select, 18, 2),
            { type: "rect", name: "div", width: 1, height: 20, fill: p.line },
          ]
        : showBrand
          ? [
              row(`${name} · lockup`, { gap: 6, align: "center" }, [
                brandSymbol(p, `${name} · sym`, 20),
                T(`${name} · word`, "paprika", { fontSize: 16, fontWeight: 600, color: p.ink, lineHeight: 1.1 }),
              ]),
              { type: "rect", name: "div", width: 1, height: 20, fill: p.line },
            ]
          : []),
      row(`${name} · trilha`, { gap: 6, align: "center" }, [
        T("b1", library ? "Bibliotecas" : "Workspaces", { fontSize: 13, fontWeight: 500, color: p.muted, lineHeight: 1.2 }),
        icon("c1", CHEVRON_RIGHT, p.muted, 13, 1.8),
        T("b2", library ? "Design System" : "Paprika", { fontSize: 13, fontWeight: 500, color: p.muted, lineHeight: 1.2 }),
        icon("c2", CHEVRON_RIGHT, p.muted, 13, 1.8),
        T("b3", "Página 1", { fontSize: 13, fontWeight: 600, color: p.ink, lineHeight: 1.2 }),
      ]),
      ...(library
        ? [
            row(`${name} · badge`, { h: 22, pad: [0, 8], radius: 999, fill: p.surface, align: "center" }, [
              T("lb", "Biblioteca", { fontSize: 12, fontWeight: 600, color: p.muted, lineHeight: 1.2 }),
            ]),
          ]
        : []),
    ]),
    row(`${name} · dir`, { gap: 8, align: "center" }, [
      row(`${name} · mcp`, { h: 26, pad: [0, 10], radius: 999, fill: p.selectBg, stroke: { color: p.select, width: 1 }, align: "center" }, [
        T("mcp-t", "Conectar agente", { fontSize: 12, fontWeight: 600, color: p.selectInk, lineHeight: 1.2 }),
      ]),
      row(`${name} · status`, { h: 26, pad: [0, 10], radius: 999, fill: p.surface, align: "center", gap: 6 }, [
        { type: "ellipse", name: "dot", width: 7, height: 7, fill: p.green },
        T("st-t", "MCP ligado", { fontSize: 12, fontWeight: 600, color: p.ink, lineHeight: 1.2 }),
      ]),
    ]),
  ]);

const previewWindow = (p, name, { withTitlebar = true, showBrand = true, library = false } = {}) =>
  col(name, { w: "fill", radius: 10, fill: p.bg, stroke: { color: p.line, width: 1 }, clip: true }, [
    ...(withTitlebar
      ? [titlebar(p, `${name} · titlebar`), { type: "rect", name: `${name} · sep1`, width: "fill", height: 1, fill: p.line }]
      : []),
    editorHeader(p, `${name} · header`, { showBrand, library }),
    { type: "rect", name: `${name} · sep2`, width: "fill", height: 1, fill: p.line },
    row(`${name} · canvas`, { w: "fill", h: 52, pad: [0, 14], fill: p.canvas, align: "center" }, [
      T(`${name} · hint`, "Área do canvas / painéis do editor", { fontSize: 12, color: p.muted, lineHeight: 1.2 }),
    ]),
  ]);

const board = (c) => {
  const p = palette(c);
  return col(
    `Cabeçalho editor desktop · ${p.suffix}`,
    {
      w: 1040,
      pad: 36,
      gap: 22,
      radius: 16,
      fill: p.bg,
      stroke: { color: p.line, width: 1 },
    },
    [
      col("cabeçalho", { w: "fill", gap: 6 }, [
        T("título", `Workspace desktop · cabeçalho sem logo duplicado (${p.suffix})`, { fontSize: 22, fontWeight: 700, color: p.ink, lineHeight: 1.25 }),
        T(
          "resumo",
          "No app desktop, o símbolo do Paprika já está fixo na barra superior da janela. O EditorHeader passa a receber showBrand={!hasDesktopChrome}, removendo o segundo logo empilhado sem alterar navegador nem bibliotecas.",
          { fontSize: 13, color: p.muted, lineHeight: 1.45, width: 964 },
        ),
      ]),
      col("c1", { w: "fill", gap: 8 }, [
        row("c1 · tag", { gap: 8, align: "center" }, [
          row("p1", { h: 22, pad: [0, 9], radius: 999, fill: p.redBg, align: "center" }, [
            T("p1t", "Antes · Desktop", { fontSize: 12, fontWeight: 600, color: p.redText, lineHeight: 1.2 }),
          ]),
          T("c1l", "Dois logos do Paprika empilhados no canto superior esquerdo", { fontSize: 12, fontWeight: 600, color: p.muted, lineHeight: 1.3 }),
        ]),
        previewWindow(p, "win-antes", { withTitlebar: true, showBrand: true }),
      ]),
      col("c2", { w: "fill", gap: 8 }, [
        row("c2 · tag", { gap: 8, align: "center" }, [
          row("p2", { h: 22, pad: [0, 9], radius: 999, fill: p.greenBg, align: "center" }, [
            T("p2t", "Depois · Desktop", { fontSize: 12, fontWeight: 600, color: p.greenText, lineHeight: 1.2 }),
          ]),
          T("c2l", "Logo apenas na barra da janela; breadcrumb começa limpo logo abaixo (+145 px de espaço)", { fontSize: 12, fontWeight: 600, color: p.muted, lineHeight: 1.3 }),
        ]),
        previewWindow(p, "win-depois", { withTitlebar: true, showBrand: false }),
      ]),
      col("c3", { w: "fill", gap: 8 }, [
        row("c3 · tag", { gap: 8, align: "center" }, [
          row("p3", { h: 22, pad: [0, 9], radius: 999, fill: p.surface, align: "center" }, [
            T("p3t", "Inalterado · Navegador & Biblioteca", { fontSize: 12, fontWeight: 600, color: p.ink, lineHeight: 1.2 }),
          ]),
          T("c3l", "No navegador o lockup continua visível; em Bibliotecas no desktop o ícone de biblioteca permanece", { fontSize: 12, fontWeight: 600, color: p.muted, lineHeight: 1.3 }),
        ]),
        previewWindow(p, "win-web", { withTitlebar: false, showBrand: true }),
        previewWindow(p, "win-lib", { withTitlebar: true, showBrand: false, library: true }),
      ]),
      col("notas", { w: "fill", gap: 4 }, [
        note(p, "n1", "1. EditorHeader recebe prop opcional showBrand (padrão true): quando false e sem library, omite BrandMark e o Divider inicial."),
        note(p, "n2", "2. editor/regions/header.tsx passa showBrand={readDesktopChrome() === null}: zero impacto no navegador web."),
      ]),
    ],
  );
};

const { roots } = await redrawBoardPage(call, "Workspace desktop · sem logo duplicado", [
  { tree: board(THEMES.dark), label: "board desktop header dark", suffix: "escuro" },
  { tree: board(THEMES.light), label: "board desktop header light", suffix: "claro" },
]);

const lint = await call("lint_design", { rootIds: roots.map((r) => r.id) });
console.log("lint_design:", JSON.stringify(lint.structuredContent?.counts));
if (lint.structuredContent?.groups?.some((g) => g.rule === "layout-overflow" || g.severity === "error")) {
  console.log(JSON.stringify(lint.structuredContent?.groups, null, 2));
}

if (args.png) {
  await saveBoardShots(call, "desktop-header-logo", roots, (r) => `desktop-header-logo-${r.suffix}.png`);
}

await close();
