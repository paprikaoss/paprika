#!/usr/bin/env node
// Design board "Live Data in Designs":
// Modal dialog triggered from the editor toolbar menu ("Live data…", Mod+Shift+D)
// to load structured data from an API URL / Google Sheet, pasted JSON/CSV/TSV, or local file,
// inspect the parsed rows and detected layer bindings ({{field}}, #field, or matching names),
// choose Fill existing vs Repeat template, and apply atomically via applyOps.
//
// Usage:
//   node docs/en-US/design/draw-live-data.mjs --url http://127.0.0.1:4777/mcp --workspace <id> [--png sim]
import { boardArgs, col, connectBoard, redrawBoardPage, row, saveBoardShots, T, textOf } from "./board-mcp.mjs";
import { note, THEMES } from "./board-kit.mjs";

const TICKET = "live-data";
const PAGE = "Live data in designs";
const args = boardArgs("draw-live-data.mjs --url <http://host:port/mcp> --workspace <id> [--png sim]");
const { call, close } = await connectBoard(TICKET, args.url, args.workspace);

const ACCENT = {
  light: {
    brand: "#C23B1B",
    brandInk: "#FFFFFF",
    selectInk: "#167683",
    infoBg: "#E0F2F5",
    infoBorder: "#1FA3B5",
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
    infoBorder: "#4CC7D8",
    badgeBg: "#2C3350",
    badgeInk: "#C9D0E6",
    okBg: "#143524",
    okInk: "#86EFAC",
  },
};

const CLOSE = "M18 6 L6 18 M6 6 L18 18";
const GLOBE = "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z M2 12h20 M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z";
const DB = "M12 5c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3Z M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5 M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6";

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

function tabItem(c, a, name, label, active) {
  return row(
    name,
    {
      h: 32,
      pad: [0, 12, 0, 12],
      radius: 8,
      fill: active ? c.panel : "transparent",
      stroke: active ? { color: c.line, width: 1 } : undefined,
    },
    [T(`${name} · label`, label, { fontSize: 13, fontWeight: active ? 600 : 500, color: active ? c.ink : c.muted })],
  );
}

