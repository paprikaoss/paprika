#!/usr/bin/env node
// Design board "Code Components (render real components from the user's repo)":
// 1. Code Components Dialog (From repo scanner + From Storybook/Dev URL) opened from the toolbar menu (Mod+Shift+C).
// 2. Properties Inspector EmbedSection (kind: "code") with Component, Module path, and live typed Props editor.
//
// Usage:
//   node docs/en-US/design/draw-code-components.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const TICKET = "code-components";
const PAGE = "Code components";
const args = boardArgs("draw-code-components.mjs --url <http://host:port/mcp> --workspace <id> [--png sim]");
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
  },
};

const CODE = "M16 18l6-6-6-6 M8 6l-6 6 6 6";
const CLOSE = "M18 6 L6 18 M6 6 L18 18";
const FOLDER = "M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z";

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
      h: 30,
      pad: [0, 12, 0, 12],
      radius: 8,
      fill: active ? c.panel : "transparent",
      stroke: active ? { color: c.line, width: 1 } : undefined,
    },
    [T(`${name} · label`, label, { fontSize: 13, fontWeight: active ? 600 : 500, color: active ? c.ink : c.muted })],
  );
}

function dialogPanel(c, a) {
  const compRow = (name, path, framework, selected) =>
    row(
      `Row · ${name}`,
      {
        w: "fill",
        gap: 8,
        pad: [8, 10, 8, 10],
        radius: 8,
        fill: selected ? a.infoBg : c.panel,
        stroke: { color: selected ? a.selectInk : c.line, width: selected ? 1.5 : 1 },
      },
      [
        col(`Row · ${name} · info`, { w: "fill", gap: 2 }, [
          T(`Row · ${name} · title`, `<${name} />`, { fontSize: 13, fontWeight: 700, color: c.ink }),
          T(`Row · ${name} · path`, path, { fontSize: 12, color: selected ? c.ink : c.muted }),
        ]),
        pill(`Row · ${name} · fw`, framework, a.badgeBg, a.badgeInk),
      ],
    );

  return col(
    "Code Components Dialog",
    { w: 660, gap: 16, pad: 20, radius: 14, fill: c.panel, stroke: { color: c.line, width: 1 } },
    [
      row("Dialog · header", { w: "fill", gap: 8 }, [
        icon("Dialog · icon", CODE, a.selectInk, 16),
        T("Dialog · title", "Code components", { fontSize: 16, fontWeight: 700, color: c.ink }),
        spacer("Dialog · sp"),
        icon("Dialog · close", CLOSE, c.muted, 14),
      ]),
      row("Dialog · tabs", { w: "fill", gap: 6, pad: 4, radius: 10, fill: c.surface }, [
        tabItem(c, "Tab · repo", "From repo", true),
        tabItem(c, "Tab · url", "Storybook / Dev URL", false),
      ]),
      col("Dialog · scan", { w: "fill", gap: 8 }, [
        T("Dialog · dir label", "Repository folder (under PAPRIKA_IMPORT_DIRS)", { fontSize: 12, fontWeight: 600, color: c.muted }),
        row("Dialog · dir row", { w: "fill", gap: 8 }, [
          row("Dialog · dir input", { w: "fill", h: 36, gap: 8, pad: [0, 10, 0, 10], radius: 8, fill: c.bg, stroke: { color: a.selectInk, width: 1.5 } }, [
            icon("Dialog · folder", FOLDER, c.muted, 14),
            T("Dialog · dir value", "src/components", { width: "fill", fontSize: 13, color: c.ink }),
          ]),
          row("Dialog · scan btn", { h: 36, pad: [0, 14, 0, 14], radius: 8, fill: a.brand }, [
            T("Dialog · scan txt", "Scan repo", { fontSize: 13, fontWeight: 600, color: a.brandInk }),
          ]),
        ]),
      ]),
      col("Dialog · results", { w: "fill", gap: 8, pad: 12, radius: 10, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
        row("Dialog · res head", { w: "fill", gap: 8 }, [
          T("Dialog · res title", "Discovered components", { fontSize: 13, fontWeight: 700, color: c.ink }),
          pill("Dialog · res count", "3 found", a.okBg, a.okInk),
          spacer("Dialog · res sp"),
          T("Dialog · filter", "Filter: Button", { fontSize: 12, color: c.muted }),
        ]),
        compRow("Button", "src/components/ui/Button.tsx", "React", true),
        compRow("PricingCard", "src/components/PricingCard.tsx", "React", false),
        compRow("Badge", "src/components/Badge.html", "HTML", false),
      ]),
      col("Dialog · props", { w: "fill", gap: 8, pad: 12, radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
        row("Dialog · props head", { w: "fill", gap: 8 }, [
          T("Dialog · props title", "Initial props for <Button />", { fontSize: 13, fontWeight: 700, color: c.ink }),
          spacer("Dialog · props sp"),
          pill("Dialog · props mode", "Local preview", a.infoBg, a.selectInk),
        ]),
        row("Dialog · p1", { w: "fill", gap: 8 }, [
          T("Dialog · p1k", "label", { width: 120, fontSize: 12, fontWeight: 600, color: c.muted }),
          T("Dialog · p1v", "Buy now", { width: "fill", fontSize: 12, color: c.ink }),
        ]),
        row("Dialog · p2", { w: "fill", gap: 8 }, [
          T("Dialog · p2k", "variant", { width: 120, fontSize: 12, fontWeight: 600, color: c.muted }),
          T("Dialog · p2v", "primary", { width: "fill", fontSize: 12, color: c.ink }),
        ]),
      ]),
      hr(c, "Dialog · hr"),
      row("Dialog · footer", { w: "fill", gap: 10 }, [
        T("Dialog · note", "Exports real JSX in Export -> React", { width: "fill", fontSize: 12, color: c.muted }),
        row("Dialog · cancel", { h: 34, pad: [0, 14, 0, 14], radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
          T("Dialog · cancel txt", "Cancel", { fontSize: 13, fontWeight: 600, color: c.ink }),
        ]),
        row("Dialog · insert", { h: 34, pad: [0, 14, 0, 14], radius: 8, fill: a.brand }, [
          T("Dialog · insert txt", "Insert on canvas", { fontSize: 13, fontWeight: 600, color: a.brandInk }),
        ]),
      ]),
    ],
  );
}

