// Records the landing page media from the real app: the hero capture (one per language) and the four demo loops
// (animated WebP plus a still for prefers-reduced-motion). It starts a throwaway Paprika server on a temporary
// database, draws the mock designs over MCP as an agent would, drives the canvas in Playwright and writes the files
// to $PAPRIKA_MEDIA_DIR (default: a fresh directory under the OS temp dir). draw-landing.mjs then reads them.
//
//   pnpm build                     # Go binary and the web app
//   node apps/site/scripts/record-landing-media.mjs [scene ...]   # scenes: hero, build, pin, check, undo
//
// Playwright comes from packages/e2e and sharp (the WebP encoder) from Astro's dependencies.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { components, dashboard, pinFlow, themeCard } from "./landing-mock.mjs";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const { chromium } = createRequire(join(ROOT, "packages/e2e/package.json"))("playwright");
const sharp = createRequire(createRequire(join(ROOT, "apps/site/package.json")).resolve("astro/package.json"))("sharp");
const copy = JSON.parse(readFileSync(new URL("./landing-copy.json", import.meta.url), "utf8"));

const OUT = process.env.PAPRIKA_MEDIA_DIR ?? mkdtempSync(join(tmpdir(), "paprika-landing-media-"));
mkdirSync(OUT, { recursive: true });
const SCENES = process.argv.slice(2).length ? process.argv.slice(2) : ["hero", "build", "pin", "check", "undo"];
const PORT = Number(process.env.PAPRIKA_RECORD_PORT ?? 4793);
const BASE = `http://127.0.0.1:${PORT}`;
const AGENT = "claude-code/2.1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- server and MCP --------------------------------------------------------------------------------------------

