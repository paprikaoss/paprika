// Peças comuns dos scripts de prancha que desenham com os componentes do guia: argumentos `--chave valor`, o cliente
// MCP (SDK de packages/e2e) preso a um workspace, os atalhos de nó (texto, coluna, linha) e os PNGs da prancha.
// Só define funções: importar este arquivo não desenha nada.
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** `--chave valor` da linha de comando; sai com 2 e a linha de uso quando falta uma chave de `required`. */
export function boardArgs(usage, required = ["url", "workspace"]) {
  const args = {};
  for (let i = 2; i < process.argv.length; i += 2) {
    const k = process.argv[i];
    const v = process.argv[i + 1];
    if (!k.startsWith("--") || v === undefined || v.startsWith("--")) {
      console.error(`argumento inválido: ${k}`);
      process.exit(2);
    }
    args[k.slice(2)] = v;
  }
  if (required.some((key) => !args[key])) {
    console.error(`uso: ${usage}`);
    process.exit(2);
  }
  return args;
}

export const textOf = (r) => (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

/** Cliente MCP cujas chamadas levam sempre `workspaceId` (nunca troca o workspace ativo). */
export async function connectBoard(name, url, workspaceId) {
  const sdkPkg = join(here, "../../../packages/e2e/node_modules/@modelcontextprotocol/sdk/package.json");
  if (!existsSync(sdkPkg)) throw new Error("MCP SDK não instalado (pnpm install em packages/e2e)");
  const require = createRequire(sdkPkg);
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const client = new Client({ name, version: "0" });
  // Com login ligado, /mcp exige um token de agente (ppk_): PAPRIKA_TOKEN o leva no Authorization.
  const token = process.env.PAPRIKA_TOKEN;
  const opts = token ? { requestInit: { headers: { Authorization: `Bearer ${token}` } } } : undefined;
  await client.connect(new StreamableHTTPClientTransport(new URL(url), opts));
  const call = async (tool, a = {}) => {
    const r = await client.callTool({ name: tool, arguments: { workspaceId, ...a } });
    if (r.isError) throw new Error(`${tool}: ${textOf(r).slice(0, 800)}`);
    return r;
  };
  return { call, close: () => client.close() };
}

export const T = (name, text, o = {}) => ({ type: "text", name, text, fontFamily: "Inter", fontSize: 13, ...o });
export const rest = (o) => Object.fromEntries(["fill", "stroke", "radius", "shadow", "clip"].filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const stack = (mode, align) => (name, o, children) => ({
  type: "frame", name, width: o.w ?? "hug", height: o.h ?? "hug", ...rest(o),
  layout: { mode, gap: o.gap ?? 0, padding: o.pad ?? 0, align: o.align ?? align, justify: "start", wrap: false }, children,
});
export const col = stack("column", "start");
export const row = stack("row", "center");

/** Salva o `render_screenshot` de cada raiz em docs/en-US/assets/boards/<ticket>/ (pasta fixa, nunca vinda da linha de comando). */
export async function saveBoardShots(call, ticket, roots, fileOf) {
  const outDir = resolve(here, "../assets/boards", ticket);
  await mkdir(outDir, { recursive: true });
  for (const r of roots) {
    const shot = await call("render_screenshot", { rootId: r.id, scale: 1 });
    const img = shot.content.find((x) => x.type === "image");
    const file = join(outDir, fileOf(r));
    await writeFile(file, Buffer.from(img.data, "base64"));
    console.log(file, textOf(shot).slice(0, 120));
  }
}

/** Apaga a página `name` (se existir), cria de novo e põe cada árvore de `boards` uma abaixo da outra. */
export async function redrawBoardPage(call, name, boards) {
  const outline = textOf(await call("get_document_outline", {}));
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const m of outline.matchAll(new RegExp(`^page#([a-z0-9-]+) "${escaped}"`, "gm"))) await call("delete_nodes", { ids: [m[1]] });
  const pageId = (await call("create_page", { name })).structuredContent?.page;
  if (!pageId) throw new Error(`create_page sem id para "${name}"`);
  const roots = [];
  let y = 0;
  for (const { tree, label, ...rest } of boards) {
    const r = await call("create_nodes", { parentId: pageId, nodes: [{ ...tree, x: 0, y }], place: "none", historyLabel: label });
    const first = r.structuredContent?.created?.[0];
    const id = typeof first === "string" ? first : first?.id;
    roots.push({ id, ...rest });
    y += (await call("get_bounds", { ids: [id] })).structuredContent.boxes[id].height + 120;
  }
  return { pageId, roots };
}
