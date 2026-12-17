#!/usr/bin/env node
// Prancha "PAP-A-226 — Configurações do usuário › Fontes (importar, exportar, remover e inspetor de glifos)":
// Nova seção Fontes nas Configurações com biblioteca persistida no servidor (SQLite + /api/user-fonts),
// importação (TTF/OTF/WOFF/WOFF2), download/exportação do binário original, remoção com confirmação,
// grade virtualizada/filtrável de glifos e inspetor vetorial com guias tipográficas e parâmetros.
//
// Uso:
//   node docs/en-US/design/draw-settings-fonts.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, STATUS, THEMES } from "./board-kit.mjs";

export const TICKET = "PAP-A-226";
export const PAGE = "Configurações · Fontes e glifos (PAP-A-226)";

const ACCENT = {
  light: { selectInk: "#167683", infoBg: "#E0F2F5", infoBorder: "#1FA3B5", badgeBg: "#EFE6D5", badgeInk: "#4E3E35", warnBg: "#FEF4DF", warnInk: "#7B4F08", dangerInk: "#B63329" },
  dark: { selectInk: "#6AD9E8", infoBg: "#1F3748", infoBorder: "#4CC7D8", badgeBg: "#2C3350", badgeInk: "#C9D0E6", warnBg: "#392F1E", warnInk: "#F0C56E", dangerInk: "#F08B82" },
};

const TYPE_ICON = "M4 7V4h16v3 M9 20h6 M12 4v16";
const UPLOAD = "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12";
const DOWNLOAD = "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3";
const TRASH = "M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6";
const SEARCH = "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z M21 21l-4.3-4.3";
const BACK = "M19 12H5 M12 19l-7-7 7-7";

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

function pill(c, a, name, text, tone = "neutral") {
  const fill = tone === "select" ? a.infoBg : tone === "warn" ? a.warnBg : a.badgeBg;
  const color = tone === "select" ? a.selectInk : tone === "warn" ? a.warnInk : a.badgeInk;
  return row(name, { h: 22, pad: [0, 8, 0, 8], radius: 999, fill }, [
    T(`${name} · t`, text, { fontSize: 12, fontWeight: 600, color }),
  ]);
}

function navItem(c, a, name, label, active = false) {
  return row(
    name,
    { w: "fill", h: 32, gap: 8, pad: [0, 10, 0, 10], radius: 8, ...(active ? { fill: c.selectSoft } : {}) },
    [
      T(`${name} · t`, label, { width: "fill", fontSize: 13, fontWeight: active ? 600 : 400, color: active ? a.selectInk : c.ink }),
    ],
  );
}

function fontRow(c, a, name, { family, meta, format, glyphs, size, badge = "", selected = false }) {
  return row(
    name,
    {
      w: "fill",
      h: 58,
      gap: 12,
      pad: [8, 12, 8, 12],
      radius: 10,
      fill: selected ? c.selectSoft : c.bg,
      stroke: { color: selected ? a.infoBorder : c.line, width: selected ? 1.5 : 1 },
    },
    [
      {
        type: "frame",
        name: `${name} · amostra`,
        width: 40,
        height: 40,
        radius: 8,
        fill: c.panel,
        stroke: { color: c.line, width: 1 },
        layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
        children: [T(`${name} · Aa`, "Aa", { fontSize: 17, fontWeight: 700, color: c.ink })],
      },
      col(`${name} · info`, { w: "fill", gap: 3 }, [
        row(`${name} · topo`, { w: "fill", gap: 6 }, [
          T(`${name} · familia`, family, { fontSize: 14, fontWeight: 700, color: c.ink }),
          pill(c, a, `${name} · fmt`, format, "neutral"),
          ...(badge ? [pill(c, a, `${name} · lic`, badge, "warn")] : []),
        ]),
        T(`${name} · meta`, `${meta} · ${glyphs} · ${size}`, { width: "fill", fontSize: 12, color: selected ? a.badgeInk : c.muted }),
      ]),
      row(`${name} · ações`, { gap: 6 }, [
        row(`${name} · ver`, { h: 28, pad: [0, 10, 0, 10], radius: 7, fill: selected ? a.infoBorder : c.panel, stroke: { color: selected ? a.infoBorder : c.line, width: 1 } }, [
          T(`${name} · ver t`, "Glifos", { fontSize: 12, fontWeight: 600, color: selected ? c.onSelect : c.ink }),
        ]),
        {
          type: "frame",
          name: `${name} · baixar`,
          width: 28,
          height: 28,
          radius: 7,
          fill: c.panel,
          stroke: { color: c.line, width: 1 },
          layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
          children: [icon(`${name} · dl`, DOWNLOAD, c.ink, 13)],
        },
        {
          type: "frame",
          name: `${name} · remover`,
          width: 28,
          height: 28,
          radius: 7,
          fill: c.panel,
          stroke: { color: c.line, width: 1 },
          layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false },
          children: [icon(`${name} · del`, TRASH, a.dangerInk, 13)],
        },
      ]),
    ],
  );
}