function inspectorPanel(c, a) {
  const kindBtn = (label, active) =>
    row(`Kind · ${label}`, { w: "fill", h: 28, radius: 6, fill: active ? a.brand : c.surface, stroke: active ? undefined : { color: c.line, width: 1 } }, [
      T(`Kind · ${label} · t`, label, { width: "fill", fontSize: 12, fontWeight: 600, color: active ? a.brandInk : c.ink, textAlign: "center" }),
    ]);

  const field = (label, value) =>
    col(`Field · ${label}`, { w: "fill", gap: 4 }, [
      T(`Field · ${label} · l`, label, { fontSize: 12, fontWeight: 600, color: c.muted }),
      row(`Field · ${label} · box`, { w: "fill", h: 32, pad: [0, 10, 0, 10], radius: 6, fill: c.bg, stroke: { color: c.line, width: 1 } }, [
        T(`Field · ${label} · v`, value, { width: "fill", fontSize: 12, color: c.ink }),
      ]),
    ]);

  const propRow = (k, v, typeTag) =>
    row(`Prop · ${k}`, { w: "fill", gap: 6, pad: [6, 8, 6, 8], radius: 6, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
      T(`Prop · ${k} · k`, k, { width: 80, fontSize: 12, fontWeight: 600, color: c.ink }),
      T(`Prop · ${k} · v`, v, { width: "fill", fontSize: 12, color: c.muted }),
      pill(`Prop · ${k} · t`, typeTag, a.badgeBg, a.badgeInk),
    ]);

  return col(
    "Inspector · EmbedSection (Code)",
    { w: 320, gap: 12, pad: 16, radius: 14, fill: c.panel, stroke: { color: c.line, width: 1 } },
    [
      T("Insp · title", "EMBED · CODE COMPONENT", { fontSize: 12, fontWeight: 700, letterSpacing: 0.6, color: a.selectInk }),
      row("Insp · kinds", { w: "fill", gap: 4 }, [
        kindBtn("Video", false),
        kindBtn("Lottie", false),
        kindBtn("Rive", false),
        kindBtn("Code", true),
      ]),
      field("Component", "Button"),
      field("Module path", "src/components/ui/Button.tsx"),
      field("Preview URL", "http://127.0.0.1:6006/iframe.html…"),
      hr(c, "Insp · hr"),
      row("Insp · props head", { w: "fill", gap: 8 }, [
        T("Insp · props title", "Component props", { fontSize: 12, fontWeight: 700, color: c.ink }),
        spacer("Insp · props sp"),
        pill("Insp · add", "+ Add prop", a.infoBg, a.selectInk),
      ]),
      propRow("label", "Buy now", "str"),
      propRow("variant", "primary", "str"),
      propRow("disabled", "false", "bool"),
      note(c, "Insp · note", "Edits send live postMessage updates to the sandboxed preview iframe and commit via applyOps."),
    ],
  );
}

function buildBoard(theme) {
  const c = THEMES[theme];
  const a = ACCENT[theme];
  return col(`Board · Code Components · ${c.suffix}`, { w: 1080, gap: 24, pad: 32, fill: c.bg }, [
    col("Header", { w: "fill", gap: 6 }, [
      T("Eyebrow", `CODE COMPONENTS · ${c.suffix.toUpperCase()}`, { fontSize: 12, fontWeight: 700, letterSpacing: 0.8, color: a.selectInk }),
      T("Title", "Code components — render real repo components on the canvas and edit props live", { fontSize: 22, fontWeight: 700, color: c.ink }),
      note(c, "Summary", "Extends EmbedNode with kind: \"code\" (component, modulePath, props) across TS/Go cores, sandboxed iframe preview via /api/code-components/preview or Storybook/Vite URL, live Inspector prop editing, and real JSX output in Export -> React."),
    ]),
    row("Main", { w: "fill", gap: 24, align: "start" }, [dialogPanel(c, a), inspectorPanel(c, a)]),
  ]);
}

const { roots } = await redrawBoardPage(call, PAGE, [
  { tree: buildBoard("light"), label: "Code Components board (light)", suffix: "light" },
  { tree: buildBoard("dark"), label: "Code Components board (dark)", suffix: "dark" },
]);

for (const r of roots) {
  const lint = await call("lint_design", { rootIds: [r.id] });
  console.log(`lint ${r.suffix}:`, textOf(lint).slice(0, 500));
}

if (args.png === "sim") {
  await saveBoardShots(call, TICKET, roots, (r) => `${r.suffix}.png`);
}

await close();
