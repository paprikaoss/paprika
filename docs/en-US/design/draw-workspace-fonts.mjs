#!/usr/bin/env node
// Prancha "PAP-A-154 (parte 2) — Importar e gerenciar fontes no workspace (UI)":
// (1) Ponto de entrada no FontPicker (badge "Workspace" nas famílias importadas + ação "Importar fontes…" no rodapé);
// (2) Diálogo "Fontes do workspace" com dropzone (.ttf, .otf, .woff, .woff2, até 6 MiB) e lista de fontes instaladas
//     com amostra "Aa", peso/estilo/formato, selo de licença OS/2 fsType e remoção com Ctrl+Z;
// (3) Revisão de arquivos selecionados com edição de família/peso/itálico e aviso explícito (NoticeCard) para
//     licença restrita (OS/2 fsType), no-subsetting e WOFF2 apenas no navegador;
// (4) Estados vazio, erro de formato/tamanho e toast de confirmação com Desfazer.
//
// Uso:
//   node docs/en-US/design/draw-workspace-fonts.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const TICKET = "PAP-A-154";
const PAGE = "Fontes do workspace (PAP-A-154)";
const args = boardArgs("draw-workspace-fonts.mjs --url <http://host:porta/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

const ACCENT = {
  light: {
    action: "#C4321F",
    onAction: "#FFFFFF",
    selectInk: "#136C78",
    infoBg: "#E0F2F5",
    infoBorder: "#1FA3B5",
    warnBg: "#FDF2D8",
    warnBorder: "#B57310",
    warnInk: "#7A4B06",
    greenBg: "#E3F5EC",
    greenInk: "#196745",
    dangerBg: "#FDEAE8",
    dangerBorder: "#C4321F",
    dangerInk: "#9E2314",
    dropBg: "#F6EEDF",
  },
  dark: {
    action: "#CC3A27",
    onAction: "#FFFFFF",
    selectInk: "#5CD4E4",
    infoBg: "#1F3B4B",
    infoBorder: "#4CC7D8",
    warnBg: "#362A14",
    warnBorder: "#E0A43B",
    warnInk: "#F5C970",
    greenBg: "#183328",
    greenInk: "#6AD6A5",
    dangerBg: "#3A1E1E",
    dangerBorder: "#E05A4F",
    dangerInk: "#F6A199",
    dropBg: "#1A2033",
  },
};

const ICON_UPLOAD = "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12";
const ICON_CHECK = "M20 6L9 17l-5-5";
const ICON_CHEVRON = "M7 15l5 5 5-5 M7 9l5-5 5 5";
const ICON_CLOSE = "M18 6L6 18 M6 6l12 12";
const ICON_TRASH = "M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6";
const ICON_WARN = "M12 9v4 M12 17h.01 M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z";
const ICON_REFRESH = "M21 12a9 9 0 1 1-2.64-6.36 M21 3v6h-6";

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

function badge(name, label, bg, fg, border) {
  return row(
    name,
    {
      h: 20,
      pad: [0, 7, 0, 7],
      radius: 999,
      fill: bg,
      ...(border ? { stroke: { color: border, width: 1 } } : {}),
    },
    [T(`${name} · t`, label, { fontSize: 11, fontWeight: 600, color: fg })],
  );
}

function btn(c, a, name, label, primary = false) {
  return row(
    name,
    {
      h: 32,
      pad: [0, 14, 0, 14],
      gap: 6,
      radius: 8,
      fill: primary ? a.action : c.panel,
      stroke: primary ? undefined : { color: c.line, width: 1 },
      align: "center",
    },
    [T(`${name} · texto`, label, { fontSize: 13, fontWeight: 600, color: primary ? a.onAction : c.ink })],
  );
}

function iconBtn(c, name, d, color) {
  return row(
    name,
    {
      w: 28,
      h: 28,
      pad: [0, 7, 0, 7],
      radius: 6,
      fill: c.surface,
      stroke: { color: c.line, width: 1 },
      align: "center",
    },
    [icon(`${name} · ic`, d, color, 13)],
  );
}

function fontPickerCard(c, a) {
  const trigger = row("FontPicker · campo", { w: "fill", h: 36, gap: 8, pad: [0, 10, 0, 12], radius: 8, fill: c.panel, stroke: { color: a.infoBorder, width: 1 } }, [
    T("FontPicker · valor", "Acme Brand", { width: "fill", fontSize: 13, fontWeight: 500, color: c.ink }),
    icon("FontPicker · setas", ICON_CHEVRON, c.muted, 14),
  ]);

  const popover = col(
    "FontPicker · lista",
    {
      w: "fill",
      gap: 4,
      pad: 8,
      radius: 10,
      fill: c.panel,
      stroke: { color: c.line, width: 1 },
      shadow: { x: 0, y: 10, blur: 24, color: c.shadow },
    },
    [
      T("Grupo · doc", "NESTE DOCUMENTO", { fontSize: 11, fontWeight: 700, letterSpacing: 0.8, color: c.muted }),
      row("Item · Acme Brand", { w: "fill", h: 32, gap: 8, pad: [0, 8, 0, 8], radius: 6, fill: c.selectSoft }, [
        T("Item · Acme Brand t", "Acme Brand", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
        badge("Item · badge ws", "Workspace", c.panel, a.selectInk, a.infoBorder),
        icon("Item · check", ICON_CHECK, a.selectInk, 14),
      ]),
      row("Item · Inter", { w: "fill", h: 30, gap: 8, pad: [0, 8, 0, 8], radius: 6 }, [
        T("Item · Inter t", "Inter", { width: "fill", fontSize: 13, color: c.ink }),
      ]),
      hr(c, "Popover · div 1"),
      T("Grupo · comuns", "COMUNS", { fontSize: 11, fontWeight: 700, letterSpacing: 0.8, color: c.muted }),
      row("Item · Georgia", { w: "fill", h: 28, gap: 8, pad: [0, 8, 0, 8], radius: 6 }, [
        T("Item · Georgia t", "Georgia", { width: "fill", fontSize: 13, color: c.ink }),
      ]),
      row("Item · JetBrains Mono", { w: "fill", h: 28, gap: 8, pad: [0, 8, 0, 8], radius: 6 }, [
        T("Item · JetBrains Mono t", "JetBrains Mono", { width: "fill", fontSize: 13, color: c.ink }),
      ]),
      hr(c, "Popover · div 2"),
      row("Ação · Importar fontes (novo)", { w: "fill", h: 32, gap: 8, pad: [0, 8, 0, 8], radius: 6, fill: a.infoBg }, [
        icon("Ação · upload", ICON_UPLOAD, a.selectInk, 14),
        T("Ação · Importar t", "Importar fontes…", { width: "fill", fontSize: 13, fontWeight: 600, color: a.selectInk }),
      ]),
      row("Ação · Fontes do sistema", { w: "fill", h: 30, gap: 8, pad: [0, 8, 0, 8], radius: 6 }, [
        icon("Ação · refresh", ICON_REFRESH, c.muted, 13),
        T("Ação · Sistema t", "Carregar fontes do sistema", { width: "fill", fontSize: 13, color: c.muted }),
      ]),
    ],
  );

  return col("Card 1 · Ponto de entrada", { w: 420, gap: 12, pad: 20, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 } }, [
    T("C1 · título", "1 · Ponto de entrada no FontPicker", { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "C1 · desc", "Famílias importadas em doc.fonts exibem selo Workspace; o rodapé abre o diálogo direto do painel de Tipografia."),
    col("Seção · Tipografia", { w: "fill", gap: 6, pad: 12, radius: 10, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
      T("Label · Fonte", "Fonte", { fontSize: 12, fontWeight: 600, color: c.muted }),
      trigger,
      popover,
    ]),
  ]);
}

function installedFontRow(c, a, { name, family, meta, badgeLabel, badgeKind, italic = false, weight = 400 }) {
  const bStyle =
    badgeKind === "green"
      ? { bg: a.greenBg, fg: a.greenInk }
      : badgeKind === "warn"
        ? { bg: a.warnBg, fg: a.warnInk, border: a.warnBorder }
        : { bg: c.surface, fg: c.muted, border: c.line };

  return row(name, { w: "fill", gap: 12, pad: [10, 12, 10, 12], radius: 10, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
    row(`${name} · amostra`, { w: 40, h: 40, pad: [0, 8, 0, 8], radius: 8, fill: c.panel, stroke: { color: c.line, width: 1 }, align: "center" }, [
      T(`${name} · Aa`, "Aa", { fontSize: 17, fontWeight: weight, color: c.ink }),
    ]),
    col(`${name} · info`, { w: "fill", gap: 3 }, [
      row(`${name} · top`, { w: "fill", gap: 8 }, [
        T(`${name} · fam`, family, { fontSize: 13, fontWeight: 600, color: c.ink }),
        badge(`${name} · selo`, badgeLabel, bStyle.bg, bStyle.fg, bStyle.border),
      ]),
      T(`${name} · meta`, meta, { width: "fill", fontSize: 12, color: c.muted }),
    ]),
    iconBtn(c, `${name} · remover`, ICON_TRASH, c.muted),
  ]);
}

function manageDialogCard(c, a) {
  const modal = col(
    "Modal · Gerenciar fontes",
    {
      w: "fill",
      gap: 14,
      pad: 20,
      radius: 14,
      fill: c.panel,
      stroke: { color: c.line, width: 1 },
      shadow: { x: 0, y: 12, blur: 28, color: c.shadow },
    },
    [
      row("M1 · header", { w: "fill", gap: 10 }, [
        col("M1 · titles", { w: "fill", gap: 3 }, [
          T("M1 · título", "Fontes do workspace", { width: "fill", fontSize: 16, fontWeight: 700, color: c.ink }),
          note(c, "M1 · sub", "Embutidas no documento para o canvas (@font-face) e paprika-render. Até 6 MiB por arquivo."),
        ]),
        iconBtn(c, "M1 · fechar", ICON_CLOSE, c.muted),
      ]),
      row("M1 · dropzone", { w: "fill", gap: 12, pad: [14, 16, 14, 16], radius: 10, fill: a.dropBg, stroke: { color: c.line, width: 1 } }, [
        icon("M1 · drop ic", ICON_UPLOAD, a.selectInk, 18),
        col("M1 · drop txt", { w: "fill", gap: 2 }, [
          T("M1 · drop main", "Solte arquivos de fonte aqui ou escolha no computador", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
          T("M1 · drop fmt", ".ttf, .otf, .woff, .woff2 · múltiplos arquivos suportados", { width: "fill", fontSize: 12, color: c.muted }),
        ]),
        btn(c, a, "M1 · escolher", "Escolher", false),
      ]),
      row("M1 · lista head", { w: "fill", gap: 8 }, [
        T("M1 · lista titulo", "FONTES NESTE WORKSPACE (3)", { fontSize: 11, fontWeight: 700, letterSpacing: 0.8, color: c.muted }),
      ]),
      col("M1 · lista", { w: "fill", gap: 8 }, [
        installedFontRow(c, a, {
          name: "Fonte 1",
          family: "Acme Brand",
          meta: "400 · Normal · TTF · 142 KB · AcmeBrand-Regular.ttf",
          badgeLabel: "Instalável",
          badgeKind: "green",
          weight: 400,
        }),
        installedFontRow(c, a, {
          name: "Fonte 2",
          family: "Acme Brand",
          meta: "700 · Negrito · WOFF · 88 KB · AcmeBrand-Bold.woff",
          badgeLabel: "Editável",
          badgeKind: "neutral",
          weight: 700,
        }),
        installedFontRow(c, a, {
          name: "Fonte 3",
          family: "Editorial Serif",
          meta: "400 · Itálico · WOFF2 · 64 KB · Editorial-Italic.woff2",
          badgeLabel: "Só navegador (WOFF2)",
          badgeKind: "warn",
          italic: true,
        }),
      ]),
      hr(c, "M1 · div rodapé"),
      row("M1 · rodapé", { w: "fill", gap: 10 }, [
        note(c, "M1 · undo", "Importar ou remover fontes gera um passo de desfazer (Ctrl+Z)."),
        btn(c, a, "M1 · concluir", "Concluir", false),
      ]),
    ],
  );

  return col("Card 2 · Diálogo gerenciar", { w: 664, gap: 12, pad: 20, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 } }, [
    T("C2 · título", "2 · Diálogo \"Fontes do workspace\" (gerenciamento)", { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    note(c, "C2 · desc", "Lista todas as faces salvas em doc.fonts com selo de embutimento OS/2 fsType e remoção imediata."),
    modal,
  ]);
}

function fieldPill(c, name, label, value, w = "fill") {
  return col(name, { w, gap: 4 }, [
    T(`${name} · lbl`, label, { fontSize: 11, fontWeight: 600, color: c.muted }),
    row(`${name} · box`, { w: "fill", h: 30, pad: [0, 10, 0, 10], radius: 6, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
      T(`${name} · val`, value, { width: "fill", fontSize: 12, color: c.ink }),
    ]),
  ]);
}

function stagedFontRow(c, a, { name, fileName, detail, family, weight, style, pillLabel }) {
  return col(name, { w: "fill", gap: 10, pad: 12, radius: 10, fill: c.surface, stroke: { color: a.warnBorder, width: 1 } }, [
    row(`${name} · topo`, { w: "fill", gap: 8 }, [
      T(`${name} · arq`, fileName, { fontSize: 13, fontWeight: 600, color: c.ink }),
      T(`${name} · det`, detail, { fontSize: 12, color: c.muted }),
      spacer(`${name} · sp`),
      badge(`${name} · pill`, pillLabel, a.warnBg, a.warnInk, a.warnBorder),
      iconBtn(c, `${name} · del`, ICON_CLOSE, c.muted),
    ]),
    row(`${name} · campos`, { w: "fill", gap: 10, align: "end" }, [
      fieldPill(c, `${name} · fam`, "Família", family, "fill"),
      fieldPill(c, `${name} · peso`, "Peso", weight, 110),
      fieldPill(c, `${name} · estilo`, "Estilo", style, 110),
    ]),
  ]);
}

function stagedReviewCard(c, a) {
  const modal = col(
    "Modal · Revisar importação",
    {
      w: "fill",
      gap: 14,
      pad: 20,
      radius: 14,
      fill: c.panel,
      stroke: { color: c.line, width: 1 },
      shadow: { x: 0, y: 12, blur: 28, color: c.shadow },
    },
    [
      row("M2 · header", { w: "fill", gap: 10 }, [
        col("M2 · titles", { w: "fill", gap: 3 }, [
          T("M2 · título", "Revisar fontes antes de importar", { width: "fill", fontSize: 16, fontWeight: 700, color: c.ink }),
          note(c, "M2 · sub", "Metadados lidos do OpenType. Ajuste família, peso ou estilo se precisar."),
        ]),
        iconBtn(c, "M2 · fechar", ICON_CLOSE, c.muted),
      ]),
      col("M2 · arquivos", { w: "fill", gap: 10 }, [
        stagedFontRow(c, a, {
          name: "Staged 1",
          fileName: "BrandDisplay-Bold.ttf",
          detail: "TTF · 196 KB",
          family: "Brand Display",
          weight: "700 (Negrito)",
          style: "Normal",
          pillLabel: "fsType 0x0102 · Restrita",
        }),
        stagedFontRow(c, a, {
          name: "Staged 2",
          fileName: "DisplayWeb-Regular.woff2",
          detail: "WOFF2 · 74 KB",
          family: "Display Web",
          weight: "400 (Normal)",
          style: "Normal",
          pillLabel: "WOFF2 · Só navegador",
        }),
      ]),
      col("M2 · aviso fsType", { w: "fill", gap: 6, pad: 12, radius: 10, fill: a.warnBg, stroke: { color: a.warnBorder, width: 1 } }, [
        row("M2 · aviso head", { w: "fill", gap: 8 }, [
          icon("M2 · aviso ic", ICON_WARN, a.warnInk, 15),
          T("M2 · aviso tit", "Atenção à licença e renderização (2 avisos)", { width: "fill", fontSize: 13, fontWeight: 700, color: a.warnInk }),
        ]),
        T("M2 · aviso 1", "• BrandDisplay-Bold.ttf: OS/2 fsType 0x0102 (licença restrita, sem subset). Confirme permissão antes de exportar.", {
          width: "fill",
          height: 36,
          fontSize: 12,
          lineHeight: 1.45,
          color: a.warnInk,
        }),
        T("M2 · aviso 2", "• DisplayWeb-Regular.woff2: funciona no canvas (@font-face); o paprika-render requer TTF, OTF ou WOFF.", {
          width: "fill",
          height: 36,
          fontSize: 12,
          lineHeight: 1.45,
          color: a.warnInk,
        }),
      ]),
      hr(c, "M2 · div rodapé"),
      row("M2 · rodapé", { w: "fill", gap: 8 }, [
        spacer("M2 · sp"),
        btn(c, a, "M2 · cancelar", "Cancelar", false),
        btn(c, a, "M2 · importar", "Importar 2 fontes", true),
      ]),
    ],
  );

  return col("Card 3 · Revisão e avisos", { w: 664, gap: 12, pad: 20, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 } }, [
    T("C3 · título", "3 · Revisão de metadados e avisos OS/2 fsType", { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    T("C3 · desc", "O servidor inspeciona os bytes antes de gravar (POST /api/fonts/inspect) para avisar de licenças restritas antes do commit.", {
      width: "fill",
      height: 36,
      fontSize: 12,
      lineHeight: 1.45,
      color: c.muted,
    }),
    modal,
  ]);
}

function statesCard(c, a) {
  const emptyState = col("Estado · vazio", { w: "fill", gap: 6, pad: 14, radius: 10, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
    T("Vazio · tit", "Nenhuma fonte importada", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
    T("Vazio · txt", "Importe TTF, OTF, WOFF ou WOFF2 para usar fontes personalizadas no canvas e nos screenshots.", {
      width: "fill",
      height: 36,
      fontSize: 12,
      lineHeight: 1.45,
      color: c.muted,
    }),
  ]);

  const errorNotice = col("Estado · erro", { w: "fill", gap: 6, pad: 12, radius: 10, fill: a.dangerBg, stroke: { color: a.dangerBorder, width: 1 } }, [
    row("Erro · head", { w: "fill", gap: 8 }, [
      icon("Erro · ic", ICON_WARN, a.dangerInk, 14),
      T("Erro · tit", "Arquivo recusado", { width: "fill", fontSize: 13, fontWeight: 700, color: a.dangerInk }),
    ]),
    T("Erro · txt", "legacy.eot não é suportado (ou excede 6 MiB). Use TTF, OTF, WOFF ou WOFF2.", {
      width: "fill",
      height: 36,
      fontSize: 12,
      lineHeight: 1.45,
      color: a.dangerInk,
    }),
  ]);

  const toast = row("Estado · toast", { w: "fill", gap: 10, pad: [12, 12, 12, 12], radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 }, shadow: { x: 0, y: 6, blur: 16, color: c.shadow } }, [
    icon("Toast · ok", ICON_CHECK, a.greenInk, 15),
    col("Toast · txt", { w: "fill", gap: 2 }, [
      T("Toast · tit", "2 fontes importadas", { width: "fill", fontSize: 13, fontWeight: 600, color: c.ink }),
      T("Toast · sub", "Brand Display, Display Web", { width: "fill", fontSize: 12, color: c.muted }),
    ]),
    btn(c, a, "Toast · desfazer", "Desfazer", false),
  ]);

  return col("Card 4 · Estados complementares", { w: 420, gap: 14, pad: 20, fill: c.tile, radius: 12, stroke: { color: c.line, width: 1 } }, [
    T("C4 · título", "4 · Estados vazio, erro e retorno", { width: "fill", fontSize: 14, fontWeight: 700, color: c.ink }),
    T("C4 · desc", "Validação no cliente e no servidor (formato, cabeçalho OpenType e limite de 6 MiB) + feedback com Desfazer.", {
      width: "fill",
      height: 36,
      fontSize: 12,
      lineHeight: 1.45,
      color: c.muted,
    }),
    emptyState,
    errorNotice,
    toast,
  ]);
}

function buildBoard(mode) {
  const c = THEMES[mode];
  const a = ACCENT[mode];
  return col(`Prancha · Fontes do workspace · ${c.suffix}`, { w: 1180, gap: 24, pad: 36, fill: c.bg }, [
    col("Cabeçalho da prancha", { w: "fill", gap: 6 }, [
      T("Rótulo", `PAP-A-154 · FONTES DO WORKSPACE · ${c.suffix.toUpperCase()}`, { fontSize: 11, fontWeight: 700, letterSpacing: 1, color: a.selectInk }),
      T("Título", "Importar e gerenciar fontes no workspace (TTF, OTF, WOFF e WOFF2)", { width: "fill", fontSize: 22, fontWeight: 700, color: c.ink }),
      note(c, "Resumo", "Usa Dialog, ImportDropzone, NoticeCard, Combobox, Button e IconButton. Carrega no canvas via @font-face, no paprika-render via FontSet e avisa sobre licenças OS/2 fsType."),
    ]),
    row("Linha 1", { w: "fill", gap: 24, align: "start" }, [fontPickerCard(c, a), manageDialogCard(c, a)]),
    row("Linha 2", { w: "fill", gap: 24, align: "start" }, [stagedReviewCard(c, a), statesCard(c, a)]),
  ]);
}

const { roots } = await redrawBoardPage(call, PAGE, [
  { tree: buildBoard("light"), label: "Prancha Fontes do workspace (claro)", suffix: "claro" },
  { tree: buildBoard("dark"), label: "Prancha Fontes do workspace (escuro)", suffix: "escuro" },
]);

for (const r of roots) {
  const lint = await call("lint_design", { rootIds: [r.id], ignoreRules: ["raw-color"] });
  console.log(`lint ${r.suffix}:`, textOf(lint).slice(0, 600));
}

if (args.png === "sim") {
  await saveBoardShots(call, TICKET, roots, (r) => `${r.suffix}.png`);
}

await close();
