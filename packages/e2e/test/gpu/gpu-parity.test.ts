/**
 * DOM × WASM parity on a real GPU (PAP-A-096). Not part of `test:e2e`: headless Chromium has no hardware WebGPU adapter
 * (it gets none, or SwiftShader, which the renderer rejects), so this suite opens a headed Chrome and asks for
 * `?renderer=gpu`. It fails when the layer is not on WebGPU, so a run that silently fell back to vello_cpu cannot pass.
 *
 * Run it on a machine with a GPU and a display: `pnpm test:gpu` (see docs/en-US/visual-verification.md). Knobs:
 *   PAPRIKA_CHROMIUM     browser binary (default: /usr/bin/google-chrome, then Playwright's Chromium)
 *   PAPRIKA_GPU_REPORT   folder for dom/gpu/diff PNGs and report.json (default: a fresh paprika-gpu-parity-* in the OS temp dir)
 *   PAPRIKA_GPU_EXTRA    folder with more .paprika.json documents to compare (e.g. exported workspaces); not committed
 *   PAPRIKA_GPU_DPR      device scale factor (default 1)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { wasmFallbackRule, type Document } from "@paprika/core";
import { authenticateContext, serverAuth, startServer, type ExternalServer } from "../harness.js";
import { pinLocale } from "../e2e/locale.js";
import { repoRoot, webDist } from "../e2e/seededCanvas.js";
import { HIDE_FLOATING, hasWasmAsset } from "../e2e/support-e2.js";
import { scenes } from "./scenes.js";

const enabled = process.env.PAPRIKA_GPU === "1";
/** Why the run cannot start: `pnpm test:gpu` is a release gate, so a missing build fails it instead of skipping every scene. */
const missingBuild = !existsSync(webDist)
  ? `no web build in ${webDist}: run \`pnpm --filter ./apps/web build:wasm\`, then \`pnpm build\``
  : !hasWasmAsset()
    ? `the web build in ${webDist} has no WASM renderer: run \`pnpm --filter ./apps/web build:wasm\`, then \`pnpm build\``
    : null;
const dpr = Number(process.env.PAPRIKA_GPU_DPR ?? 1);
const headless = process.env.PAPRIKA_GPU_HEADLESS === "1";
// Headless Chromium resolves `device.lost` ("destroyed") as soon as a WebGPU canvas is configured, while it keeps drawing; on the
// Vulkan SwiftShader adapter it does not, so the GPU layer stays on.
const SWIFTSHADER_ARGS = ["--use-webgpu-adapter=swiftshader", "--enable-features=Vulkan", "--use-angle=vulkan"];
/**
 * The Vulkan loader of a machine without a GPU driver (a GitHub runner) finds no ICD, and Chromium then loses the WebGPU device the
 * same way; pointing it at the SwiftShader ICD shipped next to the browser keeps it (probed on the runner, PR #520).
 */
function swiftshaderIcd(browser: string): Record<string, string> {
  const icd = join(dirname(realpathSync(browser)), "vk_swiftshader_icd.json");
  return existsSync(icd) ? { VK_ICD_FILENAMES: icd } : {};
}
/** Same measure as `wasm.e2e`: a pixel differs when a channel is off by more than 40. */
const TOLERANCE = 40;
/** The `wasm.e2e` limit, used for the verdicts that are reported (`ok`, `aa-only`, `dom-vs-vello`). */
const LIMIT = 0.005;
/**
 * GPU × CPU (vello_cpu, the same display list): out-of-range pixels must stay under 0.05 %. AA differences between the two
 * rasterizers stay inside the neighbourhood range; a compositing error (alpha, seams, missing shapes) does not.
 */
const GPU_LIMIT = 0.0005;
/** DOM × GPU may exceed DOM × CPU by at most 0.1 percentage point (the two rasterizers place AA a little differently). */
const GPU_SLACK = 0.001;

const fixtures = ["bezier", "wasm-layers", "wasm-gpu-blank", "wasm-nested-borders", "wasm-path-stroke", "wasm-fractional-path", "demo", "brand"];

interface Case {
  name: string;
  covers: string;
  file: string;
}

interface Variant {
  theme: "light" | "dark";
  zoomIns: number;
}

