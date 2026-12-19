import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { THEMES, symbolLayers } from "../../../scripts/brand/trio-pixel.mjs";
import { codeBlock, components, dashboard, pinFlow, pixelSprite, promptChip, prototypeFlow, themePair } from "./landing-mock.mjs";

const sharp = createRequire(createRequire(fileURLToPath(new URL("../package.json", import.meta.url))).resolve("astro/package.json"))("sharp");

const URL_ = process.env.PAPRIKA_MCP ?? "http://127.0.0.1:4790/mcp";
const AUTH = process.env.PAPRIKA_AUTH ?? (process.env.PAPRIKA_AGENT_TOKEN ? `Bearer ${process.env.PAPRIKA_AGENT_TOKEN}` : null);
const PAGE = process.env.PAPRIKA_PAGE ?? null;
const WORKSPACE = process.env.PAPRIKA_WORKSPACE ?? null;
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
// Media recorded by record-landing-media.mjs; without it the assets already in the document stay.
const MEDIA = process.env.PAPRIKA_MEDIA_DIR ?? null;
const OG_DIR = process.env.PAPRIKA_OG_DIR ?? fileURLToPath(new URL("../public/og/", import.meta.url));
const MEDIA_ASSETS = ["hero-en", "hero-pt-BR", ...["build", "pin", "check", "undo"].flatMap((k) => [`demo-${k}`, `demo-${k}-still`])];
const LOOP_SECONDS = { build: 8, pin: 8, check: 8, undo: 9 };
const REPO = "https://github.com/paprikaoss/paprika";
let rpcId = 0;

async function call(name, args) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "landing-agent/2" };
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

const brand = (file) => readFileSync(fileURLToPath(new URL(`../../../docs/en-US/brand/${file}`, import.meta.url)));
const dataUri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const layerSvg = (l) =>
  `<path d="${l.d}" fill="${l.fill ?? "none"}"${l.stroke ? ` stroke="${l.stroke}" stroke-width="${l.sw}" stroke-linejoin="round"` : ""}/>`;
const symbolSvg = (c, selection) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">${symbolLayers(c, { selection }).map(layerSvg).join("")}</svg>`;
const MONO = { ...THEMES.dark, vermelho: "#3A4263", amarelo: "#3A4263", verde: "#3A4263", verdeEscuro: "#3A4263", brilho: "#4A5378", selecao: "#4A5378", alca: "#141827" };

const lockupPng = await sharp(brand("lockup.svg"), { density: 288 }).png().toBuffer();
const ASSETS = {
  lockup: dataUri(brand("lockup.svg")),
  lockupOg: `data:image/png;base64,${lockupPng.toString("base64")}`,
  symbol: dataUri(symbolSvg(THEMES.dark, true)),
  symbolMono: dataUri(symbolSvg(MONO, true)),
};

const TOKENS = JSON.parse(readFileSync(fileURLToPath(new URL("./landing-tokens.json", import.meta.url)), "utf8"));

const SETUP_PROMPT = [
  "Please set up Paprika for me, a local design tool for AI agents",
  "(https://github.com/paprikaoss/paprika).",
  "",
  "1. Check that Docker is installed and running (or desktop app)…",
  "2. Start ghcr.io/paprikaoss/paprika:latest on port 4777…",
];
const SETUP_PROMPT_PT = [
  "Configure o Paprika para mim, uma ferramenta de design local para",
  "agentes de IA (https://github.com/paprikaoss/paprika).",
  "",
  "1. Confira se o Docker está instalado (ou app desktop)…",
  "2. Suba ghcr.io/paprikaoss/paprika:latest na porta 4777…",
];

const copy = JSON.parse(readFileSync(fileURLToPath(new URL("./landing-copy.json", import.meta.url)), "utf8"));
copy.en.prompt = SETUP_PROMPT;
copy.pt.prompt = SETUP_PROMPT_PT;

