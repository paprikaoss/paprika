// Desenha as pranchas de design do PAP-A-223 (Aros de dispositivo personalizados pelo usuário: UI de envio e calibração)
// nos temas escuro e claro, roda lint_design e salva os PNGs em docs/en-US/assets/boards/PAP-A-223/.
import { boardArgs, col, connectBoard, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";

const DARK = {
  key: "escuro",
  title: "PAP-A-223 · Aros de dispositivo personalizados (Escuro)",
  bg: "#141827",
  canvas: "#0F1220",
  panel: "#1E2336",
  surface: "#272D45",
  field: "#141827",
  line: "#2C3350",
  fg: "#EEF0F7",
  muted: "#9AA3BF",
  select: "#4CC7D8",
  onSelect: "#141827",
  selectSoft: "#203949",
  action: "#CC3A27",
  onAction: "#FFFFFF",
  red: "#EE4A35",
  redInk: "#FF9082",
  redSoft: "#3B1E24",
  green: "#52D674",
  greenSoft: "#1A322C",
  bezelBody: "#242B42",
  bezelEdge: "#4A567C",
  screenBg: "#171C2E",
};

const LIGHT = {
  key: "claro",
  title: "PAP-A-223 · Aros de dispositivo personalizados (Claro)",
  bg: "#FBF4E6",
  canvas: "#F1E8D5",
  panel: "#FFFFFF",
  surface: "#F6EEDF",
  field: "#FBF4E6",
  line: "#D9CCB4",
  fg: "#2A1A14",
  muted: "#5E4E45",
  select: "#0C6370",
  onSelect: "#FFFFFF",
  selectSoft: "#E6F6F8",
  action: "#C4321F",
  onAction: "#FFFFFF",
  red: "#C4321F",
  redInk: "#A82414",
  redSoft: "#FCEAE7",
  green: "#1F6D36",
  greenSoft: "#E0EFE4",
  bezelBody: "#2A2422",
  bezelEdge: "#5B504B",
  screenBg: "#FFFFFF",
};

const centeredRow = (name, o, children) => ({
  type: "frame",
  name,
  width: o.w ?? "hug",
  height: o.h ?? "hug",
  ...(o.fill !== undefined ? { fill: o.fill } : {}),
  ...(o.stroke !== undefined ? { stroke: o.stroke } : {}),
  ...(o.radius !== undefined ? { radius: o.radius } : {}),
  ...(o.clip !== undefined ? { clip: o.clip } : {}),
  ...(o.layoutGrow !== undefined ? { layoutGrow: o.layoutGrow } : {}),
  layout: { mode: "row", gap: o.gap ?? 0, padding: o.pad ?? 0, align: "center", justify: "center", wrap: false },
  children,
});

const chip = (name, label, fill, color, strokeColor) =>
  centeredRow(
    name,
    {
      fill,
      radius: 999,
      pad: [5, 10],
      gap: 5,
      ...(strokeColor ? { stroke: { color: strokeColor, width: 1 } } : {}),
    },
    [T(`${name}Text`, label, { color, fontSize: 11, fontWeight: 600, textAlign: "center", lineHeight: 1.2 })],
  );

const uploadIcon = (color, size = 14) => ({
  type: "path",
  name: "IconUpload",
  width: size,
  height: size,
  viewBox: [0, 0, 16, 16],
  d: "M 8 11 V 3 M 5 6 L 8 3 L 11 6 M 3 12.5 H 13",
  stroke: { color, width: 1.6 },
  strokeCap: "round",
  strokeJoin: "round",
});

const chevronDownIcon = (color) => ({
  type: "path",
  name: "IconChevron",
  width: 12,
  height: 12,
  viewBox: [0, 0, 16, 16],
  d: "M 4 6 L 8 10 L 12 6",
  stroke: { color, width: 1.8 },
  strokeCap: "round",
  strokeJoin: "round",
});

const abs = (name, x, y, w, h, o = {}) => ({
  type: "frame",
  name,
  x,
  y,
  width: w,
  height: h,
  layout: { mode: "none" },
  ...o,
});

function buildBoard(t) {
  const numField = (name, label, value, w = "fill") =>
    col(name, { w, gap: 3, ...(w === "fill" ? { layoutGrow: 1 } : {}) }, [
      T(`${name}Lbl`, label, { color: t.muted, fontSize: 11, fontWeight: 600 }),
      row(
        `${name}Box`,
        { w: "fill", h: 28, fill: t.field, stroke: { color: t.line, width: 1 }, radius: 6, pad: [0, 8], gap: 4 },
        [
          T(`${name}Val`, value, { color: t.fg, fontSize: 12, fontWeight: 600, layoutGrow: 1 }),
          T(`${name}Unit`, "px", { color: t.muted, fontSize: 11 }),
        ],
      ),
    ]);

  // 1. Canvas com aro próprio aplicado (Totem PDV)
  const canvasStage = col(
    "CanvasCustomBezelStage",
    { w: "fill", fill: t.canvas, stroke: { color: t.line, width: 1 }, radius: 12, pad: 18, gap: 12 },
    [
      row("CanvasTop", { w: "fill", gap: 10 }, [
        T("CanvasTitle", "1 · Canvas com aro próprio aplicado (fora do conteúdo)", { color: t.fg, fontSize: 13, fontWeight: 700, layoutGrow: 1 }),
        chip("CanvasAssetPill", "$bezel_totem_pdv · PNG/SVG", t.selectSoft, t.select, t.select),
        chip("CanvasExportPill", "Omitido no export de código", t.surface, t.muted, t.line),
      ]),
      abs("CanvasWorld", 0, 0, 1044, 256, {
        fill: t.canvas,
        radius: 8,
        children: [
          // Aro externo custom (Totem industrial com base)
          abs("CustomBezelOuter", 60, 22, 224, 212, {
            fill: t.bezelBody,
            stroke: { color: t.bezelEdge, width: 2 },
            radius: 22,
            children: [
              // Faixa superior do totem (câmera + sensor NFC)
              abs("TotemCam", 96, 8, 32, 8, { fill: t.bezelEdge, radius: 999 }),
              // Janela real do Frame (inset: top 26, right 18, bottom 32, left 18)
              abs("FrameScreen", 18, 26, 188, 154, {
                fill: t.screenBg,
                stroke: { color: t.select, width: 1.5 },
                radius: 8,
                clip: true,
                children: [
                  abs("AppTop", 10, 10, 168, 24, { fill: t.surface, radius: 6 }),
                  abs("AppHero", 10, 42, 168, 56, { fill: t.selectSoft, radius: 8 }),
                  abs("AppCta", 10, 108, 168, 34, {
                    fill: t.action,
                    radius: 8,
                    layout: { mode: "row", align: "center", justify: "center" },
                    children: [T("AppCtaTxt", "Confirmar pedido", { color: t.onAction, fontSize: 11, fontWeight: 700, textAlign: "center" })],
                  }),
                ],
              }),
              // Leitor inferior do totem (parte do aro próprio)
              abs("TotemSlot", 76, 190, 72, 10, { fill: t.bezelEdge, radius: 4 }),
            ],
          }),
          // Cotas visuais do inset
          abs("InsetNoteBox", 316, 18, 360, 220, {
            fill: t.panel,
            stroke: { color: t.line, width: 1 },
            radius: 10,
            layout: { mode: "column", gap: 8, padding: 14, align: "start" },
            children: [
              T("InsetNoteHdr", "Como o aro próprio se encaixa no frame", { color: t.fg, fontSize: 12, fontWeight: 700 }),
              T(
                "InsetNoteP1",
                "• A imagem enviada (SVG, PNG ou WebP com janela transparente) é salva em doc.assets e referenciada por $bezel_<nome>.",
                { color: t.muted, fontSize: 11, width: 330 },
              ),
              T(
                "InsetNoteP2",
                "• O overlay posiciona a imagem fora do frame usando inset {top, right, bottom, left} — o conteúdo e o export de código ficam intactos.",
                { color: t.muted, fontSize: 11, width: 330 },
              ),
              T(
                "InsetNoteP3",
                "• O mesmo aro aparece automaticamente no modo Apresentar / Demo (PAP-A-221) e pode ser reutilizado em qualquer frame do workspace.",
                { color: t.muted, fontSize: 11, width: 330 },
              ),
            ],
          }),
          // Mini-preview Present / Demo com aro custom
          abs("PresentMini", 704, 18, 316, 220, {
            fill: t.panel,
            stroke: { color: t.line, width: 1 },
            radius: 10,
            layout: { mode: "column", gap: 8, padding: 14, align: "start" },
            children: [
              row("PresentMiniHdr", { w: "fill", gap: 8 }, [
                T("PresentMiniT", "Apresentar / Demo", { color: t.fg, fontSize: 12, fontWeight: 700, layoutGrow: 1 }),
                chip("PresentMiniChip", "Aro: Próprio", t.greenSoft, t.green, t.green),
              ]),
              T("PresentMiniDesc", "Quando o frame usa deviceFrame.kind = \"custom\", o player herda o aro automaticamente (e permite alternar para Sem aro ou outros presets).", { color: t.muted, fontSize: 11, width: 286 }),
              row("PresentMiniBtns", { w: "fill", gap: 8 }, [
                centeredRow("ReuseBadge1", { fill: t.surface, stroke: { color: t.line, width: 1 }, radius: 6, pad: [6, 10], layoutGrow: 1 }, [
                  T("ReuseBadge1T", "$bezel_totem_pdv", { color: t.fg, fontSize: 11, fontWeight: 600, textAlign: "center" }),
                ]),
                centeredRow("ReuseBadge2", { fill: t.selectSoft, stroke: { color: t.select, width: 1 }, radius: 6, pad: [6, 10] }, [
                  T("ReuseBadge2T", "3 frames", { color: t.select, fontSize: 11, fontWeight: 700, textAlign: "center" }),
                ]),
              ]),
            ],
          }),
        ],
      }),
    ],
  );

  // 2. Diálogo de envio e calibração de inset (CustomBezelDialog)
  const calibratorDialog = col(
    "CustomBezelDialog",
    { w: "fill", fill: t.panel, stroke: { color: t.line, width: 1 }, radius: 12, pad: 18, gap: 14 },
    [
      row("DlgHeader", { w: "fill", gap: 10 }, [
        col("DlgTitles", { gap: 2, layoutGrow: 1 }, [
          T("DlgTitle", "2 · Diálogo Enviar e calibrar aro personalizado", { color: t.fg, fontSize: 14, fontWeight: 700 }),
          T("DlgSub", "Envie um PNG, SVG ou WebP (ou reutilize um aro do workspace) e ajuste o recorte interno (inset) da tela.", { color: t.muted, fontSize: 12 }),
        ]),
        chip("DlgUndoChip", "1 passo de desfazer", t.surface, t.muted, t.line),
      ]),
      row("DlgBody", { w: "fill", gap: 16, align: "start" }, [
        // Coluna esquerda do diálogo: Preview interativo com guias de inset
        col("DlgPreviewCol", { w: 460, fill: t.canvas, stroke: { color: t.line, width: 1 }, radius: 10, pad: 14, gap: 10 }, [
          row("PrevHdr", { w: "fill", gap: 8 }, [
            T("PrevLbl", "Prévia da janela (390×844)", { color: t.fg, fontSize: 12, fontWeight: 600, layoutGrow: 1 }),
            chip("PrevInsetChip", "inset 28 · 20 · 44 · 20", t.redSoft, t.redInk, t.red),
          ]),
          abs("CalibStage", 0, 0, 430, 210, {
            fill: t.canvas,
            radius: 6,
            children: [
              // Imagem do aro no calibrador
              abs("CalibBezel", 118, 12, 194, 186, {
                fill: t.bezelBody,
                stroke: { color: t.bezelEdge, width: 1.5 },
                radius: 20,
                children: [
                  // Guias tracejadas vermelhas marcando a área interna da tela (inset)
                  abs("CalibScreenBox", 18, 26, 158, 126, {
                    fill: t.screenBg,
                    stroke: { color: t.red, width: 1.5 },
                    radius: 6,
                    children: [
                      abs("CalibMock1", 10, 12, 138, 18, { fill: t.surface, radius: 4 }),
                      abs("CalibMock2", 10, 38, 138, 44, { fill: t.selectSoft, radius: 6 }),
                      abs("CalibMock3", 10, 90, 138, 24, { fill: t.surface, radius: 4 }),
                    ],
                  }),
                ],
              }),
              // Rótulos das 4 margens
              abs("LblTop", 190, 18, 52, 18, {
                fill: t.redSoft,
                stroke: { color: t.red, width: 1 },
                radius: 4,
                layout: { mode: "row", align: "center", justify: "center" },
                children: [T("LblTopT", "T 28", { color: t.redInk, fontSize: 10, fontWeight: 700, textAlign: "center" })],
              }),
              abs("LblBot", 190, 170, 52, 18, {
                fill: t.redSoft,
                stroke: { color: t.red, width: 1 },
                radius: 4,
                layout: { mode: "row", align: "center", justify: "center" },
                children: [T("LblBotT", "B 44", { color: t.redInk, fontSize: 10, fontWeight: 700, textAlign: "center" })],
              }),
              abs("LblLeft", 64, 96, 46, 18, {
                fill: t.redSoft,
                stroke: { color: t.red, width: 1 },
                radius: 4,
                layout: { mode: "row", align: "center", justify: "center" },
                children: [T("LblLeftT", "E 20", { color: t.redInk, fontSize: 10, fontWeight: 700, textAlign: "center" })],
              }),
              abs("LblRight", 320, 96, 46, 18, {
                fill: t.redSoft,
                stroke: { color: t.red, width: 1 },
                radius: 4,
                layout: { mode: "row", align: "center", justify: "center" },
                children: [T("LblRightT", "D 20", { color: t.redInk, fontSize: 10, fontWeight: 700, textAlign: "center" })],
              }),
            ],
          }),
        ]),
        // Coluna direita do diálogo: Upload, biblioteca do workspace, nome, 4 insets, ações
        col("DlgFormCol", { layoutGrow: 1, gap: 12 }, [
          // Dropzone / Upload button
          row("UploadZone", { w: "fill", fill: t.surface, stroke: { color: t.select, width: 1 }, radius: 8, pad: [10, 12], gap: 10 }, [
            centeredRow("UploadIcoBox", { w: 32, h: 32, fill: t.selectSoft, radius: 7 }, [uploadIcon(t.select, 16)]),
            col("UploadTxtCol", { gap: 2, layoutGrow: 1 }, [
              T("UploadMain", "Enviar imagem do aro (PNG, SVG ou WebP)", { color: t.fg, fontSize: 12, fontWeight: 700 }),
              T("UploadSub", "Salva em doc.assets (máx. 5 MiB) · área da tela transparente", { color: t.muted, fontSize: 11 }),
            ]),
            centeredRow("UploadBtn", { h: 28, fill: t.panel, stroke: { color: t.line, width: 1 }, radius: 6, pad: [0, 10] }, [
              T("UploadBtnT", "Escolher arquivo", { color: t.fg, fontSize: 11, fontWeight: 600, textAlign: "center" }),
            ]),
          ]),
          // Aros já salvos no workspace
          col("SavedBezels", { w: "fill", gap: 6 }, [
            T("SavedLbl", "Aros salvos neste workspace", { color: t.muted, fontSize: 11, fontWeight: 600 }),
            row("SavedList", { w: "fill", gap: 8 }, [
              centeredRow("Saved1", { h: 28, fill: t.selectSoft, stroke: { color: t.select, width: 1.5 }, radius: 6, pad: [0, 10] }, [
                T("Saved1T", "bezel_totem_pdv", { color: t.select, fontSize: 11, fontWeight: 700, textAlign: "center" }),
              ]),
              centeredRow("Saved2", { h: 28, fill: t.field, stroke: { color: t.line, width: 1 }, radius: 6, pad: [0, 10] }, [
                T("Saved2T", "bezel_relogio", { color: t.fg, fontSize: 11, fontWeight: 600, textAlign: "center" }),
              ]),
              centeredRow("Saved3", { h: 28, fill: t.field, stroke: { color: t.line, width: 1 }, radius: 6, pad: [0, 10] }, [
                T("Saved3T", "bezel_painel_auto", { color: t.fg, fontSize: 11, fontWeight: 600, textAlign: "center" }),
              ]),
            ]),
          ]),
          // Nome + atalhos de inset
          row("NameAndPresets", { w: "fill", gap: 10, align: "end" }, [
            col("AssetNameCol", { layoutGrow: 1, gap: 3 }, [
              T("AssetNameLbl", "Nome do asset ($bezel_…)", { color: t.muted, fontSize: 11, fontWeight: 600 }),
              row("AssetNameInput", { w: "fill", h: 28, fill: t.field, stroke: { color: t.line, width: 1 }, radius: 6, pad: [0, 8] }, [
                T("AssetNameVal", "bezel_totem_pdv", { color: t.fg, fontSize: 12, fontWeight: 600 }),
              ]),
            ]),
            centeredRow("PresetAuto", { h: 28, fill: t.surface, stroke: { color: t.line, width: 1 }, radius: 6, pad: [0, 10] }, [
              T("PresetAutoT", "Auto 8%", { color: t.fg, fontSize: 11, fontWeight: 600, textAlign: "center" }),
            ]),
            centeredRow("PresetZero", { h: 28, fill: t.surface, stroke: { color: t.line, width: 1 }, radius: 6, pad: [0, 10] }, [
              T("PresetZeroT", "Zerar", { color: t.muted, fontSize: 11, fontWeight: 600, textAlign: "center" }),
            ]),
          ]),
          // 4 campos de inset
          row("InsetGrid", { w: "fill", gap: 8 }, [
            numField("InTop", "Topo", "28"),
            numField("InRight", "Direita", "20"),
            numField("InBottom", "Base", "44"),
            numField("InLeft", "Esquerda", "20"),
          ]),
          // Rodapé de ações
          row("DlgActions", { w: "fill", gap: 8, justify: "end" }, [
            centeredRow("BtnCancel", { h: 32, fill: t.surface, stroke: { color: t.line, width: 1 }, radius: 7, pad: [0, 14] }, [
              T("BtnCancelT", "Cancelar", { color: t.fg, fontSize: 12, fontWeight: 600, textAlign: "center" }),
            ]),
            centeredRow("BtnApply", { h: 32, fill: t.action, radius: 7, pad: [0, 16] }, [
              T("BtnApplyT", "Aplicar aro", { color: t.onAction, fontSize: 12, fontWeight: 700, textAlign: "center" }),
            ]),
          ]),
        ]),
      ]),
    ],
  );

  // 3. Inspetor: seção "Dispositivo e preset" com categoria "Próprio" ativa
  const inspector = col(
    "InspectorDeviceCustom",
    { w: 340, fill: t.panel, stroke: { color: t.line, width: 1 }, radius: 12, pad: 16, gap: 12 },
    [
      row("InspTitleRow", { w: "fill", gap: 8 }, [
        T("InspTitle", "3 · Inspetor · Dispositivo e preset", { color: t.fg, fontSize: 13, fontWeight: 700, layoutGrow: 1 }),
        chip("InspBadge", "Próprio", t.selectSoft, t.select, t.select),
      ]),
      // Preset select
      col("PresetField", { w: "fill", gap: 4 }, [
        T("PresetLbl", "Preset de tela", { color: t.muted, fontSize: 11, fontWeight: 600 }),
        row("PresetBox", { w: "fill", h: 30, fill: t.field, stroke: { color: t.line, width: 1 }, radius: 6, pad: [0, 10], gap: 6 }, [
          T("PresetVal", "Personalizado (390×844)", { color: t.fg, fontSize: 12, layoutGrow: 1 }),
          chevronDownIcon(t.muted),
        ]),
      ]),
      // Barra segmentada com 6 opções (inclui Próprio)
      col("BezelSegWrap", { w: "fill", gap: 4 }, [
        T("BezelSegLbl", "Aro / moldura", { color: t.muted, fontSize: 11, fontWeight: 600 }),
        row("BezelSeg", { w: "fill", h: 32, fill: t.field, stroke: { color: t.line, width: 1 }, radius: 7, pad: 3, gap: 2 }, [
          ...["Não", "Cel", "Tab", "Note", "Desk"].map((lbl, i) =>
            centeredRow(`Seg${i}`, { h: "fill", radius: 5, layoutGrow: 1 }, [
              T(`Seg${i}T`, lbl, { color: t.muted, fontSize: 10, fontWeight: 600, textAlign: "center" }),
            ]),
          ),
          centeredRow("SegCustom", { h: "fill", fill: t.selectSoft, stroke: { color: t.select, width: 1 }, radius: 5, layoutGrow: 1 }, [
            T("SegCustomT", "Próprio", { color: t.select, fontSize: 10, fontWeight: 700, textAlign: "center" }),
          ]),
        ]),
      ]),
      // Bloco Aro próprio no inspetor
      col("CustomCard", { w: "fill", fill: t.surface, stroke: { color: t.line, width: 1 }, radius: 8, pad: 12, gap: 10 }, [
        row("CustomCardTop", { w: "fill", gap: 8 }, [
          centeredRow("ThumbBox", { w: 36, h: 36, fill: t.bezelBody, stroke: { color: t.bezelEdge, width: 1 }, radius: 6 }, [
            abs("ThumbScreen", 0, 0, 18, 22, { fill: t.screenBg, radius: 2 }),
          ]),
          col("ThumbMeta", { gap: 2, layoutGrow: 1 }, [
            T("ThumbName", "$bezel_totem_pdv", { color: t.fg, fontSize: 12, fontWeight: 700 }),
            T("ThumbDims", "inset 28 · 20 · 44 · 20 px", { color: t.muted, fontSize: 11 }),
          ]),
        ]),
        // Seletor rápido de aros salvos
        col("QuickPick", { w: "fill", gap: 4 }, [
          T("QuickPickLbl", "Aro salvo no workspace", { color: t.muted, fontSize: 11, fontWeight: 600 }),
          row("QuickPickBox", { w: "fill", h: 28, fill: t.field, stroke: { color: t.line, width: 1 }, radius: 6, pad: [0, 8], gap: 6 }, [
            T("QuickPickVal", "bezel_totem_pdv", { color: t.fg, fontSize: 12, layoutGrow: 1 }),
            chevronDownIcon(t.muted),
          ]),
        ]),
        // 2x2 inputs rápidos de inset
        row("InspInsetR1", { w: "fill", gap: 8 }, [
          numField("InspTop", "Topo", "28"),
          numField("InspBottom", "Base", "44"),
        ]),
        row("InspInsetR2", { w: "fill", gap: 8 }, [
          numField("InspLeft", "Esquerda", "20"),
          numField("InspRight", "Direita", "20"),
        ]),
        // Botão abrir calibrador / enviar novo
        centeredRow("OpenCalibBtn", { w: "fill", h: 32, fill: t.selectSoft, stroke: { color: t.select, width: 1 }, radius: 7, pad: [0, 10], gap: 6 }, [
          uploadIcon(t.select, 13),
          T("OpenCalibTxt", "Enviar ou calibrar aro…", { color: t.select, fontSize: 12, fontWeight: 700, textAlign: "center", lineHeight: 1.2 }),
        ]),
      ]),
      // Safe area switch
      row("SafeSwitchRow", { w: "fill", gap: 8 }, [
        abs("SwitchPill", 0, 0, 34, 18, {
          fill: t.surface,
          stroke: { color: t.line, width: 1 },
          radius: 999,
          children: [abs("SwitchKnob", 2, 2, 12, 12, { fill: t.muted, radius: 999 })],
        }),
        T("SafeSwitchLbl", "Mostrar guias de área segura", { color: t.fg, fontSize: 12 }),
      ]),
      T(
        "InspFootNote",
        "Compatível com o gancho deviceFrame { kind: \"custom\", assetId, inset } do PAP-A-107. Nenhuma mudança no formato do documento.",
        { color: t.muted, fontSize: 11, width: "fill" },
      ),
    ],
  );

  return col(
    `Board_${t.key}`,
    { w: 1520, fill: t.bg, pad: 28, gap: 16 },
    [
      row("BoardHeader", { w: "fill", gap: 12 }, [
        col("BoardTitles", { gap: 4, layoutGrow: 1 }, [
          T("BoardTitle", t.title, { color: t.fg, fontSize: 20, fontWeight: 700 }),
          T(
            "BoardSub",
            "Envie sua própria imagem de aro (PNG, SVG ou WebP), calibre o recorte interno (inset) ao vivo e reutilize em qualquer frame ou demo.",
            { color: t.muted, fontSize: 13 },
          ),
        ]),
        chip("Badge1x", "1.x aditivo · PAP-A-223", t.selectSoft, t.select, t.select),
      ]),
      row("BodySplit", { w: "fill", gap: 16, align: "start" }, [
        col("LeftStack", { w: 1108, gap: 14 }, [canvasStage, calibratorDialog]),
        inspector,
      ]),
    ],
  );
}

const args = boardArgs("node draw-custom-bezel.mjs --url http://127.0.0.1:4777/mcp --workspace <id>");
const { call, close } = await connectBoard("pap-a-223-boards", args.url, args.workspace);
try {
  const pageName = "Aros personalizados (PAP-A-223)";
  const ensured = await call("create_page", { ensure: true, name: pageName });
  const pageId = ensured.structuredContent?.page;
  const pageOutline = textOf(await call("get_document_outline", { rootId: pageId, depth: 1 }));
  const existingChildren = [...pageOutline.matchAll(/^\s+(?:frame|group|rect)#([a-z0-9-]+)/gm)].map((m) => m[1]);
  if (existingChildren.length > 0) await call("delete_nodes", { ids: existingChildren });

  const boards = [
    { key: "escuro", label: "prancha PAP-A-223 (escuro)", tree: buildBoard(DARK) },
    { key: "claro", label: "prancha PAP-A-223 (claro)", tree: buildBoard(LIGHT) },
  ];
  const roots = [];
  let y = 0;
  for (const { tree, label, key } of boards) {
    const r = await call("create_nodes", { parentId: pageId, nodes: [{ ...tree, x: 0, y }], place: "none", label });
    const first = r.structuredContent?.created?.[0];
    const id = typeof first === "string" ? first : first?.id;
    roots.push({ id, key });
    y += (await call("get_bounds", { ids: [id] })).structuredContent.boxes[id].height + 120;
  }
  for (const r of roots) {
    const lint = await call("lint_design", { rootId: r.id, minSeverity: "warning", issues: true });
    console.log(`lint ${r.key}:`, textOf(lint).slice(0, 600));
  }
  await saveBoardShots(call, "PAP-A-223", roots, (r) => `custom-bezel-${r.key}.png`);
} finally {
  await close();
}