const variants: Variant[] = [
  { theme: "light", zoomIns: 0 },
  { theme: "light", zoomIns: 3 },
  { theme: "dark", zoomIns: 0 },
  { theme: "dark", zoomIns: 3 },
];

interface Row {
  scene: string;
  covers: string;
  theme: string;
  zoom: number;
  backend: string | null;
  detail: string | null;
  /** DOM × GPU, the parity the person sees when switching renderers. */
  domGpu: Omit<Metrics, "diff">;
  /** DOM × CPU, the baseline `wasm.e2e` checks in CI: what the GPU adds on top of it is the GPU's own. */
  domCpu: Omit<Metrics, "diff">;
  /** CPU × GPU, the same display list on two rasterizers. */
  cpuGpu: Omit<Metrics, "diff">;
  wasmEligible: number;
  nodes: number;
  /**
   * `gpu-divergent`: the GPU differs from vello_cpu (the gate). `ok`: DOM × GPU under 0.5 %. `aa-only`: over 0.5 % only on edges
   * (under it after the blur). `dom-vs-vello`: over it after the blur too, and vello_cpu shows the same: not the GPU's.
   */
  verdict: "ok" | "aa-only" | "dom-vs-vello" | "gpu-divergent";
  files: Record<"dom" | "cpu" | "gpu" | "domGpu" | "cpuGpu", string>;
}

/**
 * The viewport without what floats over it and without the selection and hover overlays, which no renderer paints, cut to the
 * window: a headed Chrome can lay the page out a fraction of a pixel taller than its window (`visualViewport.height` 800.43 for
 * 800), and the row past the window is painted by a software layer but not by a composited one.
 */
async function viewportShot(page: Page): Promise<Buffer> {
  const style = `${HIDE_FLOATING} [data-testid="canvas-overlays"], [role="tooltip"] { visibility: hidden !important; }`;
  const clip = await page.getByTestId("viewport").evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = Math.floor(r.left + 1e-3);
    const y = Math.floor(r.top + 1e-3);
    return { x, y, width: Math.ceil(r.right - 1e-3) - x, height: Math.min(Math.ceil(r.bottom - 1e-3), window.innerHeight) - y };
  });
  return page.screenshot({ clip, style });
}

function browserPath(): string | undefined {
  if (process.env.PAPRIKA_CHROMIUM) return process.env.PAPRIKA_CHROMIUM;
  return existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined;
}

interface Metrics {
  /** Share of pixels with a channel off by more than `TOLERANCE` (the `wasm.e2e` measure). */
  hard: number;
  /** The same after a 3×3 box blur of both images (the `slack` of `wasm.e2e`): sub-pixel edge placement and AA style drop out. */
  soft: number;
  /** Share of pixels off by more than 8. */
  strict: number;
  maxDelta: number;
  /**
   * Share of pixels of `b` outside the range of the 3×3 neighbourhood of `a` by more than 12 on a channel. A correctly composited
   * pixel lies between the colours around it whatever the AA; a value brighter or darker than all of them is a compositing error
   * (wrong alpha, a seam), not an edge drawn a fraction of a pixel away.
   */
  outOfRange: number;
  /** PNG: red = over `TOLERANCE`, amber = over 8, blue = out of range, grey = the reference. */
  diff: string;
}