function glyphTile(c, a, name, ch, cp, selected = false) {
  return col(
    name,
    {
      w: 56,
      h: 58,
      gap: 2,
      pad: [6, 4, 4, 4],
      radius: 8,
      align: "center",
      fill: selected ? c.selectSoft : c.bg,
      stroke: { color: selected ? a.infoBorder : c.line, width: selected ? 1.5 : 1 },
    },
    [
      T(`${name} · ch`, ch, { fontSize: 20, fontWeight: 600, color: c.ink }),
      T(`${name} · cp`, cp, { fontSize: 12, color: selected ? a.selectInk : c.muted }),
    ],
  );
}

function kvRow(c, name, k, v) {
  return row(name, { w: "fill", h: 24, gap: 8 }, [
    T(`${name} · k`, k, { width: "fill", fontSize: 12, color: c.muted }),
    T(`${name} · v`, v, { fontSize: 12, fontWeight: 600, color: c.ink }),
  ]);
}

export function buildBoard(mode) {
  const c = THEMES[mode];
  const a = ACCENT[mode];

  const sidebar = col("Sidebar Configurações", { w: 204, h: "fill", gap: 10, pad: [18, 12, 18, 12], fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    row("Voltar", { gap: 6 }, [
      icon("Voltar · seta", BACK, a.selectInk, 12),
      T("Voltar · t", "Voltar", { fontSize: 12, fontWeight: 600, color: a.selectInk }),
    ]),
    T("Título nav", "Configurações", { fontSize: 18, fontWeight: 700, color: c.ink }),
    col("Lista seções", { w: "fill", gap: 2 }, [
      navItem(c, a, "Nav · Perfil", "Perfil"),
      navItem(c, a, "Nav · Segurança", "Segurança"),
      navItem(c, a, "Nav · Agentes", "Agentes"),
      navItem(c, a, "Nav · Fontes", "Fontes", true),
      navItem(c, a, "Nav · Backups", "Backups"),
      navItem(c, a, "Nav · Time", "Time"),
      navItem(c, a, "Nav · Comunidade", "Comunidade"),
    ]),
  ]);

  const libraryCard = col("Card Biblioteca de fontes", { w: "fill", gap: 12, pad: 18, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    row("Lib · topo", { w: "fill", gap: 10 }, [
      col("Lib · textos", { w: "fill", gap: 2 }, [
        row("Lib · titulo row", { gap: 8 }, [
          T("Lib · titulo", "Biblioteca de fontes", { fontSize: 15, fontWeight: 700, color: c.ink }),
          pill(c, a, "Lib · qtd", "3 fontes"),
        ]),
        note(c, "Lib · desc", "Importe arquivos TTF, OTF, WOFF ou WOFF2, exporte o original, remova ou inspecione os glifos."),
      ]),
      row("Lib · importar", { h: 34, gap: 6, pad: [0, 12, 0, 12], radius: 8, fill: a.infoBorder }, [
        icon("Lib · up", UPLOAD, c.onSelect, 13),
        T("Lib · up t", "Importar fonte…", { fontSize: 13, fontWeight: 600, color: c.onSelect }),
      ]),
    ]),
    col("Lib · linhas", { w: "fill", gap: 8 }, [
      fontRow(c, a, "F1", { family: "Inter Display", meta: "400 Regular · UPEM 2048", format: "TTF", glyphs: "1.428 glifos", size: "312 KB", selected: true }),
      fontRow(c, a, "F2", { family: "Fraunces Variable", meta: "400 Regular · UPEM 1000 · Variável", format: "TTF", glyphs: "984 glifos", size: "418 KB" }),
      fontRow(c, a, "F3", { family: "Brand Serif Pro", meta: "700 Bold · UPEM 1000", format: "OTF", glyphs: "620 glifos", size: "184 KB", badge: "Restrita" }),
    ]),
  ]);

  const glyphStage = {
    type: "frame",
    name: "Stage glifo",
    width: "fill",
    height: 196,
    radius: 10,
    fill: c.bg,
    stroke: { color: c.line, width: 1 },
    clip: true,
    children: [
      { type: "rect", name: "LSB faixa", x: 18, y: 12, width: 46, height: 172, fill: c.selectSoft, opacity: 0.45 },
      { type: "rect", name: "RSB faixa", x: 244, y: 12, width: 46, height: 172, fill: c.selectSoft, opacity: 0.45 },
      { type: "rect", name: "Guia Ascender", x: 12, y: 28, width: 292, height: 1, fill: c.line },
      { type: "rect", name: "Guia Cap", x: 12, y: 46, width: 292, height: 1, fill: a.infoBorder, opacity: 0.5 },
      { type: "rect", name: "Guia xHeight", x: 12, y: 82, width: 292, height: 1, fill: c.line },
      { type: "rect", name: "Guia Baseline", x: 12, y: 148, width: 292, height: 1.5, fill: a.infoBorder },
      { type: "rect", name: "Guia Descender", x: 12, y: 176, width: 292, height: 1, fill: c.line },
      T("Etiqueta Asc", "asc 1984", { x: 16, y: 14, fontSize: 12, color: c.muted }),
      T("Etiqueta Cap", "cap 1490", { x: 244, y: 31, fontSize: 12, color: a.selectInk }),
      T("Etiqueta Base", "baseline 0", { x: 234, y: 151, fontSize: 12, fontWeight: 600, color: a.selectInk }),
      T("Glifo Grande", "A", { x: 112, y: 26, fontSize: 124, fontWeight: 700, color: c.ink }),
    ],
  };

  const inspectorCard = col("Card Inspetor de glifos", { w: "fill", gap: 14, pad: 18, radius: 12, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
    row("Insp · topo", { w: "fill", gap: 8 }, [
      icon("Insp · icone", TYPE_ICON, a.selectInk, 15),
      T("Insp · titulo", "Inter Display — Glifos e parâmetros", { fontSize: 15, fontWeight: 700, color: c.ink }),
      spacer("Insp · sp"),
      pill(c, a, "Insp · liga", "liga", "select"),
      pill(c, a, "Insp · kern", "kern", "select"),
      pill(c, a, "Insp · tnum", "tnum", "select"),
      pill(c, a, "Insp · ss01", "ss01", "select"),
    ]),
    row("Insp · métricas fonte", { w: "fill", gap: 8 }, [
      pill(c, a, "M1", "UPEM 2048"),
      pill(c, a, "M2", "Ascender 1984"),
      pill(c, a, "M3", "Descender -494"),
      pill(c, a, "M4", "Cap 1490"),
      pill(c, a, "M5", "x-height 1118"),
      pill(c, a, "M6", "Line gap 0"),
    ]),
    hr(c, "Insp · hr"),
    row("Insp · split", { w: "fill", gap: 16, align: "start" }, [
      col("Insp · grade col", { w: 468, gap: 10 }, [
        row("Insp · busca", { w: "fill", h: 32, gap: 8, pad: [0, 10, 0, 10], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
          icon("Insp · lupa", SEARCH, c.muted, 13),
          T("Insp · placeholder", "Buscar caractere, U+0041, nome ou GID…", { width: "fill", fontSize: 12, color: c.muted }),
          pill(c, a, "Insp · filtro", "Latim básico"),
        ]),
        row("Grade · r1", { w: "fill", gap: 6 }, [
          glyphTile(c, a, "G1", "A", "0041", true),
          glyphTile(c, a, "G2", "B", "0042"),
          glyphTile(c, a, "G3", "C", "0043"),
          glyphTile(c, a, "G4", "D", "0044"),
          glyphTile(c, a, "G5", "E", "0045"),
          glyphTile(c, a, "G6", "F", "0046"),
          glyphTile(c, a, "G7", "G", "0047"),
        ]),
        row("Grade · r2", { w: "fill", gap: 6 }, [
          glyphTile(c, a, "G8", "H", "0048"),
          glyphTile(c, a, "G9", "I", "0049"),
          glyphTile(c, a, "G10", "J", "004A"),
          glyphTile(c, a, "G11", "K", "004B"),
          glyphTile(c, a, "G12", "L", "004C"),
          glyphTile(c, a, "G13", "M", "004D"),
          glyphTile(c, a, "G14", "N", "004E"),
        ]),
        row("Grade · r3", { w: "fill", gap: 6 }, [
          glyphTile(c, a, "G15", "a", "0061"),
          glyphTile(c, a, "G16", "g", "0067"),
          glyphTile(c, a, "G17", "ç", "00E7"),
          glyphTile(c, a, "G18", "ã", "00E3"),
          glyphTile(c, a, "G19", "€", "20AC"),
          glyphTile(c, a, "G20", "→", "2192"),
          glyphTile(c, a, "G21", "fi", "FB01"),
        ]),
        note(c, "Grade · virtual", "Grade virtualizada (@tanstack/react-virtual): suporta fontes com milhares de glifos sem travar."),
      ]),
      col("Insp · detalhe col", { w: 320, gap: 10 }, [
        glyphStage,
        col("Insp · params", { w: "fill", gap: 2, pad: [10, 12, 10, 12], radius: 10, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
          kvRow(c, "P1", "Caractere / Unicode", "A · U+0041"),
          kvRow(c, "P2", "GID / Nome", "#36 · A"),
          kvRow(c, "P3", "Avanço (advance)", "1366 u"),
          kvRow(c, "P4", "Bearings (LSB / RSB)", "42 u / 42 u"),
          kvRow(c, "P5", "Caixa (xMin, yMin, xMax, yMax)", "42, 0, 1324, 1490"),
        ]),
      ]),
    ]),
  ]);

  const shell = row("Janela Configurações", { w: "fill", h: 900, gap: 0, fill: c.bg, radius: 14, stroke: { color: c.line, width: 1 }, clip: true, align: "start" }, [
    sidebar,
    col("Conteúdo Configurações", { w: "fill", h: "fill", gap: 16, pad: [20, 24, 20, 24] }, [
      col("Cabeçalho seção", { w: "fill", gap: 4 }, [
        T("Seção título", "Fontes", { fontSize: 20, fontWeight: 700, color: c.ink }),
        note(c, "Seção intro", "Gerencie sua biblioteca de fontes pessoais: importe, exporte, remova e inspecione glifos com métricas OpenType."),
      ]),
      libraryCard,
      inspectorCard,
    ]),
  ]);

  const rulesBar = row("Regras de arquitetura", { w: "fill", gap: 20, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 }, align: "start" }, [
    col("R1", { w: 346, gap: 6 }, [
      T("R1 · t", "Persistência e API Go (SQLite mig. 19)", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "R1 · d", "Tabela user_fonts (deduplicação por SHA-256) e rotas /api/user-fonts (listar, POST importar, GET /file exportar, GET /glyphs e /glyphs/:gid, DELETE remover)."),
    ]),
    col("R2", { w: 346, gap: 6 }, [
      T("R2 · t", "Inspeção OpenType nativa (go-text)", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "R2 · d", "Extrai cmap, contornos vetoriais SVG (GlyphDataOutline), advance, LSB/RSB, bbox, UPEM, ascender/descender/xHeight/capHeight, features GSUB/GPOS e eixos fvar."),
    ]),
    col("R3", { w: 346, gap: 6 }, [
      T("R3 · t", "UI pura + grade virtualizada (Regra 7 & 8)", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "R3 · d", "FontsSection em frontends/settings recebe estado por props e callbacks; grade virtualizada (@tanstack/react-virtual) e contorno buscado sob demanda por GID."),
    ]),
  ]);

  return col(`Prancha · Configurações Fontes · ${c.suffix}`, { w: 1180, gap: 22, pad: 28, fill: c.bg }, [
    col("Cabeçalho da prancha", { w: "fill", gap: 6 }, [
      T("Rótulo", `PAP-A-226 · CONFIGURAÇÕES › FONTES E INSPETOR DE GLIFOS · ${c.suffix.toUpperCase()}`, { fontSize: 12, fontWeight: 700, letterSpacing: 0.8, color: a.selectInk }),
      T("Título", "Gerenciamento de fontes do usuário e inspetor de glifos com parâmetros", { fontSize: 22, fontWeight: 700, color: c.ink }),
      note(c, "Resumo", "Seção dedicada em Configurações para importar, exportar e remover fontes (TTF/OTF/WOFF/WOFF2) e explorar cada glifo com contorno vetorial, guias tipográficas e métricas OpenType."),
    ]),
    shell,
    rulesBar,
  ]);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = boardArgs("draw-settings-fonts.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
  const { call, close } = await connectBoard(TICKET, args.url, args.workspace);
  const { roots } = await redrawBoardPage(call, PAGE, [
    { tree: buildBoard("light"), label: "Prancha PAP-A-226 (claro)", suffix: "claro" },
    { tree: buildBoard("dark"), label: "Prancha PAP-A-226 (escuro)", suffix: "escuro" },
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