const db = join(mkdtempSync(join(tmpdir(), "paprika-landing-db-")), "media.db");
const server = spawn(join(ROOT, "server/bin/paprika"), ["serve", "--db", db, "--port", String(PORT), "--web", join(ROOT, "apps/web/dist/client")], { stdio: "ignore" });
process.on("exit", () => server.kill());
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${BASE}/api/health`)).ok) break;
  } catch {}
  if (i > 100) throw new Error("the Paprika server did not start");
  await sleep(100);
}

let rpc = 0;
let workspace = null;
async function call(name, args = {}) {
  const res = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": AGENT },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpc, method: "tools/call", params: { name, arguments: workspace && !("workspaceId" in args) ? { ...args, workspaceId: workspace } : args } }),
  });
  const json = await res.json();
  const r = json.result;
  if (!r || r.isError) throw new Error(`${name}: ${JSON.stringify(json.error ?? r?.content)}`);
  return r.structuredContent ?? r.content.map((c) => c.text ?? "").join("\n");
}
const api = (path, body) =>
  fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) }).then((r) => r.json());

const TOKENS = JSON.parse(readFileSync(new URL("./landing-tokens.json", import.meta.url), "utf8"));

async function newWorkspace(name) {
  workspace = null;
  const r = await call("create_workspace", { name });
  workspace = r.workspace?.id ?? r.id;
  await call("open_workspace", { id: workspace, workspaceId: undefined });
  await call("set_tokens", { tokens: TOKENS });
  return workspace;
}

const frameNode = (name, children, extra = {}) => ({ type: "frame", name, clip: false, fill: "$bg", width: 640, height: 300, layout: { mode: "row", gap: 16, align: "stretch", padding: 20 }, children, ...extra });

// ---- capture ---------------------------------------------------------------------------------------------------

const HERO_VIEWPORT = { width: 1180, height: 760 };

async function openCanvas(browser, locale, viewport = HERO_VIEWPORT, scale = 2) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: scale, colorScheme: "dark", locale });
  await page.goto(`${BASE}/w/${workspace}`, { waitUntil: "networkidle" });
  await sleep(1200);
  for (const name of ["Dismiss notice", "Dispensar aviso"]) {
    const b = page.getByRole("button", { name });
    for (let i = await b.count(); i > 0; i--) await b.first().click().catch(() => {});
  }
  return page;
}

async function zoom(page, at, steps) {
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down("Control");
  for (let i = 0; i < Math.abs(steps); i++) {
    await page.mouse.wheel(0, steps > 0 ? -100 : 100);
    await sleep(60);
  }
  await page.keyboard.up("Control");
  await sleep(300);
}

/** Films `clip` while `action` runs, then `tail` ms more; identical consecutive frames are merged. */
async function film(pages, action, { tail = 1500, every = 90 } = {}) {
  const shots = [];
  const stop = new AbortController();
  const grab = async () => {
    const bufs = [];
    for (const { page, clip } of pages) bufs.push(await page.screenshot({ clip }));
    shots.push({ at: Date.now(), bufs });
  };
  const loop = (async () => {
    while (!stop.signal.aborted) {
      const t = Date.now();
      await grab();
      await sleep(Math.max(0, every - (Date.now() - t)));
    }
  })();
  await action();
  await sleep(tail);
  stop.abort();
  await loop;
  await grab();
  return shots;
}

async function encode(name, shots, { width = 1040 } = {}) {
  const frames = [];
  for (const s of shots) {
    let img;
    if (s.bufs.length === 1) img = await sharp(s.bufs[0]).resize({ width }).png().toBuffer();
    else {
      const parts = await Promise.all(s.bufs.map((b) => sharp(b).resize({ width: Math.round(width / s.bufs.length) - 4 }).png().toBuffer()));
      const metas = await Promise.all(parts.map((p) => sharp(p).metadata()));
      const h = Math.max(...metas.map((m) => m.height));
      img = await sharp({ create: { width, height: h, channels: 3, background: "#141827" } })
        .composite(parts.map((p, i) => ({ input: p, left: i * Math.round(width / s.bufs.length) + (i ? 4 : 0), top: 0 })))
        .png()
        .toBuffer();
    }
    frames.push({ img, at: s.at });
  }
  const merged = [];
  for (let i = 0; i < frames.length; i++) {
    const delay = i + 1 < frames.length ? frames[i + 1].at - frames[i].at : 2500;
    const last = merged.at(-1);
    if (last && Buffer.compare(last.raw, await sharp(frames[i].img).raw().toBuffer()) === 0) last.delay += delay;
    else merged.push({ img: frames[i].img, raw: await sharp(frames[i].img).raw().toBuffer(), delay });
  }
  merged.at(-1).delay = Math.max(merged.at(-1).delay, 2500);
  const anim = await sharp(merged.map((f) => f.img), { join: { animated: true } }).webp({ loop: 0, delay: merged.map((f) => Math.min(f.delay, 4000)), quality: 62, effort: 6, minSize: true }).toBuffer();
  const still = await sharp(merged.at(-1).img).webp({ quality: 80 }).toBuffer();
  writeFileSync(join(OUT, `${name}.webp`), anim);
  writeFileSync(join(OUT, `${name}-still.webp`), still);
  const seconds = merged.reduce((a, f) => a + Math.min(f.delay, 4000), 0) / 1000;
  console.log(`${name}: ${merged.length} frames, ${seconds.toFixed(1)} s, ${(anim.length / 1024).toFixed(0)} KiB (still ${(still.length / 1024).toFixed(0)} KiB)`);
}

// ---- scenes ----------------------------------------------------------------------------------------------------

const LOCALES = { en: { copy: copy.en, locale: "en-US" }, "pt-BR": { copy: copy.pt, locale: "pt-BR" } };

async function seedBoard(m) {
  const dash = frameNode(m.boards.orders, [dashboard(m), components(m)]);
  const r1 = await call("create_nodes", { nodes: [dash], place: "none" });
  const r2 = await call("create_nodes", { nodes: [frameNode(m.boards.dark, [themeCard(m.theme, "dark")], { width: 240, height: "hug", x: 700, y: 0, layout: { mode: "row", align: "stretch", padding: 16 } })], place: "none" });
  const r3 = await call("create_nodes", { nodes: [frameNode(m.boards.light, [themeCard(m.theme, "light")], { width: 240, height: "hug", x: 700, y: 260, fill: "$paper", layout: { mode: "row", align: "stretch", padding: 16 } })], place: "none" });
  const r4 = await call("create_nodes", { nodes: [frameNode(m.boards.flow, [pinFlow(m.diagram)], { width: 520, height: 230, x: 0, y: 360, layout: { mode: "none" } })], place: "none" });
  const ids = [r1, r2, r3, r4].map((r) => r.roots[0].id);
  const d = await call("duplicate_nodes", { ids, scale: 2, place: "none", offset: 0 });
  await call("delete_nodes", { ids });
  const [a, b, c, e] = d.copies;
  await call("update_nodes", { updates: [{ id: a, props: { x: 0, y: 0, height: 470 } }, { id: b, props: { x: 1360, y: 0 } }, { id: c, props: { x: 1920, y: 0 } }, { id: e, props: { x: 0, y: 700 } }] });
  return { orders: a };
}

async function hero(browser) {
  for (const [lang, { copy: c, locale }] of Object.entries(LOCALES)) {
    const m = c.mock;
    await newWorkspace(m.workspace);
    const { orders } = await seedBoard(m);
    await api("/api/pins", { workspaceId: workspace, region: { x: 1120, y: 20, width: 140, height: 60 }, text: m.pin });
    const page = await openCanvas(browser, locale);
    await page.getByRole("treeitem", { name: new RegExp(m.boards.orders) }).first().click();
    await sleep(300);
    await zoom(page, { x: 520, y: 330 }, 6);
    await page.mouse.wheel(-170, 60);
    await sleep(300);
    const [checkout] = (await call("find_nodes", { text: m.checkout, within: orders })).nodes;
    for (const text of [`${m.checkout}…`, m.checkout]) {
      await call("update_nodes", { updates: [{ id: checkout.id, props: { text } }] });
      await sleep(600);
    }
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: 859, height: 650 } });
    writeFileSync(join(OUT, `hero-${lang}.webp`), await sharp(png).webp({ quality: 86 }).toBuffer());
    console.log(`hero-${lang}.webp`);
    await page.close();
  }
}

const CLIP = { x: 20, y: 62, width: 860, height: 538 };
const DEMO_SCALE = 1040 / 860;
/** Canvas and the properties panel side by side (a 1100 px wide page, at scale 1). */
const WIDE = { x: 0, y: 56, width: 1100, height: 564 };

/** A canvas for a demo: panels hidden (unless kept), fitted to the content. */
async function demoPage(browser, { width = 900, keep = [] } = {}) {
  const page = await openCanvas(browser, "en-US", { width, height: 620 }, width > 900 ? 1040 / 1100 * 1.4 : DEMO_SCALE);
  for (const name of ["Hide layers panel", "Hide properties panel"]) {
    if (keep.includes(name)) continue;
    const b = page.getByRole("button", { name });
    if (await b.count()) await b.first().click();
  }
  await sleep(300);
  await page.mouse.move(width - 5, 615);
  await page.keyboard.press("Shift+1");
  await sleep(600);
  return page;
}

async function build(browser) {
  const m = copy.en.mock;
  await newWorkspace("Demo · build");
  const r = await call("create_nodes", { nodes: [{ ...frameNode(m.boards.orders, []), x: 0, y: 0 }], place: "none" });
  const root = r.roots[0].id;
  const page = await demoPage(browser);
  const shots = await film([{ page, clip: CLIP }], async () => {
    await sleep(500);
    const d = { ...dashboard(m), width: 472 };
    await call("update_nodes", { updates: [{ id: root, props: { width: 680 } }] });
    const [header, stats, chart] = d.children;
    const dr = await call("create_nodes", { parentId: root, nodes: [{ ...d, children: [header] }] });
    const dash = dr.roots[0].id;
    await sleep(500);
    const sr = await call("create_nodes", { parentId: dash, nodes: [{ ...stats, children: [] }] });
    for (const s of stats.children) {
      await sleep(350);
      await call("create_nodes", { parentId: sr.roots[0].id, nodes: [s] });
    }
    await sleep(400);
    const cr = await call("create_nodes", { parentId: dash, nodes: [{ ...chart, children: [] }] });
    for (let i = 0; i < chart.children.length; i += 3) {
      await sleep(180);
      await call("create_nodes", { parentId: cr.roots[0].id, nodes: chart.children.slice(i, i + 3) });
    }
    await sleep(500);
    await call("create_nodes", { parentId: root, nodes: [components(m)] });
  });
  await encode("demo-build", shots);
  await page.close();
}

async function pin(browser) {
  const m = copy.en.mock;
  await newWorkspace("Demo · pin");
  const r = await call("create_nodes", { nodes: [{ ...frameNode(m.boards.orders, [dashboard(m), components(m)]), x: 0, y: 0 }], place: "none" });
  const root = r.roots[0].id;
  const [btn] = (await call("find_nodes", { text: m.newOrder, within: root })).nodes;
  const page = await demoPage(browser);
  await page.mouse.move(450, 400);
  await page.mouse.wheel(-170, -80);
  await sleep(300);
  await zoom(page, { x: 545, y: 240 }, 2);
  await page.keyboard.press("Shift+I");
  await sleep(500);
  const shots = await film([{ page, clip: CLIP }], async () => {
    await sleep(600);
    const bounds = (await call("get_bounds", { ids: [btn.id] })).boxes;
    const box = Object.values(bounds)[0];
    const p = (await api("/api/pins", { workspaceId: workspace, nodeId: btn.id, region: { x: box.x, y: box.y, width: box.width, height: box.height }, text: m.pinDemo.ask })).pin;
    await sleep(1600);
    await call("claim_pin", { id: p.id, workspaceId: undefined });
    await sleep(900);
    const [label] = (await call("find_nodes", { text: m.newOrder, within: root })).nodes.filter((n) => n.type === "text");
    await call("update_nodes", { updates: [{ id: label.id, props: { text: m.pinDemo.result } }] });
    await sleep(700);
    await call("resolve_pin", { id: p.id, reply: m.pinDemo.reply, workspaceId: undefined });
  }, { tail: 2200 });
  await encode("demo-pin", shots);
  await page.close();
}

async function check(browser) {
  const m = copy.en.mock;
  await newWorkspace("Demo · check");
  const t = (text, size, color, weight = 400) => ({ type: "text", text, fontSize: size, fontWeight: weight, color, width: "fill", height: "hug", lineHeight: 1.3 });
  const card = {
    type: "frame", name: m.boards.light, x: 0, y: 0, width: 320, height: "hug", fill: "$paper", radius: 16,
    layout: { mode: "column", gap: 14, padding: 24, align: "stretch" },
    children: [
      t("Bean & Co.", 14, "$paper.muted", 600),
      t(m.theme.title, 24, "$paper.ink", 800),
      t(m.checkDemo.body, 15, "$paper.muted"),
      { type: "frame", name: "Button", width: "fill", height: "hug", fill: "$red.strong", radius: 10, layout: { mode: "row", justify: "center", align: "center", padding: [12, 0, 12, 0] }, children: [{ ...t(m.theme.signUp, 16, "$red.ink", 700), width: "hug" }] },
    ],
  };
  const r = await call("create_nodes", { nodes: [card], place: "none" });
  const root = r.roots[0].id;
  const [label] = (await call("find_nodes", { text: m.theme.signUp, within: root })).nodes;
  const page = await demoPage(browser, { width: 1100, keep: ["Hide properties panel"] });
  const review = page.getByText(/^Review/);
  if (await review.count()) await review.first().scrollIntoViewIfNeeded();
  await sleep(400);
  const shots = await film([{ page, clip: WIDE }], async () => {
    await sleep(1600);
    await call("lint_design", { rootId: root, issues: false });
    await sleep(800);
    await call("update_nodes", { updates: [{ id: label.id, props: { color: "$on.red" } }] });
    await sleep(600);
    await call("lint_design", { rootId: root, issues: false });
  }, { tail: 2200 });
  await encode("demo-check", shots);
  await page.close();
}

async function undo(browser) {
  const m = copy.en.mock;
  await newWorkspace("Demo · undo");
  const r = await call("create_nodes", { nodes: [{ ...frameNode(m.boards.orders, [{ ...dashboard(m), width: 472 }, components(m)], { width: 680 }), x: 0, y: 0 }], place: "none" });
  const root = r.roots[0].id;
  const page = await demoPage(browser, { width: 1100, keep: ["Hide properties panel"] });
  await page.keyboard.press("Control+h");
  await sleep(500);
  const clip = WIDE;
  const [title] = (await call("find_nodes", { text: m.ordersTitle, within: root })).nodes;
  const bars = (await call("find_nodes", { name: "Bar", within: root, type: "rect" })).nodes.filter((n) => n.height > 10);
  const shots = await film([{ page, clip }], async () => {
    await sleep(700);
    await call("update_nodes", { historyLabel: "Rename the dashboard", updates: [{ id: title.id, props: { text: m.undoDemo.title } }] });
    await sleep(900);
    await call("update_nodes", { historyLabel: "Paint every bar red", updates: bars.map((b) => ({ id: b.id, props: { fill: "$red" } })) });
    await sleep(1400);
    await page.getByRole("button", { name: /Actions for step Paint every bar red/ }).first().click();
    await sleep(700);
    await page.getByRole("menuitem", { name: "Undo this step" }).click();
    await sleep(1100);
    await page.getByRole("button", { name: "Undo step" }).click();
    await sleep(400);
  }, { tail: 2400 });
  await encode("demo-undo", shots);
  await page.close();
}

const browser = await chromium.launch();
try {
  for (const s of SCENES) await { hero, build, pin, check, undo }[s](browser);
} finally {
  await browser.close();
  server.kill();
}
console.log(`media in ${OUT}`);
