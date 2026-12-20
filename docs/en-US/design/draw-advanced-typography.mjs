// Design board for Slice 3: Advanced Typography (variable font axes, OpenType features, text shortcuts, auto line-height).
import { boardArgs, connectBoard, redrawBoardPage, saveBoardShots, textOf } from "./board-mcp.mjs";

const args = boardArgs("node docs/en-US/design/draw-advanced-typography.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]");

const TOKENS_LIGHT = {
  bg: "#f7f5f2",
  surface: "#ffffff",
  surfaceAlt: "#f1ede7",
  border: "#dcd5ca",
  ink: "#1c1917",
  muted: "#57534e",
  accent: "#c8401f",
  accentSoft: "#fdebe6",
  chipBg: "#ece6dd",
  fieldBg: "#faf8f5",
  fieldBorder: "#cfc7ba",
};

const TOKENS_DARK = {
  bg: "#141210",
  surface: "#1e1b18",
  surfaceAlt: "#26221e",
  border: "#36302a",
  ink: "#f5f2ed",
  muted: "#a8a29e",
  accent: "#f06443",
  accentSoft: "#3a211b",
  chipBg: "#2c2722",
  fieldBg: "#191614",
  fieldBorder: "#443d36",
};

function txt(text, size, weight, color, extra = {}) {
  return {
    type: "text",
    text,
    fontFamily: "Inter, system-ui, sans-serif",
    fontSize: size,
    fontWeight: weight,
    color,
    width: "hug",
    height: "hug",
    ...extra,
  };
}

function pill(text, bg, fg) {
  return {
    type: "frame",
    name: `Pill ${text}`,
    width: "hug",
    height: "hug",
    fill: bg,
    radius: 999,
    layout: { mode: "row", padding: [4, 10, 4, 10], align: "center" },
    children: [txt(text, 12, 600, fg)],
  };
}

function fieldRow(k, v) {
  return {
    type: "frame",
    name: `Field ${k}`,
    width: "fill",
    height: 30,
    fill: "$fieldBg",
    stroke: { color: "$fieldBorder", width: 1 },
    radius: 6,
    layout: { mode: "row", padding: [0, 10, 0, 10], justify: "between", align: "center" },
    children: [txt(k, 12, 500, "$muted"), txt(v, 12, 600, "$ink")],
  };
}

function chipToggle(label, active) {
  return {
    type: "frame",
    name: `Chip ${label}`,
    width: "hug",
    height: 26,
    fill: active ? "$accentSoft" : "$fieldBg",
    stroke: { color: active ? "$accent" : "$fieldBorder", width: 1 },
    radius: 6,
    layout: { mode: "row", padding: [0, 8, 0, 8], align: "center" },
    children: [txt(label, 12, 600, active ? "$accent" : "$muted")],
  };
}

function shortcutRow(keys, action) {
  return {
    type: "frame",
    name: `Key ${action}`,
    width: "fill",
    height: 30,
    fill: "$surfaceAlt",
    radius: 6,
    layout: { mode: "row", padding: [0, 10, 0, 10], justify: "between", align: "center" },
    children: [txt(action, 12, 500, "$ink"), pill(keys, "$surface", "$muted")],
  };
}

