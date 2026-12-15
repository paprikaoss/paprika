// Desenha as pranchas de design do PAP-A-221 (Frames interativos para fluxos e modo Apresentar/Demo)
// nos temas escuro e claro, roda lint_design e salva os PNGs em docs/en-US/assets/boards/PAP-A-221/.
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";

const DARK = {
  key: "escuro",
  title: "PAP-A-221 · Fluxos interativos e modo Apresentar (Escuro)",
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
  bezel: "#1B2032",
  bezelEdge: "#465072",
  bezelInner: "#0C0F1A",
  screenBg: "#1A1F31",
};

const LIGHT = {
  key: "claro",
  title: "PAP-A-221 · Fluxos interativos e modo Apresentar (Claro)",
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
  green: "#26743E",
  greenSoft: "#E0EFE4",
  bezel: "#2B2320",
  bezelEdge: "#6C5C52",
  bezelInner: "#1A1512",
  screenBg: "#FFFFFF",
};

const playIcon = (color, size = 12) => ({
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

const centeredRow = (name, o, children) => ({
  type: "frame",
  name,
  width: o.w ?? "hug",
  height: o.h ?? "hug",
  ...(o.fill !== undefined ? { fill: o.fill } : {}),
  ...(o.stroke !== undefined ? { stroke: o.stroke } : {}),
  ...(o.radius !== undefined ? { radius: o.radius } : {}),
  ...(o.shadow !== undefined ? { shadow: o.shadow } : {}),
  ...(o.clip !== undefined ? { clip: o.clip } : {}),
  layout: { mode: "row", gap: o.gap ?? 0, padding: o.pad ?? 0, align: "center", justify: "center", wrap: false },
  children,
});

const chip = (name, label, fill, color, strokeColor) =>
  centeredRow(
    name,
    {
      fill,
      radius: 999,
      pad: [5, 9],
      gap: 6,
      ...(strokeColor ? { stroke: { color: strokeColor, width: 1 } } : {}),
    },
    [T(`${name}Text`, label, { color, fontSize: 11, fontWeight: 600, textAlign: "center", lineHeight: 1.2 })],
  );

function buildBoard(t) {
  // Left half: Editor with Flow noodles on Canvas + Interactions Inspector
  const topbar = row(
    "EditorTopbar",
    {
      w: "fill",
      h: 44,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
      radius: 10,
      pad: [0, 14],
      gap: 10,
    },
    [
      T("DocTitle", "Checkout App · Page 1", { color: t.fg, fontSize: 13, fontWeight: 600 }),
      { type: "frame", name: "Spacer", width: 1, height: 1, layoutGrow: 1 },
      centeredRow(
        "FlowsToggle",
        {
          fill: t.selectSoft,
          stroke: { color: t.select, width: 1 },
          radius: 7,
          pad: [6, 11],
          gap: 6,
        },
        [T("FlowsToggleLabel", "Fluxos (3)", { color: t.select, fontSize: 12, fontWeight: 600, textAlign: "center", lineHeight: 1.2 })],
      ),
      centeredRow(
        "PresentBtn",
        {
          fill: t.action,
          radius: 7,
          pad: [6, 12],
          gap: 6,
        },
        [playIcon(t.onAction, 11), T("PresentLabel", "Apresentar", { color: t.onAction, fontSize: 12, fontWeight: 600, textAlign: "center", lineHeight: 1.2 })],
      ),
    ],
  );

  // Canvas area (free positioning for screens + bezier flow links)
  const canvasArea = {
    type: "frame",
    name: "FlowCanvas",
    width: 590,
    height: 460,
    fill: t.canvas,
    stroke: { color: t.line, width: 1 },
    radius: 12,
    clip: true,
    children: [
      // Start pill above Onboarding frame
      {
        ...centeredRow(
          "FlowStartPill",
          {
            fill: t.select,
            radius: 999,
            pad: [5, 11],
            gap: 5,
          },
          [playIcon(t.onSelect, 10), T("StartText", "Início · Fluxo principal", { color: t.onSelect, fontSize: 11, fontWeight: 700, textAlign: "center", lineHeight: 1.2 })],
        ),
        x: 28,
        y: 26,
      },
      // Screen 1: Onboarding
      {
        type: "frame",
        name: "ScreenOnboarding",
        x: 28,
        y: 58,
        width: 162,
        height: 310,
        fill: t.screenBg,
        stroke: { color: t.select, width: 2 },
        radius: 16,
        layout: { mode: "column", gap: 12, padding: 14, align: "stretch", justify: "start" },
        children: [
          T("S1Title", "Onboarding", { color: t.fg, fontSize: 14, fontWeight: 700 }),
          T("S1Body", "Crie sua conta em segundos.", { color: t.muted, fontSize: 11, width: "fill" }),
          { type: "rect", name: "S1Hero", width: "fill", height: 118, fill: t.surface, radius: 10 },
          { type: "frame", name: "S1Spacer", width: 1, height: 1, layoutGrow: 1 },
          centeredRow(
            "S1Cta",
            {
              w: "fill",
              h: 36,
              fill: t.action,
              stroke: { color: t.select, width: 2 },
              radius: 8,
              pad: [0, 12],
            },
            [T("S1CtaTxt", "Começar", { color: t.onAction, fontSize: 12, fontWeight: 700, textAlign: "center", lineHeight: 1.2 })],
          ),
        ],
      },
      // Screen 2: Home
      {
        type: "frame",
        name: "ScreenHome",
        x: 248,
        y: 58,
        width: 162,
        height: 310,
        fill: t.screenBg,
        stroke: { color: t.line, width: 1.5 },
        radius: 16,
        layout: { mode: "column", gap: 10, padding: 14, align: "stretch", justify: "start" },
        children: [
          T("S2Title", "Home", { color: t.fg, fontSize: 14, fontWeight: 700 }),
          { type: "rect", name: "S2Card1", width: "fill", height: 74, fill: t.surface, radius: 10 },
          { type: "rect", name: "S2Card2", width: "fill", height: 74, fill: t.surface, radius: 10 },
          { type: "frame", name: "S2Spacer", width: 1, height: 1, layoutGrow: 1 },
          centeredRow(
            "S2Pay",
            {
              w: "fill",
              h: 34,
              fill: t.surface,
              stroke: { color: t.select, width: 1.5 },
              radius: 8,
              pad: [0, 10],
            },
            [T("S2PayTxt", "Confirmar pedido", { color: t.fg, fontSize: 11, fontWeight: 600, textAlign: "center", lineHeight: 1.2 })],
          ),
        ],
      },
      // Screen 3: Overlay Modal
      {
        type: "frame",
        name: "ScreenModal",
        x: 454,
        y: 122,
        width: 114,
        height: 164,
        fill: t.panel,
        stroke: { color: t.select, width: 1.5 },
        radius: 12,
        layout: { mode: "column", gap: 10, padding: 12, align: "stretch", justify: "start" },
        children: [
          T("S3Tag", "Overlay", { color: t.select, fontSize: 10, fontWeight: 700 }),
          T("S3Title", "Pedido pronto", { color: t.fg, fontSize: 12, fontWeight: 700, width: "fill" }),
          { type: "frame", name: "S3Spacer", width: 1, height: 1, layoutGrow: 1 },
          centeredRow(
            "S3Close",
            {
              w: "fill",
              h: 28,
              fill: t.surface,
              radius: 6,
              pad: [0, 8],
            },
            [T("S3CloseTxt", "Fechar", { color: t.fg, fontSize: 11, fontWeight: 600, textAlign: "center", lineHeight: 1.2 })],
          ),
        ],
      },
      // Flow noodle 1: S1 CTA -> S2 Home
      {
        type: "path",
        name: "FlowLink1",
        x: 190,
        y: 210,
        d: "M 0 128 C 28 128, 30 0, 56 0",
        stroke: { color: t.select, width: 2.5 },
        strokeCap: "round",
      },
      {
        type: "ellipse",
        name: "FlowAnchor1",
        x: 185,
        y: 333,
        width: 10,
        height: 10,
        fill: t.select,
      },
      {
        type: "path",
        name: "FlowArrow1",
        x: 240,
        y: 205,
        width: 10,
        height: 10,
        viewBox: [0, 0, 10, 10],
        d: "M 1 1 L 9 5 L 1 9 Z",
        fill: t.select,
      },
      // Trigger badge 1
      {
        ...chip("FlowBadge1", "Click -> Ir", t.panel, t.select, t.select),
        x: 170,
        y: 178,
      },
      // Flow noodle 2: S2 Pay -> S3 Modal
      {
        type: "path",
        name: "FlowLink2",
        x: 410,
        y: 204,
        d: "M 0 132 C 24 132, 20 0, 42 0",
        stroke: { color: t.select, width: 2.5 },
        strokeCap: "round",
      },
      {
        type: "ellipse",
        name: "FlowAnchor2",
        x: 405,
        y: 331,
        width: 10,
        height: 10,
        fill: t.select,
      },
      {
        type: "path",
        name: "FlowArrow2",
        x: 446,
        y: 199,
        width: 10,
        height: 10,
        viewBox: [0, 0, 10, 10],
        d: "M 1 1 L 9 5 L 1 9 Z",
        fill: t.select,
      },
      {
        ...chip("FlowBadge2", "Overlay", t.panel, t.select, t.select),
        x: 396,
        y: 170,
      },
      // Footer legend on canvas
      {
        ...row("CanvasLegend", { fill: t.panel, stroke: { color: t.line, width: 1 }, radius: 8, pad: [6, 12], gap: 12 }, [
          T("Leg1", "Fluxo ao vivo no canvas", { color: t.fg, fontSize: 11, fontWeight: 600 }),
          T("Leg2", "Clique no selo Inicio para abrir direto no Apresentar", { color: t.muted, fontSize: 11 }),
        ]),
        x: 28,
        y: 414,
      },
    ],
  };

  // Inspector panel: Interactions section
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

  const inspector = col(
    "InteractionsInspector",
    {
      w: 276,
      h: 460,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
      radius: 12,
      pad: 14,
      gap: 12,
    },
    [
      row("InspHeader", { w: "fill", gap: 8 }, [
        T("InspTitle", "Interações", { color: t.fg, fontSize: 14, fontWeight: 700, layoutGrow: 1 }),
        chip("AddBtn", "+ Nova", t.selectSoft, t.select, t.select),
      ]),
      // Flow start toggle row
      row(
        "FlowStartRow",
        {
          w: "fill",
          fill: t.surface,
          radius: 8,
          pad: [8, 10],
          gap: 8,
        },
        [
          col("FlowStartTxt", { gap: 2, layoutGrow: 1 }, [
            T("FSLbl", "Tela inicial do fluxo", { color: t.fg, fontSize: 12, fontWeight: 600 }),
            T("FSSub", "Fluxo principal", { color: t.muted, fontSize: 11 }),
          ]),
          {
            type: "frame",
            name: "SwitchOn",
            width: 36,
            height: 20,
            fill: t.green,
            radius: 999,
            layout: { mode: "row", padding: 2, align: "center", justify: "end" },
            children: [{ type: "ellipse", name: "Thumb", width: 16, height: 16, fill: "#FFFFFF" }],
          },
        ],
      ),
      // Card: Interaction #1
      col(
        "InteractionCard1",
        {
          w: "fill",
          fill: t.surface,
          stroke: { color: t.select, width: 1 },
          radius: 8,
          pad: 10,
          gap: 8,
        },
        [
          row("IC1Top", { w: "fill", gap: 6 }, [
            T("IC1Name", "Botão Começar", { color: t.fg, fontSize: 12, fontWeight: 700, layoutGrow: 1 }),
            T("IC1Num", "#1", { color: t.select, fontSize: 11, fontWeight: 700 }),
          ]),
          selectBox("TriggerField", "Gatilho", "Click / Toque"),
          selectBox("ActionField", "Ação", "Navegar para"),
          selectBox("TargetField", "Destino", "Home (390×844)"),
          selectBox("TransField", "Transição (gancho PAP-A-222)", "Instantânea"),
        ],
      ),
      // Card: Interaction #2 summary
      row(
        "InteractionCard2",
        {
          w: "fill",
          fill: t.surface,
          stroke: { color: t.line, width: 1 },
          radius: 8,
          pad: [8, 10],
          gap: 6,
        },
        [
          col("IC2Col", { gap: 2, layoutGrow: 1 }, [
            T("IC2Title", "Tecla Escape -> Voltar", { color: t.fg, fontSize: 12, fontWeight: 600 }),
            T("IC2Meta", "Hover, Press, Overlay, Swap variant, Scroll", { color: t.muted, fontSize: 10, width: "fill" }),
          ]),
        ],
      ),
    ],
  );

  // Right half: Present / Demo Player Preview
  const presentHud = row(
    "PresentHud",
    {
      w: "fill",
      h: 42,
      fill: t.panel,
      stroke: { color: t.line, width: 1 },
      radius: 10,
      pad: [0, 10],
      gap: 6,
    },
    [
      chip("HudFlow", "Fluxo principal", t.selectSoft, t.select, t.select),
      chip("HudBack", "Voltar", t.surface, t.fg, t.line),
      chip("HudReset", "Reiniciar", t.surface, t.fg, t.line),
      { type: "frame", name: "HudSp", width: 1, height: 1, layoutGrow: 1 },
      chip("HudHotspots", "Hotspots: ON", t.greenSoft, t.green, t.green),
      chip("HudBezel", "Aro: Celular iOS", t.surface, t.fg, t.line),
      chip("HudClose", "Sair (Esc)", t.action, t.onAction),
    ],
  );

  const presentStage = col(
    "PresentStage",
    {
      w: "fill",
      h: 460,
      fill: t.canvas,
      stroke: { color: t.line, width: 1 },
      radius: 12,
      pad: 18,
      gap: 12,
      align: "center",
    },
    [
      // Device bezel shell hosting live interactive screen
      col(
        "DemoBezel",
        {
          w: 224,
          h: 378,
          fill: t.bezel,
          stroke: { color: t.bezelEdge, width: 2 },
          radius: 34,
          pad: 12,
          gap: 0,
          align: "stretch",
        },
        [
          col(
            "DemoScreen",
            {
              w: "fill",
              h: "fill",
              fill: t.screenBg,
              stroke: { color: t.bezelInner, width: 1.5 },
              radius: 24,
              pad: 14,
              gap: 10,
              align: "stretch",
            },
            [
              // Notch pill
              centeredRow("DemoNotchRow", { w: "fill" }, [
                { type: "rect", name: "DemoNotch", width: 64, height: 14, fill: t.bezelInner, radius: 999 },
              ]),
              T("DemoH1", "Onboarding", { color: t.fg, fontSize: 16, fontWeight: 700 }),
              T("DemoSub", "Fluxo clicável em tempo real com aro do PAP-A-107.", { color: t.muted, fontSize: 11, width: "fill" }),
              { type: "rect", name: "DemoCard", width: "fill", height: 120, fill: t.surface, radius: 12 },
              { type: "frame", name: "DemoSp", width: 1, height: 1, layoutGrow: 1 },
              // Active hotspot highlight around CTA
              centeredRow(
                "DemoHotspot",
                {
                  w: "fill",
                  h: 40,
                  fill: t.action,
                  stroke: { color: t.select, width: 2.5 },
                  radius: 10,
                  pad: [0, 14],
                },
                [T("DemoCta", "Começar (clique)", { color: t.onAction, fontSize: 12, fontWeight: 700, textAlign: "center", lineHeight: 1.2 })],
              ),
            ],
          ),
        ],
      ),
      row(
        "PresentFooter",
        {
          fill: t.panel,
          stroke: { color: t.line, width: 1 },
          radius: 999,
          pad: [5, 14],
          gap: 12,
        },
        [
          T("FootStep", "Tela 1 de 3 · Onboarding", { color: t.fg, fontSize: 12, fontWeight: 600 }),
          T("FootKeys", "Setas ou clique nos hotspots", { color: t.muted, fontSize: 11 }),
        ],
      ),
    ],
  );

  return col(
    `Board_${t.key}`,
    {
      w: 1520,
      fill: t.bg,
      pad: 28,
      gap: 18,
    },
    [
      row("BoardHeader", { w: "fill", gap: 12 }, [
        col("BoardTitles", { gap: 4, layoutGrow: 1 }, [
          T("BoardTitle", t.title, { color: t.fg, fontSize: 20, fontWeight: 700 }),
          T(
            "BoardSub",
            "Gatilhos (click, hover, press, key) + acoes (navigate, back, open/close-overlay, swap-variant, scroll-to) + fluxo no canvas + Apresentar/Demo com aro do dispositivo.",
            { color: t.muted, fontSize: 13 },
          ),
        ]),
        chip("Badge1x", "1.x aditivo · PAP-A-221", t.selectSoft, t.select, t.select),
      ]),
      row("MainSplit", { w: "fill", gap: 20, align: "start" }, [
        // Left side: Editor + Inspector
        col("LeftPane", { w: 880, gap: 10 }, [
          T("Sec1", "1. Autoracao de fluxos no canvas e inspetor", { color: t.fg, fontSize: 13, fontWeight: 700 }),
          topbar,
          row("EditorBody", { w: "fill", gap: 14, align: "start" }, [canvasArea, inspector]),
        ]),
        // Right side: Present / Demo player
        col("RightPane", { w: 564, gap: 10 }, [
          T("Sec2", "2. Modo Apresentar / Demo interativo (Shift+P)", { color: t.fg, fontSize: 13, fontWeight: 700 }),
          presentHud,
          presentStage,
        ]),
      ]),
    ],
  );
}

const args = boardArgs("node draw-interactive-flows.mjs --url http://127.0.0.1:4777/mcp --workspace <id>");
const { call, close } = await connectBoard("pap-a-221-boards", args.url, args.workspace);
try {
  const pageName = "Fluxos interativos e Apresentar (PAP-A-221)";
  const ensured = await call("create_page", { ensure: true, name: pageName });
  const pageId = ensured.structuredContent?.page;
  const pageOutline = textOf(await call("get_document_outline", { rootId: pageId, depth: 1 }));
  const existingChildren = [...pageOutline.matchAll(/^\s+(?:frame|group|rect)#([a-z0-9-]+)/gm)].map((m) => m[1]);
  if (existingChildren.length > 0) await call("delete_nodes", { ids: existingChildren });

  const boards = [
    { key: "escuro", label: "prancha PAP-A-221 (escuro)", tree: buildBoard(DARK) },
    { key: "claro", label: "prancha PAP-A-221 (claro)", tree: buildBoard(LIGHT) },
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
    console.log(`lint ${r.key}:`, textOf(lint).slice(0, 500));
  }
  await saveBoardShots(call, "PAP-A-221", roots, (r) => `interactive-flows-${r.key}.png`);
} finally {
  await close();
}