function dialogCard(c, a, { title, activeTab, loaded }) {
  const tabs = row(`${title} · tabs`, { w: "fill", gap: 6, pad: 4, radius: 10, fill: c.surface }, [
    tabItem(c, a, `${title} · tab url`, "URL / Sheet", activeTab === "url"),
    tabItem(c, a, `${title} · tab paste`, "Paste JSON / CSV", activeTab === "paste"),
    tabItem(c, a, `${title} · tab file`, "Upload file", activeTab === "file"),
  ]);

  const urlRow = col(`${title} · source`, { w: "fill", gap: 8 }, [
    T(`${title} · url label`, "API endpoint or Google Sheet URL", { fontSize: 12, fontWeight: 600, color: c.muted }),
    row(`${title} · url input row`, { w: "fill", gap: 8 }, [
      row(
        `${title} · url input`,
        {
          w: "fill",
          h: 36,
          gap: 8,
          pad: [0, 10, 0, 10],
          radius: 8,
          fill: c.bg,
          stroke: { color: a.infoBorder, width: 1.5 },
        },
        [
          icon(`${title} · globe`, GLOBE, c.muted, 14),
          T(`${title} · url value`, "https://docs.google.com/spreadsheets/d/1BxiM…/edit", {
            width: "fill",
            fontSize: 13,
            color: c.ink,
          }),
        ],
      ),
      row(`${title} · fetch btn`, { h: 36, pad: [0, 14, 0, 14], radius: 8, fill: a.brand }, [
        T(`${title} · fetch label`, "Fetch", { fontSize: 13, fontWeight: 600, color: a.brandInk }),
      ]),
    ]),
    row(`${title} · url options`, { w: "fill", gap: 16 }, [
      T(`${title} · json path`, "JSON path: data.items (optional)", { fontSize: 12, color: c.muted }),
      spacer(`${title} · opt spacer`),
      T(`${title} · local toggle`, "[ ] Allow local URLs (127.0.0.1)", { fontSize: 12, color: c.muted }),
    ]),
  ]);

  const tableBlock = loaded
    ? col(`${title} · preview`, { w: "fill", gap: 8, pad: 12, radius: 10, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
        row(`${title} · preview head`, { w: "fill", gap: 8 }, [
          T(`${title} · preview title`, "Parsed dataset", { fontSize: 13, fontWeight: 700, color: c.ink }),
          pill(`${title} · format badge`, "CSV · 12 rows · 4 columns", a.badgeBg, a.badgeInk),
          spacer(`${title} · head sp`),
          T(`${title} · start row`, "Start at row: 1", { fontSize: 12, fontWeight: 600, color: a.selectInk }),
        ]),
        row(`${title} · col header`, { w: "fill", gap: 12, pad: [6, 8, 6, 8], radius: 6, fill: c.panel }, [
          T(`${title} · c1`, "title", { width: 150, fontSize: 12, fontWeight: 700, color: c.muted }),
          T(`${title} · c2`, "price", { width: 80, fontSize: 12, fontWeight: 700, color: c.muted }),
          T(`${title} · c3`, "status", { width: 90, fontSize: 12, fontWeight: 700, color: c.muted }),
          T(`${title} · c4`, "avatar", { width: "fill", fontSize: 12, fontWeight: 700, color: c.muted }),
        ]),
        row(`${title} · r1`, { w: "fill", gap: 12, pad: [4, 8, 4, 8] }, [
          T(`${title} · r1c1`, "Espresso Blend", { width: 150, fontSize: 12, color: c.ink }),
          T(`${title} · r1c2`, "$18.00", { width: 80, fontSize: 12, color: c.ink }),
          T(`${title} · r1c3`, "In stock", { width: 90, fontSize: 12, color: c.ink }),
          T(`${title} · r1c4`, "https://cdn…/1.jpg", { width: "fill", fontSize: 12, color: c.muted }),
        ]),
        row(`${title} · r2`, { w: "fill", gap: 12, pad: [4, 8, 4, 8] }, [
          T(`${title} · r2c1`, "Matcha Reserve", { width: 150, fontSize: 12, color: c.ink }),
          T(`${title} · r2c2`, "$24.00", { width: 80, fontSize: 12, color: c.ink }),
          T(`${title} · r2c3`, "Low stock", { width: 90, fontSize: 12, color: c.ink }),
          T(`${title} · r2c4`, "https://cdn…/2.jpg", { width: "fill", fontSize: 12, color: c.muted }),
        ]),
      ])
    : col(`${title} · empty`, { w: "fill", gap: 6, pad: 20, radius: 10, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
        T(`${title} · empty title`, "No dataset loaded yet", { fontSize: 13, fontWeight: 600, color: c.ink }),
        note(c, `${title} · empty desc`, "Fetch a JSON API or public Google Sheet CSV, paste rows directly, or drop a .json/.csv/.tsv file. Bind layers using {{field}}, #field, or matching layer names."),
      ]);

  const bindingsBlock = loaded
    ? col(`${title} · bindings`, { w: "fill", gap: 8, pad: 12, radius: 10, fill: c.panel, stroke: { color: c.line, width: 1 } }, [
        row(`${title} · bind head`, { w: "fill", gap: 8 }, [
          T(`${title} · bind title`, "Matched layers (Product Card)", { fontSize: 13, fontWeight: 700, color: c.ink }),
          pill(`${title} · bind count`, "3 bindings ready", a.okBg, a.okInk),
          spacer(`${title} · bind sp`),
          pill(`${title} · mode pill`, "Repeat · 4 rows", a.infoBg, a.selectInk),
        ]),
        row(`${title} · b1`, { w: "fill", gap: 8 }, [
          T(`${title} · b1l`, "{{title}}  ->  title  ->  Espresso Blend", { width: "fill", fontSize: 12, color: c.ink }),
        ]),
        row(`${title} · b2`, { w: "fill", gap: 8 }, [
          T(`${title} · b2l`, "#price  ->  price  ->  $18.00", { width: "fill", fontSize: 12, color: c.ink }),
        ]),
        row(`${title} · b3`, { w: "fill", gap: 8 }, [
          T(`${title} · b3l`, "avatar (image)  ->  avatar  ->  https://cdn…/1.jpg", { width: "fill", fontSize: 12, color: c.ink }),
        ]),
      ])
    : null;

  return col(
    title,
    {
      w: 580,
      gap: 16,
      pad: 20,
      radius: 14,
      fill: c.panel,
      stroke: { color: c.line, width: 1 },
    },
    [
      row(`${title} · header`, { w: "fill", gap: 8 }, [
        icon(`${title} · db`, DB, a.selectInk, 16),
        T(`${title} · h title`, "Live data", { fontSize: 16, fontWeight: 700, color: c.ink }),
        spacer(`${title} · h sp`),
        icon(`${title} · close`, CLOSE, c.muted, 14),
      ]),
      tabs,
      urlRow,
      tableBlock,
      ...(bindingsBlock ? [bindingsBlock] : []),
      hr(c, `${title} · hr`),
      row(`${title} · footer`, { w: "fill", gap: 10 }, [
        T(`${title} · footer note`, loaded ? "Applies atomically as one undoable step" : "Select a frame or layer to populate", {
          width: "fill",
          fontSize: 12,
          color: c.muted,
        }),
        row(`${title} · cancel`, { h: 34, pad: [0, 14, 0, 14], radius: 8, fill: c.surface, stroke: { color: c.line, width: 1 } }, [
          T(`${title} · cancel txt`, "Cancel", { fontSize: 13, fontWeight: 600, color: c.ink }),
        ]),
        row(`${title} · apply`, { h: 34, pad: [0, 14, 0, 14], radius: 8, fill: loaded ? a.brand : c.surface }, [
          T(`${title} · apply txt`, loaded ? "Apply to design" : "Apply", {
            fontSize: 13,
            fontWeight: 600,
            color: loaded ? a.brandInk : c.muted,
          }),
        ]),
      ]),
    ],
  );
}

