// BDD steps for pure-Go video export of animated frames (qa/features/video-export.feature).
// Contracts verified against PR #755:
// - server/contract/mcp.json & server/internal/server/mcp.go (render_screenshot video formats)
// - server/internal/server/video.go (GET /api/video)
// - server/internal/export/video.go (pure-Go AV1 MP4/WebM, GIF89a, animated WebP)
// - apps/web/src/components/frontends/export-dialog/video-panel.tsx & exportDialog.ts (pt-BR labels)
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { callAgentTool, ensureAgent } from "./editor-common.js";

type ToolContentBlock = {
  type?: string;
  text?: string;
  data?: string;
  mimeType?: string;
  resource?: { uri?: string; mimeType?: string; blob?: string };
};

type ToolResult = {
  isError?: boolean;
  content?: ReadonlyArray<ToolContentBlock>;
  structuredContent?: Record<string, unknown>;
};

type HttpVideoResponse = {
  status: number;
  contentType: string;
  contentDisposition: string;
  videoHeader: string;
  bytes: Uint8Array;
  bodyText: string;
};

type RejectedHttpCase = {
  label: string;
  status: number;
  bodyText: string;
};

type RejectedMcpCase = {
  label: string;
  rejected: boolean;
  message: string;
};

/** Maps English BDD format labels to the pt-BR button labels rendered in VideoPanel. */
const VIDEO_FORMAT_LABELS_PT = new Map<string, string>([
  ["MP4 (AV1)", "MP4 (AV1)"],
  ["WebM (AV1)", "WebM (AV1)"],
  ["Animated GIF", "GIF animado"],
  ["Animated WebP", "WebP animado"],
]);

/** Maps scenario frame names to created node IDs without dynamic bracket writes. */
function getIdMap(world: PaprikaWorld, key: "videoFrameIds" | "videoChildIds"): Map<string, string> {
  if (key === "videoFrameIds") {
    if (world.data.videoFrameIds instanceof Map) return world.data.videoFrameIds as Map<string, string>;
    const map = new Map<string, string>();
    world.data.videoFrameIds = map;
    return map;
  }
  if (world.data.videoChildIds instanceof Map) return world.data.videoChildIds as Map<string, string>;
  const map = new Map<string, string>();
  world.data.videoChildIds = map;
  return map;
}

function getStringList(world: PaprikaWorld, key: "videoCleanupFiles" | "videoCleanupDirs"): string[] {
  if (key === "videoCleanupFiles") {
    if (Array.isArray(world.data.videoCleanupFiles)) return world.data.videoCleanupFiles as string[];
    const list: string[] = [];
    world.data.videoCleanupFiles = list;
    return list;
  }
  if (Array.isArray(world.data.videoCleanupDirs)) return world.data.videoCleanupDirs as string[];
  const list: string[] = [];
  world.data.videoCleanupDirs = list;
  return list;
}

function slugifyName(name: string): string {
  const chars: string[] = [];
  for (const ch of name.toLowerCase()) {
    const code = ch.charCodeAt(0);
    const isAlpha = code >= 97 && code <= 122;
    const isDigit = code >= 48 && code <= 57;
    if (isAlpha || isDigit) chars.push(ch);
  }
  return chars.join("") || "frame";
}

function resolveTrackedFrameId(world: PaprikaWorld, name: string): string {
  const id = getIdMap(world, "videoFrameIds").get(name);
  assert.ok(id, `animated frame "${name}" was not created in this scenario`);
  return id;
}

function resolveTrackedChildId(world: PaprikaWorld, name: string): string {
  const id = getIdMap(world, "videoChildIds").get(name);
  assert.ok(id, `child node "${name}" was not created in this scenario`);
  return id;
}

async function activeWorkspaceId(world: PaprikaWorld): Promise<string> {
  const doc = (await world.doc()) as unknown as { id?: string };
  assert.ok(doc.id, "active document is missing workspace id");
  return doc.id;
}

async function callRawTool(
  world: PaprikaWorld,
  name: string,
  args: Record<string, unknown>,
): Promise<{ isError: boolean; message: string; result?: ToolResult }> {
  const client = await ensureAgent(world);
  try {
    const res = (await client.callTool({ name, arguments: args })) as ToolResult;
    const text = (res.content ?? [])
      .filter((c) => c.type === "text" && typeof c.text === "string")
      .map((c) => c.text ?? "")
      .join("\n");
    return { isError: Boolean(res.isError), message: text, result: res };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { isError: true, message };
  }
}

