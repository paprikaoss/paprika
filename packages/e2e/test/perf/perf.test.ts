import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, type NetConnectOpts } from "node:net";
import { deflateSync } from "node:zlib";
import WebSocket from "ws";
import type { Browser, Page } from "playwright";
import { browserEngine, isWebKit, launchBrowser, supportsCDP } from "../browser.js";
import { authenticatePage, startServer, repoRoot, type ExternalServer } from "../harness.js";
import { webDist } from "../e2e/seededCanvas.js";
import { WORLD } from "../e2e/support-e2.js";
import { pinLocale } from "../e2e/locale.js";
import { BUDGETS } from "./budgets.js";
import { evaluate, table, writeReport, type Result } from "./report.js";
import { buildWorstCase, type WorstCase } from "./synthetic.js";
import { instrument, longTasks, cdpDelta, mcp, measureFrames, median, percentile } from "./helpers.js";
import { applyOps, createDocument, encodeCel, frameComposer, interpolateRigOps, reframeSpriteOps, spriteAuditAnimation, spriteOnionRaster, spriteRaster } from "@paprika/core";

const hasWeb = existsSync(webDist);
const browserOnly = process.env.PAPRIKA_PERF_BROWSER_ONLY === "1";
const log = (m: string) => {
  if (process.env.PAPRIKA_PERF_VERBOSE) console.error(`[perf ${new Date().toISOString().slice(11, 23)}] ${m}`);
};
const results: Result[] = [];
const notes: Record<string, unknown> = { browserEngine: browserEngine() };

const record = (id: keyof typeof BUDGETS, measured: number, baseline?: number | null, opts?: { reportOnly?: boolean }) => {
  const budget = opts?.reportOnly ? { ...BUDGETS[id]!, enforce: false } : BUDGETS[id]!;
  const r = evaluate(budget, measured, baseline);
  results.push(r);
  return r;
};

const docFrames = (ws: WebSocket, into: { sizes: number[]; version: number; docs: number }) =>
  ws.on("message", (data) => {
    const s = data.toString();
    into.sizes.push(Buffer.byteLength(s));
    const isDoc = s.startsWith('{"type":"doc"');
    if (!isDoc && !s.startsWith('{"type":"delta"')) return;
    if (isDoc) into.docs++;
    const m = isDoc ? (/"version":(\d+)/.exec(s.slice(-400)) ?? /"version":(\d+)/.exec(s)) : /"version":(\d+)/.exec(s.slice(0, 200));
    if (m) into.version = Number(m[1]);
  });

const settle = async (frames: { sizes: number[] }, quietMs = 1500, maxMs = 30_000) => {
  const start = Date.now();
  let n = -1;
  while (n !== frames.sizes.length && Date.now() - start < maxMs) {
    n = frames.sizes.length;
    await new Promise((r) => setTimeout(r, quietMs));
  }
};

