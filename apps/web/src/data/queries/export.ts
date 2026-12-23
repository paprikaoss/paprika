import { ApiError, isGatewayStatus, noServer } from "../api";

/**
 * Image export never changes the workspace the server has open (that one is shared with every other editor and with
 * the MCP agents). SVG is made in the client (`exportSVG` of `@paprika/core`, see `adapters/export.ts`). PNG, JPEG,
 * WebP, AVIF and PDF are asked of `/api/image`, which reads the workspace by its id, so any workspace can be exported
 * whichever one is open.
 */
export async function fetchImage(workspaceId: string, rootId: string | null, format: string, scale: number, signal?: AbortSignal, frame = 0): Promise<Blob> {
  const query = new URLSearchParams({ workspaceId, format, scale: String(scale) });
  if (rootId) query.set("root", rootId);
  if (frame > 0) query.set("frame", String(frame));
  return fetchFile("/api/image", query, (type) => type.startsWith("image/") || type.startsWith("application/pdf"), signal);
}

export type SpriteExportQuery = {
  id: string;
  name: string;
  format: string;
  part: "image" | "json";
  tag: string | null;
  layout: string;
  padding: number;
  scale: number;
  json: string;
  once: boolean;
  playOrder?: boolean;
  onion?: boolean;
  showRig?: boolean;
};

const spriteMimes = ["image/", "application/json", "application/zip", "text/"];

export async function fetchSprite(workspaceId: string, q: SpriteExportQuery, signal?: AbortSignal): Promise<Blob> {
  const query = new URLSearchParams({ workspaceId, id: q.id, name: q.name, format: q.format, part: q.part, layout: q.layout, padding: String(q.padding), scale: String(q.scale), json: q.json });
  if (q.tag !== null) query.set("tag", q.tag);
  if (q.once) query.set("once", "true");
  if (q.playOrder) query.set("playOrder", "true");
  if (q.onion) query.set("onion", "true");
  if (q.showRig) query.set("showRig", "true");
  return fetchFile("/api/sprite", query, (type) => spriteMimes.some((m) => type.startsWith(m)), signal);
}

export type VideoExportQuery = {
  root: string;
  format: "mp4" | "webm" | "gif" | "animated-webp";
  fps: number;
  scale: number;
  loop: boolean;
  name: string;
};

const videoMimes = ["video/", "image/"];

export async function fetchVideo(workspaceId: string, q: VideoExportQuery, signal?: AbortSignal): Promise<Blob> {
  const query = new URLSearchParams({
    workspaceId,
    root: q.root,
    format: q.format,
    fps: String(q.fps),
    scale: String(q.scale),
    loop: q.loop ? "true" : "false",
    name: q.name,
  });
  return fetchFile("/api/video", query, (type) => videoMimes.some((m) => type.startsWith(m)), signal);
}

async function fetchFile(path: string, query: URLSearchParams, accepts: (type: string) => boolean, signal?: AbortSignal): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(`${path}?${query.toString()}`, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError("network", noServer(), 0, path);
  }
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !accepts(type)) {
    if (isGatewayStatus(response.status)) throw new ApiError("network", noServer(), response.status, path);
    let message = response.statusText || `HTTP ${response.status}`;
    if (type.includes("json")) {
      const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (typeof body?.error === "string" && body.error) message = body.error;
    }
    throw new ApiError("http", message, response.status, path);
  }
  return response.blob();
}