async function compare(page: Page, a: Buffer, b: Buffer): Promise<Metrics> {
  return page.evaluate(
    async ([a64, b64, tol]) => {
      const load = async (s: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${s}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext("2d")!;
        g.drawImage(img, 0, 0);
        return { w: img.width, h: img.height, d: g.getImageData(0, 0, img.width, img.height).data };
      };
      const [pa, pb] = await Promise.all([load(a64), load(b64)]);
      const { w, h } = pa;
      const blur = (src: Uint8ClampedArray) => {
        const out = new Float32Array(src.length);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++)
            for (let c = 0; c < 3; c++) {
              let sum = 0;
              let n = 0;
              for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                  const x2 = x + dx;
                  const y2 = y + dy;
                  if (x2 < 0 || y2 < 0 || x2 >= w || y2 >= h) continue;
                  sum += src[(y2 * w + x2) * 4 + c]!;
                  n++;
                }
              out[(y * w + x) * 4 + c] = sum / n;
            }
        return out;
      };
      const [ba, bb] = [blur(pa.d), blur(pb.d)];
      const out = document.createElement("canvas");
      out.width = w;
      out.height = h;
      const og = out.getContext("2d")!;
      const img = og.createImageData(w, h);
      let bad = 0;
      let soft = 0;
      let strict = 0;
      let range = 0;
      let max = 0;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          let delta = 0;
          let sd = 0;
          let outside = false;
          for (let c = 0; c < 3; c++) {
            delta = Math.max(delta, Math.abs(pa.d[i + c]! - pb.d[i + c]!));
            sd = Math.max(sd, Math.abs(ba[i + c]! - bb[i + c]!));
            let lo = 255;
            let hi = 0;
            for (let dy = -1; dy <= 1; dy++)
              for (let dx = -1; dx <= 1; dx++) {
                const x2 = Math.min(w - 1, Math.max(0, x + dx));
                const y2 = Math.min(h - 1, Math.max(0, y + dy));
                const v = pa.d[(y2 * w + x2) * 4 + c]!;
                if (v < lo) lo = v;
                if (v > hi) hi = v;
              }
            const v = pb.d[i + c]!;
            if (v > hi + 12 || v < lo - 12) outside = true;
          }
          if (delta > max) max = delta;
          if (sd > tol) soft++;
          const grey = (pa.d[i]! * 0.3 + pa.d[i + 1]! * 0.59 + pa.d[i + 2]! * 0.11) * 0.35 + 165;
          let [r, g, bl] = [grey, grey, grey];
          if (outside) {
            range++;
            [r, g, bl] = [30, 90, 230];
          } else if (delta > tol) [r, g, bl] = [230, 20, 40];
          else if (delta > 8) [r, g, bl] = [240, 170, 30];
          if (delta > tol) bad++;
          if (delta > 8) strict++;
          img.data[i] = r;
          img.data[i + 1] = g;
          img.data[i + 2] = bl;
          img.data[i + 3] = 255;
        }
      og.putImageData(img, 0, 0);
      const n = w * h;
      return { hard: bad / n, soft: soft / n, strict: strict / n, maxDelta: max, outOfRange: range / n, diff: out.toDataURL("image/png").split(",")[1]! };
    },
    [a.toString("base64"), b.toString("base64"), TOLERANCE] as const,
  );
}

async function workspaceUrl(base: string): Promise<string> {
  const active = ((await (await fetch(`${base}/api/workspaces`, { headers: serverAuth(base)?.authHeaders })).json()) as { active: string }).active;
  return `${base}/w/${encodeURIComponent(active)}`;
}

/**
 * One zoom step that is known to have landed: a click while a slow renderer keeps the page busy (SwiftShader compiling shaders)
 * can be lost, and that capture then sits one step short of the others. Clicks again once if the camera did not move.
 */
async function zoomInStep(page: Page, before: string): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.getByRole("button", { name: "Aumentar zoom" }).click();
    const moved = await page
      .waitForFunction((t) => (document.querySelector<HTMLElement>('[data-testid="canvas-world"]')?.style.transform ?? "") !== t, before, { timeout: 3_000 })
      .then(() => true)
      .catch(() => false);
    if (moved) return settledCamera(page);
  }
  throw new Error(`the zoom did not move from ${before}`);
}

/** Waits until the camera (the world's transform) holds still for 300 ms and returns it. */
async function settledCamera(page: Page): Promise<string> {
  let last = "";
  let still = 0;
  for (let i = 0; i < 100 && still < 3; i++) {
    const t = await page.evaluate(() => document.querySelector<HTMLElement>('[data-testid="canvas-world"]')?.style.transform ?? "");
    still = t && t === last ? still + 1 : 0;
    last = t;
    await page.waitForTimeout(100);
  }
  return last;
}

/**
 * Opens the workspace in `renderer`, zooms in `zoomIns` steps once the first fit has settled (a click before it lands on another
 * camera, and the three captures would not show the same thing) and returns the camera, so the caller can check that the three
 * captures share it.
 */
