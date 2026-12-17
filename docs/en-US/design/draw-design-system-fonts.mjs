#!/usr/bin/env node
// Prancha "PAP-A-227 — Fontes no Design System e uso no workspace":
// Seção Fontes na página Design System (ADR 0019) com adição a partir da biblioteca
// pessoal (PAP-A-226), envio local ou Google/Web, papel tipográfico e token $font-*,
// propagação em bibliotecas publicadas e grupo dedicado "Design system" no topo do FontPicker.
//
// Uso:
//   node docs/en-US/design/draw-design-system-fonts.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

export const TICKET = "PAP-A-227";
export const PAGE = "Fontes no Design System e workspace (PAP-A-227)";

const ACCENT = {
  light: { selectInk: "#167683", infoBg: "#E0F2F5", infoBorder: "#1FA3B5", badgeBg: "#EFE6D5", badgeInk: "#4E3E35", dangerInk: "#B63329" },
  dark: { selectInk: "#6AD9E8", infoBg: "#1F3748", infoBorder: "#4CC7D8", badgeBg: "#2C3350", badgeInk: "#C9D0E6", dangerInk: "#F08B82" },
};

const PLUS = "M12 5v14 M5 12h14";
const TYPE = "M4 7V4h16v3 M9 20h6 M12 4v16";
const CHECK = "M20 6L9 17l-5-5";
const TRASH = "M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6";
const DS = "M12 2l5 5-5 5-5-5Z M12 12l5 5-5 5-5-5Z";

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
  const fill = tone === "select" ? a.infoBg : a.badgeBg;
  const color = tone === "select" ? a.selectInk : a.badgeInk;
  return row(name, { h: 22, pad: [0, 8, 0, 8], radius: 999, fill }, [
    T(`${name} · t`, text, { fontSize: 12, fontWeight: 600, color }),
  ]);
}

function dsFontCard(c, a, name, { family, role, token, source, specimen, removable = true }) {
  return col(name, { w: "fill", gap: 8, pad: 12, radius: 10, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
    row(`${name} · topo`, { w: "fill", gap: 6 }, [
      T(`${name} · fam`, family, { fontSize: 14, fontWeight: 700, color: c.ink }),
      pill(c, a, `${name} · role`, role, "select"),
      pill(c, a, `${name} · src`, source, "neutral"),
      spacer(`${name} · sp`),
      ...(removable ? [icon(`${name} · del`, TRASH, a.dangerInk, 13)] : []),
    ]),
    T(`${name} · amostra`, specimen, { width: "fill", fontSize: 16, fontWeight: 600, color: c.ink }),
    row(`${name} · rodapé`, { w: "fill", gap: 8 }, [
      T(`${name} · tok`, token, { width: "fill", fontSize: 12, color: c.muted }),
    ]),
  ]);
}

function pickerRow(c, a, name, family, { badge = "", active = false } = {}) {
  return row(
    name,
    { w: "fill", h: 30, gap: 8, pad: [0, 8, 0, 8], radius: 6, ...(active ? { fill: c.selectSoft } : {}) },
    [
      active ? icon(`${name} · ck`, CHECK, a.selectInk, 13) : { type: "frame", name: `${name} · sp`, width: 13, height: 13 },
      T(`${name} · f`, family, { width: "fill", fontSize: 13, fontWeight: active ? 600 : 400, color: c.ink }),
      ...(badge ? [pill(c, a, `${name} · b`, badge, active ? "select" : "neutral")] : []),
    ],
  );
}