const FONT_MONO = "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace";

const T = (text, size, extra = {}) => ({ type: "text", text, fontSize: size, color: "$ink", width: "fill", height: "hug", lineHeight: 1.5, ...extra });
const frame = (name, children, layout = {}, extra = {}) => ({
  type: "frame",
  name,
  width: "fill",
  height: "hug",
  clip: false,
  layout: { mode: "column", gap: 0, padding: 0, align: "stretch", ...layout },
  children,
  ...extra,
});
const col = frame;
const row = (name, children, layout = {}, extra = {}) => frame(name, children, { mode: "row", align: "center", ...layout }, extra);
const box = (name, w, h, extra = {}) => ({ type: "rect", name, width: w, height: h, ...extra });
const dot = (color, size = 10) => box("Ponto", size, size, { fill: color, radius: size * 0.3 });
const ICONS = {
  book: { viewBox: [0, 0, 24, 24], d: "M12 5v16 M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z" },
  download: { viewBox: [0, 0, 24, 24], d: "M12 3v12 M7 10l5 5 5-5 M5 20h14" },
  github: {
    viewBox: [0, 0, 16, 16],
    fill: true,
    d: "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z",
  },
  globe: { viewBox: [0, 0, 24, 24], d: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20 M2 12h20" },
  play: { viewBox: [0, 0, 24, 24], fill: true, d: "M6 4l14 8-14 8z" },
};
const icon = (key, size, color = "$muted") => {
  const i = ICONS[key];
  return { type: "path", name: `Ícone · ${key}`, width: size, height: size, viewBox: i.viewBox, d: i.d, ...(i.fill ? { fill: color } : { stroke: { color, width: 2 } }) };
};
const navLink = (label, href, size, ic, extra = {}) =>
  ic
    ? row(href, [icon(ic, size), T(label, size, { name: "Rótulo", width: "hug", color: "$muted", fontWeight: 500, lineHeight: 1.2 })], { gap: 8 }, { width: "hug", ...extra })
    : T(label, size, { name: href, width: "hug", color: "$muted", fontWeight: 500, lineHeight: 1.2, ...extra });
const button = (label, href, primary, size, ic = null) =>
  row(
    href,
    [...(ic ? [icon(ic, size, primary ? "$on.red" : "$ink")] : []), T(label, size, { width: "hug", fontWeight: 600, color: primary ? "$on.red" : "$ink", lineHeight: 1.2 })],
    { gap: 10, padding: [14, 22, 14, 22], justify: "center" },
    { width: "hug", radius: 10, ...(primary ? { fill: "$red.strong" } : { stroke: { color: "$line.strong", width: 1 } }) },
  );
const code = (text, size, pad, name = "Código") =>
  col(name, [T(text, size, { fontFamily: FONT_MONO, color: "$code", lineHeight: 1.7 })], { padding: pad }, {
    fill: "$surface.2",
    radius: 12,
    stroke: { color: "$line", width: 1 },
  });

/** A browser window with the real app captured by record-landing-media.mjs (asset hero-<lang>). */
function appWindow(c, k) {
  const width = Math.round(520 * k);
  const bar = row(
    "Barra de título",
    [row("Pontos", [dot("$red", 10 * k), dot("$yellow", 10 * k), dot("$green", 10 * k)], { gap: 6 * k }, { width: "hug" }), T(c.window.file, 12 * k, { color: "$muted", lineHeight: 1.2 })],
    { gap: 14 * k, padding: [10 * k, 14 * k, 10 * k, 14 * k] },
    { fill: "$surface", stroke: { color: "$line", width: 1 } },
  );
  return col("Janela do canvas", [bar, { type: "image", name: "Tela do app", src: `$hero-${c.lang}`, alt: c.window.alt, width: "fill", height: Math.round((width * 1300) / 1718), fit: "cover" }], {}, {
    width,
    scaledMock: k < 1,
    radius: 14 * k,
    clip: true,
    fill: "$surface",
    stroke: { color: "$line.strong", width: 1 },
    shadow: [{ x: 0, y: 30 * k, blur: 80 * k, spread: 0, color: "rgba(0, 0, 0, 0.45)" }, { x: 0, y: 0, blur: 120 * k, spread: 0, color: "rgba(238, 74, 53, 0.12)" }],
  });
}

/** Thumbnails of "What your agent can make": real examples drawn with the shared mock designs. */
function thumb(i, c, mobile) {
  const m = c.mock;
  const tile = (children) =>
    frame("Miniatura", children, { padding: 16, justify: "center" }, {
      height: mobile ? "hug" : 236,
      fill: "$canvas",
      radius: 12,
      stroke: { color: "$line", width: 1 },
      clip: true,
      scaledMock: true,
      lintIgnore: ["contrast", "non-text-contrast"],
    });
  const hug = (node) => (mobile ? { ...node, height: "hug" } : node);
  switch (i) {
    case 0:
      return tile([(mobile ? col : row)("Conteúdo", [hug(dashboard(m)), mobile ? { ...components(m), width: "fill", height: "hug" } : components(m)], { gap: 10, align: "stretch" }, mobile ? {} : { height: "fill" })]);
    case 1:
      return tile([hug(prototypeFlow(m.proto))]);
    case 2:
      return tile([pinFlow(m.diagram, mobile)]);
    case 3:
      return tile([hug(themePair(m.theme))]);
    case 4:
      return tile([hug(pixelSprite(m.pixel))]);
    default:
      return tile([hug(codeBlock(m.code.tabs, m.code.active, "export_code", m.code.lines, mobile ? 9.5 : 10.5))]);
  }
}

function page(c, mobile) {
  const W = mobile ? 390 : 1280;
  const px = mobile ? 20 : 80;
  const s = mobile
    ? { h1: 36, lead: 17, h2: 28, body: 15, small: 13, nav: 15, code: 12, card: 18, tag: 13 }
    : { h1: 60, lead: 20, h2: 40, body: 16, small: 14, nav: 16, code: 14, card: 20, tag: 14 };

  const nav = row(
    "Navegação",
    [
      { type: "image", name: c.home, src: "$lockup", alt: "Paprika", width: mobile ? 104 : 126, height: mobile ? 26 : 32, fit: "contain" },
      row(
        "Links",
        [
          navLink(c.downloadsLabel, c.downloads, mobile ? 14 : s.nav, mobile ? null : "download"),
          navLink(c.nav[0], c.docs, mobile ? 14 : s.nav, mobile ? null : "book"),
          navLink(c.nav[1], `link:${REPO}`, s.nav, "github", mobile ? { visible: false } : {}),
          navLink(mobile ? c.other.short : c.other.label, c.other.href, mobile ? 14 : s.nav, mobile ? null : "globe"),
        ],
        { gap: mobile ? 14 : 28 },
        { width: "hug" },
      ),
    ],
    { padding: [mobile ? 18 : 24, px, mobile ? 18 : 24, px], justify: "between" },
  );

  const tagline = row(
    "Frase de marca",
    [row("Trio", [dot("$yellow", 8), dot("$red", 8), dot("$green", 8)], { gap: 4 }, { width: "hug" }), T(c.tagline, s.tag, { width: "hug", color: "$red.ink", fontWeight: 600, lineHeight: 1.2 })],
    { gap: 10 },
    { width: "hug" },
  );
  const heroText = col(
    "Texto do herói",
    [
      tagline,
      T(c.title, s.h1, { name: "h1", fontWeight: 800, lineHeight: 1.06, letterSpacing: mobile ? -0.8 : -1.6 }),
      T(c.lead, s.lead, { color: "$muted", lineHeight: 1.55 }),
      row("Chamadas", [button(c.cta[0], c.downloads, true, s.body, "download"), button(c.cta[1], "link:#start", false, s.body)], { gap: 14, wrap: true }),
    ],
    { gap: mobile ? 20 : 26, align: "start" },
    mobile ? {} : { width: 560 },
  );
  const hero = mobile
    ? col("Herói", [heroText, row("Arte", [appWindow(c, 0.66)], { justify: "center" })], { gap: 36, padding: [24, px, 40, px], align: "start" })
    : row("Herói", [heroText, row("Arte", [appWindow(c, 1)], { justify: "end" })], { gap: 40, padding: [56, px, 72, px] });

  const trust = (mobile ? col : row)(
    "Confiança",
    c.trust.map((t, i) => row("Item", [dot(["$yellow", "$red", "$green"][i], 8), T(t, s.small, { width: "hug", color: "$muted", fontWeight: 500, lineHeight: 1.2 })], { gap: 10 }, { width: "hug" })),
    { gap: mobile ? 12 : 40, padding: [mobile ? 20 : 22, px, mobile ? 20 : 22, px], align: mobile ? "start" : "center", justify: "center" },
    { stroke: { color: "$line", width: 1 }, fill: "$bg.2" },
  );

  const heading = (title, lead) =>
    col("Cabeçalho", [T(title, s.h2, { name: "h2", fontWeight: 800, lineHeight: 1.15, letterSpacing: mobile ? -0.5 : -1 }), ...(lead ? [T(lead, s.lead - 2, { color: "$muted" })] : [])], { gap: 12 });
  const section = (name, body, extra = {}, pad = mobile ? 48 : 88) => col(name, body, { gap: mobile ? 24 : 40, padding: [pad, px, pad, px] }, extra);

  const grid = (name, children, columns, gap) => frame(name, children, { mode: "grid", columns, gap, align: "stretch" });

  const demoTile = ([key, title, body, alt]) =>
    col(
      "Demo",
      [
        frame("Mídia", [
          { type: "image", name: `poster:demo-${key}-still`, src: `$demo-${key}`, alt, width: "fill", height: mobile ? 200 : 326, fit: "cover", radius: 10 },
          row("Selo", [icon("play", 12, "$ink"), T(c.loop.replace("{s}", String(LOOP_SECONDS[key])), 12, { width: "hug", fontWeight: 600, lineHeight: 1.2 })], { gap: 6, padding: [5, 10, 5, 8] }, {
            width: "hug", x: 12, y: 12, layoutPositioning: "absolute", fill: "$surface.2", stroke: { color: "$line.strong", width: 1 }, radius: 999,
          }),
        ]),
        col("Texto", [T(title, s.card, { name: "h3", fontWeight: 700, lineHeight: 1.25 }), T(body, s.body, { color: "$muted" })], { gap: 6, padding: [0, 4, 4, 4] }),
      ],
      { gap: 14, padding: 14 },
      { fill: "$surface", radius: 16, stroke: { color: "$line", width: 1 }, height: mobile ? "hug" : "fill" },
    );
  const demos = section("Demos", [heading(c.demosTitle, c.demosLead), grid("Grade", c.demos.map(demoTile), mobile ? ["1fr"] : ["1fr", "1fr"], mobile ? 14 : 20)]);

  const makeCard = ([title, body], i) =>
    col("Card", [promptChip(c.you, c.makePrompts[i], mobile ? 12 : 13), thumb(i, c, mobile), col("Texto", [T(title, s.card, { name: "h3", fontWeight: 700, lineHeight: 1.25 }), T(body, s.body, { color: "$muted" })], { gap: 8 })], { gap: 14, padding: mobile ? 16 : 18 }, {
      fill: "$surface",
      radius: 16,
      stroke: { color: "$line", width: 1 },
      height: mobile ? "hug" : "fill",
    });
  const make = section("O que faz", [heading(c.makeTitle, c.makeLead), grid("Grade", c.make.map(makeCard), mobile ? ["1fr"] : ["1fr", "1fr"], mobile ? 14 : 20)]);

  const control = section(
    "Controle",
    [
      heading(c.controlTitle),
      grid(
        "Itens",
        c.control.map(([title, body], i) =>
          col("Item", [box("Marca", 28, 6, { fill: ["$yellow", "$red", "$green", "$select"][i], radius: 3 }), T(title, s.card, { name: "h3", fontWeight: 700, lineHeight: 1.25 }), T(body, s.body, { color: "$muted" })], { gap: 12, align: "start" }),
        ),
        mobile ? ["1fr"] : ["1fr", "1fr"],
        mobile ? 28 : 36,
      ),
    ],
    { fill: "$bg.2" },
  );

  const checkStep = ([label, tool], i) =>
    row(
      "Etapa",
      [
        row("Número", [T(String(i + 1), 13, { width: "hug", fontWeight: 700, color: "$on.red", lineHeight: 1 })], { justify: "center" }, { width: 24, height: 24, radius: 999, fill: "$red.strong" }),
        T(label, s.small, { width: "hug", fontWeight: 600, lineHeight: 1.2 }),
        T(tool, 13, { width: "hug", color: "$muted", fontFamily: FONT_MONO, lineHeight: 1.2, visible: !mobile }),
      ],
      { gap: 10, padding: [8, 16, 8, 8] },
      { width: "hug", fill: "$surface", stroke: { color: "$line", width: 1 }, radius: 999 },
    );
  const checkGroup = ([title, color, rules]) =>
    col(
      "Grupo",
      [
        row("Topo", [dot(color, 10), T(title, s.body, { name: "h3", fontWeight: 700, lineHeight: 1.2 }), T(String(rules.length), s.small, { width: "hug", color: "$muted", fontWeight: 600, fontFamily: FONT_MONO, lineHeight: 1.2 })], { gap: 10 }),
        ...rules.map(([rule, desc]) =>
          row(
            "Check",
            [box("Estado", 12, 12, { fill: "$green", radius: 3 }), col("Texto", [T(rule, 13, { fontFamily: FONT_MONO, color: "$code", fontWeight: 500, lineHeight: 1.2 }), T(desc, 13, { color: "$muted", lineHeight: 1.35 })], { gap: 4 })],
            { gap: 10, padding: [10, 12, 10, 12], align: "start" },
            { fill: "$surface.2", radius: 10 },
          ),
        ),
      ],
      { gap: 12, padding: mobile ? 16 : 20 },
      { fill: "$surface", radius: 16, stroke: { color: "$line", width: 1 }, height: mobile ? "hug" : "fill" },
    );
  const check = section("Confere", [
    col("Texto", [heading(c.checkTitle, c.checkLead)], {}, mobile ? {} : { width: 760 }),
    row("Etapas", c.checkSteps.map(checkStep), { gap: 12, wrap: true }),
    grid("Checks", c.checkGroups.map(checkGroup), mobile ? ["1fr"] : ["1fr", "1fr", "1fr", "1fr"], 16),
  ]);

  const step = ([title, cmd], i) =>
    col(
      "Passo",
      [
        row("Topo", [row("Número", [T(String(i + 1), s.body, { width: "hug", fontWeight: 800, color: "$on.red", lineHeight: 1 })], { justify: "center" }, { width: 32, height: 32, radius: 8, fill: "$red.strong" }), T(title, s.card, { name: "h3", fontWeight: 700, lineHeight: 1.25 })], { gap: 14 }),
        ...(i === 0
          ? [
              row("Ação download", [button(c.downloadCta, c.downloads, true, s.body, "download")], { gap: 12, wrap: true }),
              T(c.startOrDocker, s.small, { color: "$muted" }),
            ]
          : []),
        code(cmd, s.code, mobile ? 14 : 18),
      ],
      { gap: 14, align: "stretch" },
    );
  const prompt = col(
    "Prompt",
    [
      col("Texto", [T(c.promptTitle, s.card, { name: "h3", fontWeight: 700, lineHeight: 1.25 }), T(c.promptLead, s.body, { color: "$muted" })], { gap: 8 }),
      code(c.prompt.join("\n"), s.code, mobile ? 14 : 18, "Prompt de setup"),
      button(c.promptCta, "copy:setup-prompt", false, s.body),
    ],
    { gap: 18, padding: mobile ? 16 : 24, align: "start" },
    { fill: "$surface", radius: 16, stroke: { color: "$line", width: 1 }, ...(mobile ? {} : { width: 500 }) },
  );
  const start = section(
    "anchor:start",
    [heading(c.startTitle, c.startLead), (mobile ? col : row)("Conteúdo", [col("Passos", c.steps.map(step), { gap: 28 }), prompt], { gap: mobile ? 32 : 48, align: "start" })],
    { fill: "$bg.2" },
  );

  const pattern = row(
    "Padrão",
    Array.from({ length: 12 }, (_, i) => ({ type: "image", name: "Símbolo", src: i % 2 ? "$symbol-mono" : "$symbol", alt: "", decorative: true, width: 56, height: 56, ...(mobile && i >= 5 ? { visible: false } : {}) })),
    { gap: mobile ? 16 : 30, justify: "center" },
    { opacity: 0.9 },
  );
  const team = section(
    "Time",
    [pattern, col("Texto", [T(c.teamTitle, s.h2, { name: "h2", fontWeight: 800, lineHeight: 1.15, letterSpacing: mobile ? -0.5 : -1, textAlign: mobile ? "left" : "center" }), T(c.teamLead, s.lead - 2, { color: "$muted", textAlign: mobile ? "left" : "center" }), row("Ações do time", [button(c.teamCta, c.team, false, s.body), button(c.exploreCta, c.explore, false, s.body)], { gap: 14, wrap: true, justify: mobile ? "start" : "center" })], { gap: 18, align: mobile ? "start" : "center" }, mobile ? {} : { width: 760 })],
    {},
  );
  team.layout.align = mobile ? "stretch" : "center";

  const footer = (mobile ? col : row)(
    "Rodapé",
    [
      col("Assinatura", [{ type: "image", name: c.home, src: "$lockup", alt: "Paprika", width: 104, height: 26, fit: "contain" }, T(c.footer, s.small, { color: "$muted", width: mobile ? "fill" : "hug" })], { gap: 12, align: "start" }, { width: mobile ? "fill" : "hug" }),
      row("Links do rodapé", [navLink(c.downloadsLabel, c.downloads, s.small), navLink("GitHub", `link:${REPO}`, s.small), navLink(c.nav[0], c.docs, s.small), navLink(c.other.label, c.other.href, s.small)], { gap: 20 }, { width: "hug" }),
    ],
    { padding: [36, px, 44, px], justify: "between", gap: 20, align: mobile ? "start" : "end" },
    { stroke: { color: "$line", width: 1 } },
  );

  return {
    type: "frame",
    id: `lp-${mobile ? "mobile" : "desktop"}-${c.lang}`,
    name: `Landing ${mobile ? "mobile" : "desktop"} (${c.lang})`,
    notes: "Published by apps/site/src/lib/landing.ts together with the other width of the same language (one page, the differences in a media query). Nodes named link:<href> become links, anchor:<id> sets an id, copy:<id> copies the text of the code block before it, poster:<asset> shows that asset instead of the image to people who reduce motion. Images with a $<asset> src are served from media/.",
    width: W,
    height: "hug",
    fill: "$bg",
    clip: true,
    layout: { mode: "column", gap: 0, padding: 0, align: "stretch" },
    children: [nav, hero, trust, demos, make, control, check, start, team, footer],
  };
}

/** Share image (Open Graph and Twitter card), 1200×630: the hero in one board, exported as og/<lang>.png. */
function shareImage(c) {
  return {
    type: "frame",
    id: `og-${c.lang}`,
    name: `Imagem de compartilhamento (${c.lang})`,
    notes: "Exported by draw-landing.mjs to apps/site/public/og/<lang>.png (1200×630) for og:image.",
    width: 1200,
    height: 630,
    fill: "$bg",
    clip: true,
    layout: { mode: "row", gap: 48, padding: [0, 64, 0, 64], align: "center" },
    children: [
      col(
        "Texto",
        [
          { type: "image", name: "Logo", src: "$lockup-og", alt: "Paprika", width: 150, height: 38, fit: "contain" },
          T(c.title, 48, { fontWeight: 800, lineHeight: 1.08, letterSpacing: -1.2 }),
          row("Frase de marca", [row("Trio", [dot("$yellow", 9), dot("$red", 9), dot("$green", 9)], { gap: 5 }, { width: "hug" }), T(c.tagline, 20, { width: "hug", color: "$red.ink", fontWeight: 600, lineHeight: 1.2 })], { gap: 12 }, { width: "hug" }),
          T(c.trust.join("  ·  "), 16, { color: "$muted", fontWeight: 500, lineHeight: 1.35 }),
        ],
        { gap: 22, align: "start" },
        { width: 510 },
      ),
      appWindow(c, 0.98),
    ],
  };
}

if (!PAGE) await call("apply_ops", { ops: [{ op: "rename_document", name: "Paprika landing page" }], historyLabel: "Nome do documento" }).catch(() => {});
await call("set_tokens", { tokens: TOKENS });
await call("set_assets", { assets: { lockup: ASSETS.lockup, "lockup-og": ASSETS.lockupOg, symbol: ASSETS.symbol, "symbol-mono": ASSETS.symbolMono }, historyLabel: "Marca" });
if (MEDIA) {
  const assets = {};
  for (const name of MEDIA_ASSETS) {
    const file = join(MEDIA, `${name}.webp`);
    if (!existsSync(file)) throw new Error(`${file} is missing: run record-landing-media.mjs`);
    assets[name] = `data:image/webp;base64,${readFileSync(file).toString("base64")}`;
  }
  await call("set_assets", { assets, historyLabel: "Mídia da landing" });
}

const roots = [
  [copy.en, false, 0, 0],
  [copy.en, true, 1400, 0],
  [copy.pt, false, 0, 14000],
  [copy.pt, true, 1400, 14000],
];
for (const [c, mobile, x, y] of roots) {
  const node = { ...page(c, mobile), x, y };
  if (ONLY && !ONLY.includes(node.id)) continue;
  await call("delete_nodes", { ids: [node.id] }).catch(() => {});
  await call("create_nodes", { nodes: [node], parentId: PAGE, historyLabel: `Landing ${c.lang} ${mobile ? "mobile" : "desktop"}` });
}

mkdirSync(OG_DIR, { recursive: true });
for (const [c, y] of [[copy.en, 0], [copy.pt, 760]]) {
  const node = { ...shareImage(c), x: 2000, y };
  if (ONLY && !ONLY.includes(node.id)) continue;
  await call("delete_nodes", { ids: [node.id] }).catch(() => {});
  await call("create_nodes", { nodes: [node], parentId: PAGE, historyLabel: `Imagem de compartilhamento ${c.lang}` });
  const shot = await call("render_screenshot", { rootId: node.id, scale: 1 });
  const img = shot.content.find((p) => p.type === "image");
  writeFileSync(join(OG_DIR, `${c.lang}.png`), Buffer.from(img.data, "base64"));
  console.log(`og/${c.lang}.png`);
}

console.log(text(await call("lint_design", { ...(PAGE ? { rootId: PAGE } : {}), issues: false })));