async function open(page: Page, url: string, renderer: "dom" | "gpu" | "cpu", zoomIns: number, theme: "light" | "dark"): Promise<string> {
  await page.goto(`${url}?renderer=${renderer}`);
  // The theme comes from localStorage (set by the init script) and the colour scheme of the context; check it took, so the three
  // captures are not of two themes.
  if ((await page.evaluate(() => document.documentElement.dataset.theme ?? "")) !== theme) {
    await page.evaluate((t) => localStorage.setItem("paprika-theme", t), theme);
    await page.reload();
  }
  await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
  await page.waitForSelector('[data-testid="canvas-world"] [data-paprika-id]', { timeout: 60_000 });
  if (renderer !== "dom") {
    await page.waitForFunction(() => {
      const b = document.querySelector<HTMLElement>('[data-testid="wasm-layer"]')?.dataset.backend;
      return b === "cpu" || b === "webgpu" || b === "error" || b === "unavailable";
    });
  }
  // One step at a time: a click during the previous zoom's animation can merge into it, and a slower renderer (SwiftShader) then
  // lands on another zoom than the DOM capture.
  let camera = await settledCamera(page);
  for (let i = 0; i < zoomIns; i++) camera = await zoomInStep(page, camera);
  if (renderer !== "dom") {
    const backend = await page.getByTestId("wasm-layer").getAttribute("data-backend");
    if (backend === "cpu" || backend === "webgpu")
      await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-testid="canvas-world"]')?.dataset.wasmActive === "1");
  }
  // A few frames for the WebGPU present and for images and fonts to land.
  await page.waitForTimeout(600);
  return camera;
}

/** Where `cases()` wrote the synthetic scenes; removed after the run. */
let scenesDir: string | undefined;

function cases(): Case[] {
  const out: Case[] = [];
  // A fresh private folder (mkdtemp: unique name, mode 0700), never a predictable path in the shared temp dir.
  const dir = mkdtempSync(join(tmpdir(), "paprika-gpu-scenes-"));
  scenesDir = dir;
  for (const s of scenes) {
    const file = join(dir, `${s.name}.paprika.json`);
    writeFileSync(file, JSON.stringify(s.doc));
    out.push({ name: `scene:${s.name}`, covers: s.covers, file });
  }
  for (const f of fixtures) out.push({ name: `fixture:${f}`, covers: `packages/e2e/fixtures/${f}.paprika.json`, file: join(repoRoot, "packages/e2e/fixtures", `${f}.paprika.json`) });
  const extra = process.env.PAPRIKA_GPU_EXTRA;
  if (extra)
    for (const f of readdirSync(extra).filter((f) => f.endsWith(".paprika.json")).sort())
      out.push({ name: `extra:${basename(f, ".paprika.json")}`, covers: "document from PAPRIKA_GPU_EXTRA", file: join(extra, f) });
  return out;
}

/**
 * A plain WebGPU page (no Paprika code): configures a canvas and draws for a second. Tells a browser or machine that cannot keep a
 * WebGPU device (headless without the SwiftShader flags loses it as soon as the canvas is configured) from a renderer divergence.
 */
async function webgpuProbe(b: Browser): Promise<string> {
  const page = `<canvas width=64 height=64></canvas><script>
window.probe = (async () => {
  if (!navigator.gpu) return "no navigator.gpu";
  const a = await navigator.gpu.requestAdapter();
  if (!a) return "no adapter";
  const d = await a.requestDevice();
  let lost = "";
  d.lost.then((i) => (lost = i.reason + ": " + i.message));
  const ctx = document.querySelector("canvas").getContext("webgpu");
  ctx.configure({ device: d, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "premultiplied" });
  for (let i = 0; i < 30; i++) {
    const e = d.createCommandEncoder();
    e.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: "clear", clearValue: [1, 0, 0, 1], storeOp: "store" }] }).end();
    d.queue.submit([e.finish()]);
    await new Promise((r) => setTimeout(r, 33));
  }
  const info = [a.info.vendor, a.info.architecture, a.info.description].filter(Boolean).join(" ");
  return (lost ? "device lost (" + lost + ")" : "ok") + " - adapter " + (info || "unnamed");
})().catch((e) => "error " + e);
</script>`;
  const server = createServer((_, res) => res.writeHead(200, { "content-type": "text/html" }).end(page));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const context = await b.newContext();
  try {
    const p = await context.newPage();
    await p.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    return await p.evaluate(() => (window as unknown as { probe: Promise<string> }).probe);
  } finally {
    await context.close();
    server.close();
  }
}

