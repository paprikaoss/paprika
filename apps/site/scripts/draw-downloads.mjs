import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const URL_ = process.env.PAPRIKA_MCP ?? "http://127.0.0.1:4790/mcp";
const AUTH = process.env.PAPRIKA_AUTH ?? (process.env.PAPRIKA_AGENT_TOKEN ? `Bearer ${process.env.PAPRIKA_AGENT_TOKEN}` : null);
const PAGE = process.env.PAPRIKA_PAGE ?? null;
const WORKSPACE = process.env.PAPRIKA_WORKSPACE ?? null;
const SHOT_DIR = process.env.PAPRIKA_SHOT_DIR ?? null;
let rpcId = 0;

async function call(name, args) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "downloads-agent/1" };
  if (AUTH) headers.authorization = AUTH;
  const res = await fetch(URL_, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: WORKSPACE ? { ...args, workspaceId: WORKSPACE } : args } }),
  });
  const json = await res.json();
  const r = json.result;
  if (!r || r.isError) throw new Error(`${name}: ${JSON.stringify(json.error ?? r?.content)}`);
  return r;
}
const text = (r) => r.content.map((c) => c.text ?? "").join("\n");

const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../../../package.json", import.meta.url)), "utf8"));
const VERSION = pkg.version;

const brand = (file) => `data:image/svg+xml;base64,${readFileSync(fileURLToPath(new URL(`../../../docs/en-US/brand/${file}`, import.meta.url))).toString("base64")}`;
const LOCKUP = { dark: brand("lockup.svg"), light: brand("lockup-light.svg") };

const PALETTE = {
  dark: {
    bg: "#141827",
    "bg.2": "#181D2E",
    surface: "#1E2336",
    "surface.2": "#10131F",
    code: "#10131F",
    "code.ink": "#D6DBEC",
    "code.muted": "#8F98B5",
    ink: "#EEF0F7",
    body: "#D9DCEA",
    muted: "#A6ACC4",
    line: "#2C3350",
    "line.strong": "#3D4566",
    link: "#7FD6E2",
    select: "#4CC7D8",
    "select.soft": "rgba(76, 199, 216, 0.14)",
    red: "#EE4A35",
    "red.strong": "#CC3A27",
    "red.ink": "#FF8A75",
    yellow: "#FFC233",
    green: "#3FA75B",
    "on.red": "#FFFFFF",
  },
  light: {
    bg: "#FBF4E6",
    "bg.2": "#F5ECDA",
    surface: "#FFFFFF",
    "surface.2": "#F5ECDA",
    code: "#2A1A14",
    "code.ink": "#F5ECDA",
    "code.muted": "#C9B79F",
    ink: "#2A1A14",
    body: "#3D2A22",
    muted: "#6E5548",
    line: "#EADFC9",
    "line.strong": "#D9C9AB",
    link: "#0E6F7C",
    select: "#1FA3B5",
    "select.soft": "rgba(31, 163, 181, 0.14)",
    red: "#E23B2E",
    "red.strong": "#B42A1C",
    "red.ink": "#B42A1C",
    yellow: "#F4B41A",
    green: "#2E8B4A",
    "on.red": "#FFFFFF",
  },
};
const TOKENS = Object.fromEntries(Object.entries(PALETTE).flatMap(([m, p]) => Object.entries(p).map(([k, v]) => [`dl.${m}.${k}`, v])));

const FONT_MONO = undefined; // paprika-render bundles Inter; the web page renders these in JetBrains Mono.

const ICONS = {
  linux: { viewBox: [0, 0, 24, 24], d: "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M7 9l3 3-3 3 M12 15h5" },
  macos: { viewBox: [0, 0, 24, 24], d: "M4 5h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M8 21h8 M12 18v3" },
  windows: { viewBox: [0, 0, 24, 24], d: "M3 5.5L11 4.4V11.5H3V5.5Z M12.5 4.2L21 3V11.5H12.5V4.2Z M3 12.5H11V19.6L3 18.5V12.5Z M12.5 12.5H21V21L12.5 19.8V12.5Z" },
  download: { viewBox: [0, 0, 24, 24], d: "M12 3v12 M7 10l5 5 5-5 M5 20h14" },
  shield: { viewBox: [0, 0, 24, 24], d: "M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z M9 12l2 2 4-4" },
};