function buildBoard(theme) {
  const c = THEMES[theme];
  const a = ACCENT[theme];
  return col(`Board · Live Data in Designs · ${c.suffix}`, { w: 1260, gap: 24, pad: 32, fill: c.bg }, [
    col("Header", { w: "fill", gap: 6 }, [
      T("Eyebrow", `LIVE DATA IN DESIGNS · ${c.suffix.toUpperCase()}`, { fontSize: 12, fontWeight: 700, letterSpacing: 0.8, color: a.selectInk }),
      T("Title", "Live data dialog — fetch API or Google Sheet, preview bindings, populate or repeat", { fontSize: 22, fontWeight: 700, color: c.ink }),
      note(c, "Summary", "Opened from the toolbar menu (Mod+Shift+D). Proxies public APIs & Google Sheets through POST /api/live-data/fetch with SSRF guard, or accepts pasted/uploaded JSON, CSV, and TSV, then applies changes via applyOps."),
    ]),
    row("States", { w: "fill", gap: 24, align: "start" }, [
      dialogCard(c, a, { title: "State 1 · Empty source", activeTab: "url", loaded: false }),
      dialogCard(c, a, { title: "State 2 · Loaded + bindings ready", activeTab: "url", loaded: true }),
    ]),
  ]);
}

const { roots } = await redrawBoardPage(call, PAGE, [
  { tree: buildBoard("light"), label: "Live Data board (light)", suffix: "light" },
  { tree: buildBoard("dark"), label: "Live Data board (dark)", suffix: "dark" },
]);

for (const r of roots) {
  const lint = await call("lint_design", { rootIds: [r.id] });
  console.log(`lint ${r.suffix}:`, textOf(lint).slice(0, 500));
}

if (args.png === "sim") {
  await saveBoardShots(call, TICKET, roots, (r) => `${r.suffix}.png`);
}

await close();