const pct = (x: number, d = 3) => `${(x * 100).toFixed(d)}%`;
const strip = ({ diff: _diff, ...m }: Metrics) => m;

describe.skipIf(!enabled)("GPU parity: DOM × WASM on a real GPU", () => {
  let browser: Browser;
  let report: string;
  const rows: Row[] = [];
  let adapter: unknown;

  beforeAll(async () => {
    if (missingBuild) throw new Error(missingBuild);
    report = process.env.PAPRIKA_GPU_REPORT ?? (await mkdtemp(join(tmpdir(), "paprika-gpu-parity-")));
    mkdirSync(report, { recursive: true });
    // `--disable-lcd-text`: Chrome draws DOM text over a WebGPU canvas with greyscale AA and elsewhere with subpixel AA, so text
    // over the GPU layer differed from the DOM and the CPU captures in AA type alone. Greyscale everywhere keeps the gate on the renderers.
    browser = await chromium.launch({
      headless,
      // Headless runs on the Playwright Chromium (pinned with the lockfile), not on whatever Chrome the machine has.
      executablePath: headless ? process.env.PAPRIKA_CHROMIUM : browserPath(),
      args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--disable-lcd-text", ...(headless ? SWIFTSHADER_ARGS : [])],
      // Headless: the full Chromium in the new headless mode, not chrome-headless-shell.
      ...(headless && !process.env.PAPRIKA_CHROMIUM ? { channel: "chromium" } : {}),
      ...(headless ? { env: { ...process.env, ...swiftshaderIcd(process.env.PAPRIKA_CHROMIUM ?? chromium.executablePath()) } } : {}),
    });
    const probe = await webgpuProbe(browser);
    console.log(`WebGPU probe: ${probe}`);
    if (!probe.startsWith("ok")) throw new Error(`this browser cannot keep a WebGPU device on a canvas, so no scene can pass: ${probe}`);
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    if (!report) return;
    writeFileSync(join(report, "report.json"), JSON.stringify({ dpr, tolerance: TOLERANCE, limit: LIMIT, gpuLimit: GPU_LIMIT, adapter, rows }, null, 2));
    const lines = rows.map(
      (r) =>
        `${r.scene} | ${r.theme} ${Math.round(r.zoom * 100)}% | ${r.backend} | ${pct(r.domGpu.hard)} | ${pct(r.domGpu.soft)} | ${pct(r.domCpu.hard)} | ${pct(r.cpuGpu.hard)} | ${pct(r.cpuGpu.outOfRange)} | ${r.verdict}`,
    );
    console.log(
      `\nGPU parity report: ${join(report, "report.json")}\nscene | variant | backend | DOM×GPU >40 | DOM×GPU soft | DOM×CPU >40 | CPU×GPU >40 | CPU×GPU out of range | verdict\n${lines.join("\n")}`,
    );
  });

  for (const c of cases()) {
    it(c.name, async () => {
      const raw = JSON.parse(readFileSync(c.file, "utf8")) as Document & { rootIds: string[] };
      const nodes = Object.values(raw.nodes ?? {});
      let wasmEligible = 0;
      for (const n of nodes) {
        try {
          if (wasmFallbackRule(raw, n) === null) wasmEligible++;
        } catch {
          // A raw node without the defaults the import fills; counted as DOM.
        }
      }
      const server: ExternalServer = await startServer({ seed: c.file, webRoot: webDist });
      let context: BrowserContext | undefined;
      try {
        const url = await workspaceUrl(server.url);
        const failures: string[] = [];
        for (const v of variants) {
          context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dpr, colorScheme: v.theme });
          await authenticateContext(context, server.url);
          const page = await context.newPage();
          await pinLocale(page, "pt-BR");
          await page.addInitScript((t) => localStorage.setItem("paprika-theme", t), v.theme);
          const errors: string[] = [];
          page.on("pageerror", (e) => errors.push(e.message));
          page.on("console", (m) => {
            if (m.type() === "error" && /paprika-render|wgpu|device lost/i.test(m.text())) errors.push(m.text());
          });
          const cameras = [await open(page, url, "dom", v.zoomIns, v.theme)];
          const dom = await viewportShot(page);
          cameras.push(await open(page, url, "cpu", v.zoomIns, v.theme));
          const cpuBackend = await page.getByTestId("wasm-layer").getAttribute("data-backend");
          const cpu = await viewportShot(page);
          cameras.push(await open(page, url, "gpu", v.zoomIns, v.theme));
          expect(new Set(cameras).size, `the three captures share one camera: ${cameras.join(" / ")}`).toBe(1);
          const layer = page.getByTestId("wasm-layer");
          const backend = await layer.getAttribute("data-backend");
          const detail = await layer.getAttribute("data-detail");
          if (!adapter && backend === "webgpu")
            adapter = await page.evaluate(async () => {
              const a = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
              return a ? { vendor: a.info.vendor, architecture: a.info.architecture, isFallbackAdapter: (a.info as unknown as { isFallbackAdapter?: boolean }).isFallbackAdapter } : null;
            });
          const zoom = await page.evaluate(() => {
            const t = document.querySelector<HTMLElement>('[data-testid="canvas-world"]')!.style.transform;
            return Number(/scale\(([^)]+)\)/.exec(t)?.[1] ?? 1);
          });
          const gpu = await viewportShot(page);
          const [domGpu, domCpu, cpuGpu] = [await compare(page, dom, gpu), await compare(page, dom, cpu), await compare(page, cpu, gpu)];
          const slug = `${c.name.replace(/[^a-z0-9-]+/gi, "_")}__${v.theme}_${Math.round(zoom * 100)}`;
          const files = { dom: `${slug}__dom.png`, cpu: `${slug}__cpu.png`, gpu: `${slug}__gpu.png`, domGpu: `${slug}__diff-dom-gpu.png`, cpuGpu: `${slug}__diff-cpu-gpu.png` };
          await writeFile(join(report, files.dom), dom);
          await writeFile(join(report, files.cpu), cpu);
          await writeFile(join(report, files.gpu), gpu);
          await writeFile(join(report, files.domGpu), Buffer.from(domGpu.diff, "base64"));
          await writeFile(join(report, files.cpuGpu), Buffer.from(cpuGpu.diff, "base64"));
          // The gate is what the GPU adds: the same pixels as vello_cpu (no compositing error) and no more DOM divergence than
          // vello_cpu has. DOM × vello differences that both rasterizers share are reported, not gated here (`wasm.e2e` owns them).
          const gpuOk =
            backend === "webgpu" && cpuBackend === "cpu" && errors.length === 0 && cpuGpu.outOfRange < GPU_LIMIT && domGpu.hard <= domCpu.hard + GPU_SLACK;
          const verdict: Row["verdict"] = !gpuOk ? "gpu-divergent" : domGpu.hard < LIMIT ? "ok" : domGpu.soft < LIMIT ? "aa-only" : "dom-vs-vello";
          rows.push({ scene: c.name, covers: c.covers, theme: v.theme, zoom, backend, detail, domGpu: strip(domGpu), domCpu: strip(domCpu), cpuGpu: strip(cpuGpu), wasmEligible, nodes: nodes.length, verdict, files });
          if (!gpuOk)
            failures.push(
              `${v.theme} ${Math.round(zoom * 100)}%: backend ${backend}/${cpuBackend}, DOM×GPU ${pct(domGpu.hard)} vs DOM×CPU ${pct(domCpu.hard)}, CPU×GPU out of range ${pct(cpuGpu.outOfRange)}${errors.length ? `, errors: ${errors.join("; ")}` : ""}`,
            );
          await context.close();
          context = undefined;
        }
        expect(failures).toEqual([]);
      } finally {
        await context?.close();
        await server.stop();
      }
    }, 900_000);
  }
});

afterAll(async () => {
  if (scenesDir) await rm(scenesDir, { recursive: true, force: true });
});