function buildBoard(id, name, mode) {
  const col1 = {
    type: "frame",
    name: "Column 1 - Variable Axes & OpenType",
    width: 390,
    height: "hug",
    layout: { mode: "column", gap: 14 },
    children: [
      {
        type: "frame",
        width: "fill",
        height: "hug",
        layout: { mode: "row", justify: "between", align: "center" },
        children: [txt("1. Variable Axes & OpenType", 16, 700, "$ink"), pill("fontAxes / fontFeatures", "$accentSoft", "$accent")],
      },
      {
        type: "frame",
        name: "Axes Specimen",
        width: "fill",
        height: "hug",
        fill: "$surface",
        stroke: { color: "$border", width: 1 },
        radius: 12,
        layout: { mode: "column", gap: 10, padding: 16 },
        children: [
          txt("Variable Font Axes", 14, 700, "$ink"),
          txt("Optical Display 48", 24, 700, "$ink"),
          txt("fontAxes: { opsz: 32, wdth: 112, GRAD: 50 }", 12, 500, "$muted"),
          txt("CSS: font-variation-settings: \"GRAD\" 50, \"opsz\" 32, \"wdth\" 112", 12, 400, "$muted"),
        ],
      },
      {
        type: "frame",
        name: "OpenType Specimen",
        width: "fill",
        height: "hug",
        fill: "$surface",
        stroke: { color: "$border", width: 1 },
        radius: 12,
        layout: { mode: "column", gap: 10, padding: 16 },
        children: [
          txt("OpenType Features", 14, 700, "$ink"),
          {
            type: "frame",
            width: "fill",
            height: "hug",
            fill: "$surfaceAlt",
            radius: 8,
            layout: { mode: "column", gap: 4, padding: 12 },
            children: [
              txt("0123456789  ·  fi fl -> !=", 18, 600, "$ink"),
              txt("liga · tnum · onum · smcp · zero · ss01 · kern", 12, 500, "$muted"),
            ],
          },
          txt("CSS: font-feature-settings: \"liga\" 1, \"tnum\" 1, \"zero\" 1", 12, 400, "$muted"),
        ],
      },
      {
        type: "frame",
        name: "Auto Line Height Specimen",
        width: "fill",
        height: "hug",
        fill: "$surface",
        stroke: { color: "$border", width: 1 },
        radius: 12,
        layout: { mode: "column", gap: 6, padding: 16 },
        children: [
          txt("Auto Line Height & Font Style", 14, 700, "$ink"),
          txt("lineHeight: \"auto\" -> CSS line-height: normal", 12, 500, "$muted"),
          txt("fontStyle: \"italic\" -> CSS font-style: italic & Tailwind italic", 12, 500, "$muted"),
        ],
      },
    ],
  };

  const col2 = {
    type: "frame",
    name: "Column 2 - Inspector Typography",
    width: 390,
    height: "hug",
    layout: { mode: "column", gap: 14 },
    children: [
      {
        type: "frame",
        width: "fill",
        height: "hug",
        layout: { mode: "row", justify: "between", align: "center" },
        children: [txt("2. Inspector Controls", 16, 700, "$ink"), pill("TypographySection", "$chipBg", "$muted")],
      },
      {
        type: "frame",
        name: "Typography Inspector Mock",
        width: "fill",
        height: "hug",
        fill: "$surface",
        stroke: { color: "$border", width: 1 },
        radius: 12,
        layout: { mode: "column", gap: 12, padding: 16 },
        children: [
          fieldRow("Size · Weight", "24 px · 700"),
          fieldRow("Line height", "Auto (normal)"),
          {
            type: "frame",
            width: "fill",
            height: "hug",
            layout: { mode: "row", gap: 8, align: "center" },
            children: [chipToggle("B  Bold", true), chipToggle("I  Italic", true), chipToggle("Auto LH", true)],
          },
          txt("OpenType features", 12, 700, "$ink"),
          {
            type: "frame",
            width: "fill",
            height: "hug",
            layout: { mode: "row", gap: 6, wrap: true },
            children: [
              chipToggle("liga", true),
              chipToggle("tnum", true),
              chipToggle("onum", false),
              chipToggle("smcp", false),
              chipToggle("zero", true),
              chipToggle("ss01", false),
              chipToggle("kern", true),
            ],
          },
          txt("Variable font axes", 12, 700, "$ink"),
          fieldRow("opsz (Optical size)", "32"),
          fieldRow("wdth (Width)", "112"),
          fieldRow("slnt (Slant)", "-8"),
          {
            type: "frame",
            width: "fill",
            height: 30,
            fill: "$fieldBg",
            stroke: { color: "$fieldBorder", width: 1 },
            radius: 6,
            layout: { mode: "row", justify: "center", align: "center" },
            children: [txt("+ Add axis", 12, 600, "$ink")],
          },
        ],
      },
    ],
  };

  const col3 = {
    type: "frame",
    name: "Column 3 - Text Shortcuts",
    width: 380,
    height: "hug",
    layout: { mode: "column", gap: 14 },
    children: [
      {
        type: "frame",
        width: "fill",
        height: "hug",
        layout: { mode: "row", justify: "between", align: "center" },
        children: [txt("3. Text Shortcuts", 16, 700, "$ink"), pill("Canvas + Editor", "$accentSoft", "$accent")],
      },
      {
        type: "frame",
        name: "Shortcuts Card",
        width: "fill",
        height: "hug",
        fill: "$surface",
        stroke: { color: "$border", width: 1 },
        radius: 12,
        layout: { mode: "column", gap: 8, padding: 16 },
        children: [
          txt("Selection & Inline Editing", 14, 700, "$ink"),
          shortcutRow("Mod+B", "Toggle Bold (400 / 700)"),
          shortcutRow("Mod+I", "Toggle Italic"),
          shortcutRow("Mod+Shift+.", "Font size +2 px"),
          shortcutRow("Mod+Shift+,", "Font size −2 px"),
          shortcutRow("Mod+Alt+↑", "Font weight +100"),
          shortcutRow("Mod+Alt+↓", "Font weight −100"),
        ],
      },
      {
        type: "frame",
        name: "Scope Note",
        width: "fill",
        height: "hug",
        fill: "$surface",
        stroke: { color: "$border", width: 1 },
        radius: 12,
        layout: { mode: "column", gap: 6, padding: 16 },
        children: [
          txt("Safe Key Scoping", 14, 700, "$ink"),
          txt("• Canvas edit scope: acts on selected text & shape nodes", 12, 400, "$muted"),
          txt("• Inline text editor: acts on rich-text selection runs", 12, 400, "$muted"),
          txt("• Atomic applyOps with single-step undo & redo", 12, 400, "$muted"),
        ],
      },
    ],
  };

  return {
    type: "frame",
    id,
    name,
    x: 0,
    y: 0,
    width: 1272,
    height: "hug",
    fill: "$bg",
    mode,
    radius: 16,
    layout: { mode: "column", gap: 20, padding: 28 },
    children: [
      {
        type: "frame",
        width: "fill",
        height: "hug",
        layout: { mode: "row", justify: "between", align: "center" },
        children: [
          {
            type: "frame",
            width: "hug",
            height: "hug",
            layout: { mode: "column", gap: 4 },
            children: [
              txt("Advanced Typography · Variable Axes, OpenType & Shortcuts", 22, 700, "$ink"),
              txt("fontStyle, lineHeight: \"auto\", fontAxes, fontFeatures, Inspector controls, and canvas/inline shortcuts", 13, 400, "$muted"),
            ],
          },
          pill(mode === "dark" ? "Dark Mode" : "Light Mode", "$chipBg", "$ink"),
        ],
      },
      {
        type: "frame",
        width: "fill",
        height: "hug",
        layout: { mode: "row", gap: 20, align: "start" },
        children: [col1, col2, col3],
      },
    ],
  };
}