export function buildBoard(mode) {
  const c = THEMES[mode];
  const a = ACCENT[mode];

  const dsCol = col("1 · Página Design System › Fontes", { w: 430, gap: 12, pad: 18, radius: 12, fill: c.tile, stroke: { color: c.line, width: 1 } }, [
    row("DS · hdr", { w: "fill", gap: 8 }, [
      icon("DS · ic", DS, a.selectInk, 15),
      T("DS · título", "1 · Design System › Fontes", { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
      row("DS · add", { h: 28, gap: 5, pad: [0, 10, 0, 10], radius: 7, fill: a.infoBorder }, [
        icon("DS · plus", PLUS, c.onSelect, 12),
        T("DS · add t", "Adicionar fonte", { fontSize: 12, fontWeight: 600, color: c.onSelect }),
      ]),
    ]),
    note(c, "DS · desc", "Fontes locais e herdadas de bibliotecas aparecem com amostra, papel tipográfico e token $font-* opcional."),
    col("DS · lista", { w: "fill", gap: 10 }, [
      dsFontCard(c, a, "DF1", { family: "Fraunces", role: "Display", token: "$font-display · Embutida (TTF)", source: "Biblioteca", specimen: "Aa Bb Cc 0123 · Títulos de impacto" }),
      dsFontCard(c, a, "DF2", { family: "Inter", role: "Body", token: "$font-body · Embutida (TTF)", source: "Workspace", specimen: "Aa Bb Cc 0123 · Texto de interface" }),
      dsFontCard(c, a, "DF3", { family: "JetBrains Mono", role: "Mono", token: "$font-mono · Google Fonts", source: "Herdada v3", specimen: "const scale = 1.25;", removable: false }),
    ]),
  ]);

  const dialogCol = col("2 · Diálogo Adicionar fonte ao Design System", { w: 344, gap: 12, pad: 18, radius: 12, fill: c.tile, stroke: { color: c.line, width: 1 } }, [
    T("Dlg · título", "2 · Adicionar fonte ao Design System", { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Dlg · desc", "Escolha direto da sua biblioteca pessoal (PAP-A-226), envie um arquivo ou informe uma fonte web."),
    row("Dlg · abas", { w: "fill", h: 32, gap: 4, pad: 3, radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
      row("Tab1", { w: "fill", h: 26, radius: 6, fill: c.panel, pad: [0, 8, 0, 8] }, [
        T("Tab1 · t", "Minha biblioteca", { fontSize: 12, fontWeight: 600, color: c.ink }),
      ]),
      row("Tab2", { h: 26, radius: 6, pad: [0, 8, 0, 8] }, [
        T("Tab2 · t", "Arquivo", { fontSize: 12, color: c.muted }),
      ]),
      row("Tab3", { h: 26, radius: 6, pad: [0, 8, 0, 8] }, [
        T("Tab3 · t", "Web", { fontSize: 12, color: c.muted }),
      ]),
    ]),
    col("Dlg · lib list", { w: "fill", gap: 6 }, [
      row("UL1", { w: "fill", h: 42, gap: 8, pad: [0, 10, 0, 10], radius: 8, fill: c.selectSoft, stroke: { color: a.infoBorder, width: 1.5 } }, [
        icon("UL1 · ic", TYPE, a.selectInk, 13),
        T("UL1 · fam", "Fraunces", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
        pill(c, a, "UL1 · fmt", "TTF", "select"),
      ]),
      row("UL2", { w: "fill", h: 42, gap: 8, pad: [0, 10, 0, 10], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
        icon("UL2 · ic", TYPE, c.muted, 13),
        T("UL2 · fam", "Roboto", { width: "fill", fontSize: 13, color: c.ink }),
        pill(c, a, "UL2 · fmt", "TTF"),
      ]),
    ]),
    col("Dlg · role", { w: "fill", gap: 4 }, [
      T("Dlg · role lbl", "Papel tipográfico", { fontSize: 12, fontWeight: 600, color: c.ink }),
      row("Dlg · role in", { w: "fill", h: 32, pad: [0, 10, 0, 10], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
        T("Dlg · role val", "Display", { fontSize: 13, color: c.ink }),
      ]),
    ]),
    row("Dlg · tok chk", { w: "fill", gap: 8 }, [
      { type: "frame", name: "Dlg · box", width: 16, height: 16, radius: 4, fill: a.infoBorder, layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false }, children: [icon("Dlg · box ck", CHECK, c.onSelect, 11)] },
      T("Dlg · tok txt", "Criar token $font-display", { width: "fill", fontSize: 12, color: c.ink }),
    ]),
    row("Dlg · footer", { w: "fill", gap: 8 }, [
      spacer("Dlg · sp"),
      row("Dlg · cancel", { h: 32, pad: [0, 12, 0, 12], radius: 8, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
        T("Dlg · cancel t", "Cancelar", { fontSize: 12, fontWeight: 600, color: c.ink }),
      ]),
      row("Dlg · confirm", { h: 32, pad: [0, 12, 0, 12], radius: 8, fill: a.infoBorder }, [
        T("Dlg · confirm t", "Adicionar", { fontSize: 12, fontWeight: 600, color: c.onSelect }),
      ]),
    ]),
  ]);

  const pickerCol = col("3 · Uso no workspace (FontPicker)", { w: 306, gap: 12, pad: 18, radius: 12, fill: c.tile, stroke: { color: c.line, width: 1 } }, [
    T("Pick · título", "3 · Uso no workspace (FontPicker)", { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "Pick · desc", "Fontes do Design System aparecem no topo do seletor com selo de papel, prontas para aplicar em qualquer texto."),
    col("Pick · popup", { w: "fill", gap: 4, pad: 8, radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 }, shadow: { x: 0, y: 8, blur: 20, color: c.shadow } }, [
      T("Pick · g1", "DESIGN SYSTEM", { fontSize: 12, fontWeight: 700, letterSpacing: 0.7, color: a.selectInk }),
      pickerRow(c, a, "PR1", "Fraunces", { badge: "Display", active: true }),
      pickerRow(c, a, "PR2", "Inter", { badge: "Body" }),
      pickerRow(c, a, "PR3", "JetBrains Mono", { badge: "Mono" }),
      hr(c, "Pick · hr1"),
      T("Pick · g2", "NESTE DOCUMENTO", { fontSize: 12, fontWeight: 700, letterSpacing: 0.7, color: c.muted }),
      pickerRow(c, a, "PR4", "Barlow", { badge: "Workspace" }),
      hr(c, "Pick · hr2"),
      T("Pick · g3", "COMUNS", { fontSize: 12, fontWeight: 700, letterSpacing: 0.7, color: c.muted }),
      pickerRow(c, a, "PR5", "System UI"),
      pickerRow(c, a, "PR6", "Georgia"),
    ]),
  ]);

  const rulesBar = row("Regras de arquitetura", { w: "fill", gap: 20, pad: 18, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 }, align: "start" }, [
    col("R1", { w: 346, gap: 6 }, [
      T("R1 · t", "Schema 1.x aditivo (TS + Go + goldens)", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "R1 · d", "DesignSystem.fonts[] (id, family, role?, token?, fontKeys?, fallback?, source?) validado em ambos os cores e exposto em describeDesignSystem / get_design_system."),
    ]),
    col("R2", { w: 346, gap: 6 }, [
      T("R2 · t", "Transação atômica e bibliotecas (ADR 0007)", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "R2 · d", "Adicionar fonte grava set_fonts + set_tokens + set_design_system em 1 passo de desfazer via applyOps. Publicar/carregar biblioteca propaga doc.fonts e designSystem.fonts."),
    ]),
    col("R3", { w: 346, gap: 6 }, [
      T("R3 · t", "Paridade de render e export", { fontSize: 13, fontWeight: 700, color: c.ink }),
      note(c, "R3 · d", "Ao embutir o binário em doc.fonts, canvas (@font-face), WASM, paprika-render e exports HTML/SVG/PDF já renderizam a fonte automaticamente."),
    ]),
  ]);

  return col(`Prancha · Fontes no Design System · ${c.suffix}`, { w: 1180, gap: 22, pad: 28, fill: c.bg }, [
    col("Cabeçalho", { w: "fill", gap: 6 }, [
      T("Rótulo", `PAP-A-227 · FONTES NO DESIGN SYSTEM E USO NO WORKSPACE · ${c.suffix.toUpperCase()}`, { fontSize: 12, fontWeight: 700, letterSpacing: 0.8, color: a.selectInk }),
      T("Título", "Vincular fontes ao Design System e aplicá-las no workspace", { fontSize: 22, fontWeight: 700, color: c.ink }),
      note(c, "Resumo", "Integra a biblioteca de fontes do usuário (PAP-A-226) à página Design System (ADR 0019), bibliotecas publicadas (ADR 0007) e ao topo do FontPicker no editor."),
    ]),
    row("Fluxo", { w: "fill", gap: 20, align: "start" }, [dsCol, dialogCol, pickerCol]),
    rulesBar,
  ]);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = boardArgs("draw-design-system-fonts.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
  const { call, close } = await connectBoard(TICKET, args.url, args.workspace);
  const { roots } = await redrawBoardPage(call, PAGE, [
    { tree: buildBoard("light"), label: "Prancha PAP-A-227 (claro)", suffix: "claro" },
    { tree: buildBoard("dark"), label: "Prancha PAP-A-227 (escuro)", suffix: "escuro" },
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