const DECORATIVE_BORDER = { lintIgnore: ["non-text-contrast"] };

function build(mode, mobile) {
  const t = (k) => `$dl.${mode}.${k}`;
  const T = (txt, size, extra = {}) => ({ type: "text", text: txt, fontSize: size, color: t("ink"), width: "fill", height: "hug", lineHeight: 1.5, ...extra });
  const frame = (name, children, layout = {}, extra = {}) => ({ type: "frame", name, width: "fill", height: "hug", clip: false, layout: { mode: "column", gap: 0, padding: 0, align: "stretch", ...layout }, children, ...extra });
  const row = (name, children, layout = {}, extra = {}) => frame(name, children, { mode: "row", align: "center", ...layout }, extra);
  const box = (name, w, h, extra = {}) => ({ type: "rect", name, width: w, height: h, ...extra });
  const dot = (color, size = 8) => box("Dot", size, size, { fill: color, radius: size * 0.3 });
  const icon = (key, size, color = t("ink")) => ({
    type: "path",
    name: `Icon ${key}`,
    width: size,
    height: size,
    viewBox: ICONS[key].viewBox,
    d: ICONS[key].d,
    stroke: { color, width: 2 },
  });

  const px = mobile ? 16 : 64;
  const themeBtn = row(
    "Theme",
    [mode === "dark" ? box("Moon", 14, 14, { radius: 7, fill: t("yellow") }) : box("Sun", 14, 14, { radius: 7, stroke: { color: t("red.ink"), width: 2.5 } })],
    { padding: 9, justify: "center" },
    { width: "hug", radius: 8, stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER },
  );

  const top = mobile
    ? row(
        "Topbar",
        [
          { type: "image", name: "Lockup", src: LOCKUP[mode], alt: "Paprika", width: 100, height: 25, fit: "contain" },
          row("Actions", [T("PT", 14, { width: "hug", color: t("muted"), fontWeight: 500, lineHeight: 1.2 }), themeBtn], { gap: 12 }, { width: "hug" }),
        ],
        { justify: "between", padding: [14, 16, 14, 16] },
        { fill: t("bg"), stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER },
      )
    : row(
        "Topbar",
        [
          row(
            "Left",
            [
              { type: "image", name: "Lockup", src: LOCKUP[mode], alt: "Paprika", width: 110, height: 28, fit: "contain" },
              row("Badge", [T("Downloads", 13, { width: "hug", color: t("muted"), fontWeight: 600, lineHeight: 1.2 })], { padding: [3, 9, 3, 9] }, { width: "hug", radius: 6, stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER }),
            ],
            { gap: 14 },
            { width: "hug" },
          ),
          row(
            "Right",
            [
              T("Home", 15, { width: "hug", color: t("muted"), fontWeight: 500, lineHeight: 1.2 }),
              T("Docs", 15, { width: "hug", color: t("muted"), fontWeight: 500, lineHeight: 1.2 }),
              T("GitHub", 15, { width: "hug", color: t("muted"), fontWeight: 500, lineHeight: 1.2 }),
              T("Português", 15, { width: "hug", color: t("muted"), fontWeight: 500, lineHeight: 1.2 }),
              themeBtn,
            ],
            { gap: 24 },
            { width: "hug" },
          ),
        ],
        { justify: "between", padding: [14, 28, 14, 28] },
        { fill: t("bg"), stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER },
      );

  const hero = frame(
    "Hero",
    [
      row(
        "Meta row",
        [
          row("Trio", [dot(t("yellow"), 8), dot(t("red"), 8), dot(t("green"), 8)], { gap: 4 }, { width: "hug" }),
          row(
            "Version pill",
            [T(`v${VERSION}`, 13, { width: "hug", fontFamily: FONT_MONO, fontWeight: 600, color: t("ink"), lineHeight: 1.2 })],
            { padding: [4, 10, 4, 10] },
            { width: "hug", radius: 999, fill: t("surface"), stroke: { color: t("line.strong"), width: 1 }, ...DECORATIVE_BORDER },
          ),
          T("Desktop · Bundled sidecars · MIT", 14, { width: "hug", color: t("muted"), fontWeight: 500, lineHeight: 1.2 }),
        ],
        { gap: 10, wrap: true },
        { width: "hug" },
      ),
      T("Download Paprika", mobile ? 34 : 48, { fontWeight: 800, lineHeight: 1.1, letterSpacing: mobile ? -0.8 : -1.2 }),
      T("Native desktop app with bundled paprika-render and paprika-sync, encrypted local vault, Stable/Beta channels, and automatic update rollback. Pick your OS for a direct download.", mobile ? 16 : 19, { color: t("muted"), lineHeight: 1.55 }),
    ],
    { gap: 14, align: "start" },
    mobile ? {} : { width: 760 },
  );

  const dlButton = (label, meta, primary) =>
    row(
      `Button ${label}`,
      [
        frame(
          "Label",
          [
            T(label, 15, { fontWeight: 600, color: primary ? t("on.red") : t("ink"), lineHeight: 1.3 }),
            T(meta, 12.5, { fontFamily: FONT_MONO, color: primary ? t("on.red") : t("muted"), lineHeight: 1.3 }),
          ],
          { gap: 2 },
        ),
        icon("download", 18, primary ? t("on.red") : t("muted")),
      ],
      { justify: "between", gap: 12, padding: [12, 16, 12, 16] },
      {
        radius: 10,
        ...(primary ? { fill: t("red.strong") } : { fill: t("bg.2"), stroke: { color: t("line.strong"), width: 1 }, ...DECORATIVE_BORDER }),
      },
    );

  const osCard = ({ accent, osIcon, name, subtitle, recommended, buttons, note }) =>
    frame(
      `OS Card ${name}`,
      [
        row(
          "Card accent row",
          [
            box("Accent", 28, 6, { fill: t(accent), radius: 3 }),
            ...(recommended
              ? [row("Recommended", [T("Your OS", 12, { width: "hug", color: t("link"), fontWeight: 600, lineHeight: 1.2 })], { padding: [3, 9, 3, 9] }, { width: "hug", radius: 999, fill: t("select.soft") })]
              : []),
          ],
          { justify: "between" },
          { height: 24 },
        ),
        row(
          "Card header",
          [
            row(
              "OS identity",
              [
                row("Icon box", [icon(osIcon, 20, t("ink"))], { padding: 9, justify: "center" }, { width: "hug", radius: 10, fill: t("bg.2"), stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER }),
                T(name, 22, { width: "hug", fontWeight: 700, lineHeight: 1.2 }),
              ],
              { gap: 12 },
              { width: "hug" },
            ),
            row("Version", [T(`v${VERSION}`, 12.5, { width: "hug", fontFamily: FONT_MONO, fontWeight: 600, color: t("muted"), lineHeight: 1.2 })], { padding: [4, 9, 4, 9] }, { width: "hug", radius: 6, fill: t("bg.2"), stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER }),
          ],
          { justify: "between", gap: 12 },
        ),
        T(subtitle, 14.5, { color: t("muted"), lineHeight: 1.5 }),
        frame("Buttons", buttons.map(([label, meta, primary]) => dlButton(label, meta, primary)), { gap: 10 }),
        box("Divider", "fill", 1, { fill: t("line") }),
        T(note, 13, { color: t("muted"), lineHeight: 1.5 }),
      ],
      { gap: 16, padding: mobile ? 20 : 24 },
      {
        fill: t("surface"),
        radius: 16,
        stroke: { color: recommended ? (mode === "light" ? t("link") : t("select")) : t("line"), width: recommended ? 1.5 : 1 },
        ...(!recommended ? DECORATIVE_BORDER : {}),
        height: mobile ? "hug" : "fill",
      },
    );

  const cards = frame(
    "OS Cards",
    [
      osCard({
        accent: "yellow",
        osIcon: "linux",
        name: "Linux",
        subtitle: "Ubuntu 22.04+, Debian, Fedora and other x64 distros.",
        recommended: true,
        buttons: [
          ["Download .deb", "amd64 · Debian / Ubuntu", true],
          ["Download AppImage", "amd64 · Universal Linux", false],
        ],
        note: "Bundled server, paprika-render & paprika-sync with local login. Data in ~/.local/share/org.paprikaspice.desktop/ (or File → Open Data Folder).",
      }),
      osCard({
        accent: "red",
        osIcon: "macos",
        name: "macOS",
        subtitle: "Apple Silicon (M1+) and Intel Macs as disk images.",
        recommended: false,
        buttons: [
          ["Apple Silicon (.dmg)", "aarch64 · M1 and newer", true],
          ["Intel (.dmg)", "x64 · Intel Mac", false],
        ],
        note: "Unsigned build — first open: right-click → Open or Privacy & Security → Open Anyway. Use Paprika → Open Data Folder to locate local data.",
      }),
      osCard({
        accent: "green",
        osIcon: "windows",
        name: "Windows",
        subtitle: "Windows 10 and 11 (64-bit NSIS installer).",
        recommended: false,
        buttons: [["Download Installer (.exe)", "x64 · Windows installer", true]],
        note: "Unsigned build — if SmartScreen warns on first run, click More info → Run anyway. Use Paprika → Open Data Folder to locate local data.",
      }),
    ],
    mobile ? { mode: "column", gap: 16 } : { mode: "grid", columns: ["1fr", "1fr", "1fr"], gap: 20, align: "stretch" },
  );

  const pill = (txt) =>
    row("Link pill", [T(txt, 13, { width: "hug", fontFamily: FONT_MONO, color: t("link"), fontWeight: 500, lineHeight: 1.2 })], { padding: [6, 12, 6, 12] }, { width: "hug", radius: 8, fill: t("bg.2"), stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER });

  const verify = frame(
    "Verification",
    [
      (mobile ? frame : row)(
        "Verify header",
        [
          row("Verify title", [icon("shield", 18, t("green")), T(`Verify v${VERSION} checksums`, 17, { width: mobile ? "fill" : "hug", fontWeight: 700, lineHeight: 1.3 })], { gap: 10 }, { width: mobile ? "fill" : "hug" }),
          T("Release notes →", 14, { width: "hug", color: t("link"), fontWeight: 600, lineHeight: 1.2 }),
        ],
        { justify: "between", gap: 10, align: mobile ? "start" : "center" },
      ),
      T("Every release ships with signed SHA-256 checksums, a signed SPDX SBOM, and SLSA build provenance.", 14.5, { color: t("muted"), lineHeight: 1.5 }),
      frame("Verify command", [T(`sha256sum --ignore-missing -c SHA256SUMS`, 12.5, { fontFamily: FONT_MONO, color: t("code.ink"), lineHeight: 1.6 })], { padding: [10, 14, 10, 14] }, { fill: t("code"), radius: 10 }),
      row("Artifacts", [pill("SHA256SUMS"), pill("SHA256SUMS.sigstore.json"), pill("sbom-desktop.spdx.json"), pill("sbom-desktop.spdx.json.sigstore.json"), pill("SLSA provenance"), pill("Code signing policy")], { gap: 10, wrap: true }),
    ],
    { gap: 14, padding: mobile ? 18 : 24 },
    { fill: t("surface"), radius: 14, stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER },
  );

  const nextStep = frame(
    "Next step",
    [
      T("After installing: connect your AI agent", 18, { fontWeight: 700, lineHeight: 1.3 }),
      T("Open Paprika, unlock your local vault, and click Connect agent in the sidebar (or Connect Agent (MCP)… in the native menu) to copy a ready-made config for Claude Code, Cursor, Codex, or VS Code.", 14.5, { color: t("muted"), lineHeight: 1.55 }),
      T("Connect your agent guide →", 14.5, { color: t("link"), fontWeight: 600, lineHeight: 1.2 }),
    ],
    { gap: 10, padding: mobile ? 18 : 24 },
    { fill: t("surface"), radius: 14, stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER },
  );

  const dockerCmd = `docker run -d --name paprika \\\n  -p 127.0.0.1:4777:4777 \\\n  -v paprika-data:/data \\\n  ghcr.io/paprikaoss/paprika:${VERSION}`;
  const otherWays = frame(
    "Other ways",
    [
      frame(
        "Docker card",
        [
          T("Run with Docker", 19, { fontWeight: 700, lineHeight: 1.3 }),
          T("Multi-arch (linux/amd64 and linux/arm64) with paprika-render and paprika-sync built in. Also on Docker Hub (paprikaoss/paprika) with no pull rate limits. Add -e PAPRIKA_LOGIN=1 for encryption at rest.", 14.5, { color: t("muted") }),
          frame("Command", [T(dockerCmd, 12.5, { fontFamily: FONT_MONO, color: t("code.ink"), lineHeight: 1.6 })], { padding: [12, 14, 12, 14] }, { fill: t("code"), radius: 10 }),
          T("Docker installation guide →", 14.5, { color: t("link"), fontWeight: 600, lineHeight: 1.2 }),
        ],
        { gap: 12, padding: mobile ? 18 : 24 },
        { fill: t("surface"), radius: 14, stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER, height: mobile ? "hug" : "fill" },
      ),
      frame(
        "Source card",
        [
          T("Build from source", 19, { fontWeight: 700, lineHeight: 1.3 }),
          T("Prefer compiling locally or contributing? Build the Go server, web canvas, and Rust renderer from Git.", 14.5, { color: t("muted") }),
          row("Source links", [T("Development guide →", 14.5, { width: "hug", color: t("link"), fontWeight: 600, lineHeight: 1.2 }), T("All GitHub releases →", 14.5, { width: "hug", color: t("link"), fontWeight: 600, lineHeight: 1.2 })], { gap: 20, wrap: true }),
        ],
        { gap: 12, padding: mobile ? 18 : 24 },
        { fill: t("surface"), radius: 14, stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER, height: mobile ? "hug" : "fill" },
      ),
    ],
    mobile ? { mode: "column", gap: 16 } : { mode: "grid", columns: ["1fr", "1fr"], gap: 20, align: "stretch" },
  );

  const main = frame("Content", [hero, cards, nextStep, verify, otherWays], { gap: mobile ? 28 : 36, padding: mobile ? [28, px, 48, px] : [48, px, 72, px] });

  const footer = (mobile ? frame : row)(
    "Footer",
    [
      T(`MIT License · Paprika v${VERSION}`, 14, { width: mobile ? "fill" : "hug", color: t("muted"), lineHeight: 1.3 }),
      row("Footer links", [T("Home", 14, { width: "hug", color: t("muted") }), T("Docs", 14, { width: "hug", color: t("muted") }), T("GitHub", 14, { width: "hug", color: t("muted") }), T("Português", 14, { width: "hug", color: t("muted") })], { gap: 20 }, { width: "hug" }),
    ],
    { padding: [24, px, 32, px], justify: "between", gap: 16, align: mobile ? "start" : "center" },
    { stroke: { color: t("line"), width: 1 }, ...DECORATIVE_BORDER },
  );

  const id = `downloads-${mode}${mobile ? "-mobile" : ""}`;
  return {
    type: "frame",
    id,
    name: `Downloads ${mode}${mobile ? " mobile" : ""}`,
    width: mobile ? 390 : 1280,
    height: "hug",
    fill: t("bg"),
    clip: true,
    layout: { mode: "column", gap: 0, padding: 0, align: "stretch" },
    children: [top, main, footer],
  };
}

await call("set_tokens", { tokens: TOKENS });
const roots = [
  ["dark", false, 0, 0],
  ["light", false, 1400, 0],
  ["dark", true, 2800, 0],
  ["light", true, 3300, 0],
];
for (const [mode, mobile, x, y] of roots) {
  const node = { ...build(mode, mobile), x, y };
  await call("delete_nodes", { ids: [node.id] }).catch(() => {});
  await call("create_nodes", { nodes: [node], parentId: PAGE, historyLabel: node.name });
}

console.log(text(await call("lint_design", { rootIds: roots.map(([m, mo]) => `downloads-${m}${mo ? "-mobile" : ""}`), minSeverity: "warning" })));

if (SHOT_DIR) {
  mkdirSync(SHOT_DIR, { recursive: true });
  for (const [mode, mobile] of roots) {
    const id = `downloads-${mode}${mobile ? "-mobile" : ""}`;
    const shot = await call("render_screenshot", { rootId: id, scale: 1 });
    const img = shot.content.find((p) => p.type === "image");
    if (!img) throw new Error(`no image returned for ${id}`);
    writeFileSync(join(SHOT_DIR, `${id}.png`), Buffer.from(img.data, "base64"));
    console.log(`saved ${id}.png`);
  }
}
