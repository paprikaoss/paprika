#!/usr/bin/env node
// Design board "Script / Plugin Pane":
// Floating panel on the editor stage (opened from the toolbar menu or Mod+Shift+J)
// with Editor, Presets, and Local Plugins tabs, Dry Run + Run & Apply controls,
// and live sandbox console output (zero eval, step-limited, atomic applyOps).
//
// Usage:
//   node docs/en-US/design/draw-script-pane.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const TICKET = "script-pane";
const PAGE = "Script and plugin pane";
const args = boardArgs("draw-script-pane.mjs --url <http://host:port/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

const ACCENT = {
  light: {
    brand: "#C23B1B",
    brandInk: "#FFFFFF",
    selectInk: "#167683",
    infoBg: "#E0F2F5",
    badgeBg: "#EFE6D5",
    badgeInk: "#4E3E35",
    okBg: "#DCFCE7",
    okInk: "#166534",
    codeBg: "#F5F0E6",
  },
  dark: {
    brand: "#EF6C4D",
    brandInk: "#11131A",
    selectInk: "#4CC7D8",
    infoBg: "#274456",
    badgeBg: "#2C3350",
    badgeInk: "#C9D0E6",
    okBg: "#143524",
    okInk: "#86EFAC",
    codeBg: "#0F1320",
  },
};

const TERM = "M4 17l6-6-6-6 M12 19h8";
const CLOSE = "M18 6 L6 18 M6 6 L18 18";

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

function pill(name, text, bg, fg) {
  return row(name, { h: 22, pad: [0, 8, 0, 8], radius: 999, fill: bg }, [
    T(`${name} · text`, text, { fontSize: 12, fontWeight: 600, color: fg }),
  ]);
}

function tabItem(c, name, label, active) {
  return row(
    name,
    {
      h: 28,
      pad: [0, 10, 0, 10],
      radius: 6,
      fill: active ? c.panel : "transparent",
      stroke: active ? { color: c.line, width: 1 } : undefined,
    },
    [T(`${name} · label`, label, { fontSize: 12, fontWeight: active ? 600 : 500, color: active ? c.ink : c.muted })],
  );
}

function editorPane(c, a) {
  return col(
    "State 1 · Script Editor",
    { w: 500, gap: 14, pad: 18, radius: 14, fill: c.panel, stroke: { color: c.line, width: 1 } },
    [
      row("Ed · head", { w: "fill", gap: 8 }, [
        icon("Ed · icon", TERM, a.selectInk, 16),
        T("Ed · title", "Scripts & plugins", { fontSize: 15, fontWeight: 700, color: c.ink }),
        pill("Ed · sandbox", "Sandboxed", a.badgeBg, a.badgeInk),
        spacer("Ed · sp"),
        icon("Ed · close", CLOSE, c.muted, 14),
      ]),
      row("Ed · tabs", { w: "fill", gap: 4, pad: 3, radius: 8, fill: c.surface }, [
        tabItem(c, "Ed · tab1", "Editor", true),
        tabItem(c, "Ed · tab2", "Presets (5)", false),
        tabItem(c, "Ed · tab3", "Local plugins", false),
      ]),
      col("Ed · codebox", { w: "fill", gap: 4, pad: 12, radius: 8, fill: a.codeBg, stroke: { color: c.line, width: 1 } }, [
        T("Ed · l1", "// Number selected layers cleanly", { fontSize: 12, color: c.muted }),
        T("Ed · l2", "let idx = 1;", { fontSize: 12, color: c.ink }),
        T("Ed · l3", "for (const node of paprika.selection) {", { fontSize: 12, color: c.ink }),
        T("Ed · l4", "  paprika.update(node.id, { name: \"Card \" + idx });", { fontSize: 12, color: c.ink }),
        T("Ed · l5", "  idx = idx + 1;", { fontSize: 12, color: c.ink }),
        T("Ed · l6", "}", { fontSize: 12, color: c.ink }),
        T("Ed · l7", "paprika.log(\"Updated \" + (idx - 1) + \" layers\");", { fontSize: 12, color: c.ink }),
      ]),
      row("Ed · actions", { w: "fill", gap: 8 }, [
        T("Ed · ctx", "Selection: 4 nodes", { width: "fill", fontSize: 12, color: c.muted }),
        row("Ed · dry", { h: 32, pad: [0, 12, 0, 12], radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
          T("Ed · dry t", "Dry run", { fontSize: 12, fontWeight: 600, color: c.ink }),
        ]),
        row("Ed · run", { h: 32, pad: [0, 14, 0, 14], radius: 8, fill: a.brand }, [
          T("Ed · run t", "Run & apply", { fontSize: 12, fontWeight: 600, color: a.brandInk }),
        ]),
      ]),
      hr(c, "Ed · hr"),
      col("Ed · console", { w: "fill", gap: 6, pad: 10, radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
        row("Ed · con head", { w: "fill", gap: 8 }, [
          T("Ed · con title", "Output", { fontSize: 12, fontWeight: 700, color: c.ink }),
          pill("Ed · con ok", "4 ops · 1.2 ms", a.okBg, a.okInk),
          spacer("Ed · con sp"),
          T("Ed · con steps", "42 steps", { fontSize: 12, color: c.muted }),
        ]),
        T("Ed · con line", "[log] Updated 4 layers", { fontSize: 12, color: c.ink }),
      ]),
    ],
  );
}

function pluginsPane(c, a) {
  const item = (name, desc, badge, selected) =>
    row(
      `Pl · ${name}`,
      {
        w: "fill",
        gap: 8,
        pad: [8, 10, 8, 10],
        radius: 8,
        fill: selected ? a.infoBg : c.surface,
        stroke: { color: selected ? a.selectInk : c.line, width: selected ? 1.5 : 1 },
      },
      [
        col(`Pl · ${name} · c`, { w: "fill", gap: 2 }, [
          T(`Pl · ${name} · t`, name, { fontSize: 13, fontWeight: 700, color: c.ink }),
          T(`Pl · ${name} · d`, desc, { fontSize: 12, color: selected ? c.ink : c.muted }),
        ]),
        pill(`Pl · ${name} · b`, badge, a.badgeBg, a.badgeInk),
      ],
    );

  return col(
    "State 2 · Presets & Local Plugins",
    { w: 500, gap: 14, pad: 18, radius: 14, fill: c.panel, stroke: { color: c.line, width: 1 } },
    [
      row("Pl · head", { w: "fill", gap: 8 }, [
        icon("Pl · icon", TERM, a.selectInk, 16),
        T("Pl · title", "Scripts & plugins", { fontSize: 15, fontWeight: 700, color: c.ink }),
        spacer("Pl · sp"),
        icon("Pl · close", CLOSE, c.muted, 14),
      ]),
      row("Pl · tabs", { w: "fill", gap: 4, pad: 3, radius: 8, fill: c.surface }, [
        tabItem(c, "Pl · tab1", "Editor", false),
        tabItem(c, "Pl · tab2", "Presets (5)", true),
        tabItem(c, "Pl · tab3", "Local plugins", false),
      ]),
      item("Batch rename selection", "Number selected layers sequentially (Card 01, Card 02…)", "Selection", true),
      item("Snap to 8 px grid", "Round frame coordinates, gaps, and radii to 8 px multiples", "Layout", false),
      item("Generate token swatches", "Create a labeled swatch strip from document color tokens", "Tokens", false),
      item("Audit document stats", "Log node counts by type, hidden layers, and token count", "Read-only", false),
      hr(c, "Pl · hr"),
      row("Pl · foot", { w: "fill", gap: 8 }, [
        T("Pl · note", "Local plugins scanned via os.OpenRoot under PAPRIKA_IMPORT_DIRS", { width: "fill", fontSize: 12, color: c.muted }),
        row("Pl · load", { h: 32, pad: [0, 14, 0, 14], radius: 8, fill: a.brand }, [
          T("Pl · load t", "Open in editor", { fontSize: 12, fontWeight: 600, color: a.brandInk }),
        ]),
      ]),
    ],
  );
}

function buildBoard(theme) {
  const c = THEMES[theme];
  const a = ACCENT[theme];
  return col(`Board · Script / Plugin Pane · ${c.suffix}`, { w: 1088, gap: 24, pad: 32, fill: c.bg }, [
    col("Header", { w: "fill", gap: 6 }, [
      T("Eyebrow", `SCRIPT / PLUGIN PANE · ${c.suffix.toUpperCase()}`, { fontSize: 12, fontWeight: 700, letterSpacing: 0.8, color: a.selectInk }),
      T("Title", "Script & plugin pane — sandboxed JS subset interpreter with dry-run, presets, and local plugins", { fontSize: 22, fontWeight: 700, color: c.ink }),
      note(c, "Summary", "Floating pane opened via toolbar menu or Mod+Shift+J. Executes zero-eval step-limited scripts in @paprika/core, previews op batches via dry-run, loads local plugins under PAPRIKA_IMPORT_DIRS, and commits atomically via applyOps."),
    ]),
    row("Main", { w: "fill", gap: 24, align: "start" }, [editorPane(c, a), pluginsPane(c, a)]),
  ]);
}

const { roots } = await redrawBoardPage(call, PAGE, [
  { tree: buildBoard("light"), label: "Script / Plugin Pane board (light)", suffix: "light" },
  { tree: buildBoard("dark"), label: "Script / Plugin Pane board (dark)", suffix: "dark" },
]);

for (const r of roots) {
  const lint = await call("lint_design", { rootIds: [r.id] });
  console.log(`lint ${r.suffix}:`, textOf(lint).slice(0, 500));
}

if (args.png === "sim") {
  await saveBoardShots(call, TICKET, roots, (r) => `${r.suffix}.png`);
}

await close();
