// Desenha as pranchas de design do PAP-A-222 (Autoração e preview de animações de telas e fluxos no canvas)
// nos temas escuro e claro, roda lint_design e salva os PNGs em docs/en-US/assets/boards/PAP-A-222/.
import { boardArgs, col, connectBoard, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";

const DARK = {
  key: "escuro",
  title: "PAP-A-222 · Animações de telas, fluxos e preview no canvas (Escuro)",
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
  green: "#52D674",
  greenSoft: "#1A322C",
  yellow: "#FFC233",
  yellowSoft: "#3E3522",
  screenBg: "#1A1F31",
};

const LIGHT = {
  key: "claro",
  title: "PAP-A-222 · Animações de telas, fluxos e preview no canvas (Claro)",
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
  green: "#1F6D36",
  greenSoft: "#E0EFE4",
  yellow: "#8A5F00",
  yellowSoft: "#FDF2D6",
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
  layout: { mode: "row", gap: o.gap ?? 0, padding: o.pad ?? 0, align: "center", justify: "center", wrap: false },
  children,
});

const playIcon = (color, size = 11) => ({
  type: "path",
  name: "IconPlay",
  width: size,
  height: size,
  viewBox: [0, 0, 16, 16],
  d: "M 4 2.5 L 13.5 8 L 4 13.5 Z",
  fill: color,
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

const diamondKf = (name, x, y, fill, strokeColor) => ({
  type: "rect",
  name,
  x,
  y,
  width: 10,
  height: 10,
  rotation: 45,
  fill,
  stroke: { color: strokeColor, width: 1.5 },
  radius: 1,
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

function buildBoard(t) {
  const selectBox = (name, label, value) =>
    col(name, { w: "fill", gap: 4 }, [
      T(`${name}Lbl`, label, { color: t.muted, fontSize: 11, fontWeight: 600 }),
      row(
        `${name}Field`,
        {
          w: "fill",
          h: 30,
          fill: t.field,
          stroke: { color: t.line, width: 1 },
          radius: 6,
          pad: [0, 10],
          gap: 6,
        },
        [
          T(`${name}Val`, value, { color: t.fg, fontSize: 12, layoutGrow: 1 }),
          chevronDownIcon(t.muted),
        ],
      ),
    ]);

  // Top area: Canvas live motion preview + Smart-Animate pairing
  const canvasPreview = {
    type: "frame",
    name: "AnimCanvas",
    width: 1120,
    height: 332,
    fill: t.canvas,
    stroke: { color: t.line, width: 1 },
    radius: 12,
    clip: true,
    children: [
      // Live preview pill top-left
      {
        ...centeredRow(
          "LivePreviewBadge",
          {
            fill: t.selectSoft,
            stroke: { color: t.select, width: 1 },
            radius: 999,
            pad: [5, 12],
            gap: 6,
          },
          [playIcon(t.select, 10), T("LPBText", "Preview ao vivo no canvas · 420 ms / 1200 ms", { color: t.select, fontSize: 11, fontWeight: 700, textAlign: "center", lineHeight: 1.2 })],
        ),
        x: 24,
        y: 18,
      },
      // Reduced motion badge top-right
      {
        ...chip("ReducedMotionPill", "Respeita prefers-reduced-motion", t.panel, t.muted, t.line),
        x: 860,
        y: 18,
      },
      // Frame 1: Card Collapsed (Smart Animate source)
      {
        type: "frame",
        name: "FrameA",
        x: 42,
        y: 64,
        width: 240,
        height: 236,
        fill: t.screenBg,
        stroke: { color: t.line, width: 1.5 },
        radius: 14,
        clip: true,
        children: [
          { ...T("FAHeader", "Tela A · Lista", { color: t.fg, fontSize: 13, fontWeight: 700 }), x: 16, y: 14 },
          {
            type: "frame",
            name: "FAHeroCard",
            x: 16,
            y: 48,
            width: 208,
            height: 78,
            fill: t.surface,
            stroke: { color: t.select, width: 2 },
            radius: 10,
            layout: { mode: "column", gap: 4, padding: 12, align: "start", justify: "center" },
            children: [
              T("FACardName", "HeroCard", { color: t.select, fontSize: 11, fontWeight: 700 }),
              T("FACardSub", "x:16 y:48 · 208×78 · op:1", { color: t.muted, fontSize: 10 }),
            ],
          },
          { type: "rect", name: "FARow2", x: 16, y: 140, width: 208, height: 34, fill: t.surface, radius: 8 },
          { type: "rect", name: "FARow3", x: 16, y: 184, width: 208, height: 34, fill: t.surface, radius: 8 },
        ],
      },
      // Smart-animate arrow A -> B
      {
        type: "path",
        name: "SmartArrow1",
        x: 286,
        y: 182,
        d: "M 0 0 L 74 0",
        stroke: { color: t.select, width: 2.5 },
        strokeCap: "round",
      },
      {
        type: "path",
        name: "SmartArrowHead1",
        x: 354,
        y: 177,
        width: 10,
        height: 10,
        viewBox: [0, 0, 10, 10],
        d: "M 1 1 L 9 5 L 1 9 Z",
        fill: t.select,
      },
      // Middle: Interpolated live preview frame (at 420 ms)
      {
        type: "frame",
        name: "FrameMid",
        x: 382,
        y: 56,
        width: 296,
        height: 252,
        fill: t.screenBg,
        stroke: { color: t.select, width: 2 },
        radius: 16,
        clip: true,
        children: [
          { ...T("FMHeader", "Preview em t = 420 ms", { color: t.select, fontSize: 12, fontWeight: 700 }), x: 18, y: 14 },
          // Ghost trail of start position
          {
            type: "rect",
            name: "FMGhost",
            x: 18,
            y: 48,
            width: 208,
            height: 78,
            fill: t.selectSoft,
            stroke: { color: t.select, width: 1 },
            radius: 10,
            opacity: 0.45,
          },
          // Motion path curve
          {
            type: "path",
            name: "FMMotionPath",
            x: 122,
            y: 86,
            d: "M 0 0 Q 26 24, 34 48",
            stroke: { color: t.yellow, width: 2 },
            strokeCap: "round",
          },
          // Animated layer at t = 420ms
          {
            type: "frame",
            name: "FMHeroCard",
            x: 18,
            y: 78,
            width: 260,
            height: 118,
            fill: t.surface,
            stroke: { color: t.yellow, width: 2 },
            radius: 12,
            layout: { mode: "column", gap: 6, padding: 14, align: "start", justify: "center" },
            children: [
              T("FMCardTitle", "HeroCard (interpolado)", { color: t.fg, fontSize: 13, fontWeight: 700 }),
              T("FMCardMeta", "ease-out · 260×118 · rot:0° · op:1.0", { color: t.muted, fontSize: 11 }),
              centeredRow("FMPlayChip", { fill: t.action, radius: 6, pad: [5, 10] }, [
                T("FMPlayTxt", "CTA animado", { color: t.onAction, fontSize: 11, fontWeight: 700, textAlign: "center", lineHeight: 1.2 }),
              ]),
            ],
          },
        ],
      },
      // Arrow Mid -> B
      {
        type: "path",
        name: "SmartArrow2",
        x: 684,
        y: 182,
        d: "M 0 0 L 74 0",
        stroke: { color: t.select, width: 2.5 },
        strokeCap: "round",
      },
      {
        type: "path",
        name: "SmartArrowHead2",
        x: 752,
        y: 177,
        width: 10,
        height: 10,
        viewBox: [0, 0, 10, 10],
        d: "M 1 1 L 9 5 L 1 9 Z",
        fill: t.select,
      },
      // Frame 2: Card Expanded (Smart Animate target)
      {
        type: "frame",
        name: "FrameB",
        x: 780,
        y: 64,
        width: 296,
        height: 236,
        fill: t.screenBg,
        stroke: { color: t.line, width: 1.5 },
        radius: 14,
        clip: true,
        children: [
          { ...T("FBHeader", "Tela B · Detalhe", { color: t.fg, fontSize: 13, fontWeight: 700 }), x: 16, y: 14 },
          {
            type: "frame",
            name: "FBHeroCard",
            x: 16,
            y: 44,
            width: 264,
            height: 148,
            fill: t.surface,
            stroke: { color: t.select, width: 2 },
            radius: 14,
            layout: { mode: "column", gap: 6, padding: 14, align: "start", justify: "center" },
            children: [
              T("FBCardName", "HeroCard", { color: t.select, fontSize: 12, fontWeight: 700 }),
              T("FBCardSub", "Mesmo nome de camada = Smart Animate", { color: t.muted, fontSize: 11 }),
            ],
          },
          centeredRow("FBCta", { fill: t.action, radius: 8, pad: [6, 12], w: 264, h: 30 }, [
            T("FBCtaTxt", "Continuar", { color: t.onAction, fontSize: 11, fontWeight: 700, textAlign: "center", lineHeight: 1.2 }),
          ]),
        ],
      },
      {
        ...chip("SmartChip", "Smart · 35%", t.panel, t.select, t.select),
        x: 288,
        y: 142,
      },
    ],
  };
  // Position FBCta cleanly inside FrameB
  canvasPreview.children[canvasPreview.children.length - 2].children[2].x = 16;
  canvasPreview.children[canvasPreview.children.length - 2].children[2].y = 198;

  // Bottom Timeline Dock (scrubbable keyframes + playhead)
  const trackRow = (name, label, kfs) => ({
    type: "frame",
    name,
    width: "fill",
    height: 34,
    fill: t.surface,
    stroke: { color: t.line, width: 1 },
    radius: 6,
    clip: true,
    children: [
      { ...T(`${name}Lbl`, label, { color: t.fg, fontSize: 11, fontWeight: 600 }), x: 12, y: 9 },
      { type: "rect", name: `${name}Div`, x: 184, y: 0, width: 1, height: 34, fill: t.line },
      // Active tween span bar
      {
        type: "rect",
        name: `${name}Span`,
        x: kfs[0] + 5,
        y: 14,
        width: Math.max(12, kfs[kfs.length - 1] - kfs[0]),
        height: 6,
        fill: t.selectSoft,
        stroke: { color: t.select, width: 1 },
        radius: 999,
      },
      // Keyframe diamonds
      ...kfs.map((kx, idx) => diamondKf(`${name}Kf${idx}`, kx, 12, idx === 1 ? t.yellow : t.select, t.bg)),
      // Vertical playhead indicator at x = 442
      { type: "rect", name: `${name}Head`, x: 442, y: 0, width: 2, height: 34, fill: t.action },
    ],
  });

  const timelineDock = col(
    "TimelineDock",
    {
      w: 1120,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
      radius: 12,
      pad: 14,
      gap: 10,
    },
    [
      row("TimelineToolbar", { w: "fill", gap: 8 }, [
        centeredRow("PlayBtn", { fill: t.action, radius: 7, pad: [6, 12], gap: 6 }, [
          playIcon(t.onAction, 10),
          T("PlayTxt", "Reproduzir", { color: t.onAction, fontSize: 12, fontWeight: 700, textAlign: "center", lineHeight: 1.2 }),
        ]),
        chip("LoopChip", "Loop: ON", t.selectSoft, t.select, t.select),
        chip("SpeedChip", "1.0x", t.surface, t.fg, t.line),
        chip("TimeChip", "420 ms / 1200 ms", t.field, t.fg, t.line),
        { type: "frame", name: "TlSp", width: 1, height: 1, layoutGrow: 1 },
        chip("AddKfBtn", "+ Keyframe em 420 ms", t.greenSoft, t.green, t.green),
        chip("CurveChip", "Curva: ease-out", t.surface, t.fg, t.line),
      ]),
      // Time ruler
      {
        type: "frame",
        name: "TimeRuler",
        width: "fill",
        height: 24,
        fill: t.field,
        stroke: { color: t.line, width: 1 },
        radius: 6,
        clip: true,
        children: [
          { ...T("RulerCol", "Camada / Trilha", { color: t.muted, fontSize: 10, fontWeight: 600 }), x: 12, y: 5 },
          { ...T("R0", "0 ms", { color: t.muted, fontSize: 10 }), x: 196, y: 5 },
          { ...T("R3", "300 ms", { color: t.muted, fontSize: 10 }), x: 366, y: 5 },
          { ...T("R6", "600 ms", { color: t.muted, fontSize: 10 }), x: 546, y: 5 },
          { ...T("R9", "900 ms", { color: t.muted, fontSize: 10 }), x: 726, y: 5 },
          { ...T("R12", "1200 ms", { color: t.muted, fontSize: 10 }), x: 906, y: 5 },
          // Scrubber head cap
          { type: "rect", name: "PlayheadCap", x: 437, y: 2, width: 12, height: 10, fill: t.action, radius: 3 },
          { type: "rect", name: "PlayheadLine", x: 442, y: 10, width: 2, height: 14, fill: t.action },
        ],
      },
      trackRow("TrackHero", "HeroCard (pos, tam)", [204, 438, 740]),
      trackRow("TrackCta", "Botão CTA (op, escala)", [320, 620]),
      trackRow("TrackBadge", "Selo Promo (rotação)", [204, 520, 880]),
    ],
  );

  // Right Inspector: Animation & Transition controls
  const inspector = col(
    "AnimationInspector",
    {
      w: 320,
      h: 570,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
      radius: 12,
      pad: 14,
      gap: 12,
    },
    [
      row("AIHead", { w: "fill", gap: 8 }, [
        T("AITitle", "Animação e transições", { color: t.fg, fontSize: 14, fontWeight: 700, layoutGrow: 1 }),
        chip("AITimelineBtn", "Timeline", t.selectSoft, t.select, t.select),
      ]),
      col(
        "FlowTransBox",
        {
          w: "fill",
          fill: t.surface,
          stroke: { color: t.select, width: 1 },
          radius: 8,
          pad: 10,
          gap: 8,
        },
        [
          T("FTTitle", "Transição do fluxo (Tela A -> B)", { color: t.fg, fontSize: 12, fontWeight: 700 }),
          selectBox("FTType", "Tipo", "Smart Animate (por nome)"),
          selectBox("FTEasing", "Curva de aceleração", "Ease out (0.2, 0, 0, 1)"),
          row("FTDurRow", { w: "fill", gap: 8 }, [
            col("FTDurCol", { w: "fill", gap: 4 }, [
              T("FTDurLbl", "Duração (ms)", { color: t.muted, fontSize: 11, fontWeight: 600 }),
              row("FTDurVal", { w: "fill", h: 30, fill: t.field, stroke: { color: t.line, width: 1 }, radius: 6, pad: [0, 10] }, [
                T("FTDurNum", "320", { color: t.fg, fontSize: 12 }),
              ]),
            ]),
          ]),
        ],
      ),
      col(
        "KfBox",
        {
          w: "fill",
          fill: t.surface,
          stroke: { color: t.line, width: 1 },
          radius: 8,
          pad: 10,
          gap: 8,
        },
        [
          row("KfBoxHead", { w: "fill", gap: 6 }, [
            T("KfTitle", "Keyframes · HeroCard", { color: t.fg, fontSize: 12, fontWeight: 700, layoutGrow: 1 }),
            T("KfCnt", "3", { color: t.select, fontSize: 11, fontWeight: 700 }),
          ]),
          row("KfRow1", { w: "fill", fill: t.field, stroke: { color: t.line, width: 1 }, radius: 6, pad: [6, 10], gap: 8 }, [
            T("Kf1T", "0 ms", { color: t.select, fontSize: 11, fontWeight: 700 }),
            T("Kf1P", "x:16 y:48 · 208×78", { color: t.muted, fontSize: 11, layoutGrow: 1 }),
          ]),
          row("KfRow2", { w: "fill", fill: t.field, stroke: { color: t.yellow, width: 1.5 }, radius: 6, pad: [6, 10], gap: 8 }, [
            T("Kf2T", "420 ms", { color: t.yellow, fontSize: 11, fontWeight: 700 }),
            T("Kf2P", "x:18 y:78 · 260×118", { color: t.fg, fontSize: 11, layoutGrow: 1 }),
          ]),
          row("KfRow3", { w: "fill", fill: t.field, stroke: { color: t.line, width: 1 }, radius: 6, pad: [6, 10], gap: 8 }, [
            T("Kf3T", "1200 ms", { color: t.select, fontSize: 11, fontWeight: 700 }),
            T("Kf3P", "x:16 y:44 · 264×148", { color: t.muted, fontSize: 11, layoutGrow: 1 }),
          ]),
          centeredRow("CaptureKfBtn", { w: "fill", h: 32, fill: t.selectSoft, stroke: { color: t.select, width: 1 }, radius: 7, pad: [0, 10] }, [
            T("CaptureKfTxt", "+ Capturar estado atual", { color: t.select, fontSize: 12, fontWeight: 700, textAlign: "center", lineHeight: 1.2 }),
          ]),
        ],
      ),
      T(
        "VideoHookNote",
        "Trilhas determinísticas por tempo (sampleFrameAnimation) preparam o terreno para export de vídeo (seção J).",
        { color: t.muted, fontSize: 11, width: "fill" },
      ),
    ],
  );

  return col(
    `Board_${t.key}`,
    {
      w: 1520,
      fill: t.bg,
      pad: 28,
      gap: 16,
    },
    [
      row("BoardHeader", { w: "fill", gap: 12 }, [
        col("BoardTitles", { gap: 4, layoutGrow: 1 }, [
          T("BoardTitle", t.title, { color: t.fg, fontSize: 20, fontWeight: 700 }),
          T(
            "BoardSub",
            "Transições de tela (dissolve, slide, push, smart-animate por nome) + keyframes por frame + scrubbing ao vivo no canvas e no modo Apresentar.",
            { color: t.muted, fontSize: 13 },
          ),
        ]),
        chip("Badge1x", "1.x aditivo · PAP-A-222", t.selectSoft, t.select, t.select),
      ]),
      row("BodySplit", { w: "fill", gap: 16, align: "start" }, [
        col("LeftStack", { w: 1120, gap: 14 }, [canvasPreview, timelineDock]),
        inspector,
      ]),
    ],
  );
}

const args = boardArgs("node draw-animations-preview.mjs --url http://127.0.0.1:4777/mcp --workspace <id>");
const { call, close } = await connectBoard("pap-a-222-boards", args.url, args.workspace);
try {
  const pageName = "Animações e preview no canvas (PAP-A-222)";
  const ensured = await call("create_page", { ensure: true, name: pageName });
  const pageId = ensured.structuredContent?.page;
  const pageOutline = textOf(await call("get_document_outline", { rootId: pageId, depth: 1 }));
  const existingChildren = [...pageOutline.matchAll(/^\s+(?:frame|group|rect)#([a-z0-9-]+)/gm)].map((m) => m[1]);
  if (existingChildren.length > 0) await call("delete_nodes", { ids: existingChildren });

  const boards = [
    { key: "escuro", label: "prancha PAP-A-222 (escuro)", tree: buildBoard(DARK) },
    { key: "claro", label: "prancha PAP-A-222 (claro)", tree: buildBoard(LIGHT) },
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
  await saveBoardShots(call, "PAP-A-222", roots, (r) => `animations-preview-${r.key}.png`);
} finally {
  await close();
}