const { call, close } = await connectBoard("draw-advanced-typography", args.url, args.workspace);
try {
  await call("set_tokens", { tokens: TOKENS_LIGHT, type: "color", historyLabel: "Typography light tokens" });
  await call("set_tokens", { mode: "dark", tokens: TOKENS_DARK, type: "color", historyLabel: "Typography dark tokens" });
  const { roots } = await redrawBoardPage(call, "Advanced Typography", [
    { name: "claro", label: "Typography Light", tree: buildBoard("board-light", "Advanced Typography Light", undefined) },
    { name: "escuro", label: "Typography Dark", tree: buildBoard("board-dark", "Advanced Typography Dark", "dark") },
  ]);

  const lint = JSON.parse(textOf(await call("lint_design", { ignoreRules: ["raw-color", "non-text-contrast", "contrast"] })));
  const overflows = lint.issues.filter((i) => i.rule === "layout-overflow" || i.rule === "overflow");
  console.log(`lint_design: ${lint.issues.length} total, ${overflows.length} overflow`);
  if (overflows.length) console.log(JSON.stringify(overflows, null, 2));

  if (args.png) {
    await saveBoardShots(call, "typography-advanced", roots, (r) => `advanced-typography-${r.name}.png`);
  }
} finally {
  await close();
}