describe("perf: worst-case document", () => {
  let tmp: string;
  let worst: WorstCase;
  let heavy: ExternalServer;
  let small: ExternalServer;
  let browser: Browser | undefined;
  let heavyTextId: string;
  let plainTextId: string;
  let smallTextId: string;

  beforeAll(async () => {
    tmp = await mkdtemp(join(tmpdir(), "paprika-perf-"));
    worst = buildWorstCase();
    const heavyFile = join(tmp, "worst.paprika.json");
    await writeFile(heavyFile, JSON.stringify(worst.doc));
    const smallFile = join(tmp, "small.paprika.json");
    await copyFile(join(repoRoot, "packages/e2e/fixtures/demo.paprika.json"), smallFile);
    heavy = await startServer({ seed: heavyFile, webRoot: hasWeb ? webDist : undefined });
    small = await startServer({ seed: smallFile, webRoot: hasWeb ? webDist : undefined });
    heavyTextId = worst.textIds[0]!;
    const inComponent = (id: string) => {
      for (let n = worst.doc.nodes[id] as Record<string, unknown> | undefined; n; n = worst.doc.nodes[n.parentId as string] as Record<string, unknown> | undefined) {
        if (n.component) return true;
      }
      return false;
    };
    plainTextId = worst.textIds.find((id) => !inComponent(id))!;
    const smallDoc = await small.doc();
    smallTextId = Object.values(smallDoc.nodes).find((n) => n.type === "text")!.id;
    notes.nodes = Object.keys(worst.doc.nodes).length;
    notes.instances = worst.instanceCount;
    notes.heavyPageNodes = worst.heavyNodes;
    if (hasWeb) browser = await launchBrowser();
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await heavy?.stop();
    await small?.stop();
    await rm(tmp, { recursive: true, force: true });
    const path = writeReport(results, notes);
    console.log(`\n${table(results)}\n\nreport: ${path}\n`);
  });

  const assertWithinBudgets = (rs: Result[]) => {
    const failed = rs.filter((r) => r.status === "fail");
    expect(failed.map((r) => `${r.id}: ${r.effective} > ${r.limit} (${r.ticket})`)).toEqual([]);
  };

  it("generates about 15k nodes and 1,000 instances", () => {
    expect(Object.keys(worst.doc.nodes).length).toBeGreaterThan(14_000);
    expect(worst.instanceCount).toBe(1000);
    expect(worst.heavyNodes).toBeGreaterThan(3_400);
  });

  it.skipIf(browserOnly)("ws-bytes: one-prop write sends little and open sends one snapshot", async () => {
    const frames = { sizes: [] as number[], version: 0, docs: 0 };
    const ws = new WebSocket(`${heavy.url.replace("http", "ws")}/ws`, { maxPayload: 256 * 1024 * 1024, headers: heavy.authHeaders });
    docFrames(ws, frames);
    await new Promise((ok, fail) => {
      ws.once("open", ok);
      ws.once("error", fail);
    });
    await settle(frames);
    const onOpen = frames.docs;
    frames.sizes.length = 0;
    frames.docs = 0;
    await mcp(heavy.url, "update_nodes", { updates: [{ id: plainTextId, props: { opacity: 0.45 } }] });
    await settle(frames);
    notes.wsBytesFirstWrite = frames.sizes.reduce((a, b) => a + b, 0);
    frames.sizes.length = 0;
    await mcp(heavy.url, "update_nodes", { updates: [{ id: plainTextId, props: { opacity: 0.5 } }] });
    await settle(frames);
    const bytes = frames.sizes.reduce((a, b) => a + b, 0);
    frames.sizes.length = 0;
    await mcp(heavy.url, "update_nodes", { updates: [{ id: heavyTextId, props: { opacity: 0.6 } }] });
    await settle(frames);
    notes.wsBytesComponentMasterWrite = frames.sizes.reduce((a, b) => a + b, 0);
    ws.close();
    notes.wsFramesPerWrite = frames.sizes.length;
    notes.wsSnapshotsOnOpenRaw = onOpen;
    assertWithinBudgets([record("wsBytesPerWrite", bytes)]);
  }, 120_000);

  it.skipIf(browserOnly)("ws-open: the snapshot on open travels compressed", async () => {
    const wire = async (perMessageDeflate: boolean) => {
      let socket: ReturnType<typeof connect> | undefined;
      let docBytes = 0;
      const ws = new WebSocket(`${heavy.url.replace("http", "ws")}/ws`, {
        maxPayload: 256 * 1024 * 1024,
        headers: heavy.authHeaders,
        perMessageDeflate,
        createConnection: (opts: object) => (socket = connect(opts as NetConnectOpts)),
      });
      const extension = new Promise<string>((ok) => ws.once("upgrade", (res) => ok(String(res.headers["sec-websocket-extensions"] ?? ""))));
      const doc = new Promise<void>((ok) =>
        ws.on("message", (data) => {
          const s = data.toString();
          if (!s.startsWith('{"type":"doc"')) return;
          docBytes = Buffer.byteLength(s);
          ok();
        }),
      );
      await doc;
      const read = socket!.bytesRead;
      ws.close();
      return { read, docBytes, extension: await extension };
    };
    const plain = await wire(false);
    const deflated = await wire(true);
    expect(deflated.extension).toContain("permessage-deflate");
    expect(plain.extension).toBe("");
    notes.wsOpenDocBytes = deflated.docBytes;
    notes.wsOpenWireUncompressed = plain.read;
    notes.wsOpenWireCompressed = deflated.read;
    assertWithinBudgets([record("wsOpenWireRatio", Math.round((100 * deflated.read) / deflated.docBytes))]);
  }, 120_000);

  it.skipIf(browserOnly)("server-snapshot: repeated GET /api/document reuses the cached snapshot for the current version", async () => {
    const times: number[] = [];
    let firstBody = "";
    for (let i = 0; i < 9; i++) {
      const t0 = performance.now();
      const res = await heavy.fetch("/api/document");
      expect(res.ok).toBe(true);
      const text = await res.text();
      times.push(performance.now() - t0);
      if (i === 0) firstBody = text;
      else expect(text.length).toBe(firstBody.length);
    }
    const cachedMedian = median(times.slice(1));
    notes.serverSnapshot = { coldMs: Math.round(times[0]! * 10) / 10, cachedMedianMs: Math.round(cachedMedian * 10) / 10, bytes: firstBody.length };
    assertWithinBudgets([record("serverSnapshotCachedMs", Math.round(cachedMedian * 10) / 10)]);
  }, 60_000);

  it.skipIf(browserOnly)("server-write: a one-prop update costs the same as on a small document", async () => {
    const time = async (srv: ExternalServer, id: string) => {
      const ms: number[] = [];
      for (let i = 0; i < 6; i++) ms.push((await mcp(srv.url, "update_nodes", { updates: [{ id, props: { opacity: 0.4 + i / 20 } }] })).ms);
      return median(ms.slice(1));
    };
    const small_ = await time(small, smallTextId);
    const heavy_ = await time(heavy, plainTextId);
    const master_ = await time(heavy, heavyTextId);
    notes.serverWriteMs = { small: small_, plainNode: heavy_, componentMaster: master_ };
    assertWithinBudgets([record("serverWriteMs", heavy_, small_), record("serverWriteMasterMs", master_, small_)]);
  }, 180_000);

  it.skipIf(browserOnly)("server-write: creating and deleting 200 nodes costs time proportional to the change", async () => {
    const page = worst.doc.rootIds[worst.doc.rootIds.length - 1]!;
    const smallPage = (await small.doc()).rootIds[0]!;
    const frame = (id: string) => ({
      type: "frame",
      id,
      x: 0,
      y: 90_000,
      width: 400,
      height: 400,
      children: Array.from({ length: 200 }, (_, i) => ({ type: "rect", id: `${id}_${i}`, x: (i % 20) * 12, y: Math.floor(i / 20) * 12, width: 10, height: 10 })),
    });
    const run = async (srv: ExternalServer, parentId: string) => {
      const created: number[] = [];
      const deleted: number[] = [];
      for (let i = 0; i < 5; i++) {
        const id = `perfc${i}`;
        created.push((await mcp(srv.url, "create_nodes", { parentId, nodes: [frame(id)], place: "none" })).ms);
        deleted.push((await mcp(srv.url, "delete_nodes", { ids: [id] })).ms);
      }
      return { create: median(created.slice(1)), remove: median(deleted.slice(1)) };
    };
    const base = await run(small, smallPage);
    const big = await run(heavy, page);
    notes.serverCreate200 = { small: base.create, heavy: big.create };
    notes.serverDelete200 = { small: base.remove, heavy: big.remove };
    assertWithinBudgets([record("serverCreate200Ms", big.create, base.create), record("serverDelete200Ms", big.remove, base.remove)]);
  }, 180_000);

  it.skipIf(browserOnly)("server-write: apply_ops 200-op batch ($ref) and dryRun cost time proportional to the change", async () => {
    const page = worst.doc.rootIds[worst.doc.rootIds.length - 1]!;
    const smallPage = (await small.doc()).rootIds[0]!;
    const batchOps = (prefix: string, parentId: string) => [
      { op: "create", ref: "root", parentId, place: "none", node: { type: "frame", id: prefix, x: 0, y: 95_000, width: 400, height: 400 } },
      ...Array.from({ length: 199 }, (_, i) => ({
        op: "create",
        parentId: "$ref:root",
        node: { type: "rect", id: `${prefix}_${i}`, x: (i % 20) * 12, y: Math.floor(i / 20) * 12, width: 10, height: 10 },
      })),
    ];
    const run = async (srv: ExternalServer, parentId: string) => {
      const applied: number[] = [];
      const dry: number[] = [];
      for (let i = 0; i < 5; i++) {
        const prefix = `perfb${i}`;
        const ops = batchOps(prefix, parentId);
        dry.push((await mcp(srv.url, "apply_ops", { ops, dryRun: true, compact: true })).ms);
        applied.push((await mcp(srv.url, "apply_ops", { ops, compact: true })).ms);
        await mcp(srv.url, "delete_nodes", { ids: [prefix] });
      }
      return { apply: median(applied.slice(1)), dry: median(dry.slice(1)) };
    };
    const base = await run(small, smallPage);
    const big = await run(heavy, page);
    notes.serverApplyBatch200 = { small: base.apply, heavy: big.apply };
    notes.serverDryRun200 = { small: base.dry, heavy: big.dry };
    assertWithinBudgets([record("serverApplyBatch200Ms", big.apply, base.apply), record("serverDryRun200Ms", big.dry, base.dry)]);
  }, 180_000);

  it.skipIf(browserOnly)("sprite: scrubbing and a 200-pixel stroke on a 256×256 sprite with 8 layers × 24 frames", async () => {
    const dir = await mkdtemp(join(tmpdir(), "paprika-perf-sprite-"));
    const size = 256;
    const layers = Array.from({ length: 8 }, (_, l) => {
      const cels: Record<string, unknown> = {};
      for (let f = 0; f < 24; f++) {
        const px = new Uint8Array(size * size);
        for (let i = 0; i < px.length; i++) px[i] = ((i * 7 + f * 13 + l) >> 3) % 16;
        cels[f] = { x: 0, y: 0, w: size, h: size, data: encodeCel(px, 1) };
      }
      return { type: "sprite_layer", id: `spl${l}`, cels };
    });
    const palette = Array.from({ length: 16 }, (_, i) => ({ color: `#${(i * 16).toString(16).padStart(2, "0")}8040` }));
    const doc = applyOps(createDocument("Sprite", "perfsprite"), [
      { op: "create", node: { type: "sprite", id: "spr", width: 512, height: 512, gridWidth: size, gridHeight: size, palette, frames: Array.from({ length: 24 }, () => ({ duration: 100 })), children: layers } as never },
    ]).doc;
    const file = join(dir, "sprite.paprika.json");
    await writeFile(file, JSON.stringify(doc));
    const scrub: number[] = [];
    for (let f = 0; f < 24; f++) {
      const t = performance.now();
      spriteRaster(doc, "spr", f);
      scrub.push(performance.now() - t);
    }
    const rigBones = Array.from({ length: 8 }, (_, i) => ({
      id: `b${i}`, name: `B${i}`, parentId: i === 0 ? null : `b${i - 1}`,
      x: i === 0 ? 128 : 16, y: i === 0 ? 128 : 0, rotation: 0, length: 16,
    }));
    const rigPoses: Record<string, Record<string, { rotation: number }>> = {};
    for (let f = 0; f < 24; f++) {
      rigPoses[String(f)] = Object.fromEntries(rigBones.map((b, i) => [b.id, { rotation: (f * 7 + i * 11) % 360 }]));
    }
    const rigLayers = Array.from({ length: 8 }, (_, l) => {
      const px = new Uint8Array(64 * 64);
      for (let i = 0; i < px.length; i++) px[i] = ((i * 7 + l) >> 3) % 16;
      const cels: Record<string, unknown> = {
        "0": { x: 96 + (l % 4) * 16, y: 96 + Math.floor(l / 4) * 16, w: 64, h: 64, data: encodeCel(px, 1) },
      };
      for (let f = 1; f < 24; f++) cels[String(f)] = { link: 0 };
      return { type: "sprite_layer", id: `rl${l}`, boneId: `b${l}`, cels };
    });
    const rigDoc = applyOps(createDocument("Rigged", "perfrig"), [
      { op: "create", node: { type: "sprite", id: "rspr", width: 512, height: 512, gridWidth: size, gridHeight: size, palette, frames: Array.from({ length: 24 }, () => ({ duration: 100 })), rig: { bones: rigBones, poses: rigPoses }, children: rigLayers } as never },
    ]).doc;
    const rigScrub: number[] = [];
    for (let f = 0; f < 24; f++) {
      const t = performance.now();
      spriteRaster(rigDoc, "rspr", f);
      rigScrub.push(performance.now() - t);
    }
    const rotRigDoc = applyOps(rigDoc, [
      { op: "update", id: "rspr", props: { rig: { bones: rigBones, poses: rigPoses, rotationFilter: "rotsprite" } } } as never,
    ]).doc;
    const rotRigScrub: number[] = [];
    for (let f = 0; f < 24; f++) {
      const t = performance.now();
      spriteRaster(rotRigDoc, "rspr", f);
      rotRigScrub.push(performance.now() - t);
    }
    const onionScrub: number[] = [];
    for (let f = 0; f < 24; f++) {
      const t = performance.now();
      spriteOnionRaster(doc, "spr", f, { before: 2, after: 2, opacity: 0.35, tint: true });
      onionScrub.push(performance.now() - t);
    }
    const auditRuns: number[] = [];
    for (let r = 0; r < 3; r++) {
      const t = performance.now();
      spriteAuditAnimation(doc, "spr");
      auditRuns.push(performance.now() - t);
    }
    const reframeRuns: number[] = [];
    for (let r = 0; r < 5; r++) {
      const t = performance.now();
      reframeSpriteOps(doc, "spr", { scale: 1.5, anchor: "bottom" });
      reframeRuns.push(performance.now() - t);
    }
    const interpRuns: number[] = [];
    for (let r = 0; r < 5; r++) {
      const t = performance.now();
      interpolateRigOps(rigDoc, "rspr", {
        keyframes: {
          "0": { b0: { rotation: 0 }, b1: { rotation: 10 } },
          "12": { b0: { dy: -4, rotation: 40 }, b1: { rotation: -20 } },
        },
        easing: "ease-in-out",
        loop: true,
        lockBones: ["b7"],
      });
      interpRuns.push(performance.now() - t);
    }
    const starts: number[] = [];
    const moves: number[] = [];
    for (let r = 0; r < 4; r++) {
      const raster = spriteRaster(doc, "spr", 5 + r);
      let t = performance.now();
      const composer = frameComposer(doc, "spr", 5 + r, raster);
      starts.push(performance.now() - t);
      const out = composer.data.slice();
      const cells = new Map<number, number[]>();
      for (let k = 0; k < 200; k++) {
        cells.set(k * size + ((k * 37 + r) % size), [k % 16]);
        t = performance.now();
        for (const [key, v] of cells) composer.pixel(key % size, Math.floor(key / size), "spl7", v, out);
        moves.push(performance.now() - t);
      }
    }
    const srv = await startServer({ seed: file });
    try {
      const frames = { sizes: [] as number[], version: 0, docs: 0 };
      const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`, { maxPayload: 256 * 1024 * 1024, headers: srv.authHeaders });
      docFrames(ws, frames);
      await new Promise((ok, fail) => {
        ws.once("open", ok);
        ws.once("error", fail);
      });
      await settle(frames, 500);
      const stroke: number[] = [];
      const bytes: number[] = [];
      for (let i = 0; i < 6; i++) {
        frames.sizes.length = 0;
        const runs = Array.from({ length: 200 }, (_, k) => ({ x: (k * 37 + i) % size, y: k, values: [(k + i) % 16] }));
        stroke.push((await mcp(srv.url, "apply_ops", { ops: [{ op: "paint", id: `spl${i % 8}`, frame: i * 3, runs }] })).ms);
        await settle(frames, 300);
        bytes.push(frames.sizes.reduce((a, b) => a + b, 0));
      }
      const recolor: number[] = [];
      const recolorBytes: number[] = [];
      for (let i = 0; i < 4; i++) {
        frames.sizes.length = 0;
        const next = palette.map((e, k) => (k === 3 ? { color: `#${(40 + i * 30).toString(16)}2010` } : e));
        recolor.push((await mcp(srv.url, "apply_ops", { ops: [{ op: "update", id: "spr", props: { palette: next } }] })).ms);
        await settle(frames, 300);
        recolorBytes.push(frames.sizes.reduce((a, b) => a + b, 0));
      }
      const undo: number[] = [];
      for (let i = 0; i < 3; i++) undo.push((await mcp(srv.url, "step_history", { direction: "undo" })).ms);
      ws.close();

      // Worst-case pixelate benchmark: 8-frame 256×256 sheet (2048×256 PNG, 4× upscaled 64×64 art -> auto_grid + shared 24-color OKLab palette).
      const encodePerfPng = (w: number, h: number) => {
        const raw = Buffer.alloc((w * 3 + 1) * h);
        for (let y = 0; y < h; y++) {
          const by = y >> 2;
          const rowOff = y * (w * 3 + 1) + 1;
          for (let x = 0; x < w; x++) {
            const f = x >> 8;
            const bx = (x & 255) >> 2;
            const o = rowOff + x * 3;
            raw[o] = ((bx * 29 + by * 13 + f * 3) & 255);
            raw[o + 1] = ((bx * 11 + by * 37 + f * 5) & 255);
            raw[o + 2] = ((bx * 7 + by * 19 + f * 2) & 255);
          }
        }
        const crc = (buf: Buffer) => {
          let c = ~0;
          for (const byte of buf) {
            c ^= byte;
            for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
          }
          return ~c >>> 0;
        };
        const chunk = (type: string, data: Buffer) => {
          const head = Buffer.alloc(8);
          head.writeUInt32BE(data.length, 0);
          head.write(type, 4, "latin1");
          const tail = Buffer.alloc(4);
          tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
          return Buffer.concat([head, data, tail]);
        };
        const ihdr = Buffer.alloc(13);
        ihdr.writeUInt32BE(w, 0);
        ihdr.writeUInt32BE(h, 4);
        ihdr.set([8, 2, 0, 0, 0], 8);
        return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
      };
      const pixSheet = encodePerfPng(2048, 256);
      const pixelateRuns: number[] = [];
      for (let r = 0; r < 3; r++) {
        const t = performance.now();
        const resp = await srv.fetch(`/api/sprite/import?name=PerfSheet.png&pixelate=auto_grid&sliceWidth=256&sliceHeight=256&maxColors=24&sharedPalette=true`, {
          method: "POST",
          body: new Uint8Array(pixSheet),
        });
        if (!resp.ok) throw new Error(`pixelate perf failed: ${resp.status} ${await resp.text()}`);
        await resp.json();
        pixelateRuns.push(performance.now() - t);
      }

      const strokeMs = median(stroke.slice(1));
      const strokeBytes = median(bytes.slice(1));
      notes.sprite = { scrubMedianMs: median(scrub), scrubP95Ms: percentile(scrub, 0.95), rigScrubMedianMs: median(rigScrub), rigScrubP95Ms: percentile(rigScrub, 0.95), rotSpriteMedianMs: median(rotRigScrub), rotSpriteP95Ms: percentile(rotRigScrub, 0.95), onionMedianMs: median(onionScrub), onionP95Ms: percentile(onionScrub, 0.95), auditMs: auditRuns, reframeMs: reframeRuns, interpMs: interpRuns, pixelateMs: pixelateRuns, strokeMs: stroke, strokeWsBytes: bytes, undoMs: undo, layerChars: JSON.stringify(layers[0]!.cels).length, previewStartMs: starts, previewMoveP95Ms: percentile(moves, 0.95), recolorMs: recolor, recolorWsBytes: recolorBytes };
      assertWithinBudgets([
        record("spriteScrubFrameMs", percentile(scrub, 0.95)),
        record("spriteRigScrubFrameMs", percentile(rigScrub, 0.95)),
        record("spriteRotSpriteFrameMs", percentile(rotRigScrub, 0.95)),
        record("spriteOnionFrameMs", percentile(onionScrub, 0.95)),
        record("spriteAuditMs", median(auditRuns)),
        record("spriteReframeMs", median(reframeRuns)),
        record("spriteRigInterpolateMs", median(interpRuns)),
        record("spritePixelateMs", median(pixelateRuns)),
        record("spriteStrokeMs", strokeMs),
        record("spriteStrokeWsBytes", strokeBytes),
        record("spritePreviewStartMs", median(starts.slice(1))),
        record("spritePreviewMoveMs", percentile(moves, 0.95)),
        record("spritePaletteMs", median(recolor.slice(1))),
        record("spritePaletteWsBytes", median(recolorBytes.slice(1))),
      ]);
    } finally {
      await srv.stop();
      await rm(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it.skipIf(browserOnly)("slow-tab: a slow consumer ends on the latest version", async () => {
    const dir = await mkdtemp(join(tmpdir(), "paprika-perf-slow-"));
    const rnd = () => Array.from({ length: 4000 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
    const nodes: Record<string, unknown> = { pg: { id: "pg", type: "page", name: "Fat", parentId: null, children: [] as string[] } };
    for (let i = 0; i < 250; i++) {
      const id = `n${i}`;
      nodes[id] = { id, type: "rect", name: id, parentId: "pg", x: i * 10, y: 0, width: 8, height: 8, notes: rnd() };
      (nodes.pg as { children: string[] }).children.push(id);
    }
    const file = join(dir, "fat.paprika.json");
    await writeFile(file, JSON.stringify({ format: "paprika/1", id: "perffat001", name: "Fat", tokens: {}, rootIds: ["pg"], nodes }));
    const fat = await startServer({ seed: file });
    try {
      const frames = { sizes: [] as number[], version: 0, docs: 0 };
      const ws = new WebSocket(`${fat.url.replace("http", "ws")}/ws`, { maxPayload: 256 * 1024 * 1024, headers: fat.authHeaders });
      docFrames(ws, frames);
      await new Promise((ok, fail) => {
        ws.once("open", ok);
        ws.once("error", fail);
      });
      await settle(frames, 500);
      (ws as unknown as { _socket: { pause(): void; resume(): void } })._socket.pause();
      const writes = 150;
      await Promise.all(
        Array.from({ length: 5 }, async (_, a) => {
          for (let i = 0; i < writes / 5; i++) await mcp(fat.url, "update_nodes", { updates: [{ id: `n${(a * 30 + i) % 250}`, props: { opacity: 0.5 + (i % 5) / 10 } }] }, `agent-${a}`);
        }),
      );
      const final = await fat.version();
      (ws as unknown as { _socket: { resume(): void } })._socket.resume();
      await settle(frames, 1500, 60_000);
      ws.close();
      notes.slowTab = { finalVersion: final, lastVersionSeen: frames.version, framesReceived: frames.sizes.length };
      assertWithinBudgets([record("slowTabVersionLag", final - frames.version)]);
    } finally {
      await fat.stop();
      await rm(dir, { recursive: true, force: true });
    }
  }, 240_000);

  describe.skipIf(!hasWeb)("browser", () => {
    const incoming = new WeakMap<Page, { snapshots: number; writes: number }>();

    const open = async (srv: ExternalServer, docId: string): Promise<Page> => {
      const page = await browser!.newPage({ viewport: { width: 1600, height: 1000 } });
      const seen = { snapshots: 0, writes: 0 };
      incoming.set(page, seen);
      page.on("websocket", (sock) =>
        sock.on("framereceived", (f) => {
          const p = String(f.payload);
          if (p.startsWith('{"type":"doc"')) {
            seen.snapshots++;
            seen.writes++;
          } else if (p.startsWith('{"type":"delta"')) seen.writes++;
        }),
      );
      await instrument(page);
      await pinLocale(page, "pt-BR");
      await authenticatePage(page, srv.url);
      await page.goto(`${srv.url}/w/${docId}`);
      await page.waitForSelector(`${WORLD} [data-paprika-id]`, { timeout: 120_000 });
      await page.waitForTimeout(2500);
      return page;
    };

    const wheel = async (page: Page, steps: number, dy: number, withCtrl: boolean) => {
      if (withCtrl) await page.keyboard.down("Control");
      for (let i = 0; i < steps; i++) {
        await page.mouse.wheel(0, i < steps / 2 ? dy : -dy);
        await page.waitForTimeout(16);
      }
      if (withCtrl) await page.keyboard.up("Control");
    };

    const resizeSteps = async (page: Page) => {
      const sep = page.locator('[role="separator"]').first();
      if (!(await sep.count())) return null;
      const b = (await sep.boundingBox())!;
      const x = b.x + b.width / 2;
      const y = b.y + 200;
      const raf2 = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      await page.mouse.move(x, y);
      await page.mouse.down();
      const ms: number[] = [];
      const cost = await cdpDelta(page, async () => {
        for (let i = 0; i < 5; i++) {
          const t = performance.now();
          await page.mouse.move(x + (i + 1) * 6, y);
          await raf2();
          ms.push(performance.now() - t);
        }
      });
      await page.mouse.up();
      return { ms: median(ms), cost };
    };

    // Alt held with a node selected: each step moves the pointer onto another node, so the measure finds a new target and places its lines.
    const measureSteps = async (page: Page) => {
      const raf2 = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      const points = await page.evaluate(
        (world) => {
          const vp = document.querySelector('[data-testid="viewport"]')!.getBoundingClientRect();
          const seen = new Set<string>();
          const out: { x: number; y: number }[] = [];
          for (const el of document.querySelectorAll<HTMLElement>(`${world} [data-paprika-id]`)) {
            const nid = el.dataset.paprikaId!;
            const r = el.getBoundingClientRect();
            if (seen.has(nid) || r.width < 4 || r.height < 4) continue;
            const x = r.x + 2, y = r.y + 2;
            if (x < vp.left || y < vp.top || x > vp.right || y > vp.bottom) continue;
            if (document.elementFromPoint(x, y)?.closest("[data-paprika-id]") !== el) continue;
            seen.add(nid);
            out.push({ x, y });
            if (out.length === 13) break;
          }
          return out;
        },
        WORLD,
      );
      if (points.length < 5) return null;
      const [first, ...rest] = points;
      await page.keyboard.down("Control");
      await page.mouse.click(first!.x, first!.y);
      await page.keyboard.up("Control");
      await page.keyboard.down("Alt");
      const ms: number[] = [];
      let shown = 0;
      const cost = await cdpDelta(page, async () => {
        for (const p of rest) {
          const t = performance.now();
          await page.mouse.move(p.x, p.y);
          await raf2();
          ms.push(performance.now() - t);
          if (await page.getByTestId("measure").count()) shown++;
        }
      });
      await page.keyboard.up("Alt");
      await page.keyboard.press("Escape");
      expect(shown, "the measure showed while Alt was held").toBeGreaterThan(0);
      return { ms: median(ms), cost };
    };

    const canvasMetrics = async (page: Page, srv: ExternalServer, textId: string) => {
      const vp = (await page.getByTestId("viewport").boundingBox())!;
      await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
      const commits = () => page.evaluate(() => (window as any).__commits as number);
      // The camera must actually move under the wheel: a gesture the app ignores would pass every frame budget for nothing.
      await page.evaluate((world) => {
        const w = window as any;
        w.__camera = 0;
        new MutationObserver((records) => void (w.__camera += records.length)).observe(document.querySelector(world)!, { attributes: true, attributeFilter: ["style"] });
      }, WORLD);
      const gesture = async (steps: number, dy: number, withCtrl: boolean) => {
        const c0 = await commits();
        const camera0 = await page.evaluate(() => (window as any).__camera as number);
        let cost: Awaited<ReturnType<typeof cdpDelta>> | undefined;
        const frames = await measureFrames(page, async () => {
          cost = await cdpDelta(page, () => wheel(page, steps, dy, withCtrl));
        });
        expect(await page.evaluate(() => (window as any).__camera as number), "the wheel moved the camera").toBeGreaterThan(camera0);
        return { ...frames, cost: cost!, commits: (await commits()) - c0 };
      };
      log("pan");
      const pan = await gesture(60, 40, false);
      log("zoom");
      const zoom = await gesture(40, 30, true);
      log("resize");
      const resize = await resizeSteps(page);
      log("measure");
      const measure = await measureSteps(page);
      log("write");
      let cost: Awaited<ReturnType<typeof cdpDelta>> | undefined;
      const write = await longTasks(page, async () => {
        cost = await cdpDelta(page, async () => {
          const seen = incoming.get(page)!;
          const before = seen.writes;
          await mcp(srv.url, "update_nodes", { updates: [{ id: textId, props: { opacity: 0.9 } }] });
          const start = Date.now();
          while (seen.writes === before && Date.now() - start < 60_000) await page.waitForTimeout(50);
          await page.waitForTimeout(2500);
        });
      });
      return { writeCost: cost, frameP95: Math.max(pan.p95, zoom.p95), pan, zoom, resize, measure, longestTask: write.maxMs, longTaskCount: write.count };
    };

    let heavyPage: Page;
    let heavyMetrics: Awaited<ReturnType<typeof canvasMetrics>>;
    let smallMetrics: Awaited<ReturnType<typeof canvasMetrics>>;

    it("tab: p95 frame, panel resize step and script time on one incoming write", async () => {
      log("open small");
      const smallPage = await open(small, (await small.doc()).id);
      smallMetrics = await canvasMetrics(smallPage, small, smallTextId);
      await smallPage.close();
      log("open heavy");
      heavyPage = await open(heavy, worst.doc.id);
      const opened = incoming.get(heavyPage)!.snapshots;
      notes.heavyDom = await heavyPage.evaluate((world) => ({ nodes: document.querySelectorAll(`${world} [data-paprika-id]`).length, all: document.querySelectorAll("*").length }), WORLD);
      heavyMetrics = await canvasMetrics(heavyPage, heavy, plainTextId);
      notes.browser = { small: smallMetrics, heavy: heavyMetrics };
      const reportOnly = isWebKit();
      const rs = [record("wsSnapshotsOnOpen", opened, undefined, { reportOnly }), record("frameP95Ms", heavyMetrics.frameP95, smallMetrics.frameP95, { reportOnly })];
      if (supportsCDP()) rs.push(record("tabWriteScriptMs", heavyMetrics.writeCost!.scriptMs, smallMetrics.writeCost!.scriptMs, { reportOnly }));
      if (heavyMetrics.resize !== null && smallMetrics.resize !== null) rs.push(record("panelResizeStepMs", heavyMetrics.resize.ms, smallMetrics.resize.ms, { reportOnly }));
      if (heavyMetrics.measure !== null && smallMetrics.measure !== null) rs.push(record("altMeasureStepMs", heavyMetrics.measure.ms, smallMetrics.measure.ms, { reportOnly }));
      assertWithinBudgets(rs);
    }, 420_000);

    const agentBuildVisibleMs = async (page: Page, srv: ExternalServer, parentId: string | undefined, id: string) => {
      const kids = Array.from({ length: 199 }, (_, i) => ({ type: "rect", id: `${id}-${i}`, name: `r${i}`, width: 20, height: 20, fill: "#e11d48" }));
      const t = Date.now();
      await mcp(srv.url, "create_nodes", {
        ...(parentId ? { parentId } : {}),
        nodes: [{ type: "frame", id, name: "perf", x: 0, y: -900, width: 600, height: 400, fill: "#ffffff", layout: { mode: "row", wrap: true, gap: 4, padding: 8 }, children: kids }],
      });
      await page.waitForFunction(
        ([prefix, world]) => {
          const els = document.querySelectorAll<HTMLElement>(`${world} [data-paprika-id^="${prefix}"]`);
          if (els.length !== 200) return false;
          for (const el of els) {
            const cs = getComputedStyle(el);
            if (cs.opacity !== "1" || (el.dataset.paprikaId !== prefix && cs.backgroundColor !== "rgb(225, 29, 72)")) return false;
          }
          return true;
        },
        [id, WORLD] as const,
        { timeout: 120_000, polling: "raf" },
      );
      const visibleMs = Date.now() - t;
      await mcp(srv.url, "delete_nodes", { ids: [id] });
      return visibleMs;
    };

    it("agent-build: a 200-node frame created by an agent is fully visible", async () => {
      const smallPage = await open(small, (await small.doc()).id);
      const smallMs = await agentBuildVisibleMs(smallPage, small, undefined, "perfs");
      await smallPage.close();
      const heavyMs = await agentBuildVisibleMs(heavyPage, heavy, worst.heavyPageId, "perfb");
      await heavyPage.close();
      notes.agentBuildVisible = { smallMs, heavyMs };
      const reportOnly = isWebKit();
      assertWithinBudgets([record("agentNodeVisibleSmallMs", smallMs, undefined, { reportOnly }), record("agentNodeVisibleMs", heavyMs, undefined, { reportOnly })]);
    }, 240_000);

    it("layers-5k: 5,000-node layer tree mounts fast and handles collapse, rename and scroll within budget", async () => {
      const dir = await mkdtemp(join(tmpdir(), "paprika-perf-layers5k-"));
      let doc = createDocument("Layers5k", "perflayers5k");
      const children: Record<string, unknown>[] = [];
      for (let f = 0; f < 250; f++) {
        const kids = [];
        for (let c = 0; c < 19; c++) {
          kids.push({
            type: "rect",
            id: `f${f}_r${c}`,
            name: `Rect ${f}-${c}`,
            x: (c % 5) * 24,
            y: Math.floor(c / 5) * 24,
            width: 20,
            height: 20,
            fill: "#3b82f6",
          });
        }
        children.push({
          type: "frame",
          id: `f${f}`,
          name: `Frame ${f}`,
          x: (f % 10) * 160,
          y: Math.floor(f / 10) * 140,
          width: 140,
          height: 120,
          fill: "#ffffff",
          children: kids,
        });
      }
      doc = applyOps(doc, [{ op: "create", node: { type: "page", id: "p1", name: "Page 1", children } as never }]).doc;
      const file = join(dir, "layers5k.paprika.json");
      await writeFile(file, JSON.stringify(doc));
      const srv = await startServer({ seed: file, webRoot: webDist });
      const page = await browser!.newPage({ viewport: { width: 1600, height: 1000 } });
      try {
        await instrument(page);
        await pinLocale(page, "pt-BR");
        await authenticatePage(page, srv.url);
        await page.goto(`${srv.url}/w/${doc.id}`);
        await page.waitForSelector('[role="tree"] [data-layer-id="f0"]', { timeout: 60_000 });
        await page.waitForTimeout(500);

        // Unmount and remount the 5,000-node LayerTree in isolation (no canvas paint mixed in) to verify mount stays below the 50 ms long-task budget.
        const sectionToggle = page.getByRole("button", { name: "Camadas", exact: true });
        await sectionToggle.click();
        await page.waitForFunction(() => !document.querySelector('[role="tree"]'));
        await page.waitForTimeout(100);
        let mountCdp: Awaited<ReturnType<typeof cdpDelta>> | undefined;
        const mountLT = await longTasks(page, async () => {
          mountCdp = await cdpDelta(page, async () => {
            await sectionToggle.click();
            await page.waitForSelector('[role="tree"] [data-layer-id="f0"]', { timeout: 30_000 });
          });
        });
        const mountScriptMs = mountCdp!.scriptMs;

        const row0 = page.locator('[data-layer-id="f0"]');
        await row0.click();
        const collapseCdp = await cdpDelta(page, async () => {
          for (let i = 0; i < 6; i++) {
            await page.keyboard.press(i % 2 === 0 ? "ArrowLeft" : "ArrowRight");
            await page.waitForTimeout(40);
          }
        });
        const collapsePerToggleMs = Math.round((collapseCdp.scriptMs / 6) * 10) / 10;

        const renameCdp = await cdpDelta(page, async () => {
          for (let i = 0; i < 6; i++) {
            await srv.fetch("/api/ops", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ops: [{ op: "update", id: "f0", props: { name: `Frame 0 v${i}` } }] }),
            });
            await page.waitForFunction((n) => document.querySelector('[data-layer-id="f0"]')?.textContent?.includes(n), `Frame 0 v${i}`);
          }
        });
        const renamePerOpMs = Math.round((renameCdp.scriptMs / 6) * 10) / 10;

        // Let the debounced IndexedDB cache save finish before measuring wheel scroll frames.
        await page.waitForTimeout(1200);
        const treeBox = (await page.locator('[role="tree"]').boundingBox())!;
        await page.mouse.move(treeBox.x + 80, treeBox.y + 120);
        let scrollCdp: Awaited<ReturnType<typeof cdpDelta>> | undefined;
        const scrollFrames = await measureFrames(page, async () => {
          scrollCdp = await cdpDelta(page, async () => {
            for (let i = 0; i < 40; i++) {
              await page.mouse.wheel(0, i < 20 ? 180 : -180);
              await page.waitForTimeout(16);
            }
          });
        });

        notes.layers5k = {
          mountScriptMs,
          mountLongTaskMaxMs: Math.round(mountLT.maxMs),
          mountLongTaskCount: mountLT.count,
          collapsePerToggleMs,
          renamePerOpMs,
          scrollP95Ms: Math.round(scrollFrames.p95),
          scrollMaxMs: Math.round(scrollFrames.max),
          scrollScriptMs: scrollCdp!.scriptMs,
        };
        const reportOnly = isWebKit();
        const rs = [
          record("layers5kScrollP95Ms", Math.round(scrollFrames.p95), undefined, { reportOnly }),
        ];
        if (supportsCDP()) {
          rs.push(
            record("layers5kMountMs", mountScriptMs, undefined, { reportOnly }),
            record("layers5kCollapseMs", collapsePerToggleMs, undefined, { reportOnly }),
            record("layers5kRenameMs", renamePerOpMs, undefined, { reportOnly }),
          );
        }
        assertWithinBudgets(rs);
      } finally {
        await page.close();
        await srv.stop();
        await rm(dir, { recursive: true, force: true });
      }
    }, 180_000);
  });
});