async function fetchVideoHttp(world: PaprikaWorld, query: URLSearchParams): Promise<HttpVideoResponse> {
  const res = await world.session!.external.fetch(`/api/video?${query.toString()}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const contentType = res.headers.get("content-type") ?? "";
  const contentDisposition = res.headers.get("content-disposition") ?? "";
  const videoHeader = res.headers.get("x-paprika-video") ?? "";
  const bodyText = res.status >= 400 ? Buffer.from(bytes).toString("utf8") : "";
  return { status: res.status, contentType, contentDisposition, videoHeader, bytes, bodyText };
}

/** Walks GIF89a blocks linearly to verify magic header, logical dimensions, and image descriptor count. */
function assertValidMultiFrameGif89a(
  bytes: Uint8Array,
  expectedWidth: number,
  expectedHeight: number,
  minFrames: number,
): void {
  assert.ok(bytes.length >= 64, `GIF payload too small (${bytes.length} bytes)`);
  const header = Buffer.from(bytes.subarray(0, 6)).toString("ascii");
  assert.equal(header, "GIF89a", `expected GIF89a header, got "${header}"`);
  const width = (bytes[6] ?? 0) | ((bytes[7] ?? 0) << 8);
  const height = (bytes[8] ?? 0) | ((bytes[9] ?? 0) << 8);
  assert.equal(width, expectedWidth, `GIF width ${width} !== ${expectedWidth}`);
  assert.equal(height, expectedHeight, `GIF height ${height} !== ${expectedHeight}`);

  const packed = bytes[10] ?? 0;
  let pos = 13;
  if ((packed & 0x80) !== 0) {
    const gctSize = 3 * (1 << ((packed & 0x07) + 1));
    pos += gctSize;
  }

  let frames = 0;
  while (pos < bytes.length) {
    const intro = bytes[pos++];
    if (intro === 0x3b) break; // GIF trailer
    if (intro === 0x21) {
      // Extension block: skip label + sub-blocks
      pos += 1;
      while (pos < bytes.length) {
        const subLen = bytes[pos++] ?? 0;
        if (subLen === 0) break;
        pos += subLen;
      }
      continue;
    }
    if (intro === 0x2c) {
      // Image descriptor (9 bytes) + optional local color table + LZW minimum code size + sub-blocks
      assert.ok(pos + 9 <= bytes.length, "truncated GIF image descriptor");
      const imgPacked = bytes[pos + 8] ?? 0;
      pos += 9;
      if ((imgPacked & 0x80) !== 0) {
        const lctSize = 3 * (1 << ((imgPacked & 0x07) + 1));
        pos += lctSize;
      }
      pos += 1; // LZW minimum code size
      while (pos < bytes.length) {
        const subLen = bytes[pos++] ?? 0;
        if (subLen === 0) break;
        pos += subLen;
      }
      frames += 1;
      continue;
    }
    assert.fail(`unexpected GIF block introducer 0x${(intro ?? 0).toString(16)} at offset ${pos - 1}`);
  }
  assert.ok(frames >= minFrames, `expected at least ${minFrames} GIF frames, parsed ${frames}`);
}

/** Walks RIFF/WEBP chunks linearly to verify magic header, ANIM chunk, and ANMF frame count. */
function assertValidMultiFrameWebp(bytes: Uint8Array, minFrames: number): void {
  assert.ok(bytes.length >= 64, `WebP payload too small (${bytes.length} bytes)`);
  const riff = Buffer.from(bytes.subarray(0, 4)).toString("ascii");
  const webp = Buffer.from(bytes.subarray(8, 12)).toString("ascii");
  assert.equal(riff, "RIFF", `expected RIFF header, got "${riff}"`);
  assert.equal(webp, "WEBP", `expected WEBP signature at offset 8, got "${webp}"`);

  let pos = 12;
  let hasAnim = false;
  let anmfCount = 0;
  while (pos + 8 <= bytes.length) {
    const fourCC = Buffer.from(bytes.subarray(pos, pos + 4)).toString("ascii");
    const size =
      ((bytes[pos + 4] ?? 0) |
        ((bytes[pos + 5] ?? 0) << 8) |
        ((bytes[pos + 6] ?? 0) << 16) |
        ((bytes[pos + 7] ?? 0) << 24)) >>>
      0;
    pos += 8;
    if (fourCC === "ANIM") hasAnim = true;
    if (fourCC === "ANMF") anmfCount += 1;
    pos += size + (size % 2);
  }
  assert.ok(hasAnim, "animated WebP payload is missing the ANIM chunk");
  assert.ok(anmfCount >= minFrames, `expected at least ${minFrames} ANMF chunks in animated WebP, got ${anmfCount}`);
}

/** Verifies faststart ISO BMFF MP4 container with AV1 codec boxes (ftyp, av01, av1C, vide, moov < mdat). */
function assertValidFaststartAv1Mp4(bytes: Uint8Array): void {
  assert.ok(bytes.length >= 64, `MP4 payload too small (${bytes.length} bytes)`);
  const buf = Buffer.from(bytes);
  const ftyp = buf.subarray(4, 8).toString("ascii");
  assert.equal(ftyp, "ftyp", `expected ISO BMFF "ftyp" at offset 4, got "${ftyp}"`);
  assert.ok(buf.includes(Buffer.from("av01")), "MP4 payload is missing av01 sample entry");
  assert.ok(buf.includes(Buffer.from("av1C")), "MP4 payload is missing av1C codec configuration box");
  assert.ok(buf.includes(Buffer.from("vide")), "MP4 payload is missing vide handler");
  const moovIdx = buf.indexOf(Buffer.from("moov"));
  const mdatIdx = buf.indexOf(Buffer.from("mdat"));
  assert.ok(moovIdx > 0 && mdatIdx > 0, `MP4 payload missing moov (${moovIdx}) or mdat (${mdatIdx})`);
  assert.ok(moovIdx < mdatIdx, `expected faststart MP4 with moov (${moovIdx}) before mdat (${mdatIdx})`);
}

/** Verifies WebM EBML header (0x1A 0x45 0xDF 0xA3), webm doctype, and V_AV1 codec ID. */
function assertValidAv1Webm(bytes: Uint8Array): void {
  assert.ok(bytes.length >= 32, `WebM payload too small (${bytes.length} bytes)`);
  assert.equal(bytes[0], 0x1a, `expected EBML byte 0 = 0x1a, got 0x${(bytes[0] ?? 0).toString(16)}`);
  assert.equal(bytes[1], 0x45, `expected EBML byte 1 = 0x45, got 0x${(bytes[1] ?? 0).toString(16)}`);
  assert.equal(bytes[2], 0xdf, `expected EBML byte 2 = 0xdf, got 0x${(bytes[2] ?? 0).toString(16)}`);
  assert.equal(bytes[3], 0xa3, `expected EBML byte 3 = 0xa3, got 0x${(bytes[3] ?? 0).toString(16)}`);
  const buf = Buffer.from(bytes);
  assert.ok(buf.includes(Buffer.from("webm")), "WebM payload is missing webm DocType");
  assert.ok(buf.includes(Buffer.from("V_AV1")), "WebM payload is missing V_AV1 codec ID");
}

async function pollUntil(fn: () => Promise<void>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      await fn();
      return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw lastErr;
}

// ---------------------------------------------------------------- Cleanup hook

After({ tags: "@video-export" }, async function (this: PaprikaWorld) {
  const files = getStringList(this, "videoCleanupFiles");
  for (const filePath of files) {
    try {
      rmSync(filePath, { force: true });
    } catch (err) {
      console.error("[bdd:video-export] failed to remove exported file:", filePath, err);
    }
  }
  const dirs = getStringList(this, "videoCleanupDirs");
  for (const dirPath of dirs) {
    try {
      rmSync(dirPath, { recursive: true, force: true });
    } catch (err) {
      console.error("[bdd:video-export] failed to remove temp dir:", dirPath, err);
    }
  }
});

// ---------------------------------------------------------------- Given

Given(
  "an animated frame {string} of size {int}x{int} with duration {int} ms exists on the canvas",
  async function (this: PaprikaWorld, name: string, width: number, height: number, durationMs: number) {
    const slug = slugifyName(name);
    const frameId = `bdd-vid-${slug}`;
    const childId = `bdd-vid-${slug}-box`;
    const childName = `${name}Box`;
    const boxW = Math.max(16, Math.round(width * 0.35));
    const boxH = Math.max(16, Math.round(height * 0.35));
    const endX = Math.max(16, Math.round(width - boxW - 8));
    const endY = Math.max(12, Math.round(height - boxH - 8));

    await callAgentTool(this, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: frameId,
          name,
          x: 920,
          y: 80,
          width,
          height,
          fill: "#FBF8F3",
          animation: {
            durationMs,
            loop: true,
            tracks: [
              {
                id: "trk_1",
                nodeId: childId,
                keyframes: [
                  { atMs: 0, x: 8, y: 8, opacity: 0.3, scale: 0.9, easing: "ease-out" },
                  { atMs: durationMs, x: endX, y: endY, opacity: 1, scale: 1, easing: "spring" },
                ],
              },
            ],
          },
          children: [
            {
              type: "rect",
              id: childId,
              name: childName,
              x: 8,
              y: 8,
              width: boxW,
              height: boxH,
              fill: "#D93D26",
            },
          ],
        },
      ],
    });

    getIdMap(this, "videoFrameIds").set(name, frameId);
    getIdMap(this, "videoChildIds").set(childName, childId);
    this.data.lastVideoWidth = width;
    this.data.lastVideoHeight = height;

    await this.page.waitForSelector(`[data-canvas-world] [data-paprika-id="${frameId}"]`, {
      state: "visible",
      timeout: 15_000,
    });
  },
);

Given("the video export document snapshot was recorded", async function (this: PaprikaWorld) {
  const doc = (await this.doc()) as unknown as { nodes?: Record<string, unknown> };
  const version = await this.session!.external.version();
  this.data.videoDocVersion = version;
  this.data.videoDocNodeCount = Object.keys(doc.nodes ?? {}).length;
});

// ---------------------------------------------------------------- When (MCP & HTTP)

When(
  "the agent exports animated frame {string} via MCP render_screenshot as {string} at {int} fps",
  async function (this: PaprikaWorld, frameName: string, format: string, fps: number) {
    const rootId = resolveTrackedFrameId(this, frameName);
    const res = (await callAgentTool(this, "render_screenshot", {
      rootId,
      format,
      fps,
      scale: 1,
    })) as ToolResult;
    this.data.lastMcpVideoResult = res;
  },
);

When(
  "the agent exports animated frame {string} via MCP render_screenshot as {string} at {int} fps with loop disabled",
  async function (this: PaprikaWorld, frameName: string, format: string, fps: number) {
    const rootId = resolveTrackedFrameId(this, frameName);
    const res = (await callAgentTool(this, "render_screenshot", {
      rootId,
      format,
      fps,
      scale: 1,
      loop: false,
    })) as ToolResult;
    this.data.lastMcpVideoResult = res;
  },
);

When(
  "the agent exports animated frame {string} via MCP render_screenshot as {string} at {int} fps to path {string}",
  async function (this: PaprikaWorld, frameName: string, format: string, fps: number, relPath: string) {
    const rootId = resolveTrackedFrameId(this, frameName);
    const res = (await callAgentTool(this, "render_screenshot", {
      rootId,
      format,
      fps,
      scale: 1,
      path: relPath,
    })) as ToolResult;
    const savedPath = res.structuredContent?.path;
    if (typeof savedPath === "string" && savedPath.length > 0) {
      getStringList(this, "videoCleanupFiles").push(savedPath);
      this.data.lastSavedVideoPath = savedPath;
    }
    this.data.lastMcpVideoResult = res;
  },
);

When(
  "the agent exports animated frame {string} via HTTP video API as {string} at {int} fps",
  async function (this: PaprikaWorld, frameName: string, format: string, fps: number) {
    const rootId = resolveTrackedFrameId(this, frameName);
    const wsId = await activeWorkspaceId(this);
    const query = new URLSearchParams({
      workspaceId: wsId,
      root: rootId,
      format,
      fps: String(fps),
      scale: "1",
    });
    this.data.lastHttpVideoResponse = await fetchVideoHttp(this, query);
  },
);

When(
  "the agent requests HTTP video export of {string} as {string} at {int} fps",
  async function (this: PaprikaWorld, frameName: string, format: string, fps: number) {
    const rootId = resolveTrackedFrameId(this, frameName);
    const wsId = await activeWorkspaceId(this);
    const query = new URLSearchParams({
      workspaceId: wsId,
      root: rootId,
      format,
      fps: String(fps),
      scale: "1",
    });
    this.data.lastHttpVideoResponse = await fetchVideoHttp(this, query);
  },
);

When(
  "the agent requests MCP render_screenshot of {string} as {string} at {int} fps",
  async function (this: PaprikaWorld, frameName: string, format: string, fps: number) {
    const rootId = resolveTrackedFrameId(this, frameName);
    this.data.lastRawMcpVideo = await callRawTool(this, "render_screenshot", {
      rootId,
      format,
      fps,
      scale: 1,
    });
  },
);

When(
  "invalid HTTP video export requests are sent for format {string}, missing root, missing frame {string}, non-frame node {string}, fps {int}, and scale {int}",
  async function (
    this: PaprikaWorld,
    badFormat: string,
    missingFrameId: string,
    childNodeName: string,
    badFps: number,
    badScale: number,
  ) {
    const validFrameId = resolveTrackedFrameId(this, "SafeCard");
    const nonFrameId = resolveTrackedChildId(this, childNodeName);
    const wsId = await activeWorkspaceId(this);

    const cases: ReadonlyArray<{ label: string; params: Record<string, string> }> = [
      { label: `format=${badFormat}`, params: { workspaceId: wsId, root: validFrameId, format: badFormat, fps: "10" } },
      { label: "missing root", params: { workspaceId: wsId, format: "mp4", fps: "10" } },
      { label: `missing frame ${missingFrameId}`, params: { workspaceId: wsId, root: missingFrameId, format: "mp4", fps: "10" } },
      { label: `non-frame ${nonFrameId}`, params: { workspaceId: wsId, root: nonFrameId, format: "mp4", fps: "10" } },
      { label: "non-animated frame login", params: { workspaceId: wsId, root: "login", format: "mp4", fps: "10" } },
      { label: `fps=${badFps}`, params: { workspaceId: wsId, root: validFrameId, format: "mp4", fps: String(badFps) } },
      { label: `scale=${badScale}`, params: { workspaceId: wsId, root: validFrameId, format: "mp4", fps: "10", scale: String(badScale) } },
    ];

    const results: RejectedHttpCase[] = [];
    for (const tc of cases) {
      const resp = await fetchVideoHttp(this, new URLSearchParams(tc.params));
      results.push({ label: tc.label, status: resp.status, bodyText: resp.bodyText });
    }
    this.data.rejectedHttpCases = results;
  },
);

When(
  "invalid MCP render_screenshot video requests are sent for format {string}, missing frame {string}, fps {int}, and fps on {string}",
  async function (
    this: PaprikaWorld,
    badFormat: string,
    missingFrameId: string,
    badFps: number,
    staticFormat: string,
  ) {
    const validFrameId = resolveTrackedFrameId(this, "SafeCard");
    const cases: ReadonlyArray<{ label: string; args: Record<string, unknown> }> = [
      { label: `format=${badFormat}`, args: { rootId: validFrameId, format: badFormat, fps: 10 } },
      { label: `missing frame ${missingFrameId}`, args: { rootId: missingFrameId, format: "mp4", fps: 10 } },
      { label: "non-animated frame login", args: { rootId: "login", format: "mp4", fps: 10 } },
      { label: `fps=${badFps}`, args: { rootId: validFrameId, format: "mp4", fps: badFps } },
      { label: `fps on ${staticFormat}`, args: { rootId: validFrameId, format: staticFormat, fps: 24 } },
    ];

    const results: RejectedMcpCase[] = [];
    for (const tc of cases) {
      const out = await callRawTool(this, "render_screenshot", tc.args);
      results.push({ label: tc.label, rejected: out.isError, message: out.message });
    }
    this.data.rejectedMcpCases = results;
  },
);

// ---------------------------------------------------------------- Then (MCP & HTTP)

Then(
  "the MCP video export succeeds with format {string}, mimeType {string}, {int} frames, {int} fps, {int} ms duration, and loop {string}",
  async function (
    this: PaprikaWorld,
    format: string,
    mimeType: string,
    frames: number,
    fps: number,
    durationMs: number,
    loopStr: string,
  ) {
    const res = this.data.lastMcpVideoResult as ToolResult | undefined;
    assert.ok(res, "no MCP video export result recorded");
    assert.ok(!res.isError, `MCP video export failed: ${JSON.stringify(res.content)}`);
    const sc = res.structuredContent;
    assert.ok(sc, "MCP video export missing structuredContent");
    assert.equal(sc.format, format);
    assert.equal(sc.mimeType, mimeType);
    assert.equal(sc.frames, frames);
    assert.equal(sc.fps, fps);
    assert.equal(sc.durationMs, durationMs);
    assert.equal(sc.loop, loopStr === "true");
    assert.equal(sc.width, this.data.lastVideoWidth);
    assert.equal(sc.height, this.data.lastVideoHeight);
    assert.ok(typeof sc.bytes === "number" && sc.bytes > 0, `expected positive byte count, got ${String(sc.bytes)}`);
  },
);

Then("the inline video payload has valid multi-frame GIF89a bytes", async function (this: PaprikaWorld) {
  const res = this.data.lastMcpVideoResult as ToolResult | undefined;
  assert.ok(res?.content, "no MCP video export content recorded");
  const imgBlock = res.content.find((c) => c.type === "image");
  assert.ok(imgBlock?.data, "MCP GIF export missing inline image block");
  assert.equal(imgBlock.mimeType, "image/gif");
  const bytes = new Uint8Array(Buffer.from(imgBlock.data, "base64"));
  assertValidMultiFrameGif89a(
    bytes,
    Number(this.data.lastVideoWidth),
    Number(this.data.lastVideoHeight),
    4,
  );
});

Then("the inline MP4 resource has valid faststart AV1 ISO BMFF headers", async function (this: PaprikaWorld) {
  const res = this.data.lastMcpVideoResult as ToolResult | undefined;
  assert.ok(res?.content, "no MCP video export content recorded");
  const resourceBlock = res.content.find((c) => c.type === "resource");
  assert.ok(resourceBlock?.resource?.blob, "MCP MP4 export missing inline resource blob");
  assert.equal(resourceBlock.resource.mimeType, "video/mp4");
  const bytes = new Uint8Array(Buffer.from(resourceBlock.resource.blob, "base64"));
  assertValidFaststartAv1Mp4(bytes);
});

Then("the saved WebM file on disk has valid EBML and V_AV1 headers", async function (this: PaprikaWorld) {
  const savedPath = this.data.lastSavedVideoPath as string | undefined;
  assert.ok(savedPath, "MCP WebM export did not report a saved disk path");
  assert.equal(existsSync(savedPath), true, `saved WebM file does not exist at ${savedPath}`);
  const bytes = new Uint8Array(readFileSync(savedPath));
  assertValidAv1Webm(bytes);
});

Then(
  "the HTTP video export succeeds with status {int}, content-type {string}, and video header {string}",
  async function (this: PaprikaWorld, status: number, contentType: string, videoHeader: string) {
    const resp = this.data.lastHttpVideoResponse as HttpVideoResponse | undefined;
    assert.ok(resp, "no HTTP video export response recorded");
    assert.equal(resp.status, status, `HTTP /api/video status ${resp.status}: ${resp.bodyText}`);
    assert.ok(
      resp.contentType.includes(contentType),
      `expected content-type containing "${contentType}", got "${resp.contentType}"`,
    );
    assert.ok(
      resp.videoHeader.includes(videoHeader),
      `expected X-Paprika-Video containing "${videoHeader}", got "${resp.videoHeader}"`,
    );
    assert.ok(
      resp.contentDisposition.includes("attachment"),
      `expected Content-Disposition attachment, got "${resp.contentDisposition}"`,
    );
  },
);

Then("the HTTP video payload has valid multi-frame animated WebP bytes", async function (this: PaprikaWorld) {
  const resp = this.data.lastHttpVideoResponse as HttpVideoResponse | undefined;
  assert.ok(resp, "no HTTP video export response recorded");
  assertValidMultiFrameWebp(resp.bytes, 4);
});

Then("the HTTP video payload has valid faststart AV1 ISO BMFF headers", async function (this: PaprikaWorld) {
  const resp = this.data.lastHttpVideoResponse as HttpVideoResponse | undefined;
  assert.ok(resp, "no HTTP video export response recorded");
  assertValidFaststartAv1Mp4(resp.bytes);
});

Then(
  "every invalid HTTP video export request returns status 400 with an actionable error message",
  async function (this: PaprikaWorld) {
    const results = (this.data.rejectedHttpCases ?? []) as RejectedHttpCase[];
    assert.ok(results.length >= 6, `expected at least 6 HTTP validation cases, got ${results.length}`);
    for (const r of results) {
      assert.equal(r.status, 400, `case "${r.label}" returned status ${r.status} instead of 400: ${r.bodyText}`);
      assert.ok(r.bodyText.trim().length > 5, `case "${r.label}" returned an empty error body`);
    }
  },
);

Then(
  "every invalid MCP video export request is rejected with an actionable error message",
  async function (this: PaprikaWorld) {
    const results = (this.data.rejectedMcpCases ?? []) as RejectedMcpCase[];
    assert.ok(results.length >= 4, `expected at least 4 MCP validation cases, got ${results.length}`);
    for (const r of results) {
      assert.equal(r.rejected, true, `MCP case "${r.label}" was not rejected`);
      assert.ok(r.message.trim().length > 5, `MCP case "${r.label}" returned an empty error message`);
    }
  },
);

Then(
  "the last HTTP video export fails with status {int} and error mentioning {string}",
  async function (this: PaprikaWorld, expectedStatus: number, needle: string) {
    const resp = this.data.lastHttpVideoResponse as HttpVideoResponse | undefined;
    assert.ok(resp, "no HTTP video export response recorded");
    assert.equal(resp.status, expectedStatus, `expected status ${expectedStatus}, got ${resp.status}: ${resp.bodyText}`);
    assert.ok(
      resp.bodyText.includes(needle),
      `expected HTTP error mentioning "${needle}", got: ${resp.bodyText}`,
    );
  },
);

Then(
  "the last MCP video export fails with an error mentioning {string}",
  async function (this: PaprikaWorld, needle: string) {
    const out = this.data.lastRawMcpVideo as { isError: boolean; message: string } | undefined;
    assert.ok(out, "no raw MCP video response recorded");
    assert.equal(out.isError, true, `expected MCP error mentioning "${needle}", but call succeeded`);
    assert.ok(
      out.message.includes(needle),
      `expected MCP error mentioning "${needle}", got: ${out.message}`,
    );
  },
);

Then("the document remains unmodified after rejected video export requests", async function (this: PaprikaWorld) {
  const doc = (await this.doc()) as unknown as { nodes?: Record<string, unknown> };
  const version = await this.session!.external.version();
  assert.equal(
    Object.keys(doc.nodes ?? {}).length,
    this.data.videoDocNodeCount,
    "document node count changed after rejected video export requests",
  );
  assert.equal(
    version,
    this.data.videoDocVersion,
    "document version changed after rejected video export requests",
  );
});

// ---------------------------------------------------------------- When / Then (Export Dialog UI, pt-BR locale)

async function selectVideoFps(world: PaprikaWorld, fps: number): Promise<void> {
  const panel = world.page.locator("[data-video-export-panel]");
  await panel.getByRole("combobox", { name: "Quadros / s (FPS)" }).click();
  await world.page.getByRole("option", { name: `${fps} fps`, exact: true }).click();
}

When("the user opens the animation timeline and clicks Export video", async function (this: PaprikaWorld) {
  await this.page.locator("[data-workspace]").focus();
  await this.page.keyboard.press("Shift+A");
  const timeline = this.page.locator("[data-animation-timeline]");
  await timeline.waitFor({ state: "visible", timeout: 10_000 });
  const exportBtn = timeline.locator("[data-timeline-export-video]");
  await exportBtn.waitFor({ state: "visible", timeout: 10_000 });
  await exportBtn.click();
  await this.page.locator("[data-video-export-panel]").waitFor({ state: "visible", timeout: 10_000 });
});

Then(
  "the Export dialog opens on the Video tab with summary containing {string}",
  async function (this: PaprikaWorld, expectedText: string) {
    const dialog = this.page.getByRole("dialog", { name: "Exportar" });
    await dialog.waitFor({ state: "visible", timeout: 5_000 });
    const videoTab = dialog.getByRole("tab", { name: "Vídeo" });
    assert.equal(await videoTab.getAttribute("aria-selected"), "true", "Vídeo tab should be selected");
    const panel = dialog.locator("[data-video-export-panel]");
    await panel.getByRole("combobox", { name: "Escala" }).waitFor({ state: "visible", timeout: 5_000 });
    await panel.getByRole("checkbox", { name: "Repetir animação em loop (herda do frame)" }).waitFor({
      state: "visible",
      timeout: 5_000,
    });
    await pollUntil(async () => {
      const text = (await panel.textContent()) ?? "";
      assert.ok(text.includes(expectedText), `video panel summary missing "${expectedText}": "${text}"`);
    });
  },
);

When("the user switches the video export format to {string}", async function (this: PaprikaWorld, formatLabel: string) {
  const ptLabel = VIDEO_FORMAT_LABELS_PT.get(formatLabel) ?? formatLabel;
  const panel = this.page.locator("[data-video-export-panel]");
  const btn = panel.getByRole("button", { name: ptLabel, exact: true });
  await btn.click();
  assert.equal(await btn.getAttribute("aria-pressed"), "true", `format button "${ptLabel}" should be pressed`);
});

Then(
  "the video export summary updates to contain {string} and the submit button names {string}",
  async function (this: PaprikaWorld, summarySnippet: string, extSnippet: string) {
    const panel = this.page.locator("[data-video-export-panel]");
    await pollUntil(async () => {
      const text = (await panel.textContent()) ?? "";
      assert.ok(text.includes(summarySnippet), `video panel summary missing "${summarySnippet}": "${text}"`);
      const btnText = (await panel.locator("[data-video-export-submit]").textContent()) ?? "";
      assert.ok(btnText.includes(extSnippet), `submit button missing "${extSnippet}": "${btnText}"`);
    });
  },
);

When(
  "the user switches the video export format to {string} and sets FPS to {int}",
  async function (this: PaprikaWorld, formatLabel: string, fps: number) {
    const ptLabel = VIDEO_FORMAT_LABELS_PT.get(formatLabel) ?? formatLabel;
    const panel = this.page.locator("[data-video-export-panel]");
    await panel.getByRole("button", { name: ptLabel, exact: true }).click();
    await selectVideoFps(this, fps);
  },
);

Then(
  "the video export summary updates to contain {string} and {string}",
  async function (this: PaprikaWorld, firstSnippet: string, secondSnippet: string) {
    const panel = this.page.locator("[data-video-export-panel]");
    await pollUntil(async () => {
      const text = (await panel.textContent()) ?? "";
      assert.ok(text.includes(firstSnippet), `video panel summary missing "${firstSnippet}": "${text}"`);
      assert.ok(text.includes(secondSnippet), `video panel summary missing "${secondSnippet}": "${text}"`);
    });
  },
);

When("the user triggers the video export download from the dialog", async function (this: PaprikaWorld) {
  const dir = mkdtempSync(join(tmpdir(), "paprika-bdd-video-"));
  getStringList(this, "videoCleanupDirs").push(dir);
  const submit = this.page.locator("[data-video-export-submit]");
  const downloadPromise = this.page.waitForEvent("download", { timeout: 30_000 });
  await submit.click();
  const download = await downloadPromise;
  const suggested = download.suggestedFilename();
  const outPath = join(dir, suggested);
  await download.saveAs(outPath);
  this.data.downloadedVideoName = suggested;
  this.data.downloadedVideoPath = outPath;
});

Then(
  "a valid {string} file with GIF89a header is downloaded",
  async function (this: PaprikaWorld, expectedFilename: string) {
    assert.equal(this.data.downloadedVideoName, expectedFilename);
    const outPath = this.data.downloadedVideoPath as string | undefined;
    assert.ok(outPath && existsSync(outPath), `downloaded file missing at ${String(outPath)}`);
    const bytes = new Uint8Array(readFileSync(outPath));
    assertValidMultiFrameGif89a(
      bytes,
      Number(this.data.lastVideoWidth),
      Number(this.data.lastVideoHeight),
      4,
    );
  },
);

Then(
  "the Export dialog opens on the Video tab with a 300-frame cap warning and disabled export button",
  async function (this: PaprikaWorld) {
    const dialog = this.page.getByRole("dialog", { name: "Exportar" });
    await dialog.waitFor({ state: "visible", timeout: 5_000 });
    const panel = dialog.locator("[data-video-export-panel]");
    await pollUntil(async () => {
      const text = (await panel.textContent()) ?? "";
      assert.ok(
        text.includes("300 quadros"),
        `expected 300-frame cap warning in pt-BR, got: "${text}"`,
      );
      const disabled = await panel.locator("[data-video-export-submit]").isDisabled();
      assert.equal(disabled, true, "video export submit button should be disabled when cap is exceeded");
    });
  },
);

When("the user sets video export FPS to {int}", async function (this: PaprikaWorld, fps: number) {
  await selectVideoFps(this, fps);
});

Then("the 300-frame cap warning clears and the video export button is enabled", async function (this: PaprikaWorld) {
  const panel = this.page.locator("[data-video-export-panel]");
  await pollUntil(async () => {
    const text = (await panel.textContent()) ?? "";
    assert.ok(
      !text.includes("excedem o limite de 300"),
      `300-frame cap warning should have cleared, got: "${text}"`,
    );
    const disabled = await panel.locator("[data-video-export-submit]").isDisabled();
    assert.equal(disabled, false, "video export submit button should be enabled after lowering FPS");
  });
});
