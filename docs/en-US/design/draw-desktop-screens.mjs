// Desenha as pranchas de design do PAP-A-137 / PAP-A-138 / PAP-A-161
// (App Desktop: Splash, Menu Nativo com ícones & Conectar Agente, Sobre/Canal/Rollback,
// Atualizador Assinado e Backups versionados em Configurações › Backups)
// nos temas escuro e claro, roda lint_design e salva os PNGs em docs/en-US/assets/boards/PAP-A-138/.
import { boardArgs, col, connectBoard, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";

const DARK = {
  key: "escuro",
  title: "PAP-A-137 · PAP-A-138 · PAP-A-161 · App Desktop e Atualizador Assinado (Escuro)",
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
  greenInk: "#7AE896",
  greenSoft: "#1A322C",
  amber: "#F5B841",
  amberInk: "#FFD275",
  amberSoft: "#332815",
  brandBg: "#1E2336",
  brandStroke: "#2C3350",
  brandStem: "#4F9A5A",
  brandYellow: "#FFC233",
  brandRed: "#EE4A35",
  brandGreen: "#3FA75B",
  brandGlow: "#FF9A7C",
  brandSelect: "#4CC7D8",
};

const LIGHT = {
  key: "claro",
  title: "PAP-A-137 · PAP-A-138 · PAP-A-161 · App Desktop e Atualizador Assinado (Claro)",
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
  greenInk: "#17572A",
  greenSoft: "#E0EFE4",
  amber: "#9A6700",
  amberInk: "#7A5200",
  amberSoft: "#FDF3DC",
  brandBg: "#FFFFFF",
  brandStroke: "#EADFC9",
  brandStem: "#1F5E33",
  brandYellow: "#F4B41A",
  brandRed: "#E23B2E",
  brandGreen: "#2E8B4A",
  brandGlow: "#FF9A7C",
  brandSelect: "#1FA3B5",
};

// Official Paprika BrandMark paths (from apps/web/src/components/ui/brand-mark.tsx & docs/en-US/brand/icon.svg)
const BRAND_STEM =
  "M47 0.899 H53 Q56.5 0.899 56.5 4.399 V10.399 Q56.5 13.899 53 13.899 H47 Q43.5 13.899 43.5 10.399 V4.399 Q43.5 0.899 47 0.899 Z";
const BRAND_YELLOW =
  "M19 16.4 H19 Q25.5 16.4 25.5 22.9 V22.9 Q25.5 29.4 19 29.4 H19 Q12.5 29.4 12.5 22.9 V22.9 Q12.5 16.4 19 16.4 Z M16 31.9 H22 Q25.5 31.9 25.5 35.4 V41.4 Q25.5 44.9 22 44.9 H16 Q12.5 44.9 12.5 41.4 V35.4 Q12.5 31.9 16 31.9 Z M16 47.4 H22 Q25.5 47.4 25.5 50.9 V56.9 Q25.5 60.4 22 60.4 H16 Q12.5 60.4 12.5 56.9 V50.9 Q12.5 47.4 16 47.4 Z M16 62.9 H22 Q25.5 62.9 25.5 66.4 V72.4 Q25.5 75.9 22 75.9 H16 Q12.5 75.9 12.5 72.4 V66.4 Q12.5 62.9 16 62.9 Z M19 78.4 H19 Q25.5 78.4 25.5 84.9 V84.9 Q25.5 91.4 19 91.4 H19 Q12.5 91.4 12.5 84.9 V84.9 Q12.5 78.4 19 78.4 Z";
const BRAND_RED =
  "M31.5 16.4 H37.5 Q41 16.4 41 19.9 V25.9 Q41 29.4 37.5 29.4 H31.5 Q28 29.4 28 25.9 V19.9 Q28 16.4 31.5 16.4 Z M47 16.4 H53 Q56.5 16.4 56.5 19.9 V25.9 Q56.5 29.4 53 29.4 H47 Q43.5 29.4 43.5 25.9 V19.9 Q43.5 16.4 47 16.4 Z M62.5 16.4 H68.5 Q72 16.4 72 19.9 V25.9 Q72 29.4 68.5 29.4 H62.5 Q59 29.4 59 25.9 V19.9 Q59 16.4 62.5 16.4 Z M47 31.9 H53 Q56.5 31.9 56.5 35.4 V41.4 Q56.5 44.9 53 44.9 H47 Q43.5 44.9 43.5 41.4 V35.4 Q43.5 31.9 47 31.9 Z M62.5 31.9 H68.5 Q72 31.9 72 35.4 V41.4 Q72 44.9 68.5 44.9 H62.5 Q59 44.9 59 41.4 V35.4 Q59 31.9 62.5 31.9 Z M31.5 47.4 H37.5 Q41 47.4 41 50.9 V56.9 Q41 60.4 37.5 60.4 H31.5 Q28 60.4 28 56.9 V50.9 Q28 47.4 31.5 47.4 Z M47 47.4 H53 Q56.5 47.4 56.5 50.9 V56.9 Q56.5 60.4 53 60.4 H47 Q43.5 60.4 43.5 56.9 V50.9 Q43.5 47.4 47 47.4 Z M62.5 47.4 H68.5 Q72 47.4 72 50.9 V56.9 Q72 60.4 68.5 60.4 H62.5 Q59 60.4 59 56.9 V50.9 Q59 47.4 62.5 47.4 Z M31.5 62.9 H37.5 Q41 62.9 41 66.4 V72.4 Q41 75.9 37.5 75.9 H31.5 Q28 75.9 28 72.4 V66.4 Q28 62.9 31.5 62.9 Z M47 62.9 H53 Q56.5 62.9 56.5 66.4 V72.4 Q56.5 75.9 53 75.9 H47 Q43.5 75.9 43.5 72.4 V66.4 Q43.5 62.9 47 62.9 Z M62.5 62.9 H68.5 Q72 62.9 72 66.4 V72.4 Q72 75.9 68.5 75.9 H62.5 Q59 75.9 59 72.4 V66.4 Q59 62.9 62.5 62.9 Z M50 78.4 H50 Q56.5 78.4 56.5 84.9 V84.9 Q56.5 91.4 50 91.4 H50 Q43.5 91.4 43.5 84.9 V84.9 Q43.5 78.4 50 78.4 Z";
const BRAND_GREEN =
  "M81 16.4 H81 Q87.5 16.4 87.5 22.9 V22.9 Q87.5 29.4 81 29.4 H81 Q74.5 29.4 74.5 22.9 V22.9 Q74.5 16.4 81 16.4 Z M78 31.9 H84 Q87.5 31.9 87.5 35.4 V41.4 Q87.5 44.9 84 44.9 H78 Q74.5 44.9 74.5 41.4 V35.4 Q74.5 31.9 78 31.9 Z M78 47.4 H84 Q87.5 47.4 87.5 50.9 V56.9 Q87.5 60.4 84 60.4 H78 Q74.5 60.4 74.5 56.9 V50.9 Q74.5 47.4 78 47.4 Z M78 62.9 H84 Q87.5 62.9 87.5 66.4 V72.4 Q87.5 75.9 84 75.9 H78 Q74.5 75.9 74.5 72.4 V66.4 Q74.5 62.9 78 62.9 Z M81 78.4 H81 Q87.5 78.4 87.5 84.9 V84.9 Q87.5 91.4 81 91.4 H81 Q74.5 91.4 74.5 84.9 V84.9 Q74.5 78.4 81 78.4 Z";
const BRAND_GLOW =
  "M31.5 31.9 H37.5 Q41 31.9 41 35.4 V41.4 Q41 44.9 37.5 44.9 H31.5 Q28 44.9 28 41.4 V35.4 Q28 31.9 31.5 31.9 Z";
const BRAND_FRAME =
  "M8.5 12.399 H91.5 V95.4 H8.5 Z";
const BRAND_HANDLES =
  "M6.5 9.399 H10.5 Q11.5 9.399 11.5 10.399 V14.399 Q11.5 15.399 10.5 15.399 H6.5 Q5.5 15.399 5.5 14.399 V10.399 Q5.5 9.399 6.5 9.399 Z M89.5 9.399 H93.5 Q94.5 9.399 94.5 10.399 V14.399 Q94.5 15.399 93.5 15.399 H89.5 Q88.5 15.399 88.5 14.399 V10.399 Q88.5 9.399 89.5 9.399 Z M6.5 92.4 H10.5 Q11.5 92.4 11.5 93.4 V97.4 Q11.5 98.4 10.5 98.4 H6.5 Q5.5 98.4 5.5 97.4 V93.4 Q5.5 92.4 6.5 92.4 Z M89.5 92.4 H93.5 Q94.5 92.4 94.5 93.4 V97.4 Q94.5 98.4 93.5 98.4 H89.5 Q88.5 98.4 88.5 97.4 V93.4 Q88.5 92.4 89.5 92.4 Z";

const CARD_W = 724; // 28*2 + 724*2 + 16 = 1520

const flexRow = (name, o, children) => ({
  type: "frame",
  name,
  width: o.w ?? "hug",
  height: o.h ?? "hug",
  ...(o.fill !== undefined ? { fill: o.fill } : {}),
  ...(o.stroke !== undefined ? { stroke: o.stroke } : {}),
  ...(o.radius !== undefined ? { radius: o.radius } : {}),
  ...(o.clip !== undefined ? { clip: o.clip } : {}),
  layout: {
    mode: "row",
    gap: o.gap ?? 0,
    padding: o.pad ?? 0,
    align: o.align ?? "center",
    justify: o.justify ?? "start",
    wrap: false,
  },
  children,
});

const chip = (name, label, fill, color, strokeColor) =>
  flexRow(
    name,
    {
      fill,
      radius: 999,
      pad: [4, 10],
      gap: 5,
      justify: "center",
      ...(strokeColor ? { stroke: { color: strokeColor, width: 1 } } : {}),
    },
    [T(`${name}Text`, label, { color, fontSize: 12, fontWeight: 600, textAlign: "center", lineHeight: 1.2 })],
  );

const button = (name, label, fill, color, strokeColor, o = {}) =>
  flexRow(
    name,
    {
      w: o.w ?? "hug",
      h: o.h ?? 34,
      fill,
      radius: 8,
      pad: [0, 14],
      gap: 6,
      justify: "center",
      ...(strokeColor ? { stroke: { color: strokeColor, width: 1 } } : {}),
    },
    [T(`${name}Text`, label, { color, fontSize: 12, fontWeight: 600, textAlign: "center", lineHeight: 1.2 })],
  );

const iconPath = (name, d, color, size = 15, strokeWidth = 1.5) => ({
  type: "path",
  name,
  width: size,
  height: size,
  viewBox: [0, 0, 16, 16],
  d,
  stroke: { color, width: strokeWidth },
  strokeCap: "round",
  strokeJoin: "round",
});

const shieldIcon = (color) =>
  iconPath("IconShield", "M 8 1.8 L 13 3.8 V 7.8 C 13 11 10.8 13.4 8 14.3 C 5.2 13.4 3 11 3 7.8 V 3.8 Z M 5.8 8 L 7.3 9.5 L 10.4 6.4", color, 16);

const alertIcon = (color) =>
  iconPath("IconAlert", "M 8 2.2 L 14 13 H 2 Z M 8 6.2 V 9.4 M 8 11.4 V 11.5", color, 16);

const copyIcon = (color) =>
  iconPath("IconCopy", "M 5.5 5.5 H 13 V 13 H 5.5 Z M 3 10.5 V 3 H 10.5", color, 14, 1.4);

const checkIcon = (color) =>
  iconPath("IconCheck", "M 3.2 8.2 L 6.4 11.4 L 12.8 4.8", color, 12, 2.0);

const infoIcon = (color) =>
  iconPath("IconInfo", "M 8 2 A 6 6 0 1 0 8 14 A 6 6 0 1 0 8 2 Z M 8 7.2 V 11 M 8 5 V 5.1", color, 15, 1.4);

const updateIcon = (color) =>
  iconPath("IconUpdate", "M 8 2.5 V 10 M 5.2 7.4 L 8 10.2 L 10.8 7.4 M 3 12.8 H 13", color, 15, 1.5);

const terminalIcon = (color) =>
  iconPath("IconTerminal", "M 2.5 3.5 H 13.5 V 12.5 H 2.5 Z M 5 6.5 L 7 8 L 5 9.5 M 8.2 9.5 H 11", color, 15, 1.4);

const folderIcon = (color) =>
  iconPath("IconFolder", "M 2 4.5 C 2 3.8 2.6 3.2 3.3 3.2 H 6.2 L 7.6 4.8 H 12.7 C 13.4 4.8 14 5.4 14 6.1 V 11.7 C 14 12.4 13.4 13 12.7 13 H 3.3 C 2.6 13 2 12.4 2 11.7 Z", color, 15, 1.4);

const reloadIcon = (color) =>
  iconPath("IconReload", "M 13 8 A 5 5 0 1 1 11.5 4.4 M 13 2.5 V 5.5 H 10", color, 15, 1.4);

const logoutIcon = (color) =>
  iconPath("IconLogout", "M 6.2 2.5 H 3.5 C 2.9 2.5 2.5 2.9 2.5 3.5 V 12.5 C 2.5 13.1 2.9 13.5 3.5 13.5 H 6.2 M 10.5 5.2 L 13.5 8 L 10.5 10.8 M 6.2 8 H 13.2", color, 15, 1.4);

const historyIcon = (color) =>
  iconPath("IconHistory", "M 3 8 A 5 5 0 1 0 4.5 4.4 M 3 2.8 V 5.5 H 5.7 M 8 5.4 V 8.2 L 10 9.4", color, 15, 1.4);

// Official Paprika app icon (docs/en-US/brand/icon.svg & icon-light.svg)
const paprikaMark = (t, size = 48, name = "PaprikaMark") => {
  const pad = Math.round(size * 0.12);
  const inner = size - pad * 2;
  const layer = (layerName, d, o) => ({
    type: "path",
    name: layerName,
    x: pad,
    y: pad,
    width: inner,
    height: inner,
    viewBox: [0, 0, 100, 100],
    d,
    ...o,
  });
  return {
    type: "frame",
    name,
    width: size,
    height: size,
    fill: t.brandBg,
    stroke: { color: t.brandStroke, width: 1 },
    radius: Math.round(size * 0.24),
    children: [
      layer("BrandStem", BRAND_STEM, { fill: t.brandStem }),
      layer("BrandYellow", BRAND_YELLOW, { fill: t.brandYellow }),
      layer("BrandRed", BRAND_RED, { fill: t.brandRed }),
      layer("BrandGreen", BRAND_GREEN, { fill: t.brandGreen }),
      layer("BrandGlow", BRAND_GLOW, { fill: t.brandGlow }),
      layer("BrandSelectionFrame", BRAND_FRAME, { stroke: { color: t.brandSelect, width: 1.6 }, strokeJoin: "round" }),
      layer("BrandSelectionHandles", BRAND_HANDLES, { fill: t.brandBg, stroke: { color: t.brandSelect, width: 1.4 }, strokeJoin: "round" }),
    ],
  };
};

const divider = (name, t) => ({
  type: "rect",
  name,
  width: "fill",
  height: 1,
  fill: t.line,
});

const sectionCard = (name, num, title, subtitle, t, children, w = CARD_W) =>
  col(
    name,
    {
      w,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
      radius: 12,
      pad: 20,
      gap: 14,
    },
    [
      col(`${name}Head`, { w: "fill", gap: 6 }, [
        flexRow(`${name}Eyebrow`, { w: "fill", gap: 10 }, [
          chip(`${name}Num`, num, t.selectSoft, t.select),
          T(`${name}Title`, title, { color: t.fg, fontSize: 15, fontWeight: 700, width: "fill" }),
        ]),
        T(`${name}Sub`, subtitle, { color: t.muted, fontSize: 12, width: "fill" }),
      ]),
      divider(`${name}Div`, t),
      ...children,
    ],
  );

function buildSplashSection(t) {
  const loadingWindow = col(
    "SplashLoading",
    {
      w: "fill",
      fill: t.canvas,
      stroke: { color: t.line, width: 1 },
      radius: 10,
      pad: 18,
      gap: 12,
      align: "center",
    },
    [
      flexRow("SplashWinBar", { w: "fill", gap: 6, justify: "between" }, [
        row("SplashWinDots", { gap: 6 }, [
          { type: "ellipse", name: "DotR", width: 9, height: 9, fill: t.red },
          { type: "ellipse", name: "DotY", width: 9, height: 9, fill: t.amber },
          { type: "ellipse", name: "DotG", width: 9, height: 9, fill: t.green },
        ]),
        T("SplashWinLabel", "Paprika · Iniciando", { color: t.muted, fontSize: 12, fontWeight: 500 }),
      ]),
      col("SplashCenter", { w: "fill", pad: [8, 0, 4, 0], gap: 10, align: "center" }, [
        paprikaMark(t, 56, "PaprikaMarkSplash"),
        T("SplashBrand", "Paprika", { color: t.fg, fontSize: 18, fontWeight: 700, textAlign: "center" }),
        T("SplashStatus", "Iniciando servidor local e sidecars...", { color: t.muted, fontSize: 13, textAlign: "center" }),
        row("SplashBarTrack", { w: 260, h: 6, fill: t.surface, radius: 999, clip: true }, [
          { type: "rect", name: "SplashBarFill", width: 156, height: 6, fill: t.action, radius: 999 },
        ]),
        T("SplashMeta", "v1.4.0 · animação reduzida com prefers-reduced-motion", { color: t.muted, fontSize: 12, textAlign: "center" }),
      ]),
    ],
  );

  const errorWindow = col(
    "SplashError",
    {
      w: "fill",
      fill: t.canvas,
      stroke: { color: t.red, width: 1 },
      radius: 10,
      pad: 16,
      gap: 10,
    },
    [
      flexRow("ErrHead", { w: "fill", gap: 8, justify: "between" }, [
        row("ErrHeadLeft", { gap: 8 }, [
          alertIcon(t.redInk),
          T("ErrTitle", "Paprika não pôde iniciar", { color: t.fg, fontSize: 14, fontWeight: 700 }),
        ]),
        chip("ErrTag", "Estado de erro", t.redSoft, t.redInk),
      ]),
      T("ErrDesc", "O servidor local não respondeu em 20 s. Copie o diagnóstico ou abra a pasta de dados.", {
        color: t.muted,
        fontSize: 12,
        width: "fill",
      }),
      col("ErrCodeBox", { w: "fill", fill: t.field, stroke: { color: t.line, width: 1 }, radius: 8, pad: 10, gap: 4 }, [
        T("ErrCode1", "paprika serve exited (code 1): address already in use", {
          color: t.redInk,
          fontSize: 12,
          fontFamily: "JetBrains Mono",
          width: "fill",
        }),
        T("ErrCode2", "data: ~/.local/share/org.paprikaspice.desktop", {
          color: t.muted,
          fontSize: 12,
          fontFamily: "JetBrains Mono",
          width: "fill",
        }),
      ]),
      flexRow("ErrActions", { w: "fill", gap: 8, justify: "end" }, [
        button("ErrFolder", "Abrir pasta de dados", t.surface, t.fg, t.line),
        button("ErrCopy", "Copiar log", t.surface, t.fg, t.line),
        button("ErrRetry", "Tentar novamente", t.action, t.onAction),
      ]),
    ],
  );

  return sectionCard(
    "SecSplash",
    "1 · Splash",
    "Splash screen de inicialização e recuperação de erro",
    "apps/desktop/splash/index.html — logo oficial do Paprika e temas claro/escuro alinhados à marca.",
    t,
    [loadingWindow, errorWindow],
  );
}

function buildMenuAndAgentSection(t) {
  const menuItems = [
    { label: "Sobre o Paprika", kbd: "", icon: infoIcon, active: false },
    { label: "Verificar atualizações...", kbd: "", icon: updateIcon, active: true },
    { label: "Conectar agente (MCP)...", kbd: "Ctrl+Shift+M", icon: terminalIcon, active: false },
    { label: "Abrir pasta de dados", kbd: "", icon: folderIcon, active: false },
    { label: "Recarregar janela", kbd: "Ctrl+R", icon: reloadIcon, active: false },
    { label: "Sair do Paprika", kbd: "Ctrl+Q", icon: logoutIcon, active: false },
  ];

  const menuBar = col(
    "NativeMenuBox",
    { w: "fill", fill: t.canvas, stroke: { color: t.line, width: 1 }, radius: 10, pad: 16, gap: 10 },
    [
      row("OsMenuStrip", { w: "fill", fill: t.surface, stroke: { color: t.line, width: 1 }, radius: 8, pad: [7, 12], gap: 16 }, [
        T("MenuPaprika", "Paprika", { color: t.select, fontSize: 12, fontWeight: 700 }),
        T("MenuFile", "Arquivo", { color: t.fg, fontSize: 12, fontWeight: 500 }),
        T("MenuEdit", "Editar", { color: t.fg, fontSize: 12, fontWeight: 500 }),
        T("MenuView", "Visualizar", { color: t.fg, fontSize: 12, fontWeight: 500 }),
        T("MenuHelp", "Ajuda", { color: t.fg, fontSize: 12, fontWeight: 500 }),
      ]),
      col(
        "MenuDropdown",
        { w: 356, fill: t.panel, stroke: { color: t.line, width: 1 }, radius: 8, pad: 6, gap: 2 },
        menuItems.map((item, i) =>
          flexRow(
            `MenuItem_${i}`,
            {
              w: "fill",
              fill: item.active ? t.selectSoft : "transparent",
              radius: 6,
              pad: [7, 10],
              gap: 10,
              justify: "between",
            },
            [
              row(`MenuItemLeft_${i}`, { gap: 9 }, [
                item.icon(item.active ? t.select : t.muted),
                T(`MenuItemLabel_${i}`, item.label, {
                  color: item.active ? t.select : t.fg,
                  fontSize: 12,
                  fontWeight: item.active ? 600 : 500,
                }),
              ]),
              ...(item.kbd ? [T(`MenuItemKbd_${i}`, item.kbd, { color: t.muted, fontSize: 12, fontFamily: "JetBrains Mono" })] : []),
            ],
          ),
        ),
      ),
    ],
  );

  const agentCallout = col(
    "DesktopAgentCallout",
    { w: "fill", fill: t.canvas, stroke: { color: t.line, width: 1 }, radius: 10, pad: 16, gap: 10 },
    [
      flexRow("AgentHead", { w: "fill", gap: 8, justify: "between" }, [
        T("AgentTitle", "Conectar agente · Aviso de porta Desktop (F4)", { color: t.fg, fontSize: 13, fontWeight: 700 }),
        chip("AgentPortTag", "Porta alternativa", t.amberSoft, t.amberInk),
      ]),
      flexRow("AgentUrlBar", { w: "fill", fill: t.field, stroke: { color: t.line, width: 1 }, radius: 8, pad: [8, 10], gap: 8, justify: "between" }, [
        T("AgentUrlText", "http://127.0.0.1:51428/mcp", { color: t.select, fontSize: 13, fontFamily: "JetBrains Mono", fontWeight: 600 }),
        flexRow("AgentCopyBtn", { fill: t.surface, stroke: { color: t.line, width: 1 }, radius: 6, pad: [5, 10], gap: 5 }, [
          copyIcon(t.fg),
          T("AgentCopyTxt", "Copiar", { color: t.fg, fontSize: 12, fontWeight: 600 }),
        ]),
      ]),
      T(
        "AgentNote",
        "A porta padrão 4777 estava em uso (ex.: Docker). A URL ativa também é gravada em mcp-url.txt na pasta de dados do app.",
        { color: t.muted, fontSize: 12, width: "fill" },
      ),
    ],
  );

  return sectionCard(
    "SecMenu",
    "2 · Menu & MCP",
    "Menu nativo com ícones e aviso de porta ativa",
    "Menu Tauri cross-platform (macOS/Linux/Windows) com ícones por ação + aviso quando a porta 4777 está ocupada.",
    t,
    [menuBar, agentCallout],
  );
}

function buildAboutSection(t) {
  const rollbackBanner = col(
    "RollbackBanner",
    { w: "fill", fill: t.amberSoft, stroke: { color: t.amber, width: 1 }, radius: 8, pad: 12, gap: 6 },
    [
      row("RollbackHead", { w: "fill", gap: 8 }, [
        alertIcon(t.amberInk),
        T("RollbackTitle", "Atualização para 1.5.0 revertida automaticamente", {
          color: t.amberInk,
          fontSize: 12,
          fontWeight: 700,
        }),
      ]),
      T(
        "RollbackBody",
        "A versão 1.5.0 não concluiu a inicialização e o Paprika 1.4.0 foi restaurado com segurança (PAP-A-161). Seus dados permanecem intactos.",
        { color: t.fg, fontSize: 12, width: "fill" },
      ),
    ],
  );

  const aboutDialog = col(
    "AboutDialogFrame",
    { w: "fill", fill: t.canvas, stroke: { color: t.line, width: 1 }, radius: 10, pad: 18, gap: 12 },
    [
      flexRow("AboutTop", { w: "fill", gap: 10, justify: "between" }, [
        row("AboutTopLeft", { gap: 10 }, [
          paprikaMark(t, 40, "PaprikaMarkAbout"),
          col("AboutTitles", { gap: 2 }, [
            T("AboutTitle", "Sobre o Paprika", { color: t.fg, fontSize: 15, fontWeight: 700 }),
            T("AboutVer", "Versão 1.4.0 · App Desktop", { color: t.muted, fontSize: 12 }),
          ]),
        ]),
        row("SidecarChips", { gap: 6 }, [
          chip("SidecarRenderChip", "render ok", t.greenSoft, t.greenInk),
          chip("SidecarSyncChip", "sync ok", t.greenSoft, t.greenInk),
        ]),
      ]),
      divider("AboutDiv1", t),
      flexRow("ChannelRow", { w: "fill", gap: 10, justify: "between" }, [
        col("ChannelLabelCol", { w: 460, gap: 2 }, [
          T("ChannelLabel", "Canal de atualizações", { color: t.fg, fontSize: 13, fontWeight: 600 }),
          T("ChannelHint", "Estável para uso diário; Beta recebe prévias assinadas.", { color: t.muted, fontSize: 12, width: "fill" }),
        ]),
        row("ChannelSeg", { fill: t.surface, stroke: { color: t.line, width: 1 }, radius: 8, pad: 3, gap: 2 }, [
          flexRow("ChanStable", { fill: t.panel, stroke: { color: t.line, width: 1 }, radius: 6, pad: [5, 12], justify: "center" }, [
            T("ChanStableTxt", "Estável", { color: t.fg, fontSize: 12, fontWeight: 600 }),
          ]),
          flexRow("ChanBeta", { pad: [5, 12], radius: 6, justify: "center" }, [
            T("ChanBetaTxt", "Beta", { color: t.muted, fontSize: 12, fontWeight: 500 }),
          ]),
        ]),
      ]),
      row("AutoCheckRow", { w: "fill", gap: 10 }, [
        flexRow("AutoCheckBox", { w: 18, h: 18, fill: t.select, radius: 5, justify: "center" }, [
          checkIcon(t.onSelect),
        ]),
        T("AutoCheckText", "Verificar novas versões automaticamente (uma vez por dia)", { color: t.fg, fontSize: 12 }),
      ]),
      rollbackBanner,
      flexRow("AboutFooter", { w: "fill", gap: 8, justify: "end" }, [
        button("AboutCheckNow", "Verificar agora", t.surface, t.fg, t.line),
        button("AboutUpdateBtn", "Atualizar para 1.5.0", t.action, t.onAction),
        button("AboutClose", "Fechar", t.surface, t.fg, t.line),
      ]),
    ],
  );

  return sectionCard(
    "SecAbout",
    "3 · Sobre & Rollback",
    "Sobre o Paprika (install = desktop) e rollback",
    "Logo oficial, metadados desktop, seletor de canal Estável/Beta, checkbox padrão e aviso de reversão.",
    t,
    [aboutDialog],
  );
}

function buildUpdaterSection(t) {
  const updaterDialog = col(
    "UpdaterDialogFrame",
    { w: "fill", fill: t.canvas, stroke: { color: t.line, width: 1 }, radius: 10, pad: 18, gap: 12 },
    [
      flexRow("UpdHead", { w: "fill", gap: 10, justify: "between" }, [
        col("UpdTitleCol", { gap: 2 }, [
          T("UpdTitle", "Paprika 1.5.0 disponível", { color: t.fg, fontSize: 15, fontWeight: 700 }),
          T("UpdSub", "Instalado: 1.4.0 · Canal Estável · manifesto assinado", { color: t.muted, fontSize: 12 }),
        ]),
        chip("UpdSignedChip", "Assinado", t.greenSoft, t.greenInk),
      ]),
      flexRow("TrustStrip", { w: "fill", fill: t.greenSoft, stroke: { color: t.green, width: 1 }, radius: 8, pad: [10, 12], gap: 10, align: "start" }, [
        shieldIcon(t.greenInk),
        T(
          "TrustText",
          "Pacote verificado pela chave pública do atualizador. Se a nova versão falhar ao abrir, o Paprika restaura a 1.4.0 automaticamente.",
          { color: t.fg, fontSize: 12, width: 590 },
        ),
      ]),
      col("ProgressBox", { w: "fill", fill: t.panel, stroke: { color: t.line, width: 1 }, radius: 8, pad: 12, gap: 8 }, [
        flexRow("ProgHead", { w: "fill", gap: 8, justify: "between" }, [
          T("ProgLabel", "Baixando atualização assinada...", { color: t.fg, fontSize: 12, fontWeight: 600 }),
          T("ProgPct", "62% · 26,1 / 42,0 MB", { color: t.muted, fontSize: 12, fontFamily: "JetBrains Mono" }),
        ]),
        row("ProgTrack", { w: "fill", h: 8, fill: t.surface, radius: 999, clip: true }, [
          { type: "rect", name: "ProgFill", width: 380, height: 8, fill: t.select, radius: 999 },
        ]),
        T(
          "ProgHint",
          "Backup versionado (v1.4.0 -> v1.5.0) criado antes da troca e listado em Configurações › Backups.",
          { color: t.muted, fontSize: 12, width: "fill" },
        ),
      ]),
      flexRow("UpdLinks", { w: "fill", gap: 12, justify: "between" }, [
        T("UpdNotesLink", "Ver notas da versão 1.5.0", { color: t.select, fontSize: 12, fontWeight: 600 }),
        T("UpdManualLink", "Baixar manualmente no GitHub Releases", { color: t.muted, fontSize: 12 }),
      ]),
      divider("UpdDiv", t),
      flexRow("UpdFooter", { w: "fill", gap: 8, justify: "end" }, [
        button("UpdSkip", "Pular 1.5.0", t.surface, t.fg, t.line),
        button("UpdLater", "Depois", t.surface, t.fg, t.line),
        button("UpdInstall", "Reiniciar e atualizar", t.action, t.onAction),
      ]),
    ],
  );

  return sectionCard(
    "SecUpdater",
    "4 · Atualizador",
    "Diálogo de atualização Desktop (updater assinado)",
    "Sem abas de Docker/git pull no desktop: progresso, verificação de assinatura, backup versionado e fallback manual.",
    t,
    [updaterDialog],
  );
}

function buildUpdateBackupsSection(t) {
  const entries = [
    {
      ver: "v1.4.0 -> v1.5.0",
      file: "paprika.db.v1.4.0-to-v1.5.0.20261216T1105Z.bak",
      meta: "Hoje, 11:05 · 4,2 MB · Pré-atualização Desktop",
      badge: "Usado no rollback",
      badgeFill: t.amberSoft,
      badgeInk: t.amberInk,
    },
    {
      ver: "v1.3.0 -> v1.4.0",
      file: "paprika.db.v1.3.0-to-v1.4.0.20261215T1742Z.bak",
      meta: "Ontem, 17:42 · 3,9 MB · Migração de schema",
      badge: "Restaurável",
      badgeFill: t.greenSoft,
      badgeInk: t.greenInk,
    },
    {
      ver: "v1.2.0 -> v1.3.0",
      file: "paprika.db.v1.2.0-to-v1.3.0.20261214T1910Z.bak",
      meta: "14 dez, 19:10 · 3,5 MB · Migração de schema",
      badge: "Restaurável",
      badgeFill: t.greenSoft,
      badgeInk: t.greenInk,
    },
  ];

  const backupList = col(
    "VersionedBackupsCard",
    { w: "fill", fill: t.canvas, stroke: { color: t.line, width: 1 }, radius: 10, pad: 16, gap: 10 },
    [
      flexRow("BackupsTop", { w: "fill", gap: 10, justify: "between" }, [
        row("BackupsTopLeft", { gap: 8 }, [
          historyIcon(t.select),
          T("BackupsCardTitle", "Backups versionados de atualização", { color: t.fg, fontSize: 14, fontWeight: 700 }),
          chip("BackupsCount", "3 snapshots", t.selectSoft, t.select),
        ]),
        button("BackupsOpenFolder", "Abrir pasta de backups", t.surface, t.fg, t.line, { h: 30 }),
      ]),
      ...entries.map((entry, i) =>
        flexRow(
          `BackupRow_${i}`,
          {
            w: "fill",
            fill: t.panel,
            stroke: { color: t.line, width: 1 },
            radius: 8,
            pad: [10, 14],
            gap: 12,
            justify: "between",
          },
          [
            row(`BackupRowLeft_${i}`, { gap: 12 }, [
              chip(`BackupVer_${i}`, entry.ver, t.surface, t.fg, t.line),
              col(`BackupMetaCol_${i}`, { gap: 2 }, [
                T(`BackupFile_${i}`, entry.file, { color: t.fg, fontSize: 12, fontFamily: "JetBrains Mono", fontWeight: 600 }),
                T(`BackupMeta_${i}`, entry.meta, { color: t.muted, fontSize: 12 }),
              ]),
            ]),
            row(`BackupRowRight_${i}`, { gap: 8 }, [
              chip(`BackupBadge_${i}`, entry.badge, entry.badgeFill, entry.badgeInk),
              button(`BackupRestore_${i}`, "Copiar restauração", t.surface, t.fg, t.line, { h: 30 }),
            ]),
          ],
        ),
      ),
    ],
  );

  return sectionCard(
    "SecUpdateBackups",
    "5 · Configurações › Backups",
    "Backups versionados de atualização listados em Configurações",
    "Cada atualização de versão e migração de banco fica catalogada por versão em Configurações › Backups com data, tamanho, status de rollback e ação de restauração.",
    t,
    [backupList],
    1464,
  );
}

function buildBoard(t) {
  return col(
    `Board_${t.key}`,
    { w: 1520, fill: t.bg, pad: 28, gap: 16 },
    [
      flexRow("BoardHeader", { w: "fill", gap: 12, justify: "between" }, [
        col("BoardTitles", { gap: 4 }, [
          T("BoardTitle", t.title, { color: t.fg, fontSize: 20, fontWeight: 700 }),
          T(
            "BoardSub",
            "Telas do app Desktop Tauri 2 (Splash, Menu Nativo com ícones, Conectar Agente F4, Sobre com canal Estável/Beta, Atualizador assinado, Rollback e Backups versionados).",
            { color: t.muted, fontSize: 13 },
          ),
        ]),
        chip("BadgeDesktop", "Desktop · 1.x aditivo", t.selectSoft, t.select, t.select),
      ]),
      row("RowTop", { w: "fill", gap: 16, align: "stretch" }, [
        buildSplashSection(t),
        buildMenuAndAgentSection(t),
      ]),
      row("RowBottom", { w: "fill", gap: 16, align: "stretch" }, [
        buildAboutSection(t),
        buildUpdaterSection(t),
      ]),
      buildUpdateBackupsSection(t),
    ],
  );
}

const args = boardArgs("node draw-desktop-screens.mjs --url http://127.0.0.1:4777/mcp --workspace <id>");
const { call, close } = await connectBoard("pap-a-138-boards", args.url, args.workspace);
try {
  const pageName = "App Desktop e Atualizador (PAP-A-137/138/161)";
  const ensured = await call("create_page", { ensure: true, name: pageName });
  const pageId = ensured.structuredContent?.page;
  const pageOutline = textOf(await call("get_document_outline", { rootId: pageId, depth: 1 }));
  const existingChildren = [...pageOutline.matchAll(/^\s+(?:frame|group|rect)#([a-z0-9-]+)/gm)].map((m) => m[1]);
  if (existingChildren.length > 0) await call("delete_nodes", { ids: existingChildren });

  const boards = [
    { key: "escuro", label: "prancha PAP-A-138 (escuro)", tree: buildBoard(DARK) },
    { key: "claro", label: "prancha PAP-A-138 (claro)", tree: buildBoard(LIGHT) },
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
    console.log(`lint ${r.key}:`, textOf(lint).slice(0, 1200));
  }
  await saveBoardShots(call, "PAP-A-138", roots, (r) => `desktop-screens-${r.key}.png`);
} finally {
  await close();
}
