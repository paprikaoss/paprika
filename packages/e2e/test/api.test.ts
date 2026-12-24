import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { request } from "node:http";
import { deflateSync, inflateSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import WebSocket from "ws";
import { encodeCel, type Document as Doc, type PathNode } from "@paprika/core";
import { createAgentToken, E2E_OWNER_PASSWORD, mcpTransport, repoRoot, serverAuth, startServer, waitFor, type ExternalServer } from "./harness.js";

const rawFetch = globalThis.fetch;
function fetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  const url = String(input);
  const auth = serverAuth(url);
  if (!auth) return rawFetch(input, init);
  const headers = new Headers(init.headers);
  if (!headers.has("Cookie") && !headers.has("Authorization")) {
    const pathname = new URL(url).pathname;
    headers.set(pathname === "/mcp" ? "Authorization" : "Cookie", pathname === "/mcp" ? `Bearer ${auth.agentToken}` : auth.cookie);
  }
  return rawFetch(input, { ...init, headers });
}

type ToolResult = { isError?: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[] };

let srv: ExternalServer;
let client: Client;

beforeEach(async () => {
  srv = await startServer();
  client = new Client({ name: "parity", version: "0" });
  await client.connect(mcpTransport(srv.url));
});

afterEach(async () => {
  await client?.close();
  await srv?.stop();
});

const call = async (c: Client, name: string, args: Record<string, unknown> = {}) =>
  (await c.callTool({ name, arguments: args })) as ToolResult;
const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? "").join("\n");
const textBody = (r: ToolResult) =>
  textOf(r)
    .replace(/,\n  "workspaceId": "[^"]+"/g, "")
    .replace(/,\n  "workspaceName": "[^"]+"/g, "")
    .replace(/,\n  "changes": \{[^}]*\}/g, "");
const outlineText = (r: ToolResult) =>
  textOf(r)
    .replace(/^workspace \S+/, "workspace ID")
    .replace(/\nchanges: [^\n]*/, "");
const changeToken = expect.stringMatching(/^[0-9a-f]{16}$/);
const anyChanges = { tokens: changeToken, nodes: changeToken, pages: changeToken, assets: changeToken };
const withWorkspace = async (body: Record<string, unknown>) => {
  const doc = await srv.doc();
  return { ...body, workspaceId: doc.id, workspaceName: doc.name, changes: anyChanges };
};
const jsonOf = (r: ToolResult) => JSON.parse(r.content.find((c) => (c.text ?? "").trimStart().startsWith("{"))?.text ?? "null");
const routeHitsBox = (c: { x: number; y: number; d: string }, box: { x: number; y: number; w: number; h: number }) => {
  const body = c.d.split(" M")[0] ?? "";
  const pts = [...body.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: c.x + Number(m[1]), y: c.y + Number(m[2]) }));
  const x0 = box.x;
  const y0 = box.y;
  const x1 = box.x + box.w;
  const y1 = box.y + box.h;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    if (Math.abs(a.y - b.y) < 1e-6) {
      if (a.y <= y0 || a.y >= y1) continue;
      const lo = Math.min(a.x, b.x);
      const hi = Math.max(a.x, b.x);
      if (hi > x0 && lo < x1) return true;
    } else if (Math.abs(a.x - b.x) < 1e-6) {
      if (a.x <= x0 || a.x >= x1) continue;
      const lo = Math.min(a.y, b.y);
      const hi = Math.max(a.y, b.y);
      if (hi > y0 && lo < y1) return true;
    }
  }
  return false;
};

const outputSchema = (name: string) => {
  const contract = JSON.parse(readFileSync(join(repoRoot, "server/contract/mcp.json"), "utf8"));
  return contract.tools.find((t: { name: string }) => t.name === name).outputSchema;
};

const schemaErrors = (schema: any, value: unknown, path = ""): string[] => {
  if (!schema || typeof schema !== "object") return [];
  const errors: string[] = [];
  const types: string[] = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.length) {
    const ok = types.some((t) => {
      if (t === "null") return value === null;
      if (t === "array") return Array.isArray(value);
      if (t === "integer") return typeof value === "number" && Number.isInteger(value);
      if (t === "number") return typeof value === "number" && !Number.isNaN(value);
      return typeof value === t;
    });
    if (!ok) errors.push(`${path || "/"} expected ${types.join("|")}`);
  }
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path} not in enum`);
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, i) => errors.push(...schemaErrors(schema.items, item, `${path}/${i}`)));
  }
  if (value && typeof value === "object" && !Array.isArray(value) && schema.type === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in obj)) errors.push(`${path} missing ${key}`);
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(obj)) {
        if (!schema.properties?.[key]) errors.push(`${path} unexpected ${key}`);
      }
    }
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (key in obj) errors.push(...schemaErrors(sub, obj[key], `${path}/${key}`));
    }
  }
  return errors;
};

const assertOutput = (name: string, value: unknown) => {
  expect(schemaErrors(outputSchema(name), value), JSON.stringify(value)).toEqual([]);
};

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function encodePng(w: number, h: number, pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x, y);
      raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function pngPixel(png: Buffer, x: number, y: number): number[] {
  const idat: Buffer[] = [];
  let w = 0;
  let h = 0;
  let color = 6;
  for (let o = 8; o + 8 <= png.length; ) {
    const len = png.readUInt32BE(o);
    const type = png.subarray(o + 4, o + 8).toString();
    const data = png.subarray(o + 8, o + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      color = data[9]!;
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    o += 12 + len;
  }
  const bpp = color === 6 ? 4 : color === 2 ? 3 : 4;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const rows: Buffer[] = [];
  let i = 0;
  for (let row = 0; row < h; row++) {
    const filter = raw[i++]!;
    const cur = Buffer.alloc(stride);
    for (let c = 0; c < stride; c++) {
      const left = c >= bpp ? cur[c - bpp]! : 0;
      const up = row > 0 ? rows[row - 1]![c]! : 0;
      const ul = row > 0 && c >= bpp ? rows[row - 1]![c - bpp]! : 0;
      const v = raw[i++]!;
      let pred = 0;
      if (filter === 1) pred = left;
      else if (filter === 2) pred = up;
      else if (filter === 3) pred = Math.floor((left + up) / 2);
      else if (filter === 4) {
        const p = left + up - ul;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - ul);
        pred = pa <= pb && pa <= pc ? left : pb <= pc ? up : ul;
      }
      cur[c] = (v + pred) & 255;
    }
    rows.push(cur);
  }
  const px = x * bpp;
  return [rows[y]![px]!, rows[y]![px + 1]!, rows[y]![px + 2]!];
}

describe("API: MCP", () => {
  it("serve o contrato MCP (server/contract/mcp.json) com JSON Schema de objeto", async () => {
    const { tools } = await client.listTools();
    const contract = JSON.parse(readFileSync(join(repoRoot, "server/contract/mcp.json"), "utf8"));
    expect(tools).toEqual(contract.tools);
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "act_on_pin", "analyze_image", "apply_ops", "arrange_nodes", "combine_paths",
        "compare_reference", "create_instance", "create_library", "create_nodes", "create_page",
        "create_shape_path", "create_sprite", "create_workspace", "delete_nodes", "delete_workspace",
        "detach", "draw_diagram", "duplicate_nodes", "edit_frames", "edit_path",
        "edit_rig", "edit_sprite_meta", "export_code", "export_sprite", "find_nodes",
        "fit_to_reference", "get_bounds", "get_component", "get_design_guide", "get_design_system",
        "get_document_outline", "get_history", "get_nodes", "get_pixels", "get_rig",
        "group_nodes", "import_document", "import_font", "import_image", "import_markup",
        "import_sprite", "install_library", "lint_design", "list_libraries", "list_pins",
        "list_workspace_ops", "list_workspaces", "manage_folder", "manage_library", "manage_workspace",
        "mirror_nodes", "move_nodes", "paint_pixels", "path_info", "post_chat", "propose_tokens",
        "publish_library", "read_chat", "reframe_sprite", "release_nodes", "render_screenshot",
        "reveal_nodes", "search_components", "search_explore", "set_design_rules", "set_palette",
        "set_tokens", "shape_builder", "sql_query", "step_history", "trace_image", "update_nodes",
        "wait_for_events",
      ].sort(),
    );
    for (const t of tools) {
      expect(t.inputSchema.type).toBe("object");
      expect("execution" in t, `${t.name} must not have execution`).toBe(false);
      const ann = (t as { annotations?: Record<string, unknown> }).annotations;
      expect(ann, `${t.name} missing annotations`).toBeDefined();
      for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const) {
        expect(typeof ann?.[hint], `${t.name}.annotations.${hint}`).toBe("boolean");
      }
    }
    const annOf = (name: string) => (tools.find((t) => t.name === name) as { annotations?: Record<string, boolean> } | undefined)?.annotations;
    expect(annOf("render_screenshot")).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true });
    expect(annOf("compare_reference")).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
    expect(annOf("export_sprite")).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true });
    expect(annOf("delete_workspace")).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
    expect(annOf("manage_library")).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
    expect(annOf("import_markup")).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
    expect(annOf("sql_query")).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    expect(annOf("mirror_nodes")).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
    expect(annOf("shape_builder")).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
    expect(tools.filter((t) => (t as { annotations?: Record<string, boolean> }).annotations?.readOnlyHint).length).toBe(24);
    expect(tools.filter((t) => (t as { annotations?: Record<string, boolean> }).annotations?.openWorldHint).length).toBe(12);
    expect(client.getServerVersion()).toEqual(contract.serverInfo);
    expect(client.getInstructions()).toBe(contract.instructions);
  });

  it("componentes e instâncias", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame", id: "btn", name: "Botão", x: 10, y: 10, width: 100, height: 40, fill: "#3355ff", radius: 6,
          layout: { mode: "row", gap: 4, padding: 8 },
          children: [
            { type: "text", id: "lbl", text: "OK", color: "#ffffff", width: 50, height: 20 },
            { type: "path", id: "ico", d: "M0 0 L8 8", stroke: { color: "#ffffff", width: 1.5 } },
          ],
        },
      ],
    });
    await call(c, "create_component", { id: "btn" });
    const inst = await call(c, "create_instance", { componentId: "btn", id: "i1", scale: 1.5, overrides: { lbl: { text: "Enviar" } } });
    expect(textBody(inst)).toMatchInlineSnapshot(`
      "{
        "instance": "i1",
        "copies": {
          "lbl": "i1-0bzyiqi0vw20y4",
          "ico": "i1-1qrxohh1a842nx"
        },
        "created": [
          "i1"
        ],
        "version": 3
      }"
    `);
    const outline = await call(c, "get_document_outline", {});
    expect(outlineText(outline)).toMatchInlineSnapshot(`
      "workspace ID "doc" v3 · 6 nodes
      tokens: (none)
      renderer: none

      frame#btn "Botão" 100×40 @10,10 fill=#3355ff row gap=4 component
        text#lbl 50×20 @0,0 "OK" 16/400 color=#ffffff
        path#ico 8×8 @0,0 d="M0 0 L8 8" stroke=#ffffff/1.5
      frame#i1 "Botão" 150×60 @150,10 fill=#3355ff row gap=6 instanceOf=btn scale=1.5 overrides=1
        text#i1-0bzyiqi0vw20y4 75×30 @0,0 from=lbl "Enviar" 24/400 color=#ffffff
        path#i1-1qrxohh1a842nx 12×12 @0,0 from=ico d="M0 0 L8 8" stroke=#ffffff/2.25 viewBox=0,0,8,8
      content: x=10 y=10 w=290 h=60
      next: x=380 y=10"
    `);
    const bad = await call(c, "update_nodes", { updates: [{ id: JSON.parse(textOf(inst)).copies.lbl, props: { x: 3 } }] });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatchInlineSnapshot(`"op[0]: "i1-0bzyiqi0vw20y4" is a copy inside the instance "i1": only fill, color, text, src, alt, visible, opacity, runs can change (they become overrides); edit the component or detach it (got x)"`);
    await call(c, "update_nodes", { updates: [{ id: "lbl", props: { fontSize: 20 } }, { id: "i1", props: { fill: "#000000" } }] });
    const nodes = JSON.parse(textOf(await call(c, "get_nodes", { ids: ["i1", JSON.parse(textOf(inst)).copies.lbl] }))).nodes;
    expect(nodes).toMatchInlineSnapshot(`
      [
        {
          "children": [
            "i1-0bzyiqi0vw20y4",
            "i1-1qrxohh1a842nx",
          ],
          "clip": true,
          "fill": "#000000",
          "height": 60,
          "id": "i1",
          "instanceOf": "btn",
          "layout": {
            "align": "start",
            "gap": 6,
            "justify": "start",
            "mode": "row",
            "padding": 12,
            "wrap": false,
          },
          "locked": false,
          "name": "Botão",
          "opacity": 1,
          "overrides": {
            "btn": {
              "fill": "#000000",
            },
            "lbl": {
              "text": "Enviar",
            },
          },
          "parentId": null,
          "radius": 9,
          "rotation": 0,
          "scale": 1.5,
          "type": "frame",
          "visible": true,
          "width": 150,
          "x": 150,
          "y": 10,
        },
        {
          "color": "#ffffff",
          "fontFamily": "Inter, system-ui, sans-serif",
          "fontSize": 30,
          "fontWeight": 400,
          "height": 30,
          "id": "i1-0bzyiqi0vw20y4",
          "letterSpacing": 0,
          "lineHeight": 1.4,
          "locked": false,
          "name": "",
          "opacity": 1,
          "parentId": "i1",
          "radius": 0,
          "rotation": 0,
          "sourceId": "lbl",
          "text": "Enviar",
          "textAlign": "left",
          "type": "text",
          "visible": true,
          "width": 75,
          "x": 0,
          "y": 0,
        },
      ]
    `);
    const d = await call(c, "detach", { target: "instances", ids: ["i1"] });
    expect(textBody(d)).toMatchInlineSnapshot(`
      "{
        "detached": [
          "i1"
        ],
        "created": [],
        "version": 5
      }"
    `);
    await call(c, "step_history", { direction: "undo" });
    expect(outlineText(await call(c, "get_document_outline", { rootId: "i1" }))).toMatchInlineSnapshot(`
      "workspace ID "doc" v6 · 6 nodes
      tokens: (none)
      renderer: none

      frame#i1 "Botão" 150×60 @150,10 fill=#000000 row gap=6 instanceOf=btn scale=1.5 overrides=2
        text#i1-0bzyiqi0vw20y4 75×30 @0,0 from=lbl "Enviar" 30/400 color=#ffffff
        path#i1-1qrxohh1a842nx 12×12 @0,0 from=ico d="M0 0 L8 8" stroke=#ffffff/2.25 viewBox=0,0,8,8
      content: x=10 y=10 w=290 h=60
      next: x=380 y=10"
    `);
  });

  it("props, slots e instância aninhada", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [
        { type: "ellipse", id: "gem", width: 12, height: 12, fill: "#ff278c" },
        {
          type: "frame", id: "btn", width: 120, height: 40,
          children: [
            { type: "text", id: "lbl", text: "OK", width: 40, height: 20 },
            { type: "ellipse", id: "dot", width: 8, height: 8 },
            { type: "rect", id: "sm", width: 8, height: 8 },
            { type: "frame", id: "icon", width: 16, height: 16, children: [{ type: "rect", id: "ph", width: 16, height: 16 }] },
          ],
        },
      ],
    });
    await call(c, "create_component", {
      id: "btn",
      props: [
        { name: "label", type: "text", default: "OK" },
        { name: "disabled", type: "boolean", default: false },
        { name: "size", type: "variant", default: "md", options: ["sm", "md"] },
      ],
    });
    await call(c, "update_nodes", {
      updates: [
        { id: "lbl", props: { bind: { text: "label" } } },
        { id: "dot", props: { bind: { visible: "disabled" } } },
        { id: "sm", props: { bind: { variant: { size: "sm" } } } },
        { id: "icon", props: { slot: "icon" } },
      ],
    });
    const inst = await call(c, "create_instance", {
      componentId: "btn",
      id: "i1",
      propValues: { label: "Enviar", disabled: false, size: "md" },
      slots: { icon: ["gem"] },
    });
    const body = JSON.parse(textBody(inst));
    expect(body.copies["icon/gem"]).toBeTruthy();
    const outline = outlineText(await call(c, "get_document_outline", { rootId: "i1" }));
    expect(outline).toContain("Enviar");
    expect(outline).toContain("from=icon/gem");
    expect(outline).not.toContain("from=sm");
    expect(outline).toContain("hidden");
    await call(c, "create_nodes", {
      nodes: [{
        type: "frame", id: "card", width: 200, height: 80,
        children: [{ type: "frame", id: "btnInst", instanceOf: "btn", width: 120, height: 40 }],
      }],
    });
    await call(c, "create_component", { id: "card" });
    await call(c, "create_instance", {
      componentId: "card",
      id: "c1",
      overrides: { "btnInst/lbl": { text: "Salvar" } },
    });
    expect(outlineText(await call(c, "get_document_outline", { rootId: "c1" }))).toContain("Salvar");
  });

  it("bind na mesma transação do componente e detach de instância com bind", async () => {
    const c = client;
    const bad = await call(c, "create_nodes", {
      nodes: [{ type: "frame", id: "plain", width: 80, height: 30, children: [{ type: "rect", id: "fe-btn-press", width: 4, height: 4, bind: { visible: "pressed" } }] }],
    });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('"fe-btn-press" has a bind outside a component: none of its ancestors is a component');
    const made = await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame", id: "btn", component: true, width: 120, height: 40,
          componentProps: [
            { name: "label", type: "text", default: "OK" },
            { name: "pressed", type: "boolean", default: false },
          ],
          children: [
            { type: "text", id: "lbl", text: "OK", width: 40, height: 20, bind: { text: "label" } },
            { type: "rect", id: "fe-btn-press", width: 8, height: 8, bind: { visible: "pressed" } },
          ],
        },
      ],
    });
    expect(made.isError).toBeFalsy();
    await call(c, "create_instance", { componentId: "btn", id: "i1", propValues: { label: "Salvar", pressed: true } });
    const detached = await call(c, "detach", { target: "instances", ids: ["i1"] });
    expect(detached.isError).toBeFalsy();
    const dumpDoc = await srv.doc();
    const dump = JSON.stringify(Object.values(dumpDoc.nodes).filter((n) => n.id.startsWith("i1")));
    expect(dump).toContain("Salvar");
    expect(dump).not.toContain("instanceOf");
    expect(dump).not.toContain('"bind"');
    expect(dump).not.toContain("sourceId");
  });

  it("grupos e páginas", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame", id: "f", name: "Tela", width: 300, height: 200,
          children: [
            { type: "rect", id: "a", x: 10, y: 20, width: 30, height: 30, rotation: 30 },
            { type: "rect", id: "b", x: 60, y: 40, width: 30, height: 30 },
          ],
        },
      ],
    });
    const g = await call(c, "group_nodes", { ids: ["b", "a"], id: "g", name: "Par" });
    expect(textBody(g)).toBe('{\n  "group": "g",\n  "parents": [\n    {\n      "parentId": "f",\n      "children": [\n        "g"\n      ]\n    },\n    {\n      "parentId": "g",\n      "children": [\n        "a",\n        "b"\n      ]\n    }\n  ],\n  "created": [\n    "g"\n  ],\n  "version": 2\n}');
    const nodes = JSON.parse(textOf(await call(c, "get_nodes", { ids: ["g", "a", "b"] }))).nodes;
    expect(nodes).toMatchInlineSnapshot(`
      [
        {
          "children": [
            "a",
            "b",
          ],
          "height": 55.4904,
          "id": "g",
          "locked": false,
          "name": "Par",
          "opacity": 1,
          "parentId": "f",
          "type": "group",
          "visible": true,
          "width": 85.4904,
          "x": 4.5096,
          "y": 14.5096,
        },
        {
          "height": 30,
          "id": "a",
          "locked": false,
          "name": "",
          "opacity": 1,
          "parentId": "g",
          "radius": 0,
          "rotation": 30,
          "type": "rect",
          "visible": true,
          "width": 30,
          "x": 5.4904,
          "y": 5.4904,
        },
        {
          "height": 30,
          "id": "b",
          "locked": false,
          "name": "",
          "opacity": 1,
          "parentId": "g",
          "radius": 0,
          "rotation": 0,
          "type": "rect",
          "visible": true,
          "width": 30,
          "x": 55.4904,
          "y": 25.4904,
        },
      ]
    `);
    expect(textOf(await call(c, "group_nodes", { ids: ["g", "f"] }))).toMatch(/same parent/);
    expect(JSON.parse(textOf(await call(c, "group_nodes", { action: "ungroup", ids: ["g"] }))).released).toEqual(["a", "b"]);
    await call(c, "create_nodes", {
      parentId: "f",
      nodes: [
        { type: "rect", id: "c1", x: 120, y: 20, width: 60, height: 60, fill: "#c43d27" },
        { type: "rect", id: "c2", x: 150, y: 50, width: 60, height: 60, fill: "#1e2336" },
      ],
    });
    const combined = JSON.parse(textOf(await call(c, "combine_paths", { ids: ["c1", "c2"], operation: "union", id: "cu" })));
    expect(combined.path).toBe("cu");
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["cu"] }))).nodes[0]).toMatchObject({ type: "path", fill: "#c43d27", id: "cu" });
    expect(textOf(await call(c, "get_nodes", { ids: ["c1"] }))).toMatch(/do not exist/);
    expect(JSON.parse(textOf(await call(c, "create_page", { id: "p2", name: "Variações" }))).page).toBe("p2");
    expect(textOf(await call(c, "create_nodes", { parentId: null, nodes: [{ type: "rect", x: 1, y: 1 }] }))).toMatch(/has pages/);
    await call(c, "create_nodes", { parentId: "p2", nodes: [{ type: "rect", id: "r", width: 10, height: 10 }] });
    const outline = outlineText(await call(c, "get_document_outline"));
    expect(outline.split("\n").slice(4).join("\n").replace(/page#\w+ "Page 1"/, "page#P1").replace(/page=\w+/, "page=P1")).toMatchInlineSnapshot(`
      "page#P1
        frame#f "Tela" 300×200 @0,0
          rect#a 30×30 @10,20
          rect#b 30×30 @60,40
          path#cu 90×90 @120,20 fill=#c43d27 d="M0 0 L60 0 L60 30 L90 30 L90 90 L30 90 L30 60..."
      page#p2 "Variações"
        rect#r 10×10 @0,0
      content: page=P1 x=0 y=0 w=300 h=200
      next: x=380 y=0"
    `);
    const hist = JSON.parse(textOf(await call(c, "get_history", { limit: 4 }))).entries;
    expect(hist.map((h: { label: string }) => h.label)).toEqual(["create 2 node(s)", "combine 2 path(s)", "create page", "create 1 node(s)"]);
    await call(c, "create_nodes", {
      parentId: "p2",
      nodes: [
        { type: "ellipse", id: "bd", x: 0, y: 0, width: 100, height: 100, fill: "#c43d27" },
        { type: "rect", id: "bm", x: 20, y: 0, width: 60, height: 40, fill: "#1e2336", gradient: { type: "linear", angle: 90, stops: [{ color: "#ffffff", offset: 0 }, { color: "#000000", offset: 1 }] } },
        { type: "ellipse", id: "bh", x: 30, y: 30, width: 40, height: 40, fill: "#000000" },
      ],
    });
    const ring = JSON.parse(
      textOf(
        await call(c, "combine_paths", {
          operations: [
            { op: "union", ids: ["bd", "bm"], as: "body" },
            { op: "subtract", ids: ["body", "bh"] },
          ],
          style: { from: "bm" },
          id: "ring",
          name: "Anel",
        }),
      ),
    );
    expect(ring.path).toBe("ring");
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["ring"] }))).nodes[0]).toMatchObject({ type: "path", name: "Anel", fill: "#1e2336", fillRule: "evenodd", gradient: { type: "linear" } });
    for (const gone of ["bd", "bm", "bh"]) expect(textOf(await call(c, "get_nodes", { ids: [gone] }))).toMatch(/do not exist/);
    const bad = textOf(await call(c, "combine_paths", { operations: [{ op: "union", ids: ["ring", "nope"] }] }));
    expect(bad).toMatch(/operations\[0\] \(union\): nodes do not exist: nope/);
    await call(c, "step_history", { direction: "undo" });
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["bd", "bm", "bh"] }))).nodes.map((n: { id: string }) => n.id)).toEqual(["bd", "bm", "bh"]);
  });

  it("create_shape_path e round_path_corners geram caminhos comuns", async () => {
    const c = client;
    const made = (await call(c, "create_shape_path", {
      kind: "star", id: "st", x: 300, y: 200, points: 5, radius: 50, cornerRadius: 4, props: { fill: "#c43d27" },
    })) as ToolResult & { structuredContent?: { ids: string[]; roots: { id: string; type: string; x: number; y: number; width: number; height: number }[] } };
    assertOutput("create_shape_path", made.structuredContent);
    expect(made.structuredContent?.ids).toEqual(["st"]);
    const star = JSON.parse(textOf(await call(c, "get_nodes", { ids: ["st"] }))).nodes[0];
    expect(star).toMatchObject({ type: "path", fill: "#c43d27" });
    expect(star.d).toContain("A");
    expect(star.x + star.width / 2).toBeGreaterThan(290);
    expect(star.x + star.width / 2).toBeLessThan(310);
    const ring = (await call(c, "create_shape_path", { kind: "ring", id: "rg", x: 0, y: 0, radius: 20, thickness: 5, place: "none" })) as ToolResult & { structuredContent?: { ids: string[] } };
    expect(ring.structuredContent?.ids).toEqual(["rg"]);
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["rg"] }))).nodes[0]).toMatchObject({ x: -20, y: -20, width: 40, height: 40, fillRule: "evenodd" });
    const bad = await call(c, "create_shape_path", { kind: "ring", radius: 10, thickness: 10 });
    expect(textOf(bad)).toMatch(/hole radius/);

    const pure = (await call(c, "edit_path", { action: "round_corners", d: "M0 0 L100 0 L100 100 L0 100 Z", radius: 10 })) as ToolResult & { structuredContent?: { d: string } };
    assertOutput("edit_path", pure.structuredContent);
    expect(pure.structuredContent?.d).toBe("M10 0 L90 0 A10 10 0 0 1 100 10 L100 90 A10 10 0 0 1 90 100 L10 100 A10 10 0 0 1 0 90 L0 10 A10 10 0 0 1 10 0 Z");
    await call(c, "create_nodes", { nodes: [{ type: "path", id: "sq", x: 500, y: 0, d: "M0 0 L40 0 L40 40 L0 40 Z", fill: "#000000" }] });
    const rounded = (await call(c, "edit_path", { action: "round_corners", id: "sq", radius: 8 })) as ToolResult & { structuredContent?: unknown };
    assertOutput("edit_path", rounded.structuredContent);
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["sq"] }))).nodes[0].d).toContain("A8 8 0 0 1");
    expect(textOf(await call(c, "edit_path", { action: "round_corners", d: "M0 0 C1 1 2 2 3 3", radius: 2 }))).toMatch(/straight edges/);
  });

  it("outline_stroke troca o traço por um preenchimento e repeat_nodes cria cópias numa órbita", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame", id: "ring", x: 0, y: 0, width: 400, height: 400,
          children: [
            { type: "rect", id: "tick", x: 190, y: 20, width: 20, height: 40, fill: "#c43d27" },
            { type: "path", id: "ln", x: 100, y: 200, width: 100, height: 0, d: "M0 0 L100 0", stroke: { color: "#112233", width: 10 }, strokeCap: "butt" },
          ],
        },
      ],
    });
    const rep = (await call(c, "duplicate_nodes", { ids: ["tick"], repeat: { count: 12, mode: "radial", rotate: true } })) as ToolResult & {
      structuredContent?: { copies: string[]; ids: string[] };
    };
    assertOutput("duplicate_nodes", rep.structuredContent);
    expect(rep.structuredContent?.copies).toHaveLength(11);
    const third = JSON.parse(textOf(await call(c, "get_nodes", { ids: [rep.structuredContent!.copies[2]!] }))).nodes[0];
    expect(third).toMatchObject({ type: "rect", x: 350, y: 180, rotation: 90, parentId: "ring" });
    expect(textOf(await call(c, "duplicate_nodes", { ids: ["ring"], repeat: { count: 3, mode: "radial" } }))).toMatch(/sized frame/);

    const out = (await call(c, "edit_path", { action: "outline_stroke", id: "ln" })) as ToolResult & { structuredContent?: { id: string; bounds: { width: number; height: number } } };
    assertOutput("edit_path", out.structuredContent);
    expect(out.structuredContent).toMatchObject({ id: "ln", bounds: { x: 100, y: 195, width: 100, height: 10 } });
    const ln = JSON.parse(textOf(await call(c, "get_nodes", { ids: ["ln"] }))).nodes[0];
    expect(ln).toMatchObject({ type: "path", fill: "#112233", d: "M0 10 L100 10 L100 0 L0 0 Z" });
    expect(ln.stroke).toBeUndefined();
    expect(textOf(await call(c, "edit_path", { action: "outline_stroke", id: "ln" }))).toMatch(/no stroke/);
  });

  it("design system: get_design_system lê tokens, componentes e regras; set_design_rules grava num passo de desfazer", async () => {
    const c = client;
    await call(c, "set_tokens", { tokens: { "ds.accent": "#c43d27" }, type: "color", collection: "ds" });
    await call(c, "set_tokens", { mode: "dark", tokens: { "ds.accent": "#ff7a5c" } });
    await call(c, "create_nodes", { nodes: [{ type: "frame", id: "ds-btn", name: "Primary button", component: true, width: 120, height: 40, fill: "$ds.accent" }] });
    const before = (await c.callTool({ name: "get_design_system", arguments: {} })) as ToolResult & { structuredContent?: any };
    assertOutput("get_design_system", before.structuredContent);
    const token = before.structuredContent.tokens.find((t: any) => t.name === "ds.accent");
    expect(token).toMatchObject({ value: "#c43d27", type: "color", collection: "ds", modes: { dark: "#ff7a5c" }, source: "local" });
    expect(before.structuredContent.components.find((x: any) => x.id === "ds-btn")).toMatchObject({ name: "Primary button", width: 120, source: "local" });

    const wrote = (await c.callTool({ name: "set_design_rules", arguments: {
      rules: [
        { id: "primary", text: "Primary actions use the Primary button; one per view.", check: { kind: "prefer-component", component: "ds-btn", match: "button" } },
        { id: "colors", text: "Colors come from tokens.", check: { kind: "token-only", props: ["fill", "stroke", "color"] } },
      ],
      groups: [{ name: "Buttons", components: ["ds-btn"] }],
    } })) as ToolResult & { structuredContent?: any };
    expect(wrote.isError).toBeFalsy();
    assertOutput("set_design_rules", wrote.structuredContent);

    const after = (await c.callTool({ name: "get_design_system", arguments: { include: ["rules"] } })) as ToolResult & { structuredContent?: any };
    assertOutput("get_design_system", after.structuredContent);
    expect(after.structuredContent.version).not.toBe(before.structuredContent.version);
    expect(after.structuredContent.tokens).toBeUndefined();
    expect(after.structuredContent.rules.map((r: any) => [r.id, r.source])).toEqual([["primary", "local"], ["colors", "local"]]);
    expect(after.structuredContent.groups).toEqual([{ name: "Buttons", components: ["ds-btn"] }]);

    expect(textOf(await call(c, "set_design_rules", { rules: [{ id: "x", text: "t", check: { kind: "scale", props: ["gap"] } }] }))).toMatch(/scale check needs a collection or tokens/);
    expect(textOf(await call(c, "set_design_rules", { rules: [{ id: "nova" }] }))).toMatch(/needs a text/);

    expect(textOf(await call(c, "step_history", { direction: "undo" }))).toMatch(/"undone": true/);
    const undone = (await c.callTool({ name: "get_design_system", arguments: {} })) as ToolResult & { structuredContent?: any };
    expect(undone.structuredContent.rules).toEqual([]);
    expect(undone.structuredContent.version).toBe(before.structuredContent.version);

    const wroteFonts = (await c.callTool({
      name: "set_design_rules",
      arguments: {
        fonts: [
          { id: "display", family: "Newsreader", role: "Display", provider: "google" },
          { id: "body", family: "Inter", role: "Body", provider: "google" },
        ],
      },
    })) as ToolResult & { structuredContent?: any };
    expect(wroteFonts.isError).toBeFalsy();
    assertOutput("set_design_rules", wroteFonts.structuredContent);

    const onlyFonts = (await c.callTool({ name: "get_design_system", arguments: { include: ["fonts"] } })) as ToolResult & { structuredContent?: any };
    assertOutput("get_design_system", onlyFonts.structuredContent);
    expect(onlyFonts.structuredContent.tokens).toBeUndefined();
    expect(onlyFonts.structuredContent.fonts.map((f: any) => [f.id, f.family, f.role, f.source])).toEqual([
      ["display", "Newsreader", "Display", "local"],
      ["body", "Inter", "Body", "local"],
    ]);

    expect(textOf(await call(c, "step_history", { direction: "undo" }))).toMatch(/"undone": true/);
    const afterUndoFonts = (await c.callTool({ name: "get_design_system", arguments: { include: ["fonts"] } })) as ToolResult & { structuredContent?: any };
    expect(afterUndoFonts.structuredContent.fonts).toEqual([]);
  });

  it("semântica web e converter em caminho", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [{
        type: "frame", id: "f", width: 320, height: 180,
        children: [
          { type: "rect", id: "r", x: 10, y: 10, width: 40, height: 24, radius: 4, fill: "#112233" },
          { type: "text", id: "t", x: 60, y: 12, text: "Docs" },
        ],
      }],
    });
    const converted = JSON.parse(textOf(await call(c, "convert_to_path", { ids: ["r"] })));
    expect(converted.created).toContain("r");
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["r"] }))).nodes[0]).toMatchObject({ type: "path", id: "r", fill: "#112233" });
    expect(textOf(await call(c, "step_history", { direction: "undo" }))).toMatch(/"undone": true/);
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["r"] }))).nodes[0].type).toBe("rect");
    expect((await call(c, "set_assets", { assets: { logo: "https://example.com/a.png" } })).isError).toBeFalsy();
    expect((await call(c, "create_nodes", { parentId: "f", nodes: [{ type: "image", id: "im", src: "$logo", width: 24, height: 24, decorative: true }] })).isError).toBeFalsy();
    const missing = await call(c, "create_nodes", { parentId: "f", nodes: [{ type: "image", id: "bad", src: "$nope", width: 10, height: 10 }] });
    expect(textOf(missing)).toMatch(/does not match an asset/);
    await call(c, "update_nodes", { updates: [
      { id: "f", props: { href: "https://example.com", minWidth: 200, maxWidth: 800 } },
      { id: "t", props: { href: "/docs" } },
    ] });
    const html = textOf(await call(c, "export_code", { rootId: "f", format: "html" }));
    expect(html).toMatch(/<a /);
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('href="/docs"');
    expect(html).toContain("min-width:200px");
    expect(html).toContain('src="https://example.com/a.png"');
    expect(html).toContain('data-paprika-decorative="true"');
    const badHref = await call(c, "update_nodes", { updates: [{ id: "f", props: { href: "javascript:alert(1)" } }] });
    expect(textOf(badHref)).toMatch(/href must be/);
    await call(c, "create_nodes", { parentId: "f", nodes: [{ type: "frame", id: "inner", width: 40, height: 40 }] });
    const badWidth = await call(c, "update_nodes", { updates: [{ id: "inner", props: { minWidth: 10 } }] });
    expect(textOf(badWidth)).toMatch(/only valid on a root frame/);
  });

  it("forma com filhos vira frame com contorno: create_nodes avisa, convert_to_frame aceita oval e path e o desfazer volta exato (PAP-A-069)", async () => {
    const c = client;
    const star = "M50 0L61 35L98 35L68 57L79 91L50 70L21 91L32 57L2 35L39 35Z";
    const made = (await call(c, "create_nodes", {
      nodes: [{
        type: "frame", id: "f", width: 500, height: 300,
        children: [
          { type: "ellipse", id: "badge", x: 10, y: 10, width: 160, height: 80, fill: "#224488", children: [{ type: "text", id: "bt", text: "Novo", x: 40, y: 30 }] },
          { type: "path", id: "p", x: 200, y: 10, width: 140, height: 70, d: star, viewBox: [0, 0, 100, 100], fill: "#f0c000", stroke: { color: "#111111", width: 2 }, rotation: 10 },
          { type: "ellipse", id: "oval", x: 10, y: 150, width: 120, height: 60, fill: "#c43d27" },
        ],
      }],
    })) as ToolResult & { structuredContent?: Record<string, unknown> };
    const sc = made.structuredContent!;
    assertOutput("create_nodes", sc);
    expect(sc.converted).toEqual([{ id: "badge", from: "ellipse", contour: "ellipse" }]);
    expect((sc.warnings as string[]).join("\n")).toMatch(/"badge" was given children, so it was created as a frame with contour "ellipse"/);
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["badge", "bt"] }))).nodes).toMatchObject([
      { type: "frame", contour: "ellipse", children: ["bt"] },
      { parentId: "badge" },
    ]);
    const before = JSON.parse(textOf(await call(c, "get_nodes", { ids: ["p", "oval"] }))).nodes;
    expect((await call(c, "apply_ops", { ops: [{ op: "convert_to_frame", id: "p" }, { op: "convert_to_frame", id: "oval" }] })).isError).toBeFalsy();
    const [p, oval] = JSON.parse(textOf(await call(c, "get_nodes", { ids: ["p", "oval"] }))).nodes;
    expect(p).toMatchObject({ type: "frame", contour: "path", rotation: 10, contourPath: { d: star, viewBox: [-50, 0, 200, 100] }, stroke: { width: 1.4, position: "center" } });
    expect(oval).toMatchObject({ type: "frame", contour: "ellipse", width: 120, height: 60 });
    const svg = textOf(await call(c, "export_code", { rootId: "f", format: "svg" }));
    expect(svg).toContain(star);
    await call(c, "step_history", { direction: "undo" });
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["p", "oval"] }))).nodes).toEqual(before);
    const copyRefused = await call(c, "apply_ops", { ops: [{ op: "convert_to_frame", id: "f", adopt: [] }] });
    expect(textOf(copyRefused)).toMatch(/only a rect, ellipse or path can become a frame/);
  });

  it("alinha, distribui, envolve e revela num desfazer cada", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [{
        type: "frame", id: "f", width: 400, height: 200,
        children: [
          { type: "rect", id: "a", x: 10, y: 20, width: 40, height: 20, fill: "#c43d27" },
          { type: "rect", id: "b", x: 80, y: 50, width: 20, height: 40, fill: "#1e2336" },
          { type: "rect", id: "c", x: 140, y: 10, width: 30, height: 10, fill: "#3355ff", visible: false, locked: true },
        ],
      }],
    });
    const aligned = JSON.parse(textOf(await call(c, "arrange_nodes", { action: "align", ids: ["a", "b", "c"], edge: "left" })));
    expect(aligned.created).toEqual([]);
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["a", "b", "c"] }))).nodes.map((n: { x: number }) => n.x)).toEqual([10, 10, 10]);
    await call(c, "step_history", { direction: "undo" });
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["b"] }))).nodes[0].x).toBe(80);
    expect((await call(c, "arrange_nodes", { action: "distribute", ids: ["a", "b"], axis: "horizontal" })).isError).toBe(true);
    await call(c, "arrange_nodes", { action: "distribute", ids: ["a", "b", "c"], axis: "horizontal" });
    const wrapped = JSON.parse(textOf(await call(c, "group_nodes", { action: "wrap", ids: ["a", "b"], id: "wf", name: "Caixa" })));
    expect(wrapped.frame).toBe("wf");
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["wf", "a"] }))).nodes).toMatchObject([
      { type: "frame", id: "wf", clip: false, fill: "transparent", name: "Caixa" },
      { parentId: "wf" },
    ]);
    expect(JSON.parse(textOf(await call(c, "reveal_nodes", { kind: "hidden" }))).ids).toEqual(["c"]);
    expect(JSON.parse(textOf(await call(c, "reveal_nodes", { kind: "locked" }))).ids).toEqual(["c"]);
    await call(c, "step_history", { direction: "undo" });
    expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: ["c"] }))).nodes[0].locked).toBe(true);
    expect(JSON.parse(textOf(await call(c, "reveal_nodes", { kind: "hidden" }))).ids).toEqual([]);
  });

  it("create_nodes devolve raízes e create_page ensure reaproveita a página", async () => {
    const c = client;
    const made = (await c.callTool({
      name: "create_nodes",
      arguments: {
        nodes: [{
          type: "frame", id: "board", name: "Board", x: 12, y: 8, width: 200, height: 80,
          children: [
            { type: "text", id: "title", name: "Title", text: "Oi", width: 40, height: 16 },
            { type: "rect", id: "swatch", width: 10, height: 10 },
          ],
        }],
      },
    })) as ToolResult & { structuredContent?: { ids: string[]; roots: { id: string; name: string; type: string; x: number; y: number; width: number; height: number }[]; created: { id: string; name: string; type: string; parentId: string | null }[]; version: number } };
    const sc = made.structuredContent!;
    assertOutput("create_nodes", sc);
    expect(sc.roots).toEqual([{ id: "board", name: "Board", type: "frame", x: 12, y: 8, width: 200, height: 80 }]);
    expect(sc.ids).toEqual(["board", "title", "swatch"]);
    expect(sc.created).toEqual([
      { id: "board", name: "Board", type: "frame", parentId: null },
      { id: "title", name: "Title", type: "text", parentId: "board" },
      { id: "swatch", name: "", type: "rect", parentId: "board" },
    ]);
    expect(textOf(made)).toContain('frame#board "Board" 200×80 @12,8');
    expect(textOf(made)).not.toContain("text#title");
    const first = jsonOf(await call(c, "create_page", { name: "Interfaces", ensure: true }));
    assertOutput("create_page", first);
    const second = jsonOf(await call(c, "create_page", { name: "Interfaces", ensure: true, id: "other" }));
    assertOutput("create_page", second);
    expect(second).toMatchObject({ page: first.page, created: [], ensured: true, version: first.version });
    const pages = textOf(await call(c, "get_document_outline")).match(/page#\S+ "Interfaces"/g) ?? [];
    expect(pages).toHaveLength(1);
    const missing = await call(c, "create_page", { ensure: true });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toBe("create_page ensure requires a name");
  });

  it("fluxo completo: tokens → criar → lint → corrigir → exportar → desfazer", async () => {
    const c = client;
    await call(c, "set_tokens", { tokens: { bg: "#ffffff", ink: "#111111", faint: "#dddddd" } });
    const created = jsonOf(
      await call(c, "create_nodes", {
        nodes: [
          {
            type: "frame", id: "login", name: "Login", width: 360, height: 240, fill: "$bg",
            layout: { mode: "column", gap: 12, padding: 24 },
            children: [
              { type: "text", id: "h", text: "Entrar", fontSize: 24, fontWeight: 700, color: "$ink", width: "fill", height: "hug" },
              { type: "text", id: "sub", text: "Use seu e-mail", color: "$faint", width: "fill", height: "hug" },
            ],
          },
        ],
      }),
    );
    expect(created.ids).toEqual(["login", "h", "sub"]);
    expect(created.roots.map((n: { id: string }) => n.id)).toEqual(["login"]);
    expect(created.created.map((n: { id: string }) => n.id)).toEqual(["login", "h", "sub"]);
    const lint1 = JSON.parse(textOf(await call(c, "lint_design")));
    expect(lint1.ok).toBe(false);
    expect(lint1.issues.find((i: { rule: string }) => i.rule === "contrast").nodeId).toBe("sub");
    await call(c, "update_nodes", { updates: [{ id: "sub", props: { color: "$ink" } }] });
    expect(JSON.parse(textOf(await call(c, "lint_design"))).ok).toBe(true);
    const outline = textOf(await call(c, "get_document_outline"));
    expect(outline).toContain('frame#login "Login" 360×240');
    expect(outline).toContain("$ink=#111111");
    expect(textOf(await call(c, "export_code", { rootId: "login", format: "react" }))).toContain("export function Login()");
    expect(textOf(await call(c, "export_code", { rootId: "login", format: "html" }))).toContain('data-paprika-id="login"');
    const undo = JSON.parse(textOf(await call(c, "step_history", { direction: "undo" })));
    expect(undo).toMatchObject({ direction: "undo", applied: true, undone: true, canUndo: true, canRedo: true });
    const sub = (await srv.doc()).nodes.sub!;
    expect(sub.type === "text" && sub.color).toBe("$faint");
    const hist = JSON.parse(textOf(await call(c, "get_history", { limit: 2 }))).entries;
    expect(hist).toHaveLength(2);
    expect(hist[1]).toMatchObject({ label: "create 1 node(s)", ops: 1 });
    expect(hist[1].actor).toMatch(/^agent:/);
  });

  it("runs de texto vão no create, no get e no HTML", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [
        {
          type: "text", id: "rich", text: "Hello bold link", width: 280, height: 40,
          runs: [
            { start: 6, end: 10, fontWeight: 700, color: "#c43d27" },
            { start: 11, end: 15, italic: true, href: "https://paprika.dev", fontSize: 28 },
          ],
        },
      ],
    });
    const nodes = JSON.parse(textOf(await call(c, "get_nodes", { ids: ["rich"] }))).nodes;
    expect(nodes[0].runs).toEqual([
      { start: 6, end: 10, fontWeight: 700, color: "#c43d27" },
      { start: 11, end: 15, italic: true, href: "https://paprika.dev", fontSize: 28 },
    ]);
    const html = textOf(await call(c, "export_code", { rootId: "rich", format: "html" }));
    expect(html).toContain("font-weight:700");
    expect(html).toContain('href="https://paprika.dev"');
    expect(html).toContain("font-style:italic");
    const bad = await call(c, "update_nodes", { updates: [{ id: "rich", props: { runs: [{ start: 0, end: 99, fontWeight: 700 }] } }] });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/run ends past the text/);
  });

  it("erros voltam como isError com mensagem acionável e sem efeito colateral", async () => {
    const before = await srv.version();
    const r = await call(client, "create_nodes", { nodes: [{ type: "text", txt: "oops" }] });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe("op[0]: unknown fields for text: txt");
    expect(await srv.version()).toBe(before);
    const v = await call(client, "get_nodes", { ids: [] });
    expect(textOf(v)).toBe("MCP error -32602: Input validation error: Invalid arguments for tool get_nodes: Too small: expected array to have >=1 items at ids");
    await expect(call(client, "nope")).rejects.toThrow("MCP error -32602: Unknown tool: nope");
    const ops = await call(client, "apply_ops", { ops: [{ op: "move", id: "x" }] });
    expect(textOf(ops)).toBe(
      "MCP error -32602: Input validation error: Invalid arguments for tool apply_ops: Invalid input: expected string, received undefined at ops[0].parentId",
    );
  });

  it("path com bezier: cria só com d, valida, mede, renderiza e exporta", async () => {
    const c = client;
    const created = jsonOf(
      await call(c, "create_nodes", { nodes: [{ type: "path", id: "wave", d: "M0 40 C 30 -10 70 90 100 40", stroke: { color: "#c43d27", width: 4 } }] }),
    );
    expect(created.ids).toEqual(["wave"]);
    expect(created.roots).toHaveLength(1);
    expect(created.created[0]).toMatchObject({ id: "wave", type: "path", parentId: null });
    const node = (await srv.doc()).nodes.wave as PathNode;
    expect(node.width).toBe(100);
    expect(node.height).toBe(29);
    expect(node.y).toBeGreaterThan(10);
    const info = JSON.parse(textOf(await call(c, "path_info", { id: "wave" })));
    expect(info).toMatchObject({ segments: 2, curves: 1, closed: false });
    expect(info.bounds).toMatchObject({ x: 0, y: 0 });
    expect(info.origin).toEqual({ x: 0, y: 0 });
    expect(info.transformOrigin.x).toBe(50);
    expect(info.transformOrigin.y).toBeCloseTo(node.y + (node.height as number) / 2, 1);
    const bad = await call(c, "create_nodes", { nodes: [{ type: "path", d: "M0 0 C 10 10 20" }] });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/invalid d: number expected at position \d+/);
    expect(textOf(await call(c, "lint_design", {}))).not.toMatch(/invisible-path/);
    const tsx = textOf(await call(c, "export_code", { rootId: "wave", format: "react" }));
    expect(tsx).toMatch(/<path d="M0 [\d.]+ C ?[\d. -]+" fill="none"/);
    expect(tsx).toContain("strokeWidth={4}");
    await call(c, "step_history", { direction: "undo" });
    expect((await srv.doc()).nodes.wave).toBeUndefined();
  });

  it("edit_path move uma âncora e path_info lista os mesmos pontos", async () => {
    const c = client;
    await call(c, "create_nodes", { nodes: [{ type: "path", id: "wave2", x: 100, y: 50, d: "M0 0 L10 0 L10 10" }] });
    const info = JSON.parse(textOf(await call(c, "path_info", { id: "wave2" }))) as {
      anchors: { index: number; sub: number; at: number; x: number; y: number }[];
    };
    expect(info.anchors).toEqual([
      { index: 0, sub: 0, at: 0, x: 0, y: 0 },
      { index: 1, sub: 0, at: 1, x: 10, y: 0 },
      { index: 2, sub: 0, at: 2, x: 10, y: 10 },
    ]);
    const bare = JSON.parse(textOf(await call(c, "path_info", { d: "M0 0 C5 0 10 5 10 10" }))) as {
      anchors: { index: number; in?: { x: number; y: number } }[];
    };
    expect(bare.anchors.map((a) => a.index)).toEqual([0, 1]);
    expect(bare.anchors[1]?.in).toEqual({ x: 10, y: 5 });
    const edited = (await c.callTool({
      name: "edit_path",
      arguments: { id: "wave2", index: 0, position: { x: -5, y: -3 } },
    })) as ToolResult & { structuredContent?: { props: { d: string; x: number; y: number; width: number; height: number }; anchors: unknown; version: number } };
    expect(edited.isError).toBeFalsy();
    assertOutput("edit_path", edited.structuredContent);
    expect(edited.structuredContent?.props).toEqual({ d: "M0 0 L15 3 L15 13", x: 95, y: 47, width: 15, height: 13 });
    const again = JSON.parse(textOf(await call(c, "path_info", { id: "wave2" }))) as { anchors: unknown };
    expect(again.anchors).toEqual(edited.structuredContent?.anchors);
    const hist = JSON.parse(textOf(await call(c, "get_history", { limit: 1 }))).entries as { label: string }[];
    expect(hist[0]?.label).toBe("move point");
    const missing = await call(c, "edit_path", { id: "wave2", index: 0 });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toMatch(/pass position or handles/);
    const range = await call(c, "edit_path", { id: "wave2", index: 9, position: { x: 0, y: 0 } });
    expect(range.isError).toBe(true);
    expect(textOf(range)).toMatch(/out of range/);
    await call(c, "step_history", { direction: "undo" });
    expect(((await srv.doc()).nodes.wave2 as PathNode).d).toBe("M0 0 L10 0 L10 10");
  });

  it("get_bounds resolve auto-layout e cantos rotacionados", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [{
        type: "frame", id: "outer", x: 0, y: 0, width: 320, height: 200,
        layout: { mode: "column", gap: 8, padding: 16 },
        children: [
          {
            type: "frame", id: "inner", width: "fill", height: "hug",
            layout: { mode: "row", gap: 4, padding: 8, align: "center" },
            children: [
              { type: "rect", id: "a", width: 40, height: 20, fill: "#111" },
              { type: "rect", id: "b", width: "fill", height: 20, fill: "#222" },
              { type: "rect", id: "spin", width: 24, height: 24, rotation: 90, fill: "#333" },
            ],
          },
          { type: "path", id: "gap", d: "M40 30 L80 30 L60 70 Z", normalize: true, fill: "#c43d27" },
        ],
      }],
    });
    const bounds = JSON.parse(textOf(await call(c, "get_bounds", { ids: ["inner", "b", "spin", "gap"] })));
    expect(bounds.boxes.inner.width).toBeCloseTo(288, 0);
    expect(bounds.boxes.b.width).toBeCloseTo(288 - 16 - 40 - 24 - 8, 0);
    expect(bounds.boxes.spin.corners).toHaveLength(4);
    expect(bounds.boxes.spin.origin).toMatchObject({ x: expect.any(Number), y: expect.any(Number) });
    const gap = (await srv.doc()).nodes.gap as PathNode;
    expect(gap).toMatchObject({ x: 40, y: 30, width: 40, height: 40 });
    expect(gap.d.startsWith("M0 0") || gap.d.startsWith("M0 0 ")).toBe(true);
  });

  it("path box hugs the ink: create and update by default, normalize_paths repairs old boxes (PAP-A-034)", async () => {
    const c = client;
    await call(c, "create_nodes", {
      place: "none",
      nodes: [{
        type: "frame", id: "pbox", x: 0, y: 0, width: 600, height: 400, clip: true,
        children: [
          { type: "path", id: "pb-new", x: 0, y: 0, d: "M200 120 L260 120 L230 180 Z", fill: "#c43d27" },
          { type: "path", id: "pb-old", x: 0, y: 0, d: "M300 120 L360 120 L330 180 Z", normalize: false, fill: "#c43d27" },
        ],
      }],
    });
    let doc = await srv.doc();
    expect(doc.nodes["pb-new"]).toMatchObject({ x: 200, y: 120, width: 60, height: 60 });
    expect(doc.nodes["pb-old"]).toMatchObject({ x: 0, y: 0, width: 360, height: 180 });
    const fixed = JSON.parse(textOf(await call(c, "normalize_paths", { rootId: "pbox" })));
    expect(fixed.normalized).toEqual([
      { id: "pb-old", before: { x: 0, y: 0, width: 360, height: 180 }, after: { x: 300, y: 120, width: 60, height: 60 } },
    ]);
    expect(fixed.unchanged).toBe(1);
    doc = await srv.doc();
    expect(doc.nodes["pb-old"]).toMatchObject({ x: 300, y: 120, width: 60, height: 60 });
    await call(c, "update_nodes", { updates: [{ id: "pb-new", props: { d: "M10 300 L70 300 L40 350 Z" } }] });
    doc = await srv.doc();
    expect(doc.nodes["pb-new"]).toMatchObject({ x: 210, y: 420, width: 60, height: 50 });
    const again = JSON.parse(textOf(await call(c, "normalize_paths", {})));
    expect(again.normalized).toEqual([]);
  });

  it("get_bounds segue layout.wrap: linhas quebradas, altura hug e ids de outra página", async () => {
    const c = client;
    await call(c, "create_nodes", {
      place: "none",
      nodes: [{
        type: "frame", id: "wchips", x: 0, y: 0, width: 400, height: "hug",
        layout: { mode: "row", gap: 12, wrap: true },
        children: Array.from({ length: 11 }, (_, i) => ({ type: "rect", id: `wchip${i}`, width: 88, height: 40, fill: "#c43d27" })),
      }],
    });
    const wrapped = JSON.parse(textOf(await call(c, "get_bounds", { ids: ["wchips", "wchip3", "wchip4", "wchip10"] })));
    expect(wrapped.boxes.wchips).toMatchObject({ width: 400, height: 3 * 40 + 2 * 12 });
    expect(wrapped.boxes.wchip3).toMatchObject({ x: 3 * 100, y: 0 });
    expect(wrapped.boxes.wchip4).toMatchObject({ x: 0, y: 52 });
    expect(wrapped.boxes.wchip10).toMatchObject({ x: 200, y: 104 });
    const lint = textOf(await call(c, "lint_design", {}));
    expect(lint).not.toContain("layout-overflow");

    await call(c, "create_page", { name: "Segunda" });
    const doc = await srv.doc();
    const second = Object.values(doc.nodes).find((n) => n.type === "page" && n.name === "Segunda")!;
    await call(c, "create_nodes", {
      parentId: second.id,
      place: "none",
      nodes: [{ type: "frame", id: "other", x: 700, y: 20, width: 100, height: 60, children: [{ type: "rect", id: "otherkid", x: 5, y: 6, width: 10, height: 10 }] }],
    });
    const both = JSON.parse(textOf(await call(c, "get_bounds", { ids: ["wchips", "otherkid", second.id] })));
    expect(both.boxes.wchips).toBeDefined();
    expect(both.boxes.otherkid).toMatchObject({ x: 705, y: 26 });
    expect(both.unplaced).toEqual([{ id: second.id, reason: expect.stringContaining("page") }]);
  });

  it("layoutPositioning absolute sai do fluxo, do gap e do hug", async () => {
    const bad = await call(client, "create_nodes", { nodes: [{ type: "rect", id: "nope", layoutPositioning: "pinned" }] });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/layoutPositioning/);
    await call(client, "create_nodes", {
      place: "none",
      nodes: [{
        type: "frame", id: "arow", x: 0, y: 0, width: "hug", height: "hug",
        layout: { mode: "row", gap: 8, padding: 0 },
        children: [
          { type: "rect", id: "aa", width: 40, height: 20, fill: "#111111" },
          { type: "rect", id: "apin", width: 16, height: 16, x: 100, y: 4, fill: "#c43d27", layoutPositioning: "absolute" },
          { type: "rect", id: "ab", width: 30, height: 20, fill: "#222222" },
        ],
      }],
    });
    expect((await srv.doc()).nodes.apin).toMatchObject({ layoutPositioning: "absolute", x: 100, y: 4 });
    const bounds = JSON.parse(textOf(await call(client, "get_bounds", { ids: ["arow", "aa", "ab", "apin"] })));
    expect(bounds.boxes.arow.width).toBeCloseTo(78, 0);
    expect(bounds.boxes.arow.height).toBeCloseTo(20, 0);
    expect(bounds.boxes.aa).toMatchObject({ x: 0, y: 0 });
    expect(bounds.boxes.ab.x).toBeCloseTo(48, 0);
    expect(bounds.boxes.apin).toMatchObject({ x: 100, y: 4, width: 16, height: 16 });
    const html = textOf(await call(client, "export_code", { rootId: "arow", format: "html" }));
    expect(html).toContain('data-paprika-id="apin"');
    expect(html).toContain("left:100px");
    expect(html).toContain("position:absolute");
    await call(client, "update_nodes", { updates: [{ id: "apin", props: { layoutPositioning: null } }] });
    expect((await srv.doc()).nodes.apin).not.toHaveProperty("layoutPositioning");
    const back = JSON.parse(textOf(await call(client, "get_bounds", { ids: ["arow"] })));
    expect(back.boxes.arow.width).toBeCloseTo(102, 0);
  });

  it("constraints reposicionam o filho fora do fluxo quando o pai muda de tamanho", async () => {
    const bad = await call(client, "create_nodes", { nodes: [{ type: "rect", id: "badc", constraints: { horizontal: "stretch" } }] });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/constraints/);
    await call(client, "create_nodes", {
      place: "none",
      nodes: [{
        type: "frame", id: "cboard", x: 0, y: 0, width: 200, height: 100,
        layout: { mode: "column", gap: 0, padding: 0 },
        children: [
          { type: "rect", id: "cflow", x: 4, y: 4, width: 20, height: 10, constraints: { horizontal: "right" } },
          { type: "rect", id: "cpin", x: 140, y: 70, width: 40, height: 16, layoutPositioning: "absolute", constraints: { horizontal: "right", vertical: "bottom" } },
        ],
      }],
    });
    await call(client, "update_nodes", { updates: [{ id: "cboard", props: { width: 300, height: 160 } }] });
    const nodes = (await srv.doc()).nodes;
    expect(nodes.cpin).toMatchObject({ x: 240, y: 130, width: 40, height: 16 });
    expect(nodes.cflow).toMatchObject({ x: 4, y: 4, width: 20 });
    await call(client, "update_nodes", { updates: [{ id: "cpin", props: { constraints: null } }] });
    expect((await srv.doc()).nodes.cpin).not.toHaveProperty("constraints");
  });

  it("constraints alcançam filhos de frames fill aninhados quando o ancestral numérico muda", async () => {
    await call(client, "create_nodes", {
      place: "none",
      nodes: [{
        type: "frame", id: "nroot", x: 0, y: 0, width: 1440, height: 200,
        layout: { mode: "column", gap: 0, padding: 0 },
        children: [
          { type: "rect", id: "npin-root", x: 1380, y: 0, width: 40, height: 10, layoutPositioning: "absolute", constraints: { horizontal: "right" } },
          { type: "frame", id: "nheader", width: "fill", height: 60, children: [
            { type: "rect", id: "npin-header", x: 1380, y: 10, width: 40, height: 20, constraints: { horizontal: "right" } },
          ] },
        ],
      }],
    });
    await call(client, "update_nodes", { updates: [{ id: "nroot", props: { width: 1640 } }] });
    const nodes = (await srv.doc()).nodes;
    expect(nodes["npin-root"]).toMatchObject({ x: 1580 });
    expect(nodes["npin-header"]).toMatchObject({ x: 1580, y: 10 });
  });

  it("diagramas: draw_diagram, setas que seguem a forma, export SVG medido e undo", async () => {
    const c = client;
    const r = (await c.callTool({
      name: "draw_diagram",
      arguments: {
        nodes: [{ id: "start", text: "Start", shape: "ellipse" }, { id: "ok", text: "OK?", shape: "diamond" }, { id: "memo", text: "Note", shape: "note", x: 500, y: 0 }],
        edges: [{ from: "start", to: "ok" }, { from: "memo", to: "ok", route: "straight", dashed: true, startArrow: "arrow" }],
      },
    })) as ToolResult & { structuredContent?: unknown };
    expect(r.structuredContent).toEqual(await withWorkspace({ nodes: ["start", "ok", "memo"], edges: ["start-to-ok", "memo-to-ok"], created: ["start", "ok", "memo", "start-to-ok", "memo-to-ok"], version: 1 }));
    await call(c, "update_nodes", { updates: [{ id: "ok", props: { x: 200.5 } }] });
    const doc = await srv.doc();
    expect(doc.nodes["start-to-ok"]).toMatchObject({ x: 158, y: 38, d: "M2 2 L22.25 2 L22.25 146 L42.5 146 M30.5 152 L42.5 146 L30.5 140" });
    expect(textOf(await call(c, "get_document_outline"))).toContain("connector#memo-to-ok");
    await call(c, "update_nodes", { updates: [{ id: "start-to-ok", props: { label: "sim" } }] });
    expect(textOf(await call(c, "get_document_outline"))).toContain('label="sim"');
    const html = textOf(await call(c, "export_code", { rootId: "start-to-ok", format: "html" }));
    expect(html).toContain('paint-order="stroke"');
    expect(html).toMatch(/<text x="22.25" y="74"[^>]*>sim<\/text>/);
    const svg = textOf(await call(c, "export_code", { rootId: "memo", format: "svg" }));
    expect(svg).toContain(">Note</tspan>");
    const bad = await call(c, "draw_diagram", { nodes: [{ id: "x" }], edges: [{ from: "x", to: "nope" }] });
    expect(textOf(bad)).toBe('edges[0]: "nope" is neither a diagram node nor an existing node');
    await call(c, "step_history", { direction: "undo" });
    await call(c, "step_history", { direction: "undo" });
    await call(c, "step_history", { direction: "undo" });
    expect(Object.keys((await srv.doc()).nodes)).toEqual([]);
    const tri = (await c.callTool({
      name: "draw_diagram",
      arguments: {
        nodes: [{ id: "tip", text: "Go", shape: "triangle" }, { id: "box", text: "Next" }],
        edges: [{ from: "tip", to: "box" }],
      },
    })) as ToolResult & { structuredContent?: { nodes: string[]; edges: string[] } };
    expect(tri.isError).toBeFalsy();
    expect(tri.structuredContent?.nodes).toEqual(["tip", "box"]);
    const after = await srv.doc();
    expect(after.nodes.tip).toMatchObject({ type: "shape", shape: "triangle" });
    await call(c, "create_nodes", {
      nodes: [
        { type: "shape", id: "cyl", shape: "cylinder", x: 0, y: 400 },
        { type: "shape", id: "para", shape: "parallelogram", x: 220, y: 400 },
        { type: "shape", id: "cld", shape: "cloud", x: 440, y: 400 },
      ],
    });
    const more = await srv.doc();
    expect(more.nodes.cyl).toMatchObject({ type: "shape", shape: "cylinder", fill: "#ffffff" });
    expect(more.nodes.para).toMatchObject({ shape: "parallelogram" });
    expect(more.nodes.cld).toMatchObject({ shape: "cloud" });
    expect(after.nodes["tip-to-box"]).toMatchObject({ type: "connector", from: { nodeId: "tip" }, to: { nodeId: "box" } });
    expect((after.nodes["tip-to-box"] as { d: string }).d.startsWith("M")).toBe(true);
  });

  it("diagramas: rotas rounded e curve (PAP-B-045)", async () => {
    const c = client;
    const r = (await c.callTool({
      name: "draw_diagram",
      arguments: {
        nodes: [{ id: "a", text: "A", x: 0, y: 0 }, { id: "b", text: "B", x: 240, y: 120 }],
        edges: [
          { from: "a", to: "b", id: "round", route: "rounded", radius: 12 },
          { from: "a", to: "b", id: "bend", route: "curve", control: { x: 120, y: -40 } },
        ],
      },
    })) as ToolResult & { structuredContent?: unknown };
    expect(r.isError).toBeFalsy();
    const doc = await srv.doc();
    expect(doc.nodes.round).toMatchObject({ route: "rounded", radius: 12 });
    expect((doc.nodes.round as { d: string }).d).toContain("A");
    expect(doc.nodes.bend).toMatchObject({ route: "curve", control: { x: 120, y: -40 } });
    expect((doc.nodes.bend as { d: string }).d).toMatch(/ C/);
  });

  it("diagramas: cotovelo desvia de uma forma e relayout recalcula ids existentes (PAP-B-077)", async () => {
    const c = client;
    const drawn = await call(c, "draw_diagram", {
      nodes: [
        { id: "a", text: "A", x: 0, y: 0, width: 160, height: 80 },
        { id: "b", text: "B", x: 0, y: 300, width: 160, height: 80 },
        { id: "block", text: "X", x: 40, y: 160, width: 80, height: 40 },
      ],
      edges: [
        { from: "a", to: "b", id: "ab" },
        { from: "a", to: "b", id: "st", route: "straight" },
      ],
    });
    expect(drawn.isError).toBeFalsy();
    const box = { x: 40, y: 160, w: 80, h: 40 };
    const doc = await srv.doc();
    const elbow = doc.nodes.ab as { x: number; y: number; d: string; route: string };
    const straight = doc.nodes.st as { x: number; y: number; d: string };
    expect(elbow.route).toBe("elbow");
    expect(routeHitsBox(elbow, box)).toBe(false);
    expect(routeHitsBox(straight, box)).toBe(true);
    const before = (JSON.parse(textOf(await call(c, "get_history", { limit: 10 }))).entries as unknown[]).length;
    const again = await call(c, "draw_diagram", { relayout: true, nodes: [{ id: "a", x: 0, y: 12 }] });
    expect(again.isError).toBeFalsy();
    expect(jsonOf(again).nodes).toEqual(["a"]);
    expect((await srv.doc()).nodes.a).toMatchObject({ x: 0, y: 12 });
    expect(routeHitsBox((await srv.doc()).nodes.ab as { x: number; y: number; d: string }, box)).toBe(false);
    expect((JSON.parse(textOf(await call(c, "get_history", { limit: 10 }))).entries as unknown[]).length).toBe(before + 1);
    await call(c, "step_history", { direction: "undo" });
    expect((await srv.doc()).nodes.a).toMatchObject({ x: 0, y: 0 });
    const bad = await call(c, "draw_diagram", { relayout: true, nodes: [{ id: "ab" }] });
    expect(textOf(bad)).toContain('id "ab" is a connector; relayout only updates existing shapes');
  });

  it("vetores avançados: mirror_nodes, shape_builder e vector networks (path.network) com undo", async () => {
    const c = client;
    const mk = await call(c, "create_nodes", {
      nodes: [
        {
          type: "path",
          id: "vn",
          x: 0,
          y: 0,
          fill: "#dbeafe",
          stroke: { color: "#1d4ed8", width: 2 },
          network: {
            vertices: [
              { x: 0, y: 0 },
              { x: 80, y: 0 },
              { x: 80, y: 80 },
              { x: 0, y: 80 },
              { x: 40, y: 40 },
              { x: 120, y: 40 },
            ],
            segments: [
              { start: 0, end: 1 },
              { start: 1, end: 2 },
              { start: 2, end: 3 },
              { start: 3, end: 0 },
              { start: 4, end: 5 },
            ],
            regions: [{ loops: [[0, 1, 2, 3]] }],
          },
        },
        { type: "rect", id: "sb1", x: 0, y: 200, width: 100, height: 100, fill: "#ef4444" },
        { type: "rect", id: "sb2", x: 50, y: 200, width: 100, height: 100, fill: "#3b82f6" },
      ],
    });
    expect(mk.isError).toBeFalsy();
    const doc0 = await srv.doc();
    expect((doc0.nodes.vn as { d: string; width: number }).d).toContain("M0 0");
    expect((doc0.nodes.vn as { d: string; width: number }).width).toBe(120);

    const mir = await call(c, "mirror_nodes", { ids: ["vn"], axis: "horizontal", copy: true, gap: 10 });
    expect(mir.isError).toBeFalsy();
    const mirIds = (jsonOf(mir) as { ids: string[] }).ids;
    expect(mirIds).toHaveLength(1);
    const doc1 = await srv.doc();
    expect((doc1.nodes[mirIds[0]!] as { x: number }).x).toBe(130);

    const insp = await call(c, "shape_builder", { ids: ["sb1", "sb2"], action: "inspect" });
    expect(insp.isError).toBeFalsy();
    expect((jsonOf(insp) as { total: number }).total).toBe(3);

    const built = await call(c, "shape_builder", { ids: ["sb1", "sb2"], action: "build", remove: [1], merge: true, name: "Built" });
    expect(built.isError).toBeFalsy();
    const builtPaths = (jsonOf(built) as { paths: string[] }).paths;
    expect(builtPaths).toHaveLength(1);
    const doc2 = await srv.doc();
    expect(doc2.nodes.sb1).toBeUndefined();
    expect(doc2.nodes[builtPaths[0]!]?.type).toBe("path");

    await call(c, "step_history", { direction: "undo" });
    expect((await srv.doc()).nodes.sb1).toBeDefined();
  });

  it("diagramas: estilo desenhado à mão (handDrawn/roughness) no draw_diagram, path e export SVG", async () => {
    const c = client;
    const drawn = await call(c, "draw_diagram", {
      handDrawn: true,
      roughness: 1.4,
      nodes: [
        { id: "hd1", text: "Start", x: 0, y: 0, width: 160, height: 80 },
        { id: "hd2", text: "End", x: 260, y: 0, width: 160, height: 80 },
      ],
      edges: [{ from: "hd1", to: "hd2", id: "hd-edge", label: "go" }],
    });
    expect(drawn.isError).toBeFalsy();
    const doc = await srv.doc();
    expect(doc.nodes.hd1).toMatchObject({ handDrawn: true, roughness: 1.4 });
    expect(doc.nodes["hd-edge"]).toMatchObject({ handDrawn: true, roughness: 1.4 });
    const exported = await call(c, "export_image", { rootId: "hd1", format: "svg" });
    expect(exported.isError).toBeFalsy();
    const parsed = jsonOf(exported) as { svg?: string } | null;
    const svg = String(parsed?.svg ?? textOf(exported));
    expect(svg).toContain("<svg");
    expect(svg).toMatch(/d="M[^"]*C/);
  });

  it("Z-order numa chamada: update/move com index, um passo de desfazer, frente/fundo no pai (PAP-B-014)", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [{ type: "frame", id: "box", name: "Box", width: 300, height: 200, fill: "#ffffff", children: [
        { type: "rect", id: "z1", x: 10, y: 10, width: 50, height: 50 },
        { type: "rect", id: "z2", x: 70, y: 10, width: 50, height: 50 },
        { type: "rect", id: "z3", x: 130, y: 10, width: 50, height: 50 },
      ] }],
    });
    const box = async () => (await srv.doc()).nodes.box;
    expect(await box()).toMatchObject({ children: ["z1", "z2", "z3"] });
    await call(c, "update_nodes", { updates: [{ id: "z1", props: { index: "front", name: "top" } }] });
    expect(await box()).toMatchObject({ children: ["z2", "z3", "z1"] });
    expect((await srv.doc()).nodes.z1).toMatchObject({ name: "top" });
    const nEntries = async () => (JSON.parse(textOf(await call(c, "get_history", { limit: 10 }))).entries as unknown[]).length;
    const before = await nEntries();
    await call(c, "step_history", { direction: "undo" });
    expect(await nEntries()).toBe(before - 1);
    expect(await box()).toMatchObject({ children: ["z1", "z2", "z3"] });
    expect((await srv.doc()).nodes.z1).not.toMatchObject({ name: "top" });
    await call(c, "move_nodes", { moves: [{ id: "z3", parentId: "box", index: "back" }] });
    expect(await box()).toMatchObject({ children: ["z3", "z1", "z2"] });
    await call(c, "move_nodes", { moves: [{ id: "z3", parentId: "box", index: "forward" }] });
    expect(await box()).toMatchObject({ children: ["z1", "z3", "z2"] });
    await call(c, "update_nodes", { updates: [{ id: "z2", props: { index: 0 } }] });
    expect(await box()).toMatchObject({ children: ["z2", "z1", "z3"] });
    expect((await srv.doc()).rootIds).toEqual(["box"]);
    const bad = await call(c, "update_nodes", { updates: [{ id: "z1", props: { index: "up" } }] });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('props.index must be a number (0 is the back) or "front", "back", "forward" or "backward" (got "up")');
    const badMove = await call(c, "move_nodes", { moves: [{ id: "z1", parentId: "box", index: "up" }] });
    expect(badMove.isError).toBe(true);
    expect(await box()).toMatchObject({ children: ["z2", "z1", "z3"] });
  });

  it("move_nodes reordena páginas em rootIds (parentId: null) em um único passo de desfazer (PAP-A-225)", async () => {
    const ws = (await call(client, "create_workspace", { name: "Reorder pages" })) as ToolResult & { structuredContent: { workspace: { id: string } } };
    const wsId = ws.structuredContent.workspace.id;
    const p1 = JSON.parse(textOf(await call(client, "create_page", { workspaceId: wsId, name: "Cover" }))).page as string;
    const p2 = JSON.parse(textOf(await call(client, "create_page", { workspaceId: wsId, name: "Editor" }))).page as string;
    const p3 = JSON.parse(textOf(await call(client, "create_page", { workspaceId: wsId, name: "Archive" }))).page as string;

    const pageOrder = async () => {
      const outline = textOf(await call(client, "get_document_outline", { workspaceId: wsId }));
      return [...outline.matchAll(/^page#([a-z0-9-]+)/gm)].map((m) => m[1]);
    };
    expect(await pageOrder()).toEqual([p1, p2, p3]);

    const moved = await call(client, "move_nodes", {
      workspaceId: wsId,
      moves: [{ id: p3, parentId: null, index: 0 }],
      historyLabel: "Reorder Archive first",
    });
    expect(moved.isError, textOf(moved)).toBeFalsy();
    expect(await pageOrder()).toEqual([p3, p1, p2]);

    const movedForward = await call(client, "move_nodes", {
      workspaceId: wsId,
      moves: [{ id: p3, parentId: null, index: "forward" }],
    });
    expect(movedForward.isError, textOf(movedForward)).toBeFalsy();
    expect(await pageOrder()).toEqual([p1, p3, p2]);

    await call(client, "step_history", { workspaceId: wsId, direction: "undo" });
    expect(await pageOrder()).toEqual([p3, p1, p2]);
    await call(client, "step_history", { workspaceId: wsId, direction: "undo" });
    expect(await pageOrder()).toEqual([p1, p2, p3]);

    const badNest = await call(client, "move_nodes", {
      workspaceId: wsId,
      moves: [{ id: p1, parentId: p2, index: 0 }],
    });
    expect(badNest.isError).toBe(true);
    expect(await pageOrder()).toEqual([p1, p2, p3]);
  });

  it("render_screenshot devolve PNG no tamanho pedido", async () => {
    await call(client, "create_nodes", { nodes: [{ type: "rect", id: "r", width: 50, height: 40, fill: "#ff278c" }] });
    const r = await call(client, "render_screenshot", { rootId: "r", scale: 2 });
    expect(r.isError, textOf(r)).toBeFalsy();
    const img = r.content.find((x) => x.type === "image");
    expect(img?.mimeType).toBe("image/png");
    const png = Buffer.from(img!.data!, "base64");
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(100);
    expect(png.readUInt32BE(20)).toBe(80);
    expect(textOf(r)).toContain("100×80px");
  }, 30_000);

  it("render_screenshot renderer wasm captura pelo canvas WASM ou responde com erro claro, nunca cai para o DOM", async () => {
    await call(client, "create_nodes", { nodes: [{ type: "rect", id: "rw", width: 20, height: 20, fill: "#ff278c" }] });
    const r = await call(client, "render_screenshot", { rootId: "rw", renderer: "wasm" });
    const img = r.content.find((x) => x.type === "image");
    if (r.isError) {
      expect(textOf(r)).toMatch(/renderer "wasm"/);
      expect(img).toBeUndefined();
    } else {
      const png = Buffer.from(img!.data!, "base64");
      expect(png.readUInt32BE(16)).toBe(20);
      expect(png.readUInt32BE(20)).toBe(20);
    }
    const bad = await call(client, "render_screenshot", { rootId: "rw", renderer: "gpu" });
    expect(bad.isError).toBe(true);
  }, 30_000);

  it("pastas, referência travada e render_screenshot compare lado a lado", async () => {
    const folder = (await call(client, "manage_folder", { action: "create", name: "Produto" })) as ToolResult & { structuredContent: { folder: { id: string; name: string } } };
    expect(folder.isError, textOf(folder)).toBeFalsy();
    assertOutput("manage_folder", folder.structuredContent);
    const folderId = folder.structuredContent.folder.id;
    const renamed = (await call(client, "manage_folder", { action: "rename", id: folderId, name: "Marca" })) as ToolResult & { structuredContent: { folder: { name: string } } };
    assertOutput("manage_folder", renamed.structuredContent);
    expect(renamed.structuredContent.folder.name).toBe("Marca");
    const made = (await call(client, "create_workspace", { name: "Na pasta" })) as ToolResult & { structuredContent: { workspace: { id: string } } };
    const moved = (await call(client, "manage_workspace", { action: "move", id: made.structuredContent.workspace.id, folderId })) as ToolResult & {
      structuredContent: { workspace: { folderId: string; preview: unknown[] } };
    };
    assertOutput("manage_workspace", moved.structuredContent);
    expect(moved.structuredContent.workspace.folderId).toBe(folderId);
    const listed = (await call(client, "list_workspaces")) as ToolResult & {
      structuredContent: { folders: { id: string; name: string }[]; workspaces: { id: string; folderId: string }[] };
    };
    assertOutput("list_workspaces", listed.structuredContent);
    expect(listed.structuredContent.folders.some((f) => f.id === folderId && f.name === "Marca")).toBe(true);
    expect(listed.structuredContent.workspaces.find((w) => w.id === made.structuredContent.workspace.id)?.folderId).toBe(folderId);
    const back = (await call(client, "manage_workspace", { action: "move", id: made.structuredContent.workspace.id, folderId: null })) as ToolResult & {
      structuredContent: { workspace: { folderId: string } };
    };
    expect(back.structuredContent.workspace.folderId).toBe("");
    expect((await call(client, "manage_workspace", { action: "move", id: made.structuredContent.workspace.id, folderId: "nope" })).isError).toBe(true);
    expect((await call(client, "manage_folder", { action: "rename", id: "nope", name: "x" })).isError).toBe(true);

    await call(client, "create_nodes", {
      nodes: [{
        type: "frame", id: "screen", width: 80, height: 40, fill: "#ffffff",
        children: [{ type: "rect", id: "dot", x: 8, y: 8, width: 12, height: 12, fill: "#111111" }],
      }],
    });
    const pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const ref = (await call(client, "import_image", { src: pixel, asReference: true, frameId: "screen" })) as ToolResult & {
      structuredContent: { locked: boolean; opacity: number; frameId: string; id: string };
    };
    expect(ref.isError, textOf(ref)).toBeFalsy();
    assertOutput("import_image", ref.structuredContent);
    expect(ref.structuredContent).toMatchObject({ locked: true, opacity: 0.5, frameId: "screen" });
    const nodes = JSON.parse(textOf(await call(client, "get_nodes", { ids: ["screen"] }))).nodes as { children?: string[] }[];
    expect(nodes[0]?.children?.[0]).toBe(ref.structuredContent.id);

    const plain = await call(client, "render_screenshot", { rootId: "screen" });
    const side = (await call(client, "render_screenshot", { rootId: "screen", compare: pixel })) as ToolResult & {
      structuredContent: { width: number; height: number; compare: boolean };
    };
    expect(side.isError, textOf(side)).toBeFalsy();
    assertOutput("render_screenshot", side.structuredContent);
    const size = (r: ToolResult) => {
      const buf = Buffer.from(r.content.find((c) => c.type === "image")!.data!, "base64");
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    };
    expect(size(side).w).toBeGreaterThan(size(plain).w);
    expect(size(side).h).toBe(size(plain).h);
    expect(side.structuredContent.compare).toBe(true);
    expect(textOf(side)).toContain("side by side");
  }, 30_000);

  it("render_screenshot recorta uma região e desenha a grade em coordenadas do frame", async () => {
    await call(client, "create_nodes", {
      nodes: [{ type: "frame", id: "gridscreen", width: 400, height: 200, fill: "#ffffff", children: [{ type: "rect", id: "gridrect", x: 100, y: 50, width: 80, height: 40, fill: "#111111" }] }],
    });
    const pngSize = (r: ToolResult) => {
      const buf = Buffer.from(r.content.find((c) => c.type === "image")!.data!, "base64");
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    };
    const plain = await call(client, "render_screenshot", { rootId: "gridscreen" });
    expect(pngSize(plain)).toEqual({ w: 400, h: 200 });
    const zoom = (await call(client, "render_screenshot", {
      rootId: "gridscreen", scale: 2, grid: true, region: { x: 100, y: 50, width: 80, height: 40 },
    })) as ToolResult & { structuredContent: { width: number; height: number; grid: { step: number }; region: { x: number; y: number; width: number; height: number } } };
    expect(zoom.isError, textOf(zoom)).toBeFalsy();
    assertOutput("render_screenshot", zoom.structuredContent);
    expect(pngSize(zoom)).toEqual({ w: 160, h: 80 });
    expect(zoom.structuredContent.grid.step).toBe(5);
    expect(zoom.structuredContent.region).toEqual({ x: 100, y: 50, width: 80, height: 40 });
    expect(textOf(zoom)).toContain("grid step 5");
    const gridded = (await call(client, "render_screenshot", { rootId: "gridscreen", grid: { step: 40, labels: false, color: "#00ff00" } })) as ToolResult & {
      structuredContent: { grid: { step: number }; region?: unknown };
    };
    assertOutput("render_screenshot", gridded.structuredContent);
    expect(pngSize(gridded)).toEqual({ w: 400, h: 200 });
    expect(gridded.structuredContent.grid.step).toBe(40);
    expect(gridded.structuredContent.region).toBeUndefined();
    expect((await call(client, "render_screenshot", { rootId: "gridscreen", region: { x: 900, y: 0, width: 10, height: 10 } })).isError).toBe(true);
  }, 30_000);

  it("render_screenshot grava path, recusa travessia, baixa por url e pinta o modo herdado", async () => {
    await call(client, "set_tokens", { tokens: { bg: "#111111" } });
    await call(client, "set_tokens", { mode: "light", tokens: { bg: "#ffffff" } });
    await call(client, "set_tokens", { mode: "dark", tokens: { bg: "#111111" } });
    await call(client, "create_nodes", { nodes: [{ type: "page", id: "pg", mode: "dark", fill: "$bg" }] });
    await call(client, "create_nodes", {
      parentId: "pg",
      nodes: [
        {
          type: "frame", id: "light", mode: "light", width: 40, height: 20, fill: "$bg",
          children: [{ type: "rect", id: "sub", width: 40, height: 20, fill: "$bg" }],
        },
        {
          type: "frame", id: "darkf", width: 40, height: 20, fill: "$bg",
          children: [{ type: "rect", id: "subdark", width: 40, height: 20, fill: "$bg" }],
        },
      ],
    });
    const outside = await call(client, "render_screenshot", { rootId: "sub", path: "../secret.png" });
    expect(outside.isError).toBe(true);
    expect(textOf(outside)).toContain("outside");
    const abs = await call(client, "render_screenshot", { rootId: "sub", path: "/tmp/paprika-shot.png" });
    expect(abs.isError).toBe(true);
    expect(textOf(abs)).toContain("outside");

    const saved = JSON.parse(textOf(await call(client, "render_screenshot", { rootId: "sub", path: "boards/shot.png" }))) as {
      path: string; width: number; height: number; url: string;
    };
    expect(saved.width).toBe(40);
    expect(saved.height).toBe(20);
    expect(saved.url).toMatch(/^\/api\/screenshot\/[0-9a-f]{16}$/);
    expect(saved.path.startsWith(srv.dir)).toBe(true);
    const file = readFileSync(saved.path);
    expect(statSync(saved.path).size).toBe(file.length);
    expect(file.subarray(1, 4).toString()).toBe("PNG");
    expect(file.readUInt32BE(16)).toBe(saved.width);
    expect(file.readUInt32BE(20)).toBe(saved.height);
    const downloaded = Buffer.from(await (await fetch(`${srv.url}${saved.url}`)).arrayBuffer());
    expect(downloaded.equals(file)).toBe(true);

    const inherited = await call(client, "render_screenshot", { rootId: "sub" });
    expect(inherited.isError, textOf(inherited)).toBeFalsy();
    expect(inherited.content.some((c) => c.type === "image")).toBe(true);
    const forced = await call(client, "render_screenshot", { rootId: "subdark", mode: "light" });
    const plain = await call(client, "render_screenshot", { rootId: "subdark" });
    const pngOf = (r: ToolResult) => Buffer.from(r.content.find((c) => c.type === "image")!.data!, "base64");
    const lightPx = pngPixel(pngOf(forced), 20, 10);
    const darkPx = pngPixel(pngOf(plain), 20, 10);
    const inheritedPx = pngPixel(pngOf(inherited), 20, 10);
    expect(lightPx.every((v) => v > 250)).toBe(true);
    expect(inheritedPx.every((v) => v > 250)).toBe(true);
    expect(darkPx.every((v) => v < 40)).toBe(true);
  }, 60_000);

  it("importar SVG/HTML e exportar SVG", async () => {
    const c = client;
    const svg = await call(c, "import_markup", {
      format: "svg",
      content: '<svg viewBox="0 0 24 24" width="48" height="48"><title>Ícone</title><g fill="#c43d27" transform="rotate(10 12 12)"><rect x="2" y="2" width="20" height="20" rx="4"/><circle cx="12" cy="12" r="4" fill="#fff"/></g><style>a{}</style></svg>',
      x: 10,
      y: 10,
    });
    const svgOut = jsonOf(svg);
    expect(svgOut.created).toHaveLength(3);
    expect(svgOut.roots).toHaveLength(1);
    assertOutput("import_markup", svgOut);
    expect(svgOut).toMatchObject({ version: 1, warnings: ['CSS in <style> is not applied; use attributes or style="" on the elements'] });
    const anon = (t: string) => t.replace(/#[0-9a-z]{10}\b/g, "#…").replace(/data-paprika-id="[^"]+"/g, 'data-paprika-id="…"');
    expect(anon(outlineText(await call(c, "get_document_outline", { rootId: svgOut.ids[0] })))).toMatchInlineSnapshot(`
      "workspace ID "doc" v1 · 3 nodes
      tokens: (none)
      renderer: none

      group#… "Ícone" 44×44 @12.0962,12.0962
        path#… 44×44 @0,0 fill=#c43d27 d="M13.56 0.12 L37.19 4.29 C41.54 5.06 44.45 9.2..."
        path#… 17×17 @13.9015,13.9015 fill=#fff d="M15.88 9.39 C15.11 13.74 10.96 16.65 6.61 15...."
      content: x=12.0962 y=12.0962 w=44 h=44
      next: x=136.0962 y=12.0962"
    `);
    const html = await call(c, "import_markup", {
      format: "html",
      content: '<div style="display:flex; gap:8px; padding:12px; background:#fbf8f4; width:200px"><div style="width:40px; height:40px; background:#c43d27; border-radius:8px"></div><div style="flex:1; height:40px; border:2px solid #1d1a1f"></div></div>',
      x: 0,
      y: 100,
      historyLabel: "colar HTML",
    });
    expect(textOf(html)).toMatch(/"created": \[/);
    const htmlOut = jsonOf(html);
    assertOutput("import_markup", htmlOut);
    const root = htmlOut.ids[0];
    expect(anon(outlineText(await call(c, "get_document_outline", { rootId: root })))).toMatchInlineSnapshot(`
      "workspace ID "doc" v2 · 6 nodes
      tokens: (none)
      renderer: none

      frame#… 200×hug @0,100 fill=#fbf8f4 row gap=8
        frame#… 40×40 @0,0 fill=#c43d27
        frame#… fill×40 @0,0
      content: x=0 y=12.0962 w=200 h=151.9038
      next: x=280 y=12.0962"
    `);
    const out = await call(c, "export_code", { rootId: root, format: "svg" });
    expect(out.isError, textOf(out)).toBeFalsy();
    expect(anon(out.content[0]!.text!)).toMatchInlineSnapshot(`"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="64" viewBox="0 0 200 64"><g data-paprika-id="…" transform="translate(0 0)"><rect x="0" y="0" width="200" height="64" fill="#fbf8f4"/><g data-paprika-id="…" transform="translate(12 12)"><rect x="0" y="0" width="40" height="40" rx="8" fill="#c43d27"/></g><g data-paprika-id="…" transform="translate(60 12)"><rect x="1" y="1" width="126" height="38" fill="none" stroke="#1d1a1f" stroke-width="2"/></g></g></svg>"`);
    const icon = await call(c, "export_code", { rootId: svgOut.ids[0], format: "svg" });
    expect(anon(icon.content[0]!.text!)).toMatchInlineSnapshot(`"<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44"><g data-paprika-id="…" data-name="Ícone" transform="translate(0 0)"><g data-paprika-id="…" transform="translate(0 0)"><svg width="44" height="44" overflow="visible"><path d="M13.56 0.12 L37.19 4.29 C41.54 5.06 44.45 9.21 43.68 13.56 L39.52 37.19 C38.75 41.54 34.6 44.45 30.25 43.68 L6.61 39.52 C2.26 38.75 -0.64 34.6 0.12 30.25 L4.29 6.61 C5.06 2.26 9.21 -0.64 13.56 0.12 Z" fill="#c43d27" fill-rule="nonzero" stroke-linecap="round" stroke-linejoin="round"/></svg></g><g data-paprika-id="…" transform="translate(13.9 13.9)"><svg width="17" height="17" overflow="visible"><path d="M15.88 9.39 C15.11 13.74 10.96 16.65 6.61 15.88 C2.26 15.11 -0.64 10.96 0.12 6.61 C0.89 2.26 5.04 -0.64 9.39 0.12 C13.74 0.89 16.65 5.04 15.88 9.39 Z" fill="#fff" fill-rule="nonzero" stroke-linecap="round" stroke-linejoin="round"/></svg></g></g></svg>"`);
    const bad = await call(c, "import_html", { html: "<!-- nada -->" });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toBe("the HTML has no elements to import");

    const sprite = await call(c, "import_svg", {
      svg: `<svg xmlns="http://www.w3.org/2000/svg"><defs><symbol id="box" viewBox="0 0 10 10"><rect width="10" height="10" fill="#c43d27"/></symbol></defs><use href="#box" x="0" y="0" width="10" height="10"/><text x="0" y="20" font-size="14" fill="#112233">Oi</text></svg>`,
      place: "none",
    });
    expect(sprite.isError, textOf(sprite)).toBeFalsy();
    type Got = { type: string; text?: string; fill?: string; color?: string; children?: string[]; layout?: { mode?: string; gap?: number } };
    const walk = async (ids: string[]): Promise<Got[]> => {
      const nodes = JSON.parse(textOf(await call(c, "get_nodes", { ids }))).nodes as Got[];
      const kids = nodes.flatMap((n) => n.children ?? []);
      return kids.length ? nodes.concat(await walk(kids)) : nodes;
    };
    const drawn = await walk((jsonOf(sprite) as { ids: string[] }).ids);
    expect(drawn.some((n) => n.type === "text" && n.text === "Oi" && n.color === "#112233")).toBe(true);
    expect(drawn.some((n) => n.type === "rect" && n.fill === "#c43d27")).toBe(true);

    const computed = await call(c, "import_html", {
      html: `<style>.card{display:flex;gap:8px;background:#abcdef;width:120px;color:#112233}</style><div class="card"><span>Estilo</span></div>`,
      computed: true,
      place: "none",
    });
    expect(computed.isError, textOf(computed)).toBeFalsy();
    expect(textOf(computed)).toMatch(/resolved from <style> rules/);
    const styled = await walk((jsonOf(computed) as { ids: string[] }).ids);
    const label = styled.find((n) => n.type === "text" && n.text === "Estilo");
    expect(label?.color === "#112233" || label?.color === "rgb(17, 34, 51)").toBe(true);
    expect(styled.some((n) => n.type === "frame" && n.layout?.mode === "row" && n.layout.gap === 8)).toBe(true);

    const fig = await call(c, "import_image", { src: "nope.fig" });
    expect(fig.isError).toBe(true);
    expect(textOf(fig)).toMatch(/\.fig is not imported/);
    const pdf = await call(c, "import_image", { src: "data:application/pdf;base64,JVBERi0xLjQK" });
    expect(pdf.isError).toBe(true);
    expect(textOf(pdf)).toMatch(/PDF is not imported/);
  }, 30_000);

  it("export_image: PNG/JPEG/WebP/PDF sem Chromium a partir do SVG do core", async () => {
    const previousChromium = process.env.PAPRIKA_CHROMIUM;
    delete process.env.PAPRIKA_CHROMIUM;
    const own = await startServer();
    if (previousChromium === undefined) delete process.env.PAPRIKA_CHROMIUM;
    else process.env.PAPRIKA_CHROMIUM = previousChromium;
    const c = new Client({ name: "parity", version: "0" });
    try {
      await c.connect(mcpTransport(own.url));
      await call(c, "create_nodes", {
        parentId: null,
        nodes: [{ type: "frame", id: "shot", width: 80, height: 40, fill: "#c43d27", children: [] }],
      });
      for (const format of ["png", "jpeg", "webp", "pdf"] as const) {
        const out = (await call(c, "export_image", { rootId: "shot", format, scale: 1 })) as ToolResult & {
          structuredContent?: { width: number; height: number; format: string; mimeType: string };
        };
        expect(out.isError, textOf(out)).toBeFalsy();
        const sc = out.structuredContent!;
        expect(sc.width).toBe(80);
        expect(sc.height).toBe(40);
        expect(sc.format).toBe(format);
        expect(sc.mimeType.length).toBeGreaterThan(3);
        const img = out.content.find((b) => b.type === "image");
        expect(img?.data?.length ?? 0).toBeGreaterThan(40);
      }
    } finally {
      await c.close();
      await own.stop();
    }
  }, 60_000);

  it("pixel art: create_sprite, paint_pixels com rows + legend e primitivas, get_pixels em rows e PNG (PAP-A-113)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const created = (await call(client, "create_sprite", { name: "Hero", gridWidth: 6, gridHeight: 3, palette: ["#ee4a35", "#1f2937"], frames: 2, layers: ["Base", "Line"] })) as WithStruct;
    expect(created.isError, textOf(created)).toBeFalsy();
    const { spriteId, layerIds, palette } = created.structuredContent as { spriteId: string; layerIds: string[]; palette: { index: number; color: string }[] };
    expect(palette.map((p) => p.color)).toEqual(["#00000000", "#ee4a35", "#1f2937"]);
    const painted = (await call(client, "paint_pixels", { id: layerIds[0], rows: ["rrrr", "r..r"], legend: { r: "#ee4a35" }, x: 1 })) as WithStruct;
    expect(painted.isError, textOf(painted)).toBeFalsy();
    expect(painted.structuredContent).toMatchObject({ changed: 6, box: { x: 1, y: 0, w: 4, h: 2 } });
    expect((await call(client, "paint_pixels", { id: spriteId, shapes: [{ type: "line", x: 0, y: 2, x2: 5, y2: 2, color: 2 }] })).isError).toBeFalsy();
    const layer = (await call(client, "get_pixels", { id: layerIds[0] })) as WithStruct;
    expect(layer.structuredContent).toMatchObject({ rows: [".1111.", ".1..1.", "......"], legend: { ".": "transparent", "1": { index: 1, color: "#ee4a35" } } });
    const composite = (await call(client, "get_pixels", { id: spriteId })) as WithStruct;
    expect(composite.structuredContent).toMatchObject({ rows: [".0000.", ".0..0.", "111111"], legend: { "0": "#ee4a35", "1": "#1f2937" } });
    const shot = (await call(client, "get_pixels", { id: spriteId, format: "png", scale: 4 })) as ToolResult;
    expect(shot.content.find((b) => b.type === "image")?.mimeType).toBe("image/png");
    const missing = await call(client, "paint_pixels", { id: layerIds[0], points: [[0, 0, "#00ff00"]] });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain("1=#ee4a35");
    await call(client, "delete_nodes", { ids: [spriteId] });
  });

  it("pixel art: set_palette com remap, edit_frames com tags e export_sprite em folha e GIF (PAP-A-113)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const created = (await call(client, "create_sprite", { name: "Walker", gridWidth: 2, gridHeight: 1, palette: ["#ee4a35", "#1f2937"], frames: 2 })) as WithStruct;
    const { spriteId, layerIds } = created.structuredContent as { spriteId: string; layerIds: string[] };
    expect((await call(client, "paint_pixels", { id: layerIds[0], rows: ["ab"], legend: { a: 1, b: 2 } })).isError).toBeFalsy();
    const pal = (await call(client, "set_palette", { id: spriteId, add: ["#ffffff"], remap: [[1, 2], [2, 1]] })) as WithStruct;
    expect(pal.isError, textOf(pal)).toBeFalsy();
    expect(pal.structuredContent).toMatchObject({ added: [3], remappedLayers: 1 });
    const rows = (await call(client, "get_pixels", { id: layerIds[0] })) as WithStruct;
    expect(rows.structuredContent).toMatchObject({ rows: ["21"] });
    const shrink = await call(client, "set_palette", { id: spriteId, colors: ["#00000000", "#ee4a35"] });
    expect(shrink.isError).toBe(true);
    expect(textOf(shrink)).toContain("pixels still use index(es) 2");
    const frames = (await call(client, "edit_frames", { id: spriteId, action: "duplicate", at: 0, frameDurations: 80, tags: [{ name: "walk", from: 0, to: 2, direction: "pingpong" }] })) as WithStruct;
    expect(frames.isError, textOf(frames)).toBeFalsy();
    expect(frames.structuredContent).toMatchObject({ frames: 3, durations: [80, 80, 80] });
    const sheet = (await call(client, "export_sprite", { id: spriteId, scale: 2, json: "aseprite" })) as WithStruct;
    expect(sheet.isError, textOf(sheet)).toBeFalsy();
    expect(sheet.structuredContent).toMatchObject({ format: "sheet", frames: 3, width: 12, height: 2 });
    expect(sheet.content[0]?.type).toBe("image");
    const gif = (await call(client, "export_sprite", { id: spriteId, format: "gif", tag: "walk" })) as WithStruct;
    expect(gif.isError, textOf(gif)).toBeFalsy();
    expect(gif.structuredContent).toMatchObject({ format: "gif", frames: 4 });
    const bad = await call(client, "export_sprite", { id: spriteId, tag: "run" });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain("tags: walk");
    await call(client, "delete_nodes", { ids: [spriteId] });
  });

  it("pixel art pós-MVP: transform_pixels, blendMode por camada e rampa de tokens (PAP-A-116)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    await call(client, "set_tokens", { tokens: { "pix.dark": "#1e3a8a", "pix.mid": "#3b82f6", "pix.light": "#dbeafe" } });
    const created = (await call(client, "create_sprite", { name: "Badge", gridWidth: 6, gridHeight: 6, palette: ["#111111", "#e06040"], layers: ["Base", "Shade"] })) as WithStruct;
    const { spriteId, layerIds } = created.structuredContent as { spriteId: string; layerIds: string[] };
    const ramp = (await call(client, "set_palette", { id: spriteId, fromTokens: { prefix: "pix" } })) as WithStruct;
    expect(ramp.isError, textOf(ramp)).toBeFalsy();
    expect((ramp.structuredContent.palette as Array<{ color: string }>).map((e) => e.color).slice(3)).toEqual(["$pix.dark", "$pix.mid", "$pix.light"]);

    await call(client, "paint_pixels", { id: layerIds[0], points: [[2, 2, 2]] });
    await call(client, "paint_pixels", { id: layerIds[1], points: [[2, 2, 3]] });
    const blendUpd = await call(client, "update_nodes", { updates: [{ id: layerIds[1], props: { blendMode: "multiply", opacity: 0.8 } }] });
    expect(blendUpd.isError, textOf(blendUpd)).toBeFalsy();

    const out = (await call(client, "transform_pixels", { id: layerIds[0], action: "outline", color: 1, connectivity: 4 })) as WithStruct;
    expect(out.isError, textOf(out)).toBeFalsy();
    expect(out.structuredContent).toMatchObject({ action: "outline", changed: 4 });

    const shift = (await call(client, "transform_pixels", { id: layerIds[0], action: "shift", dx: 2, dy: 0, wrap: true })) as WithStruct;
    expect(shift.isError, textOf(shift)).toBeFalsy();
    expect((shift.structuredContent.changed as number) > 0).toBe(true);

    const rec = (await call(client, "transform_pixels", { id: layerIds[0], action: "recolor", map: [[1, 2], [2, 1]] })) as WithStruct;
    expect(rec.isError, textOf(rec)).toBeFalsy();
    expect(rec.structuredContent).toMatchObject({ action: "recolor", changed: 5 });

    const meta = (await call(client, "edit_sprite_meta", {
      id: spriteId,
      layerGroups: [{ id: "g_body", name: "Body", parentId: null, visible: true }],
      assignLayers: [{ layerId: layerIds[0], groupId: "g_body" }],
      slices: [{ id: "sl_hit", name: "hit", x: 1, y: 1, w: 3, h: 3, kind: "hitbox", pivot: { x: 2, y: 4 } }],
      extractTileset: { layerId: layerIds[0], tileWidth: 3, tileHeight: 3 },
    })) as WithStruct;
    expect(meta.isError, textOf(meta)).toBeFalsy();
    expect(meta.structuredContent).toMatchObject({ spriteId, tilesetCount: 1 });

    const aseExp = (await call(client, "export_sprite", { id: spriteId, format: "ase" })) as WithStruct;
    expect(aseExp.isError, textOf(aseExp)).toBeFalsy();
    expect(aseExp.structuredContent).toMatchObject({ format: "ase" });
    const aseRes = aseExp.content.find((c) => c.type === "resource") as { type: string; resource: { uri: string; blob: string } } | undefined;
    expect(aseRes).toBeDefined();
    expect(aseRes!.resource.uri).toMatch(/\.aseprite$/);

    const aseImp = (await call(client, "import_sprite", { src: `data:application/octet-stream;base64,${aseRes!.resource.blob}`, name: "BadgeRT" })) as WithStruct;
    expect(aseImp.isError, textOf(aseImp)).toBeFalsy();
    const rtId = aseImp.structuredContent.spriteId as string;

    await call(client, "delete_nodes", { ids: [spriteId, rtId] });
  });

  it("pixel art: sprites podem ser agrupados e virar componentes (diretos ou dentro de frame)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const s1 = (await call(client, "create_sprite", { name: "Hero", gridWidth: 2, gridHeight: 1, palette: ["#ee4a35", "#1f2937"] })) as WithStruct;
    const { spriteId: heroId, layerIds: heroLayers } = s1.structuredContent as { spriteId: string; layerIds: string[] };
    const s2 = (await call(client, "create_sprite", { name: "Coin", gridWidth: 2, gridHeight: 1, palette: ["#eab308"] })) as WithStruct;
    const { spriteId: coinId } = s2.structuredContent as { spriteId: string };
    expect((await call(client, "paint_pixels", { id: heroLayers[0], rows: ["a."], legend: { a: 1 } })).isError).toBeFalsy();

    // Direct sprite component + instance + sync + read-only guard + detach
    expect((await call(client, "create_component", { id: heroId })).isError).toBeFalsy();
    const inst = (await call(client, "create_instance", { componentId: heroId, id: "heroInst", scale: 2 })) as WithStruct;
    expect(inst.isError, textOf(inst)).toBeFalsy();
    expect((await call(client, "paint_pixels", { id: heroLayers[0], rows: ["ab"], legend: { a: 1, b: 2 } })).isError).toBeFalsy();
    const instRows = (await call(client, "get_pixels", { id: "heroInst" })) as WithStruct;
    expect(instRows.structuredContent).toMatchObject({ rows: ["01"] });
    const blocked = await call(client, "paint_pixels", { id: "heroInst", points: [[0, 0, 2]] });
    expect(blocked.isError).toBe(true);
    expect(textOf(blocked)).toContain("is an instance");
    expect((await call(client, "detach", { target: "instances", ids: ["heroInst"] })).isError).toBeFalsy();
    expect((await call(client, "paint_pixels", { id: "heroInst", points: [[0, 0, 2]] })).isError).toBeFalsy();

    // Grouping sprites and making a frame component containing grouped sprites
    const grp = (await call(client, "group_nodes", { action: "group", ids: ["heroInst", coinId], id: "spriteGroup", name: "Sprites" })) as WithStruct;
    expect(grp.isError, textOf(grp)).toBeFalsy();
    const wrapped = (await call(client, "group_nodes", { action: "wrap", ids: ["spriteGroup"], id: "hudComp", name: "HUD" })) as WithStruct;
    expect(wrapped.isError, textOf(wrapped)).toBeFalsy();
    expect((await call(client, "create_component", { id: "hudComp" })).isError).toBeFalsy();
    const hudInst = (await call(client, "create_instance", { componentId: "hudComp", id: "hudInst" })) as WithStruct;
    expect(hudInst.isError, textOf(hudInst)).toBeFalsy();
    expect(Object.keys((hudInst.structuredContent.copies as Record<string, string>) ?? {})).toContain(coinId);

    await call(client, "delete_nodes", { ids: [heroId, "hudComp", "hudInst"] });
  });

  it("pixel art rigging: set_rig, pose_rig, get_rig, export_sprite com rig e bake_rig (ADR 0022)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const created = (await call(client, "create_sprite", {
      name: "RiggedHero",
      gridWidth: 10,
      gridHeight: 10,
      palette: ["#ff0000", "#0000ff", "#00ff00"],
      frames: 3,
      layers: ["Torso", "Arm"],
    })) as WithStruct;
    expect(created.isError, textOf(created)).toBeFalsy();
    const { spriteId, layerIds } = created.structuredContent as { spriteId: string; layerIds: string[] };
    const [torsoId, armId] = layerIds as [string, string];

    expect((await call(client, "paint_pixels", { id: torsoId, frame: 0, points: [[5, 5, 1], [6, 5, 1]] })).isError).toBeFalsy();
    expect((await call(client, "paint_pixels", { id: armId, frame: 0, points: [[6, 5, 2], [7, 5, 3]] })).isError).toBeFalsy();

    const rigged = (await call(client, "set_rig", {
      id: spriteId,
      bones: [
        { id: "root", name: "Root", parentId: null, x: 5, y: 5, rotation: 0, length: 3 },
        { id: "arm", name: "Arm", parentId: "root", x: 1, y: 0, rotation: 0, length: 2 },
      ],
      bindings: { [torsoId]: "root", [armId]: "arm" },
    })) as WithStruct;
    expect(rigged.isError, textOf(rigged)).toBeFalsy();
    expect(rigged.structuredContent).toMatchObject({ hasRig: true, bindings: { [torsoId]: "root", [armId]: "arm" } });

    const posed = (await call(client, "pose_rig", {
      id: spriteId,
      poses: {
        "1": { root: { dx: 1, rotation: 90 } },
        "2": { root: { dy: -1 }, arm: { rotation: 90 } },
      },
      linkCelsFrom: 0,
    })) as WithStruct;
    expect(posed.isError, textOf(posed)).toBeFalsy();
    expect(posed.structuredContent).toMatchObject({ frames: [1, 2], linkedCels: 4 });

    const info = (await call(client, "get_rig", { id: spriteId, frame: 1 })) as WithStruct;
    expect(info.isError, textOf(info)).toBeFalsy();
    expect(info.structuredContent.worldPose).toEqual([
      { id: "root", name: "Root", parentId: null, x: 6, y: 5, rotation: 90, length: 3, tipX: 6, tipY: 8 },
      { id: "arm", name: "Arm", parentId: "root", x: 6, y: 6, rotation: 90, length: 2, tipX: 6, tipY: 8 },
    ]);

    const liveF1 = (await call(client, "get_pixels", { id: spriteId, frame: 1 })) as WithStruct;
    expect(liveF1.isError, textOf(liveF1)).toBeFalsy();
    const liveRows1 = liveF1.structuredContent.rows as string[];
    expect(liveRows1[5]).toBe(".....0....");
    expect(liveRows1[6]).toBe(".....1....");
    expect(liveRows1[7]).toBe(".....2....");

    const sheet = (await call(client, "export_sprite", { id: spriteId, format: "sheet", json: "paprika" })) as WithStruct;
    expect(sheet.isError, textOf(sheet)).toBeFalsy();
    const jsonText = sheet.content.find((b) => b.type === "text" && b.text?.includes('"rig"'))?.text;
    expect(jsonText).toBeTruthy();
    const parsedMeta = JSON.parse(jsonText!);
    expect(parsedMeta.rig.bones).toHaveLength(2);
    expect(parsedMeta.rig.bindings[armId]).toBe("arm");

    const baked = (await call(client, "bake_rig", { id: spriteId })) as WithStruct;
    expect(baked.isError, textOf(baked)).toBeFalsy();
    expect(baked.structuredContent).toMatchObject({ bakedFrames: [0, 1, 2], rigCleared: true });

    const bakedF1 = (await call(client, "get_pixels", { id: spriteId, frame: 1 })) as WithStruct;
    expect(bakedF1.structuredContent.rows).toEqual(liveRows1);

    // Undo bake and verify interpolate_rig with lockBones (fixed-arm) + easing (ADR 0024)
    await call(client, "step_history", { direction: "undo" });
    const interp = (await call(client, "interpolate_rig", {
      id: spriteId,
      keyframes: {
        "0": { root: { rotation: 0 } },
        "2": { root: { rotation: 40 } },
      },
      easing: "linear",
      lockBones: ["arm"],
    })) as WithStruct;
    expect(interp.isError, textOf(interp)).toBeFalsy();
    expect(interp.structuredContent).toMatchObject({
      spriteId,
      keyframeIndices: [0, 2],
      interpolatedFrames: [1],
      touchedFrames: [0, 1, 2],
    });
    const world1 = (interp.structuredContent.worldPoses as Record<string, { id: string; rotation: number }[]>)["1"]!;
    expect(world1.find((b) => b.id === "root")?.rotation).toBe(20);
    expect(world1.find((b) => b.id === "arm")?.rotation).toBe(0);

    // Switch rig to RotSprite, verify live === baked, then test postOutline + smear + cleanupOrphans (ADR 0024)
    const setRot = (await call(client, "set_rig", { id: spriteId, rotationFilter: "rotsprite" })) as WithStruct;
    expect(setRot.isError, textOf(setRot)).toBeFalsy();
    expect(setRot.structuredContent.rotationFilter).toBe("rotsprite");
    const liveRotF1 = (await call(client, "get_pixels", { id: spriteId, frame: 1 })) as WithStruct;
    const bakedRot = (await call(client, "bake_rig", { id: spriteId })) as WithStruct;
    expect(bakedRot.isError, textOf(bakedRot)).toBeFalsy();
    const bakedRotF1 = (await call(client, "get_pixels", { id: spriteId, frame: 1 })) as WithStruct;
    expect(bakedRotF1.structuredContent.rows).toEqual(liveRotF1.structuredContent.rows);
    await call(client, "step_history", { direction: "undo" });
    const bakedPost = (await call(client, "bake_rig", {
      id: spriteId,
      cleanupOrphans: true,
      postOutline: { color: "#ff0000", connectivity: 4 },
      smear: [{ boneId: "arm", color: "#00ff00", thickness: 1, frames: [1, 2] }],
    })) as WithStruct;
    expect(bakedPost.isError, textOf(bakedPost)).toBeFalsy();
    expect(typeof bakedPost.structuredContent.outlineLayerId).toBe("string");
    expect(typeof bakedPost.structuredContent.smearLayerId).toBe("string");

    await call(client, "delete_nodes", { ids: [spriteId] });
  });

  it("pixel art animation suite: preview_animation (filmstrip + onion + rig + staticTransitions) e export_sprite Godot/Aseprite/filmstrip (ADR 0023)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const created = (await call(client, "create_sprite", {
      name: "AnimBot",
      gridWidth: 8,
      gridHeight: 8,
      palette: ["#ff0000", "#00ff00"],
      frames: 3,
      duration: 100,
      layers: ["Body"],
      tags: [
        { name: "walk", from: 0, to: 2, direction: "pingpong" },
        { name: "hit", from: 1, to: 2, direction: "forward", repeat: 1 },
      ],
    })) as WithStruct;
    expect(created.isError, textOf(created)).toBeFalsy();
    const { spriteId, layerIds } = created.structuredContent as { spriteId: string; layerIds: string[] };
    const bodyId = layerIds[0]!;
    await call(client, "paint_pixels", { id: bodyId, frame: 0, points: [[2, 2, 1], [3, 2, 2]] });
    await call(client, "set_rig", {
      id: spriteId,
      bones: [{ id: "root", name: "Root", parentId: null, x: 2, y: 2, rotation: 0, length: 3 }],
      bindings: { [bodyId]: "root" },
    });
    await call(client, "pose_rig", {
      id: spriteId,
      poses: { "1": { root: { dx: 0 } }, "2": { root: { dx: 2 } } },
      linkCelsFrom: 0,
    });

    const prev = (await call(client, "export_sprite", { id: spriteId, format: "filmstrip", audit: true, tag: "walk", onion: { before: 1, after: 1, opacity: 0.4, tint: true } })) as WithStruct;
    expect(prev.isError, textOf(prev)).toBeFalsy();
    assertOutput("export_sprite", prev.structuredContent);
    expect(prev.structuredContent).toMatchObject({
      spriteId,
      tag: "walk",
      format: "filmstrip",
      frames: 4,
      frameCount: 4,
      sequence: [0, 1, 2, 1],
      totalDurationMs: 400,
      fps: 10,
      loop: true,
      showRig: true,
    });
    expect(prev.structuredContent.staticTransitions).toEqual([{ step: 1, fromFrame: 0, toFrame: 1 }]);
    expect(prev.structuredContent.clippedEdges).toEqual([]);
    expect(prev.structuredContent.pivotDrift).toMatchObject({ baseYMin: 2, baseYMax: 2, baseYRange: 0, maxCenterStep: 2 });
    expect(prev.structuredContent.areaStability).toMatchObject({ emptyFrames: [], minArea: 2, maxArea: 2, areaRatio: 1, heightRatio: 1 });
    expect(prev.structuredContent.paletteFlicker).toMatchObject({ oscillatingPixels: 0, singleFrameColorCount: 0 });
    expect(prev.structuredContent.loopSeam).toMatchObject({ fromFrame: 1, toFrame: 0, changedPixels: 0, changedRatio: 0 });
    expect(prev.content.some((b) => b.type === "image" && b.mimeType === "image/png")).toBe(true);

    // Reframe sprite with scale + anchor shifts cels & FK root bone in one undo step (ADR 0024)
    const reframed = (await call(client, "reframe_sprite", { id: spriteId, scale: 1.5, anchor: "bottom" })) as WithStruct;
    expect(reframed.isError, textOf(reframed)).toBeFalsy();
    expect(reframed.structuredContent).toMatchObject({
      spriteId,
      oldWidth: 8,
      oldHeight: 8,
      newWidth: 12,
      newHeight: 12,
      offsetX: 2,
      offsetY: 4,
      shiftedRootBones: ["root"],
      croppedPixels: 0,
    });
    const reframedRig = (await call(client, "get_rig", { id: spriteId })) as WithStruct;
    expect((reframedRig.structuredContent.bones as { x: number; y: number }[])[0]).toMatchObject({ x: 4, y: 6 });
    const badCrop = await call(client, "reframe_sprite", { id: spriteId, gridWidth: 4, gridHeight: 4, anchor: "top-left" });
    expect(badCrop.isError).toBe(true);
    expect(textOf(badCrop)).toContain("allowCrop: true");
    await call(client, "step_history", { direction: "undo" });

    const godot = (await call(client, "export_sprite", { id: spriteId, format: "sheet", json: "godot", scale: 2 })) as WithStruct;
    expect(godot.isError, textOf(godot)).toBeFalsy();
    const tres = godot.content.find((b) => b.type === "text" && b.text?.includes("SpriteFrames"))?.text ?? "";
    expect(tres).toContain('[gd_resource type="SpriteFrames"');
    expect(tres).toContain('"name": &"walk"');
    expect(tres).toContain('"name": &"hit"');
    expect(tres).toContain('"loop": false');

    const film = (await call(client, "export_sprite", { id: spriteId, format: "filmstrip", tag: "walk", playOrder: true, showRig: true, scale: 4 })) as WithStruct;
    expect(film.isError, textOf(film)).toBeFalsy();
    expect(film.structuredContent).toMatchObject({ format: "filmstrip", frames: 4 });

    await call(client, "delete_nodes", { ids: [spriteId] });
  });

  it("pixel art: import_sprite de uma folha PNG fatiada e de PNGs soltos, com recusa de tamanhos diferentes (PAP-A-113)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const sheet = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAYAAAD5PA/NAAAAEklEQVR4nGP4z8AAQv8hNAMDADzUBfseQM5LAAAAAElFTkSuQmCC";
    const imported = (await call(client, "import_sprite", { src: sheet, slice: { width: 1, height: 1 }, name: "Blink", tags: [{ name: "blink", from: 0, to: 2 }] })) as WithStruct;
    expect(imported.isError, textOf(imported)).toBeFalsy();
    expect(imported.structuredContent).toMatchObject({ colorMode: "indexed", frames: 3, gridWidth: 1, gridHeight: 1, tags: ["blink"] });
    expect((imported.structuredContent.warnings as string[]).join(" ")).toContain("1 empty cell");
    const { spriteId, layerIds } = imported.structuredContent as { spriteId: string; layerIds: string[] };
    const frame1 = (await call(client, "get_pixels", { id: layerIds[0], frame: 1 })) as WithStruct;
    expect(frame1.structuredContent).toMatchObject({ rows: ["2"] });
    const wide = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8AAQv8BD/kD/YURmXYAAAAASUVORK5CYII=";
    const bad = await call(client, "import_sprite", { src: [sheet, wide] });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain("every frame must have the same size");
    await call(client, "delete_nodes", { ids: [spriteId] });
  });

  it("pixel art: import_sprite mapeia a folha numa paleta dada, por lista ou .gpl, e recusa cor fora dela (PAP-A-127)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const sheet = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAYAAAD5PA/NAAAAEklEQVR4nGP4z8AAQv8hNAMDADzUBfseQM5LAAAAAElFTkSuQmCC";
    const gpl = "GIMP Palette\nName: Projeto\n#\n  0   0 255\tAzul\n255   0   0\tVermelho\n";
    const ids: string[] = [];
    for (const palette of [["#0000ff", { color: "#ff0000", name: "Vermelho" }], gpl]) {
      const imported = (await call(client, "import_sprite", { src: sheet, slice: { width: 1, height: 1 }, palette })) as WithStruct;
      expect(imported.isError, textOf(imported)).toBeFalsy();
      expect(imported.structuredContent).toMatchObject({ colorMode: "indexed", frames: 3, paletteSize: 3 });
      const { spriteId, layerIds } = imported.structuredContent as { spriteId: string; layerIds: string[] };
      ids.push(spriteId);
      const frame0 = (await call(client, "get_pixels", { id: layerIds[0], frame: 0 })) as WithStruct;
      const frame1 = (await call(client, "get_pixels", { id: layerIds[0], frame: 1 })) as WithStruct;
      expect(frame0.structuredContent).toMatchObject({ rows: ["2"] });
      expect(frame1.structuredContent).toMatchObject({ rows: ["1"] });
    }
    const outside = await call(client, "import_sprite", { src: sheet, slice: { width: 1, height: 1 }, palette: ["#ff0000"] });
    expect(outside.isError).toBe(true);
    expect(textOf(outside)).toContain("1 image color not in the palette: #0000ff");
    await call(client, "delete_nodes", { ids });
  });

  it("pixel art: import_sprite com pixelate (auto_grid + sharedPalette OKLab) via MCP e HTTP /api/sprite/import (ADR 0024)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const pal: [number, number, number][] = [
      [24, 20, 37],
      [228, 59, 68],
      [254, 174, 52],
      [99, 199, 77],
      [0, 149, 233],
    ];
    // 2 frames of 12x12 pixel art upscaled 4x -> 96x48 PNG sheet
    const png = encodePng(96, 48, (x, y) => {
      const f = Math.floor(x / 48);
      const bx = Math.floor((x % 48) / 4);
      const by = Math.floor(y / 4);
      const base = bx === 0 || bx === 11 || by === 0 || by === 11 ? pal[0]! : pal[1 + ((Math.floor(bx / 2) + Math.floor(by / 2) + f) % 4)]!;
      return [Math.min(255, base[0] + f * 2), base[1], base[2]];
    });
    const dataUrl = `data:image/png;base64,${png.toString("base64")}`;
    const imported = (await call(client, "import_sprite", {
      src: dataUrl,
      name: "PixelatedSheet",
      slice: { width: 48, height: 48 },
      pixelate: { mode: "auto_grid", maxColors: 6, sharedPalette: true, cleanAlpha: true },
    })) as WithStruct;
    expect(imported.isError, textOf(imported)).toBeFalsy();
    expect(imported.structuredContent).toMatchObject({
      gridWidth: 12,
      gridHeight: 12,
      frames: 2,
      colorMode: "indexed",
      pixelate: { mode: "auto_grid", targetWidth: 12, targetHeight: 12, detectedStepX: 4, detectedStepY: 4 },
    });
    expect(imported.structuredContent.paletteSize as number).toBeLessThanOrEqual(7);
    await call(client, "delete_nodes", { ids: [imported.structuredContent.spriteId] });

    // Also verify HTTP POST /api/sprite/import?pixelate=auto_grid
    const res = await fetch(`${srv.url}/api/sprite/import?name=HttpSheet.png&pixelate=auto_grid&sliceWidth=48&sliceHeight=48&maxColors=6`, {
      method: "POST",
      body: new Uint8Array(png),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { node: { name: string; gridWidth: number; gridHeight: number; frames: unknown[] }; pixelate: { detectedStepX: number; detectedStepY: number } };
    expect(json.node.name).toBe("HttpSheet");
    expect(json.node.gridWidth).toBe(12);
    expect(json.node.gridHeight).toBe(12);
    expect(json.node.frames).toHaveLength(2);
    expect(json.pixelate).toMatchObject({ detectedStepX: 4, detectedStepY: 4 });
  });

  it("entradas estritas: padding de 2 valores, argumentos desconhecidos, get_nodes parcial, export_image svg", async () => {
    const c = client;
    const ok = await call(c, "create_nodes", {
      nodes: [{ type: "frame", id: "strict-pad", width: 100, height: 60, layout: { mode: "row", padding: [8, 16] } }],
    });
    expect(ok.isError, textOf(ok)).toBeFalsy();
    const got = (await call(c, "get_nodes", { ids: ["strict-pad"] })) as ToolResult & {
      structuredContent?: { nodes: { layout: { padding: unknown } }[]; missing?: string[] };
    };
    expect(got.structuredContent!.nodes[0]!.layout.padding).toEqual([8, 16, 8, 16]);
    expect(got.structuredContent!.missing).toBeUndefined();
    const three = await call(c, "create_nodes", { nodes: [{ type: "frame", id: "strict-pad3", layout: { padding: [1, 2, 3] } }] });
    expect(three.isError).toBe(true);
    expect(textOf(three)).toMatch(/\[vertical, horizontal\] or \[top, right, bottom, left\]/);

    const grad = await call(c, "create_nodes", { nodes: [{ type: "path", id: "strict-g", d: "M0 0 L10 10", fill: "linear-gradient(90deg, #fff, #000)" }] });
    expect(grad.isError).toBe(true);
    expect(textOf(grad)).toMatch(/structured gradient field/);
    const tok = await call(c, "create_nodes", { nodes: [{ type: "rect", id: "strict-w", width: "$space.8" }] });
    expect(tok.isError).toBe(true);
    expect(textOf(tok)).toMatch(/number \(0\.\.100000\), "hug" or "fill"/);
    const lh = await call(c, "create_nodes", { nodes: [{ type: "text", id: "strict-t", text: "a", lineHeight: 22 }] });
    expect(lh.isError).toBe(true);
    expect(textOf(lh)).toMatch(/multiplier.*1\.375/);

    for (const [tool, args, hint] of [
      ["render_screenshot", { id: "strict-pad", rootId: "strict-pad" }, "rootId"],
      ["render_screenshot", { nodeId: "strict-pad" }, "rootId"],
      ["export_image", { node: "strict-pad" }, "rootId"],
      ["export_code", { nodeId: "strict-pad", format: "html" }, "rootId"],
      ["lint_design", { ids: ["strict-pad"] }, "rootIds"],
    ] as const) {
      const bad = await call(c, tool, args);
      expect(bad.isError, tool).toBe(true);
      expect(textOf(bad)).toContain(`did you mean "${hint}"`);
      expect(textOf(bad)).toMatch(/valid arguments: /);
    }
    const aliased = await call(c, "get_bounds", { id: "strict-pad" });
    expect(aliased.isError, textOf(aliased)).toBeFalsy();
    expect(textOf(aliased)).toBe(textOf(await call(c, "get_bounds", { rootId: "strict-pad" })));

    const part = (await call(c, "get_nodes", { ids: ["strict-pad", "strict-gone"] })) as ToolResult & {
      structuredContent?: { nodes: { id: string }[]; missing?: string[] };
    };
    expect(part.isError, textOf(part)).toBeFalsy();
    expect(part.structuredContent!.nodes.map((n) => n.id)).toEqual(["strict-pad"]);
    expect(part.structuredContent!.missing).toEqual(["strict-gone"]);
    expect(textOf(part)).toContain("strict-gone");
    const none = await call(c, "get_nodes", { ids: ["strict-gone"] });
    expect(none.isError).toBe(true);

    const svg = (await call(c, "export_image", { rootId: "strict-pad", format: "svg" })) as ToolResult & {
      structuredContent?: { format: string; mimeType: string };
    };
    expect(svg.isError, textOf(svg)).toBeFalsy();
    expect(textOf(svg)).toMatch(/^<svg/);
    expect(svg.structuredContent).toMatchObject({ format: "svg", mimeType: "image/svg+xml" });
  }, 30_000);

  it("resize_image: presets, fit, upscale/downscale, GIF primeiro frame, sem Chromium", async () => {
    const previousChromium = process.env.PAPRIKA_CHROMIUM;
    delete process.env.PAPRIKA_CHROMIUM;
    const fixtures = join(repoRoot, "server/internal/server/testdata/images");
    const previous = process.env.PAPRIKA_IMPORT_DIRS;
    process.env.PAPRIKA_IMPORT_DIRS = fixtures;
    const own = await startServer();
    if (previous === undefined) delete process.env.PAPRIKA_IMPORT_DIRS;
    else process.env.PAPRIKA_IMPORT_DIRS = previous;
    if (previousChromium === undefined) delete process.env.PAPRIKA_CHROMIUM;
    else process.env.PAPRIKA_CHROMIUM = previousChromium;
    const c = new Client({ name: "parity", version: "0" });
    try {
      await c.connect(mcpTransport(own.url));
      const presets: { preset: string | { width: number; height: number }; tw: number; th: number }[] = [
        { preset: "qhd", tw: 960, th: 540 },
        { preset: "hd", tw: 1280, th: 720 },
        { preset: "2k", tw: 2560, th: 1440 },
        { preset: "4k", tw: 3840, th: 2160 },
        { preset: { width: 64, height: 48 }, tw: 64, th: 48 },
      ];
      for (const p of presets) {
        for (const fit of ["contain", "cover", "fill"] as const) {
          const r = await call(c, "resize_image", { src: join(fixtures, "pixel.png"), preset: p.preset, fit });
          expect(r.isError, textOf(r)).toBeFalsy();
          const out = JSON.parse(textOf(r));
          expect(out).toMatchObject({ targetWidth: p.tw, targetHeight: p.th, fit, format: "png", sourceFormat: "png" });
          if (fit === "contain") {
            expect(out.width).toBeLessThanOrEqual(p.tw);
            expect(out.height).toBeLessThanOrEqual(p.th);
          } else {
            expect(out).toMatchObject({ width: p.tw, height: p.th });
          }
        }
      }
      const up = await call(c, "resize_image", { src: join(fixtures, "pixel.png"), preset: "hd", fit: "fill" });
      expect(up.isError, textOf(up)).toBeFalsy();
      expect(JSON.parse(textOf(up))).toMatchObject({ width: 1280, height: 720 });
      const gif = await call(c, "resize_image", { src: join(fixtures, "animated.gif"), preset: "qhd", fit: "contain" });
      expect(gif.isError, textOf(gif)).toBeFalsy();
      const gifOut = JSON.parse(textOf(gif));
      expect(gifOut.format).toBe("gif");
      expect(gifOut.warnings.join(" ")).toMatch(/first frame/i);
      const created = await call(c, "resize_image", { src: join(fixtures, "pixel.png"), preset: { width: 20, height: 15 }, fit: "fill" });
      const id = JSON.parse(textOf(created)).created[0] as string;
      const before = JSON.parse(textOf(await call(c, "get_nodes", { ids: [id] }))).nodes[0].src as string;
      const resized = await call(c, "resize_image", { nodeId: id, preset: { width: 40, height: 30 }, fit: "fill" });
      expect(resized.isError, textOf(resized)).toBeFalsy();
      expect(JSON.parse(textOf(resized))).toMatchObject({ id, width: 40, height: 30 });
      const after = JSON.parse(textOf(await call(c, "get_nodes", { ids: [id] }))).nodes[0].src as string;
      expect(after).not.toBe(before);
      const undo = await call(c, "step_history", { direction: "undo" });
      expect(undo.isError).toBeFalsy();
      expect(JSON.parse(textOf(await call(c, "get_nodes", { ids: [id] }))).nodes[0].src).toBe(before);
      const avif = await call(c, "resize_image", { src: join(fixtures, "pixel.avif"), preset: "hd", fit: "cover" });
      expect(avif.isError).toBe(true);
      expect(textOf(avif)).toMatch(/AVIF/);
    } finally {
      await c.close();
      await own.stop();
    }
  }, 60_000);

  it("analyze_image: paleta, blobs com primitiva ajustada, frame, nodeId e layout", async () => {
    const c = client;
    const png = encodePng(160, 100, (x, y) => {
      if ((x - 30) ** 2 + (y - 50) ** 2 <= 400) return [220, 30, 40];
      for (let col = 0; col < 3; col++) {
        for (let row = 0; row < 2; row++) {
          const sx = 70 + col * 30;
          const sy = 20 + row * 40;
          if (x >= sx && x < sx + 20 && y >= sy && y < sy + 20) return [20, 40, 110];
        }
      }
      return [255, 255, 255];
    });
    const src = `data:image/png;base64,${png.toString("base64")}`;
    const r = (await c.callTool({ name: "analyze_image", arguments: { src } })) as ToolResult & { structuredContent?: any };
    expect(r.isError, textOf(r)).toBeFalsy();
    const sc = r.structuredContent!;
    assertOutput("analyze_image", sc);
    expect(textOf(r)).toMatch(/^image 160x100/);
    expect(sc.size).toEqual({ width: 160, height: 100 });
    expect(sc.regions).toHaveLength(1);
    expect(sc.regions[0]).toMatchObject({ kind: "flat", suggest: "primitive", box: { x: 0, y: 0, width: 160, height: 100 } });
    expect(sc.regions[0].blobIds).toEqual(sc.blobs.map((b: any) => b.id));
    expect(sc.blobs.every((b: any) => b.suggest === "primitive" && b.region === sc.regions[0].id && b.fit.simplicity.nodes === 1)).toBe(true);
    expect(sc.background.color).toBe("#ffffff");
    expect(sc.palette.map((p: { color: string }) => p.color)).toEqual(["#ffffff", "#14286e", "#dc1e28"]);
    const disc = sc.blobs.find((b: any) => b.fit.kind === "circle");
    expect(disc.fit.node).toMatchObject({ type: "ellipse", width: 40, height: 40, fill: "#dc1e28" });
    expect(Math.abs(disc.fit.node.x - 10)).toBeLessThan(1.5);
    expect(sc.layout.grids).toHaveLength(1);
    expect(sc.layout.grids[0]).toMatchObject({ rows: 2, cols: 3, pitchX: 30, pitchY: 40, filled: 6 });
    expect(sc.layout.repeats[0]).toMatchObject({ count: 6, kind: "rect", color: "#14286e" });

    const framed = (await c.callTool({ name: "analyze_image", arguments: { src, frame: { width: 640, height: 640 } } })) as ToolResult & { structuredContent?: any };
    assertOutput("analyze_image", framed.structuredContent);
    expect(framed.structuredContent.placed).toEqual({ x: 0, y: 120, width: 640, height: 400 });
    const bigDisc = framed.structuredContent.blobs.find((b: any) => b.fit.kind === "circle");
    expect(Math.abs(bigDisc.fit.node.width - 160)).toBeLessThan(4);
    expect(Math.abs(bigDisc.fit.node.y - (120 + 120))).toBeLessThan(4);

    const mixedPng = encodePng(192, 128, (x, y) => {
      if (x < 96) return [255, 255, 255];
      const h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0;
      return [60 + (h % 140), 60 + ((h >>> 8) % 140), 60 + ((h >>> 16) % 140)];
    });
    const mixed = (await c.callTool({ name: "analyze_image", arguments: { src: `data:image/png;base64,${mixedPng.toString("base64")}` } })) as ToolResult & { structuredContent?: any };
    expect(mixed.isError, textOf(mixed)).toBeFalsy();
    assertOutput("analyze_image", mixed.structuredContent);
    const photo = mixed.structuredContent.regions.find((r: any) => r.kind === "photo");
    expect(photo).toMatchObject({ suggest: "import_image" });
    expect(Math.abs(photo.box.x - 96)).toBeLessThan(13);
    expect(Math.abs(photo.box.width - 96)).toBeLessThan(13);
    expect(mixed.structuredContent.regions.some((r: any) => r.kind === "flat")).toBe(true);
    expect(textOf(mixed)).toMatch(/regions: \d+/);

    const placed = await call(c, "import_image", { src });
    expect(placed.isError, textOf(placed)).toBeFalsy();
    const nodeId = (await srv.doc()).rootIds.at(-1)!;
    const byNode = (await c.callTool({ name: "analyze_image", arguments: { nodeId, maxBlobs: 2 } })) as ToolResult & { structuredContent?: any };
    expect(byNode.isError, textOf(byNode)).toBeFalsy();
    assertOutput("analyze_image", byNode.structuredContent);
    expect(byNode.structuredContent).toMatchObject({ truncated: true, blobCount: 7 });
    expect(byNode.structuredContent.blobs).toHaveLength(2);

    const both = await call(c, "analyze_image", { src, nodeId });
    expect(both.isError).toBe(true);
    expect(textOf(both)).toMatch(/not both/);
    const none = await call(c, "analyze_image", {});
    expect(none.isError).toBe(true);
  });

  it("trace_image: vira paths com curvas e buracos evenodd dentro do frame, um passo de undo, e o render fica perto da fonte", async () => {
    const c = client;
    const source = (x: number, y: number): [number, number, number] => {
      if ((x - 40) ** 2 + (y - 50) ** 2 <= 900) return [220, 30, 40];
      const d2 = (x - 115) ** 2 + (y - 50) ** 2;
      if (d2 <= 1225 && d2 >= 225) return [20, 40, 110];
      return [255, 255, 255];
    };
    const src = `data:image/png;base64,${encodePng(160, 100, source).toString("base64")}`;
    await call(c, "create_nodes", { nodes: [{ type: "frame", id: "trace", name: "Trace", width: 400, height: 400, fill: "#ffffff" }] });
    const r = (await c.callTool({ name: "trace_image", arguments: { src, parentId: "trace", batch: "trace-test" } })) as ToolResult & { structuredContent?: any };
    expect(r.isError, textOf(r)).toBeFalsy();
    const sc = r.structuredContent!;
    assertOutput("trace_image", sc);
    expect(sc).toMatchObject({ dryRun: false, nodeCount: 3, pathCount: 2, truncated: false });
    expect(sc.background.color).toBe("#ffffff");
    expect(sc.paths).toHaveLength(2);
    const disc = sc.paths.find((p: any) => p.color === "#dc1e28");
    const ring = sc.paths.find((p: any) => p.color === "#14286e");
    expect(disc).toMatchObject({ holes: 0, corners: 0, lines: 0 });
    expect(disc.curves).toBeGreaterThanOrEqual(2);
    expect(disc.curves).toBeLessThanOrEqual(8);
    expect(ring).toMatchObject({ holes: 1, rings: 2 });
    expect(sc.paths.every((p: any) => p.error <= 2.5 && p.id)).toBe(true);
    const nodes = JSON.parse(textOf(await call(c, "get_nodes", { ids: [ring.id, disc.id] }))).nodes as { type: string; fill: string; fillRule?: string; d: string }[];
    expect(nodes[0]).toMatchObject({ type: "path", fill: "#14286e", fillRule: "evenodd" });
    expect(nodes[0]!.d.match(/M/g)).toHaveLength(2);
    expect(nodes[1]!.fillRule ?? "nonzero").toBe("nonzero");
    expect(nodes[1]!.d).toMatch(/C/);

    const shot = await call(c, "render_screenshot", { rootId: "trace" });
    expect(shot.isError, textOf(shot)).toBeFalsy();
    const png = Buffer.from(shot.content.find((x) => x.type === "image")!.data!, "base64");
    const sw = png.readUInt32BE(16);
    const k = sw / 400;
    let agree = 0;
    let total = 0;
    for (let gy = 8; gy < 400; gy += 16) {
      for (let gx = 8; gx < 400; gx += 16) {
        const sy = (gy - 75) / 2.5;
        const want = sy < 0 || sy >= 100 ? [255, 255, 255] : source(gx / 2.5, sy);
        const got = pngPixel(png, Math.round(gx * k), Math.round(gy * k));
        total++;
        if (Math.hypot(got[0]! - want[0]!, got[1]! - want[1]!, got[2]! - want[2]!) < 80) agree++;
      }
    }
    expect(agree / total).toBeGreaterThanOrEqual(0.95);

    expect((await call(c, "step_history", { direction: "undo" })).isError).toBeFalsy();
    expect((JSON.parse(textOf(await call(c, "get_nodes", { ids: ["trace"] }))).nodes as { children?: string[] }[])[0]!.children ?? []).toHaveLength(0);

    const dry = (await c.callTool({ name: "trace_image", arguments: { src, parentId: "trace", dryRun: true, maxPaths: 1 } })) as ToolResult & { structuredContent?: any };
    expect(dry.isError, textOf(dry)).toBeFalsy();
    assertOutput("trace_image", dry.structuredContent);
    expect(dry.structuredContent).toMatchObject({ dryRun: true, nodeCount: 0, truncated: true, pathCount: 2 });
    expect(dry.structuredContent.paths).toHaveLength(1);
    expect(dry.structuredContent.paths[0].d).toMatch(/^M.*Z$/);
    expect((JSON.parse(textOf(await call(c, "get_nodes", { ids: ["trace"] }))).nodes as { children?: string[] }[])[0]!.children ?? []).toHaveLength(0);

    const noParent = await call(c, "trace_image", { src });
    expect(noParent.isError).toBe(true);
    expect(textOf(noParent)).toMatch(/parentId/);
  }, 30_000);
  it("crop em import_image/place_reference e blobIds/exclude em trace_image: misturar ferramentas por região de uma referência", async () => {
    const c = client;
    const source = (x: number, y: number): [number, number, number] => {
      if ((x - 40) ** 2 + (y - 50) ** 2 <= 900) return [220, 30, 40];
      if (x >= 100 && x < 150 && y >= 30 && y < 70) return [20, 40, 110];
      return [255, 255, 255];
    };
    const src = `data:image/png;base64,${encodePng(160, 100, source).toString("base64")}`;
    await call(c, "create_nodes", { nodes: [{ type: "frame", id: "mix", name: "Mix", width: 320, height: 200, fill: "#ffffff" }] });

    const crop = (await c.callTool({ name: "import_image", arguments: { src, parentId: "mix", place: "none", x: 10, y: 10, crop: { x: 90, y: 20, width: 100, height: 60 } } })) as ToolResult & { structuredContent?: any };
    expect(crop.isError, textOf(crop)).toBeFalsy();
    assertOutput("import_image", crop.structuredContent);
    expect(crop.structuredContent).toMatchObject({ naturalWidth: 70, naturalHeight: 60, width: 70, height: 60, format: "png" });
    expect(crop.structuredContent.warnings.join(" ")).toMatch(/clamped/);
    const cropped = JSON.parse(textOf(await call(c, "get_nodes", { ids: [crop.structuredContent.roots[0].id] }))).nodes as { src: string; width: number; height: number }[];
    expect(cropped[0]).toMatchObject({ width: 70, height: 60 });
    expect(cropped[0]!.src).not.toBe(src);
    const out = await call(c, "import_image", { src, crop: { x: 400, y: 0, width: 10, height: 10 } });
    expect(out.isError).toBe(true);
    expect(textOf(out)).toMatch(/outside the image/);

    const ref = (await c.callTool({ name: "import_image", arguments: { src, asReference: true, frameId: "mix", crop: { x: 100, y: 30, width: 50, height: 40 } } })) as ToolResult & { structuredContent?: any };
    expect(ref.isError, textOf(ref)).toBeFalsy();
    assertOutput("import_image", ref.structuredContent);
    expect(ref.structuredContent).toMatchObject({ width: 250, height: 200 });

    const an = (await c.callTool({ name: "analyze_image", arguments: { src } })) as ToolResult & { structuredContent?: any };
    expect(an.isError, textOf(an)).toBeFalsy();
    const blobs = an.structuredContent.blobs as { id: string; color: string }[];
    const navy = blobs.find((b) => b.color === "#14286e")!;
    const only = (await c.callTool({ name: "trace_image", arguments: { src, dryRun: true, blobIds: [navy.id] } })) as ToolResult & { structuredContent?: any };
    expect(only.isError, textOf(only)).toBeFalsy();
    assertOutput("trace_image", only.structuredContent);
    expect(only.structuredContent.paths).toHaveLength(1);
    expect(only.structuredContent.paths[0]).toMatchObject({ blobId: navy.id, color: "#14286e" });
    expect(only.structuredContent.skipped).toEqual({ excluded: 0, notListed: blobs.length - 1, slivers: 0 });

    const ex = (await c.callTool({ name: "trace_image", arguments: { src, dryRun: true, exclude: [{ x: 95, y: 25, width: 60, height: 50 }] } })) as ToolResult & { structuredContent?: any };
    expect(ex.isError, textOf(ex)).toBeFalsy();
    expect(ex.structuredContent.paths.map((p: any) => p.color)).toEqual(["#dc1e28"]);
    expect(ex.structuredContent.skipped.excluded).toBe(1);

    const cut = (await c.callTool({ name: "trace_image", arguments: { src, dryRun: true, maxPaths: 1 } })) as ToolResult & { structuredContent?: any };
    assertOutput("trace_image", cut.structuredContent);
    expect(cut.structuredContent).toMatchObject({ truncated: true, pathCount: 2, drawn: 1, dropped: 1 });
    expect(cut.structuredContent.droppedIds).toHaveLength(1);
    expect(cut.structuredContent.droppedIds[0]).not.toBe(cut.structuredContent.paths[0].blobId);

    const made = (await c.callTool({ name: "trace_image", arguments: { src, parentId: "mix", blobIds: [navy.id], group: false } })) as ToolResult & { structuredContent?: any };
    expect(made.isError, textOf(made)).toBeFalsy();
    expect(made.structuredContent).toMatchObject({ nodeCount: 1, drawn: 1, dropped: 0 });
  }, 30_000);
  it("compare_reference: mede o desenho contra a referência, acha o deslocamento global e lembra a rodada anterior", async () => {
    const c = client;
    const scene = (dx: number, dy: number) =>
      encodePng(200, 120, (x, y) => {
        if ((x - dx - 45) ** 2 + (y - dy - 60) ** 2 <= 900) return [220, 30, 40];
        if (x - dx >= 100 && x - dx < 180 && y - dy >= 40 && y - dy < 80) return [20, 40, 110];
        return [255, 255, 255];
      });
    const created = await call(c, "create_nodes", {
      nodes: [{
        type: "frame", id: "cmpf", x: 0, y: 0, width: 200, height: 120, fill: "#ffffff",
        children: [
          { type: "ellipse", id: "cmp-disc", x: 15, y: 30, width: 60, height: 60, fill: "#dc1e28" },
          { type: "rect", id: "cmp-bar", x: 100, y: 40, width: 80, height: 40, fill: "#14286e" },
        ],
      }],
      place: "none",
    });
    expect(created.isError, textOf(created)).toBeFalsy();
    const reference = `data:image/png;base64,${scene(10, 6).toString("base64")}`;
    const r = (await c.callTool({ name: "compare_reference", arguments: { reference, rootId: "cmpf", path: "compare/offset.png" } })) as ToolResult & { structuredContent?: any };
    if (r.isError && /paprika-render/.test(textOf(r))) {
      expect(textOf(r)).toMatch(/paprika-render|PAPRIKA_RENDER/);
      return;
    }
    expect(r.isError, textOf(r)).toBeFalsy();
    const sc = r.structuredContent!;
    assertOutput("compare_reference", sc);
    expect(textOf(r)).toMatch(/^compare_reference cmpf 200x120/);
    expect(sc.pass).toBe(false);
    expect(sc.iou).toBeLessThan(0.75);
    expect(sc.rawPixelMatch.value).toBeGreaterThan(0.85);
    expect(sc.alignment.significant).toBe(true);
    expect(Math.abs(sc.alignment.dx - 10)).toBeLessThan(1.6);
    expect(Math.abs(sc.alignment.dy - 6)).toBeLessThan(1.6);
    expect(sc.alignment.iouAfter).toBeGreaterThan(0.9);
    expect(sc.regions.some((x: any) => x.kind === "missing")).toBe(true);
    expect(sc.nodeCount).toBe(2);
    expect(sc.byKind).toEqual({ ellipse: 1, rect: 1 });
    expect(textOf(r)).toMatch(/nodes: 2 \(ellipse 1, rect 1\)/);
    expect(sc.diff.url).toMatch(/^\/api\/screenshot\//);
    expect(sc.diff.path).toMatch(/compare[\\/]offset\.png$/);
    expect(sc.previous).toBeUndefined();

    const same = (await c.callTool({ name: "compare_reference", arguments: { reference, rootId: "cmpf" } })) as ToolResult & { structuredContent?: any };
    assertOutput("compare_reference", same.structuredContent);
    expect(same.structuredContent.previous.iou).toBe(sc.iou);
    expect(same.structuredContent.sameReference).toBe(true);
    expect(same.structuredContent.delta.iou).toBe(0);

    const own = `data:image/png;base64,${scene(0, 0).toString("base64")}`;
    const layer = (await call(c, "import_image", { src: own, asReference: true, frameId: "cmpf" })) as ToolResult & { structuredContent: { id: string } };
    expect(layer.isError, textOf(layer)).toBeFalsy();
    const byNode = (await c.callTool({ name: "compare_reference", arguments: { reference: layer.structuredContent.id, rootId: "cmpf", target: 0.95 } })) as ToolResult & { structuredContent?: any };
    expect(byNode.isError, textOf(byNode)).toBeFalsy();
    assertOutput("compare_reference", byNode.structuredContent);
    expect(byNode.structuredContent).toMatchObject({ pass: true, reference: { source: "node", nodeId: layer.structuredContent.id } });
    expect(byNode.structuredContent.delta.iou).toBeGreaterThan(0.2);
    expect(byNode.structuredContent.edge.score).toBeGreaterThan(0.75);
    expect(textOf(byNode)).toMatch(/\nedge: mean [\d.]+ px, p95 [\d.]+ px, score [\d.]+/);
    expect(sc.edge.mean).toBeGreaterThan(1);
    expect(sc.edge.score).toBeLessThan(byNode.structuredContent.edge.score);
    const strict = (await c.callTool({ name: "compare_reference", arguments: { reference: layer.structuredContent.id, rootId: "cmpf", target: 0.95, edgeTarget: 0.999 } })) as ToolResult & { structuredContent?: any };
    assertOutput("compare_reference", strict.structuredContent);
    expect(strict.structuredContent.edge.target).toBe(0.999);

    const bad = await call(c, "compare_reference", { reference: "no-such-node", rootId: "cmpf" });
    expect(bad.isError).toBe(true);
    const noRoot = await call(c, "compare_reference", { reference, rootId: "nope" });
    expect(noRoot.isError).toBe(true);
  }, 60_000);

  it("fit_to_reference: ajusta posição e tamanho de formas desencontradas até o IoU passar de 0.95, em um passo de undo", async () => {
    const c = client;
    const scene = encodePng(200, 120, (x, y) => {
      if ((x - 45) ** 2 + (y - 60) ** 2 <= 900) return [220, 30, 40];
      if (x >= 100 && x < 180 && y >= 40 && y < 80) return [20, 40, 110];
      return [255, 255, 255];
    });
    const reference = `data:image/png;base64,${scene.toString("base64")}`;
    const created = await call(c, "create_nodes", {
      nodes: [{
        type: "frame", id: "fitf", x: 0, y: 0, width: 200, height: 120, fill: "#ffffff",
        children: [
          { type: "ellipse", id: "fit-disc", x: 25, y: 38, width: 52, height: 52, fill: "#dc1e28" },
          { type: "rect", id: "fit-bar", x: 112, y: 48, width: 70, height: 34, fill: "#14286e" },
        ],
      }],
      place: "none",
    });
    expect(created.isError, textOf(created)).toBeFalsy();
    const nodeOf = async (id: string) => (await srv.doc()).nodes[id] as any;

    const dry = (await c.callTool({ name: "fit_to_reference", arguments: { rootId: "fitf", ids: ["fit-disc", "fit-bar"], reference, dryRun: true } })) as ToolResult & { structuredContent?: any };
    if (dry.isError && /paprika-render/.test(textOf(dry))) {
      expect(textOf(dry)).toMatch(/paprika-render|PAPRIKA_RENDER/);
      return;
    }
    expect(dry.isError, textOf(dry)).toBeFalsy();
    assertOutput("fit_to_reference", dry.structuredContent);
    expect(dry.structuredContent).toMatchObject({ applied: false, dryRun: true });
    expect(dry.structuredContent.iou.rendered.before).toBeLessThan(0.7);
    expect(dry.structuredContent.iou.rendered.after).toBeGreaterThan(0.95);
    expect((await nodeOf("fit-bar")).x).toBe(112);
    expect((await nodeOf("fit-disc")).width).toBe(52);

    const r = (await c.callTool({ name: "fit_to_reference", arguments: { rootId: "fitf", ids: ["fit-disc", "fit-bar"], reference, historyLabel: "fit the drawing" } })) as ToolResult & { structuredContent?: any };
    expect(r.isError, textOf(r)).toBeFalsy();
    const sc = r.structuredContent!;
    assertOutput("fit_to_reference", sc);
    expect(textOf(r)).toMatch(/^fit_to_reference fitf \(applied\)/);
    expect(sc.applied).toBe(true);
    expect(sc.iou.rendered.after).toBeGreaterThan(0.95);
    expect(sc.iou.mask.after).toBeGreaterThan(0.95);
    expect(sc.pass).toBe(sc.iou.rendered.after >= sc.target);
    expect(sc.nodes.map((n: any) => n.id).sort()).toEqual(["fit-bar", "fit-disc"]);
    const bar = await nodeOf("fit-bar");
    expect(Math.abs(bar.x - 100)).toBeLessThan(2);
    expect(Math.abs(bar.y - 40)).toBeLessThan(2);
    expect(Math.abs(bar.width - 80)).toBeLessThan(3);
    expect(Math.abs(bar.height - 40)).toBeLessThan(3);
    const disc = await nodeOf("fit-disc");
    expect(Math.abs(disc.x - 15)).toBeLessThan(2);
    expect(Math.abs(disc.width - 60)).toBeLessThan(3);

    const undone = await call(c, "step_history", { direction: "undo" });
    expect(undone.isError, textOf(undone)).toBeFalsy();
    expect((await nodeOf("fit-bar")).x).toBe(112);
    expect((await nodeOf("fit-disc")).width).toBe(52);

    const outside = await call(c, "fit_to_reference", { rootId: "fitf", ids: ["nope"], reference });
    expect(outside.isError).toBe(true);
    const root = await call(c, "fit_to_reference", { rootId: "fitf", ids: ["fitf"], reference });
    expect(root.isError).toBe(true);
    expect(textOf(root)).toMatch(/frame being fitted/);
  }, 60_000);

  it("importar imagem raster: formatos, GIF animado, path traversal e arquivo grande demais", async () => {
    const fixtures = join(repoRoot, "server/internal/server/testdata/images");
    const base = mkdtempSync(join(tmpdir(), "paprika-img-"));
    const allowed = join(base, "allowed");
    const outside = join(base, "outside");
    mkdirSync(allowed);
    mkdirSync(outside);
    for (const f of ["pixel.png", "pixel.jpg", "pixel.gif", "animated.gif", "pixel.webp", "pixel.avif"]) copyFileSync(join(fixtures, f), join(allowed, f));
    copyFileSync(join(fixtures, "pixel.png"), join(outside, "secret.png"));
    symlinkSync(join(outside, "secret.png"), join(allowed, "escape.png"));
    writeFileSync(join(allowed, "big.png"), Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(3_500_000)]));
    const previous = process.env.PAPRIKA_IMPORT_DIRS;
    process.env.PAPRIKA_IMPORT_DIRS = allowed;
    const own = await startServer();
    if (previous === undefined) delete process.env.PAPRIKA_IMPORT_DIRS;
    else process.env.PAPRIKA_IMPORT_DIRS = previous;
    const c = new Client({ name: "parity", version: "0" });
    try {
      await c.connect(mcpTransport(own.url));
      const expected: Record<string, { format: string; animated: boolean }> = {
        "pixel.png": { format: "png", animated: false },
        "pixel.jpg": { format: "jpeg", animated: false },
        "pixel.gif": { format: "gif", animated: false },
        "animated.gif": { format: "gif", animated: true },
        "pixel.webp": { format: "webp", animated: false },
        "pixel.avif": { format: "avif", animated: false },
      };
      for (const [file, want] of Object.entries(expected)) {
        const r = await call(c, "import_image", { src: join(allowed, file) });
        expect(r.isError, textOf(r)).toBeFalsy();
        const out = jsonOf(r);
        expect(out).toMatchObject({ format: want.format, naturalWidth: 4, naturalHeight: 3, animated: want.animated });
        expect(out.warnings).toHaveLength(want.animated ? 1 : 0);
        expect(out.roots).toHaveLength(1);
        assertOutput("import_image", out);
        const [node] = JSON.parse(textOf(await call(c, "get_nodes", { ids: out.ids }))).nodes;
        expect(node).toMatchObject({ type: "image", width: 4, height: 3 });
        expect(node.src).toBe(`data:image/${want.format};base64,${readFileSync(join(allowed, file)).toString("base64")}`);
      }
      const shrunk = await call(c, "import_image", { src: "pixel.png", width: 2, fit: "contain", x: 5, y: 6, historyLabel: "logo" });
      expect(shrunk.isError, textOf(shrunk)).toBeFalsy();
      const [small] = JSON.parse(textOf(await call(c, "get_nodes", { ids: jsonOf(shrunk).ids }))).nodes;
      expect(small).toMatchObject({ width: 2, height: 1.5, fit: "contain", x: 5, y: 6 });
      const version = await own.version();
      for (const src of ["../outside/secret.png", join(outside, "secret.png"), "escape.png", "../../../../../../../../etc/passwd"]) {
        const r = await call(c, "import_image", { src });
        expect(r.isError, src).toBe(true);
        expect(textOf(r)).toMatch(/outside the allowed directories|file not found/);
      }
      const big = await call(c, "import_image", { src: join(allowed, "big.png") });
      expect(big.isError).toBe(true);
      expect(textOf(big)).toContain("too large");
      expect(textOf(big)).toContain("limit 3500000 bytes");
      expect(await own.version()).toBe(version);
    } finally {
      await c.close();
      await own.stop();
    }
  }, 30_000);

  it("import_font importa TTF com leitura de fsType, aviso de licença restrita, undo e bloqueio de traversal", async () => {
    const ttfPath = join(repoRoot, "server/internal/server/testdata/fonts/Roboto-Regular.ttf");
    const raw = readFileSync(ttfPath);
    const dataURI = `data:font/ttf;base64,${raw.toString("base64")}`;

    const res = (await client.callTool({
      name: "import_font",
      arguments: { src: dataURI, family: "Brand Display", fileName: "BrandDisplay.ttf" },
    })) as ToolResult & { structuredContent?: Record<string, unknown> };
    expect(res.isError, textOf(res)).toBeFalsy();
    assertOutput("import_font", res.structuredContent);
    expect(res.structuredContent).toMatchObject({
      name: "brand-display-400",
      family: "Brand Display",
      weight: 400,
      italic: false,
      format: "ttf",
      fileName: "BrandDisplay.ttf",
      embedding: "installable",
    });

    // Mutate OS/2 fsType to Restricted License (0x0002) and verify warning.
    const restricted = Buffer.from(raw);
    const numTables = restricted.readUInt16BE(4);
    for (let i = 0; i < numTables; i++) {
      const off = 12 + i * 16;
      if (restricted.subarray(off, off + 4).toString("ascii") === "OS/2") {
        const tOff = restricted.readUInt32BE(off + 8);
        restricted.writeUInt16BE(0x0002, tOff + 8);
        break;
      }
    }
    const rRestr = (await client.callTool({
      name: "import_font",
      arguments: { src: `data:font/ttf;base64,${restricted.toString("base64")}`, family: "Restricted Brand" },
    })) as ToolResult & { structuredContent?: { embedding?: string; warnings?: string[] } };
    expect(rRestr.isError, textOf(rRestr)).toBeFalsy();
    assertOutput("import_font", rRestr.structuredContent);
    expect(rRestr.structuredContent?.embedding).toBe("restricted");
    expect((rRestr.structuredContent?.warnings ?? []).join(" ")).toMatch(/restricted license/i);

    // Path traversal outside PAPRIKA_IMPORT_DIRS is refused.
    const traversal = await call(client, "import_font", { src: "../../../../../../../../etc/passwd" });
    expect(traversal.isError).toBe(true);
    expect(textOf(traversal)).toMatch(/outside the allowed directories|file not found|unrecognized font/);

    // Undo removes the restricted font cleanly.
    const undo = await call(client, "step_history", { direction: "undo" });
    expect(undo.isError, textOf(undo)).toBeFalsy();
    const doc = (await (await fetch(`${srv.url}/api/document`)).json()) as { doc: { fonts?: Record<string, unknown> } };
    expect(doc.doc.fonts?.["brand-display-400"]).toBeDefined();
    expect(doc.doc.fonts?.["restricted-brand-400"]).toBeUndefined();
  });

  it("modos de tema: set_tokens com mode, frame com mode, export com variáveis CSS", async () => {
    const c = client;
    expect((await call(c, "set_tokens", { tokens: { tela: "#ffffff", tinta: "#1e2336", corpo: 16 } })).isError).toBeFalsy();
    expect((await call(c, "set_tokens", { mode: "escuro", tokens: { tela: "#14161f", tinta: "#f2f2f2" }, historyLabel: "modo escuro" })).isError).toBeFalsy();
    const bad = await call(c, "set_tokens", { mode: "sem espaço", tokens: { tela: "#000" } });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain("mode name must be");
    const created = await call(c, "create_nodes", {
      nodes: [
        { type: "frame", id: "claro", name: "Claro", x: 600, y: 0, width: 120, height: 60, fill: "$tela", children: [{ type: "text", id: "claroT", text: "Aa", color: "$tinta", fontSize: "$corpo" }] },
        { type: "frame", id: "escuro", name: "Escuro", mode: "escuro", x: 760, y: 0, width: 120, height: 60, fill: "$tela", children: [{ type: "text", id: "escuroT", text: "Aa", color: "$tinta", fontSize: "$corpo" }] },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();
    const outline = textOf(await call(c, "get_document_outline", { rootId: "escuro" }));
    expect(outline).toContain("modes: escuro($tela=#14161f $tinta=#f2f2f2)");
    expect(outline).toContain('frame#escuro "Escuro" 120×60 @760,0 fill=$tela mode=escuro');
    const html = textOf(await call(c, "export_code", { rootId: "escuroT", format: "html", cssVariables: true }));
    expect(html).toContain(':root{--tela:#ffffff;--tinta:#1e2336;--corpo:16px}[data-paprika-mode="escuro"]{--tela:#14161f;--tinta:#f2f2f2}');
    expect(html).toContain('<body data-paprika-mode="escuro">');
    expect(html).toContain("color:var(--tinta)");
    const react = textOf(await call(c, "export_code", { rootId: "escuro", format: "react" }));
    expect(react).toContain('<div data-name="Escuro" data-paprika-mode="escuro" style={{');
    expect(react).toContain('background: "#14161f"');
    const lint = JSON.parse(textOf(await call(c, "lint_design", { rootId: "escuro" })));
    expect(lint.issues.filter((i: { rule: string }) => i.rule === "unknown-token")).toEqual([]);
  });

  it("propose_tokens: CSS, Tailwind e JSON viram set_tokens sem gravar e sem ler caminho (PAP-B-083)", async () => {
    const c = client;
    const before = textOf(await call(c, "get_document_outline", {}));
    const css = `:root { --color-bg: #ffffff; --space-md: 16px; --font-sans: Inter, sans-serif; --color-ink: var(--color-bg); }
.dark { --color-bg: #111111; }`;
    const proposed = await call(c, "propose_tokens", { content: css });
    expect(proposed.isError, textOf(proposed)).toBeFalsy();
    const out = jsonOf(proposed);
    assertOutput("propose_tokens", out);
    expect(out.format).toBe("css");
    expect(out.proposals[0]).toEqual({ op: "set_tokens", tokens: { "color-bg": "#ffffff", "space-md": 16, "color-ink": "$color-bg" } });
    expect(out.proposals[1]).toEqual({ op: "set_tokens", mode: "dark", tokens: { "color-bg": "#111111" } });
    expect(out.skipped).toEqual([{ name: "font-sans", reason: "not a color or a length" }]);
    expect(textOf(await call(c, "get_document_outline", {}))).toBe(before);
    for (const content of ["/etc/passwd", "../secrets.css", "tokens.json"]) {
      const refused = await call(c, "propose_tokens", { content });
      expect(refused.isError, content).toBe(true);
      expect(textOf(refused)).toContain("not a path");
    }
    const tailwind = await call(c, "propose_tokens", {
      format: "tailwind",
      content: `module.exports = { theme: { extend: { colors: { brand: '#c43d27' }, borderRadius: { md: '12px' } } } }`,
    });
    expect(tailwind.isError, textOf(tailwind)).toBeFalsy();
    const tw = jsonOf(tailwind);
    assertOutput("propose_tokens", tw);
    expect(tw).toMatchObject({ format: "tailwind", proposals: [{ op: "set_tokens", tokens: { "color.brand": "#c43d27", "radius.md": 12 } }] });
    const json = await call(c, "propose_tokens", {
      content: JSON.stringify({ color: { bg: { $value: "#000000" } }, size: 16 }),
    });
    expect(json.isError, textOf(json)).toBeFalsy();
    expect(jsonOf(json).proposals[0].tokens).toEqual({ "color.bg": "#000000", size: 16 });
    const applied = await call(c, "apply_ops", { ops: out.proposals, historyLabel: "tokens from css" });
    expect(applied.isError, textOf(applied)).toBeFalsy();
    const outline = textOf(await call(c, "get_document_outline", {}));
    expect(outline).toContain("$color-bg=#ffffff");
    expect(outline).toContain("$space-md=16");
    expect(outline).toContain("$color-ink=$color-bg");
    expect(outline).toContain("modes: dark($color-bg=#111111)");
  });

  it("tokens tipados, coleção e detach_tokens", async () => {
    const c = client;
    const typed = await call(c, "set_tokens", { tokens: { ink: "#111111" }, type: "color", collection: "brand" });
    expect(typed.isError, textOf(typed)).toBeFalsy();
    const weight = await call(c, "set_tokens", { tokens: { peso: 600 }, type: "fontWeight" });
    expect(weight.isError, textOf(weight)).toBeFalsy();
    const bad = await call(c, "set_tokens", { tokens: { ink: 12 }, type: "color" });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain("type color expects a color");
    const created = await call(c, "create_nodes", {
      nodes: [{ type: "text", id: "tok", text: "Aa", color: "$ink", fontWeight: "$peso" }],
    });
    expect(created.isError, textOf(created)).toBeFalsy();
    const outline = textOf(await call(c, "get_document_outline", {}));
    expect(outline).toContain("$ink=#111111 color @brand");
    expect(outline).toContain("$peso=600 fontWeight");
    const one = await call(c, "detach", { target: "tokens", ids: ["tok"], fields: ["fontWeight"] });
    expect(one.isError, textOf(one)).toBeFalsy();
    expect((await srv.doc()).nodes.tok).toMatchObject({ fontWeight: 600, color: "$ink" });
    const all = await call(c, "detach", { target: "tokens", ids: ["tok"] });
    expect(all.isError, textOf(all)).toBeFalsy();
    expect((await srv.doc()).nodes.tok).toMatchObject({ color: "#111111" });
  });

  it("export_code: tailwind, tailwind-html, css-modules, angular e svelte saem do mesmo estilo do canvas", async () => {
    const c = client;
    const created = await call(c, "create_nodes", {
      nodes: [
        { type: "frame", id: "tw", name: "Card Tailwind", x: 0, y: 900, width: 200, height: 80, fill: "#ffffff", radius: 8, children: [{ type: "text", id: "twT", text: "Oi", color: "#111111", fontSize: 14 }] },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();
    const react = textOf(await call(c, "export_code", { rootId: "tw", format: "react" }));
    const tailwind = textOf(await call(c, "export_code", { rootId: "tw", format: "tailwind" }));
    expect(tailwind).toContain("export function CardTailwind()");
    expect(tailwind).toContain('className="');
    expect(tailwind).toContain("bg-[color:#ffffff]");
    expect(tailwind).toContain("rounded-[8px]");
    expect(tailwind).not.toContain("style={{");
    expect(tailwind).not.toBe(react);
    const page = textOf(await call(c, "export_code", { rootId: "tw", format: "tailwind-html" }));
    expect(page).toContain("@tailwindcss/browser");
    expect(page).toContain('data-paprika-id="tw"');
    expect(page).not.toContain(' style="');
    const modules = (await call(c, "export_code", { rootId: "tw", format: "css-modules", cssVariables: true })).content.map((x) => x.text ?? "");
    expect(modules).toHaveLength(2);
    expect(modules[0]).toContain('import styles from "./CardTailwind.module.css";');
    expect(modules[0]).toContain("className={styles.cardTailwind}");
    expect(modules[1]).toContain("/* CardTailwind.module.css */");
    expect(modules[1]).toContain(".cardTailwind{box-sizing:border-box;");
    const angular = (await call(c, "export_code", { rootId: "tw", format: "angular", cssVariables: true })).content.map((x) => x.text ?? "");
    expect(angular).toHaveLength(3);
    expect(angular[0]).toContain("// CardTailwind.component.ts");
    expect(angular[0]).toContain('selector: "app-card-tailwind"');
    expect(angular[0]).toContain("standalone: true");
    expect(angular[1]).toContain('class="cardTailwind"');
    expect(angular[1]).not.toContain(' style="');
    expect(angular[2]).toContain("/* CardTailwind.component.css */");
    expect(angular[2]).toContain(".cardTailwind{box-sizing:border-box;");
    const svelte = textOf(await call(c, "export_code", { rootId: "tw", format: "svelte" }));
    expect(svelte).toContain("<!-- CardTailwind.svelte -->");
    expect(svelte).toContain("<style>");
    expect(svelte).toContain('class="cardTailwind"');
    expect(svelte).not.toContain(' style="');
    for (const format of ["css-modules", "angular", "svelte"] as const) {
      const missing = await call(c, "export_code", { rootId: "nope", format });
      expect(missing.isError).toBe(true);
    }
  });

  it("export_code declara Google Fonts e @font-face de fontes do workspace com fonts: link | embed | none (PAP-A-155)", async () => {
    const c = client;
    const ttfPath = join(repoRoot, "server/internal/server/testdata/fonts/Roboto-Regular.ttf");
    const raw = readFileSync(ttfPath);
    const imp = await call(c, "import_font", {
      src: `data:font/ttf;base64,${raw.toString("base64")}`,
      family: "ExportBrand",
      fileName: "ExportBrand-Regular.ttf",
    });
    expect(imp.isError, textOf(imp)).toBeFalsy();

    const created = await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "fx",
          name: "Font Export Card",
          x: 0,
          y: 1200,
          width: 300,
          height: 120,
          fill: "#ffffff",
          children: [
            { type: "text", id: "fx-ws", text: "Brand", fontFamily: "ExportBrand, sans-serif", fontSize: 24, color: "#111111", x: 12, y: 12 },
            { type: "text", id: "fx-g", text: "Jakarta italic", fontFamily: "Plus Jakarta Sans, sans-serif", fontSize: 14, fontWeight: 400, runs: [{ start: 8, end: 14, italic: true, fontWeight: 700 }], color: "#333333", x: 12, y: 56 },
          ],
        },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    const wantGoogle = "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:ital,wght@0,400;1,700&display=swap";

    // Default (link): HTML has <link>, @font-face pointing to ./fonts/ExportBrand-Regular.ttf, and returns copied font block.
    const htmlLink = await call(c, "export_code", { rootId: "fx", format: "html" });
    expect(htmlLink.isError, textOf(htmlLink)).toBeFalsy();
    expect(htmlLink.content).toHaveLength(2);
    expect(htmlLink.content[0]?.text).toContain(wantGoogle.replace(/&/g, "&amp;"));
    expect(htmlLink.content[0]?.text).toContain('url("./fonts/ExportBrand-Regular.ttf")');
    expect(htmlLink.content[1]?.text).toContain("/* fonts/ExportBrand-Regular.ttf */");
    expect(htmlLink.content[1]?.text).toContain("data:font/ttf;base64,");

    // embed: inline data URI in CSS, single content block for HTML/React/Tailwind/Svelte.
    const reactEmbed = await call(c, "export_code", { rootId: "fx", format: "react", fonts: "embed" });
    expect(reactEmbed.content).toHaveLength(1);
    expect(textOf(reactEmbed)).toContain("export const fontsCss =");
    expect(textOf(reactEmbed)).toContain(wantGoogle);
    expect(textOf(reactEmbed)).toContain("data:font/ttf;base64,");

    // css-modules / angular / svelte in link mode
    const mods = await call(c, "export_code", { rootId: "fx", format: "css-modules", fonts: "link" });
    expect(mods.content).toHaveLength(3);
    expect(mods.content[1]?.text).toContain(`@import url("${wantGoogle}");`);
    expect(mods.content[1]?.text).toContain('url("./fonts/ExportBrand-Regular.ttf")');
    expect(mods.content[2]?.text).toContain("/* fonts/ExportBrand-Regular.ttf */");

    const ang = await call(c, "export_code", { rootId: "fx", format: "angular", fonts: "link" });
    expect(ang.content).toHaveLength(4);
    expect(ang.content[2]?.text).toContain(`@import url("${wantGoogle}");`);
    expect(ang.content[3]?.text).toContain("/* fonts/ExportBrand-Regular.ttf */");

    const sv = await call(c, "export_code", { rootId: "fx", format: "svelte", fonts: "embed" });
    expect(sv.content).toHaveLength(1);
    expect(textOf(sv)).toContain(`@import url("${wantGoogle}");`);
    expect(textOf(sv)).toContain("data:font/ttf;base64,");

    // none: omits Google Fonts and @font-face completely.
    const htmlNone = textOf(await call(c, "export_code", { rootId: "fx", format: "html", fonts: "none" }));
    expect(htmlNone).not.toContain("fonts.googleapis.com");
    expect(htmlNone).not.toContain("@font-face");
    const twNone = textOf(await call(c, "export_code", { rootId: "fx", format: "tailwind", fonts: "none" }));
    expect(twNone).not.toContain("fontsCss");
  });

  it("SVG e PDF embutem subset da fonte usada e convertem fonte restrita em outlines com aviso (PAP-A-156)", async () => {
    const c = client;
    const ttfPath = join(repoRoot, "server/internal/server/testdata/fonts/Roboto-Regular.ttf");
    const raw = readFileSync(ttfPath);

    // Patch OS/2 fsType to 0x0002 (restricted license embedding) for the second font.
    const restricted = Buffer.from(raw);
    const numTables = restricted.readUInt16BE(4);
    for (let i = 0; i < numTables; i++) {
      const off = 12 + i * 16;
      if (restricted.toString("ascii", off, off + 4) === "OS/2") {
        const tblOff = restricted.readUInt32BE(off + 8);
        restricted.writeUInt16BE(0x0002, tblOff + 8);
        break;
      }
    }

    const impOk = await call(c, "import_font", {
      src: `data:font/ttf;base64,${raw.toString("base64")}`,
      family: "SubsetBrand",
      fileName: "SubsetBrand-Regular.ttf",
    });
    expect(impOk.isError, textOf(impOk)).toBeFalsy();

    const impRestr = await call(c, "import_font", {
      src: `data:font/ttf;base64,${restricted.toString("base64")}`,
      family: "LockedBrand",
      fileName: "LockedBrand-Regular.ttf",
    });
    expect(impRestr.isError, textOf(impRestr)).toBeFalsy();

    const created = await call(c, "create_nodes", {
      nodes: [
        { type: "text", id: "svg-ok", text: "Hello", fontFamily: "SubsetBrand, sans-serif", fontSize: 24, color: "#111111", x: 0, y: 1400 },
        { type: "text", id: "svg-locked", text: "Hello", fontFamily: "LockedBrand, sans-serif", fontSize: 24, color: "#223344", x: 0, y: 1460 },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    // 1. Embeddable font -> subsetted @font-face in SVG (both export_image and export_code).
    const svgOkImg = (await call(c, "export_image", { rootId: "svg-ok", format: "svg" })) as ToolResult & {
      structuredContent: { warnings: string[] };
    };
    expect(svgOkImg.isError, textOf(svgOkImg)).toBeFalsy();
    const svgOk = svgOkImg.content[0]?.text ?? "";
    expect(svgOk).toContain('@font-face{font-family:"SubsetBrand"');
    const match = svgOk.match(/data:font\/ttf;base64,([^"]+)/);
    expect(match?.[1]).toBeTruthy();
    const subsetBytes = Buffer.from(match?.[1] ?? "", "base64");
    expect(subsetBytes.length).toBeLessThan(raw.length / 2);
    expect(svgOkImg.structuredContent.warnings ?? []).toEqual([]);

    const svgOkCode = textOf(await call(c, "export_code", { rootId: "svg-ok", format: "svg" }));
    expect(svgOkCode).toContain('@font-face{font-family:"SubsetBrand"');

    // 2. Embeddable font -> subsetted TTF embedded in PDF (/FontFile2) with 0 warnings.
    const pdfOkImg = (await call(c, "export_image", { rootId: "svg-ok", format: "pdf" })) as ToolResult & {
      structuredContent: { warnings: string[] };
    };
    expect(pdfOkImg.isError, textOf(pdfOkImg)).toBeFalsy();
    const pdfOkBytes = Buffer.from(pdfOkImg.content[0]?.data ?? "", "base64");
    expect(pdfOkBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdfOkBytes.includes(Buffer.from("/FontFile2"))).toBe(true);
    expect(pdfOkImg.structuredContent.warnings ?? []).toEqual([]);

    // 3. Restricted font -> vector <path> outlines in SVG, no @font-face, no <text>, with warning.
    const svgLockedImg = (await call(c, "export_image", { rootId: "svg-locked", format: "svg" })) as ToolResult & {
      structuredContent: { warnings: string[] };
    };
    expect(svgLockedImg.isError, textOf(svgLockedImg)).toBeFalsy();
    const svgLocked = svgLockedImg.content[0]?.text ?? "";
    expect(svgLocked).not.toContain("@font-face");
    expect(svgLocked).not.toContain("<text");
    expect(svgLocked).toContain('<path d="M');
    expect(svgLocked).toContain('fill="#223344"');
    expect((svgLockedImg.structuredContent.warnings ?? []).join("; ")).toContain("LockedBrand");
    expect((svgLockedImg.structuredContent.warnings ?? []).join("; ")).toContain("outlines");

    // 4. Restricted font -> vector outlines in PDF (no /FontFile2), with warning.
    const pdfLockedImg = (await call(c, "export_image", { rootId: "svg-locked", format: "pdf" })) as ToolResult & {
      structuredContent: { warnings: string[] };
    };
    expect(pdfLockedImg.isError, textOf(pdfLockedImg)).toBeFalsy();
    const pdfLockedBytes = Buffer.from(pdfLockedImg.content[0]?.data ?? "", "base64");
    expect(pdfLockedBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdfLockedBytes.includes(Buffer.from("/FontFile2"))).toBe(false);
    expect((pdfLockedImg.structuredContent.warnings ?? []).join("; ")).toContain("LockedBrand");
    expect((pdfLockedImg.structuredContent.warnings ?? []).join("; ")).toContain("outlines");
  });

  it("duplicate_nodes: light/dark pair in one call, connectors re-pointed, one undo step", async () => {
    const c = client;
    await call(c, "set_tokens", { tokens: { bg: "#ffffff", fg: "#1e2336" } });
    await call(c, "set_tokens", { mode: "dark", tokens: { bg: "#14161f", fg: "#f2f2f2" } });
    await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame", id: "board", name: "Board", x: 0, y: 0, width: 300, height: 120, fill: "$bg",
          children: [
            { type: "shape", id: "a", x: 10, y: 10, width: 80, height: 40, text: "A", color: "$fg", fill: "$bg" },
            { type: "shape", id: "b", x: 150, y: 10, width: 80, height: 40, text: "B", color: "$fg", fill: "$bg" },
            { type: "connector", id: "ab", from: { nodeId: "a" }, to: { nodeId: "b" } },
          ],
        },
      ],
    });
    const r = (await c.callTool({ name: "duplicate_nodes", arguments: { ids: ["board"], offset: 340, props: { mode: "dark", name: "Board dark" } } })) as ToolResult & {
      structuredContent?: { copies: string[]; map: Record<string, string>; ids: string[]; roots: { id: string }[]; created: { id: string }[]; version: number };
    };
    const sc = r.structuredContent!;
    expect(JSON.parse(r.content[0]!.text!)).toEqual(sc);
    assertOutput("duplicate_nodes", sc);
    expect(sc.copies).toHaveLength(1);
    expect(Object.keys(sc.map).sort()).toEqual(["a", "ab", "b", "board"]);
    expect(sc.ids).toHaveLength(4);
    expect(sc.created).toHaveLength(4);
    expect(sc.roots).toHaveLength(1);
    expect(textOf(r)).toContain(`frame#${sc.roots[0]!.id}`);
    const copy = JSON.parse(textOf(await call(c, "get_nodes", { ids: [sc.copies[0]!, sc.map.ab!] }))).nodes as {
      id: string; mode?: string; name: string; x: number; from?: { nodeId: string }; to?: { nodeId: string };
    }[];
    expect(copy[0]).toMatchObject({ id: sc.copies[0], mode: "dark", name: "Board dark", x: 340 });
    expect(copy[1]!.from?.nodeId).toBe(sc.map.a);
    expect(copy[1]!.to?.nodeId).toBe(sc.map.b);
    expect(JSON.parse(textOf(await call(c, "lint_design", { ignoreRules: ["non-text-contrast"] }))).issues).toEqual([]);
    expect(textOf(await call(c, "duplicate_nodes", { ids: ["board"], props: { id: "x" } }))).toMatch(/props cannot set id/);
    expect(textOf(await call(c, "duplicate_nodes", { ids: ["nope"] }))).toBe("nodes do not exist: nope");
    await call(c, "step_history", { direction: "undo" });
    expect(textOf(await call(c, "get_nodes", { ids: [sc.copies[0]!] }))).toMatch(/nodes do not exist/);
    expect(textOf(await call(c, "get_document_outline"))).toContain("4 nodes");
  });

  it("duplicate_nodes compact mode and mapNames/mapDepth filters (PAP-A-214)", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "shell",
          name: "App Shell",
          x: 0,
          y: 0,
          width: 1280,
          height: 800,
          children: [
            {
              type: "frame",
              id: "sidebar",
              name: "Sidebar",
              width: 240,
              height: 800,
              children: [{ type: "text", id: "nav-settings", name: "Nav Settings", text: "Settings" }],
            },
            {
              type: "frame",
              id: "main",
              name: "Main",
              x: 240,
              width: 1040,
              height: 800,
              children: [
                {
                  type: "frame",
                  id: "content-slot",
                  name: "content_slot",
                  width: 1040,
                  height: 700,
                  children: Array.from({ length: 20 }, (_, i) => ({
                    type: "rect" as const,
                    name: `Row ${i}`,
                    width: 100,
                    height: 20,
                  })),
                },
              ],
            },
          ],
        },
      ],
    });

    const compactRes = (await c.callTool({
      name: "duplicate_nodes",
      arguments: { ids: ["shell"], compact: true },
    })) as ToolResult & {
      structuredContent?: { copies: string[]; map: Record<string, string>; roots: { id: string }[]; totalCreated?: number; ids?: unknown; created?: unknown };
    };
    const sc1 = compactRes.structuredContent!;
    assertOutput("duplicate_nodes", sc1);
    expect(sc1.ids).toBeUndefined();
    expect(sc1.created).toBeUndefined();
    expect(sc1.totalCreated).toBe(25);
    expect(Object.keys(sc1.map)).toEqual(["shell"]);

    const namedRes = (await c.callTool({
      name: "duplicate_nodes",
      arguments: { ids: ["shell"], compact: true, mapNames: ["content_slot", "settings"] },
    })) as ToolResult & {
      structuredContent?: {
        copies: string[];
        map: Record<string, string>;
        roots: { id: string }[];
        matched?: { id: string; sourceId: string; name: string; type: string; parentId: string | null }[];
        totalCreated?: number;
      };
    };
    const sc2 = namedRes.structuredContent!;
    assertOutput("duplicate_nodes", sc2);
    expect(sc2.totalCreated).toBe(25);
    expect(Object.keys(sc2.map).sort()).toEqual(["content-slot", "nav-settings", "shell"]);
    expect(sc2.matched?.map((n) => n.sourceId).sort()).toEqual(["content-slot", "nav-settings"]);

    const depthRes = (await c.callTool({
      name: "duplicate_nodes",
      arguments: { ids: ["shell"], compact: true, mapDepth: 1 },
    })) as ToolResult & {
      structuredContent?: { map: Record<string, string>; matched?: { sourceId: string }[]; totalCreated?: number };
    };
    const sc3 = depthRes.structuredContent!;
    assertOutput("duplicate_nodes", sc3);
    expect(Object.keys(sc3.map).sort()).toEqual(["main", "shell", "sidebar"]);
    expect(sc3.matched?.map((n) => n.sourceId).sort()).toEqual(["main", "shell", "sidebar"]);
  });

  it("lint_design reports exact px deltas, border-box stroke hint, and text-clip inside fixed-height clip: true (PAP-A-215)", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "val-row",
          name: "Val Row",
          width: 268,
          height: 40,
          fill: "#ffffff",
          stroke: { color: "#111111", width: 1 },
          layout: { mode: "row", padding: [0, 16, 0, 16], gap: 8 },
          children: [
            { type: "rect", id: "main", name: "Main", width: 200, height: 24, fill: "#111111" },
            { type: "rect", id: "sub", name: "Sub", width: 60, height: 24, fill: "#111111" },
          ],
        },
        {
          type: "frame",
          id: "card",
          name: "Card",
          x: 400,
          y: 0,
          width: 1120,
          height: 200,
          fill: "#ffffff",
          stroke: { color: "#111111", width: 1 },
          layout: { mode: "column" },
          children: [{ type: "rect", id: "inner", name: "Inner", width: 1120, height: 100, fill: "#111111" }],
        },
        {
          type: "frame",
          id: "clamped",
          name: "Clamped Row",
          x: 0,
          y: 300,
          width: 120,
          height: 24,
          clip: true,
          fill: "#ffffff",
          layout: { mode: "row" },
          children: [
            {
              type: "text",
              id: "lbl",
              name: "Clamped",
              text: "Very long status label that wraps",
              width: "fill",
              height: 24,
              fontSize: 14,
              color: "#111111",
            },
          ],
        },
      ],
    });
    const lint = JSON.parse(textOf(await call(c, "lint_design", { ignoreRules: ["raw-color", "non-text-contrast"] }))) as {
      issues: { rule: string; nodeId: string; message: string }[];
    };
    expect(lint.issues.find((i) => i.rule === "layout-overflow" && i.nodeId === "val-row")?.message).toBe(
      'row children leave "Val Row" (268×40) on width (needed 268px, available 234px (268 - 2px stroke - 32px padding), +34px): Sub',
    );
    expect(lint.issues.find((i) => i.rule === "layout-overflow" && i.nodeId === "card")?.message).toBe(
      'column children leave "Card" (1120×200) on width (needed 1120px, available 1118px (1120 - 2px stroke), +2px; use "fill" to account for border-box stroke): Inner',
    );
    expect(lint.issues.find((i) => i.rule === "text-clip" && i.nodeId === "lbl")?.message).toMatch(
      /text "Clamped" wrapped to \d+ lines inside fixed-height "Clamped Row" with clip: true/,
    );
  });

  it("bulk ids updates in update_nodes/apply_ops and create_instance slotNodes/place/compact (PAP-A-216)", async () => {
    const c = client;
    await call(c, "create_page", { id: "p-comp", name: "Components" });
    await call(c, "create_page", { id: "p-screens", name: "Screens" });
    await call(c, "create_nodes", {
      parentId: "p-comp",
      nodes: [
        { type: "rect", id: "sel1", name: "Selector 1", width: 120, height: 32, radius: 0, fill: "#ffffff" },
        { type: "rect", id: "sel2", name: "Selector 2", x: 140, width: 120, height: 32, radius: 0, fill: "#ffffff" },
        { type: "rect", id: "sel3", name: "Selector 3", x: 280, width: 120, height: 32, radius: 0, fill: "#ffffff" },
        {
          type: "frame",
          id: "app-shell",
          name: "App Shell",
          y: 80,
          width: 1280,
          height: 800,
          fill: "#ffffff",
          children: [
            { type: "frame", id: "sidebar", name: "Sidebar", width: 240, height: 800, fill: "#111111" },
            { type: "frame", id: "content-slot", name: "Content", slot: "content", x: 240, width: 1040, height: 800, fill: "#fafafa" },
          ],
        },
      ],
    });
    await call(c, "create_component", {
      id: "app-shell",
      props: [{ name: "activeNav", type: "variant", default: "home", options: ["home", "orders"] }],
    });

    await call(c, "update_nodes", { ids: ["sel1", "sel2", "sel3"], props: { radius: 8 } });
    const afterTop = JSON.parse(textOf(await call(c, "get_nodes", { ids: ["sel1", "sel2", "sel3"] }))).nodes as { radius: number }[];
    expect(afterTop.map((n) => n.radius)).toEqual([8, 8, 8]);

    await call(c, "update_nodes", {
      updates: [
        { ids: ["sel1", "sel2"], props: { fill: "#222222" } },
        { id: "sel3", props: { fill: "#333333" } },
      ],
    });
    await call(c, "apply_ops", { ops: [{ op: "update", ids: ["sel1", "sel2"], props: { radius: 12 } }] });
    const afterBulk = JSON.parse(textOf(await call(c, "get_nodes", { ids: ["sel1", "sel2", "sel3"] }))).nodes as { radius: number; fill: string }[];
    expect(afterBulk).toEqual([
      expect.objectContaining({ radius: 12, fill: "#222222" }),
      expect.objectContaining({ radius: 12, fill: "#222222" }),
      expect.objectContaining({ radius: 8, fill: "#333333" }),
    ]);

    const instRes = (await c.callTool({
      name: "create_instance",
      arguments: {
        componentId: "app-shell",
        parentId: "p-screens",
        name: "Orders Screen",
        place: "free",
        compact: true,
        propValues: { activeNav: "orders" },
        slotNodes: {
          content: [{ type: "frame", id: "orders-body", name: "Orders Body", width: 1040, height: 600, fill: "#ffffff" }],
        },
      },
    })) as ToolResult & {
      structuredContent?: {
        instance: string;
        copies: Record<string, string>;
        slotSources?: Record<string, string[]>;
        totalCopies?: number;
        created?: unknown;
      };
    };
    const sc = instRes.structuredContent!;
    assertOutput("create_instance", sc);
    expect(sc.created).toBeUndefined();
    expect(sc.totalCopies).toBe(2);
    expect(Object.keys(sc.copies)).toEqual(["content/orders-body"]);
    expect(sc.slotSources).toEqual({ content: ["orders-body"] });

    await call(c, "step_history", { direction: "undo" });
    expect(textOf(await call(c, "get_nodes", { ids: [sc.instance] }))).toMatch(/nodes do not exist/);
    expect(textOf(await call(c, "get_nodes", { ids: ["orders-body"] }))).toMatch(/nodes do not exist/);
  });

  it("lint_design flags missing-glyph for characters absent from the node's font (PAP-A-217)", async () => {
    const c = client;
    await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "glyph-board",
          name: "Glyph Board",
          width: 360,
          height: 120,
          fill: "#ffffff",
          children: [
            { type: "text", id: "bad-glyph", name: "Select", text: "Operador ▾", fontFamily: "Inter, sans-serif", x: 16, y: 16, color: "#111111" },
            { type: "text", id: "good-glyph", name: "Title", text: "Configurações · Operador", fontFamily: "Inter, sans-serif", x: 16, y: 56, color: "#111111" },
          ],
        },
      ],
    });
    const lint = JSON.parse(textOf(await call(c, "lint_design", { rootId: "glyph-board", ignoreRules: ["raw-color"] }))) as {
      issues: { rule: string; severity: string; nodeId: string; message: string }[];
    };
    const missing = lint.issues.filter((i) => i.rule === "missing-glyph");
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ nodeId: "bad-glyph", severity: "warning" });
    expect(missing[0]!.message).toContain('"▾" (U+25BE)');

    const ignored = JSON.parse(textOf(await call(c, "lint_design", { rootId: "glyph-board", ignoreRules: ["raw-color", "missing-glyph"] }))) as {
      issues: { rule: string }[];
    };
    expect(ignored.issues.some((i) => i.rule === "missing-glyph")).toBe(false);
  });

  it("agent layer: structuredContent, undo batch, actor from clientInfo over HTTP sessions, pt-BR guide", async () => {
    const c = client;
    const r = (await c.callTool({ name: "create_nodes", arguments: { nodes: [{ type: "rect", id: "b1" }], batch: "draw 3" } })) as ToolResult & { structuredContent?: unknown };
    expect(r.structuredContent).toEqual(await withWorkspace({
      ids: ["b1"],
      roots: [{ id: "b1", name: "", type: "rect", x: 0, y: 0, width: 100, height: 100 }],
      created: [{ id: "b1", name: "", type: "rect", parentId: null }],
      version: 1,
    }));
    assertOutput("create_nodes", r.structuredContent);
    expect(textOf(r)).toContain("rect#b1 100×100 @0,0");
    await call(c, "set_tokens", { tokens: { ink: "#111111" }, batch: "draw 3" });
    const g = (await c.callTool({ name: "group_nodes", arguments: { ids: ["b1"], id: "gb", batch: "draw 3" } })) as ToolResult & { structuredContent?: unknown };
    expect(g.structuredContent).toEqual(await withWorkspace({
      group: "gb",
      parents: [
        { parentId: null, children: ["gb"] },
        { parentId: "gb", children: ["b1"] },
      ],
      created: ["gb"],
      version: 3,
    }));
    const nodes = (await c.callTool({ name: "get_nodes", arguments: { ids: ["gb"] } })) as ToolResult & { structuredContent?: { nodes: unknown[] } };
    expect(JSON.parse(textOf(nodes))).toEqual(nodes.structuredContent);
    const hist = (await c.callTool({ name: "get_history", arguments: {} })) as ToolResult & { structuredContent?: { entries: { actor: string; label: string; ops: number }[] } };
    expect(hist.structuredContent?.entries.map(({ actor, label, ops }) => ({ actor, label, ops }))).toEqual([{ actor: "agent:parity", label: "draw 3", ops: 3 }]);
    const lint = (await c.callTool({ name: "lint_design", arguments: {} })) as ToolResult & { structuredContent?: { ok: boolean } };
    expect(lint.structuredContent).toEqual(JSON.parse(textOf(lint)));
    const path = (await c.callTool({ name: "path_info", arguments: { d: "M0 0 C 0 10 10 10 10 0" } })) as ToolResult & { structuredContent?: unknown };
    expect(path.structuredContent).toEqual(JSON.parse(textOf(path)));
    const undo = (await c.callTool({ name: "step_history", arguments: { direction: "undo" } })) as ToolResult & { structuredContent?: unknown };
    assertOutput("step_history", undo.structuredContent);
    expect(undo.structuredContent).toEqual(await withWorkspace({ direction: "undo", applied: true, undone: true, version: 4, canUndo: false, canRedo: true }));
    const after = (await c.callTool({ name: "get_history", arguments: {} })) as ToolResult & { structuredContent?: { entries: unknown[]; redo: { actor: string; label: string; ops: number }[]; steps: { kind: string; actor: string; at: number; label: string }[]; canUndo: boolean; canRedo: boolean } };
    assertOutput("get_history", after.structuredContent);
    expect(after.structuredContent).toMatchObject({ entries: [], canUndo: false, canRedo: true });
    expect(after.structuredContent?.redo.map(({ actor, label, ops }) => ({ actor, label, ops }))).toEqual([{ actor: "agent:parity", label: "draw 3", ops: 3 }]);
    expect(after.structuredContent?.steps).toEqual([{ kind: "undo", actor: "agent:parity", at: expect.any(Number), label: "draw 3" }]);
    expect(textOf(await call(c, "get_document_outline", {}))).toContain("tokens: (none)");
    expect(textOf(await call(c, "get_design_guide", { language: "pt-BR" }))).toMatch(/^# Paprika: guia para agentes/);
    expect(textOf(await call(c, "get_design_guide", { topic: "styles" }))).toMatch(/^# Paprika: visual style recipes[\s\S]*\n## Glassmorphism\n/);
    expect(textOf(await call(c, "get_design_guide", { topic: "styles", language: "pt-BR" }))).toMatch(/^# Paprika: receitas de estilos visuais/);
    const bad = await call(c, "delete_nodes", { ids: ["nope"] });
    expect(textOf(bad)).toBe('op[0]: node "nope" does not exist');
    await call(c, "create_nodes", {
      nodes: [
        { type: "frame", id: "box", layout: { mode: "column" }, children: [{ type: "text", id: "lbl", text: "Olá" }] },
        { type: "shape", id: "far", x: 400, y: 0 },
        { type: "connector", id: "arrow", from: { nodeId: "box" }, to: { nodeId: "far" } },
      ],
    });
    const lbl = JSON.parse(textOf(await call(c, "get_nodes", { ids: ["lbl"] }))).nodes[0];
    expect([lbl.width, lbl.height]).toEqual(["hug", "hug"]);
    const del = (await c.callTool({ name: "delete_nodes", arguments: { ids: ["box"] } })) as ToolResult & { structuredContent?: { deleted: string[] } };
    expect(del.structuredContent?.deleted).toEqual(["box", "lbl", "arrow"]);
  });

  it("MCP via stdio enxerga as mudanças do servidor HTTP", async () => {
    await call(client, "create_nodes", { nodes: [{ type: "rect", id: "viaHttp", name: "do HTTP" }] });
    const stdio = new Client({ name: "parity-stdio", version: "0" });
    await stdio.connect(new StdioClientTransport({ ...srv.stdioCommand(), stderr: "pipe" }));
    try {
      expect(textOf(await call(stdio, "find_nodes", { name: "do http" }))).toContain("rect#viaHttp");
      await call(stdio, "update_nodes", { updates: [{ id: "viaHttp", props: { name: "do stdio" } }] });
      await waitFor(async () => (await srv.doc()).nodes.viaHttp?.name === "do stdio");
    } finally {
      await stdio.close();
    }
  }, 30_000);

  it("mover um board entre servidores: export --root no A, import_document no B, outline igual (PAP-B-013)", async () => {
    const c = client;
    await call(c, "set_tokens", { tokens: { ink: "#111111", paper: "#fbf8f4", accent: "$ink", unused: "#123456" } });
    await call(c, "create_nodes", { nodes: [
      { type: "frame", id: "chip", name: "Chip", component: true, x: 500, y: 0, width: 60, height: 60, fill: "$ink", children: [
        { type: "rect", id: "ck", x: 5, y: 5, width: 20, height: 20 },
      ] },
      { type: "rect", id: "fora", x: 900, y: 0, width: 30, height: 30 },
      { type: "frame", id: "board", name: "Board", x: 0, y: 0, width: 300, height: 200, fill: "$paper", children: [
        { type: "shape", id: "a", shape: "rect", x: 10, y: 10, width: 80, height: 40, fill: "$accent" },
        { type: "shape", id: "b", shape: "rect", x: 150, y: 60, width: 80, height: 40, color: "$ink" },
        { type: "connector", id: "k-in", from: { nodeId: "a" }, to: { nodeId: "b" } },
        { type: "connector", id: "k-out", from: { nodeId: "a" }, to: { nodeId: "fora" } },
        { type: "frame", id: "inst", instanceOf: "chip", x: 20, y: 120 },
      ] },
    ] });
    const outlineA = textOf(await call(c, "get_document_outline", {}));
    const out = join(srv.dir, "board.json");
    const cli = spawnSync(srv.stdioCommand().command, ["export", "--root", "board", "--db", join(srv.dir, "doc.db"), "-o", out], {
      encoding: "utf8",
      input: `${E2E_OWNER_PASSWORD}\n`,
    });
    expect(cli.status, cli.stderr).toBe(0);
    expect(cli.stderr).toContain('conector "k-out"');
    const exported = JSON.parse(readFileSync(out, "utf8")) as { nodes: Record<string, unknown>; tokens: Record<string, unknown> };
    expect(exported.nodes.fora).toBeUndefined();
    expect(exported.tokens).toEqual({ paper: "#fbf8f4", ink: "#111111", accent: "$ink" });
    const srvB = await startServer();
    const b = new Client({ name: "parity-b", version: "0" });
    try {
      await b.connect(mcpTransport(srvB.url));
      const before = JSON.parse(textOf(await call(b, "list_workspaces", {})));
      const r = (await call(b, "import_document", { document: exported })) as ToolResult & { structuredContent?: { workspace: { id: string; name: string; active: boolean; nodes: number }; active: string } };
      expect(r.isError, textOf(r)).toBeFalsy();
      const sc = r.structuredContent!;
      expect(sc.workspace).toMatchObject({ name: "Board", active: false, nodes: Object.keys(exported.nodes).length });
      expect(sc.active).toBe(before.active);
      const after = JSON.parse(textOf(await call(b, "list_workspaces", {})));
      expect(after.active).toBe(before.active);
      expect(after.workspaces).toHaveLength(2);
      expect(textOf(await call(b, "get_document_outline", {}))).not.toContain("board");
      await call(b, "manage_workspace", { action: "open", id: sc.workspace.id });
      const tree = (s: string) => s.slice(s.indexOf("\n\n") + 2);
      const body = (s: string) => tree(s).split("\n").filter((l) => !l.startsWith("content:") && !l.startsWith("next:")).join("\n");
      const dropped = (s: string) => body(s).split("\n").filter((l) => !l.includes("#fora") && !l.includes("#k-out")).join("\n");
      expect(body(textOf(await call(b, "get_document_outline", {})))).toBe(dropped(outlineA));
      const again = (await call(b, "import_document", { document: exported })) as ToolResult & { structuredContent?: { workspace: { id: string } } };
      expect(again.structuredContent!.workspace.id).not.toBe(sc.workspace.id);
    } finally {
      await b.close();
      await srvB.stop();
    }
  }, 60_000);

  it("tokens de comprimento: create, reflow, recusa de cor e var() no export", async () => {
    const c = client;
    const guide = textOf(await call(c, "get_design_guide", {}));
    expect(guide).toMatch(/\[vertical, horizontal\]/);
    expect(guide).toMatch(/\[top, right, bottom, left\]/);
    await call(c, "set_tokens", { tokens: { "space.md": 8, "radius.md": 12, brand: "#ff0000" } });
    await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame", id: "la", width: 120, height: 100, radius: "$radius.md",
          layout: { mode: "column", gap: "$space.md", padding: "$space.md" },
          children: [
            { type: "rect", id: "la1", width: 20, height: 20 },
            { type: "rect", id: "la2", width: 20, height: 20 },
          ],
        },
        {
          type: "frame", id: "lb", x: 200, width: 80, height: 80,
          layout: { mode: "column", gap: "$space.md", padding: ["$space.md", 4, "$space.md", 4] },
          children: [{ type: "rect", id: "lb1", width: 20, height: 20 }],
        },
      ],
    });
    const before = JSON.parse(textOf(await call(c, "get_bounds", { ids: ["la1", "la2", "lb1"] })));
    expect(before.boxes.la1.y).toBeCloseTo(8, 5);
    expect(before.boxes.la2.y).toBeCloseTo(36, 5);
    expect(before.boxes.lb1.y).toBeCloseTo(8, 5);
    await call(c, "set_tokens", { tokens: { "space.md": 24 } });
    const after = JSON.parse(textOf(await call(c, "get_bounds", { ids: ["la1", "la2", "lb1"] })));
    expect(after.boxes.la1.y).toBeCloseTo(24, 5);
    expect(after.boxes.la2.y).toBeCloseTo(68, 5);
    expect(after.boxes.lb1.y).toBeCloseTo(24, 5);
    const bad = (await c.callTool({ name: "create_nodes", arguments: { nodes: [{ type: "rect", id: "bad", radius: "$brand" }] } })) as ToolResult;
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('token "$brand" resolved to "#ff0000", expected a length');
    const html = textOf(await call(c, "export_code", { rootId: "la", format: "html", cssVariables: true }));
    expect(html).toContain("gap:var(--space\\.md)");
    expect(html).toContain("border-radius:var(--radius\\.md)");
  });
  it("apontamentos: o humano aponta pelo canvas, o agente lista, pega e resolve", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    expect(client.getInstructions()).toContain("get_design_guide");
    expect(textOf(await call(client, "get_design_guide", { language: "en" }))).toContain("list_pins");
    const post = await fetch(`${srv.url}/api/pins`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ region: { x: 10, y: 20, width: 120, height: 40 }, text: "Aumente este título" }),
    });
    expect(post.status).toBe(201);
    const { pin } = (await post.json()) as { pin: { id: string; n: number; status: string } };
    expect(pin.status).toBe("open");

    const wrote = await call(client, "create_nodes", { nodes: [{ type: "rect", name: "pin-probe", width: 10, height: 10 }] });
    expect(wrote.isError, textOf(wrote)).toBeFalsy();
    expect((wrote as WithStruct).structuredContent.openPins).toBeGreaterThanOrEqual(1);
    expect(textOf(wrote)).toContain("call list_pins");

    const listed = (await call(client, "list_pins", {})) as WithStruct;
    const mine = (listed.structuredContent.pins as { id: string; text: string; region: { width: number } }[]).find((p) => p.id === pin.id)!;
    expect(mine.text).toBe("Aumente este título");
    expect(mine.region.width).toBe(120);

    const claimed = (await call(client, "act_on_pin", { action: "claim", id: pin.id })) as WithStruct;
    assertOutput("act_on_pin", claimed.structuredContent);
    expect((claimed.structuredContent.pin as { status: string }).status).toBe("claimed");
    await call(client, "create_nodes", { nodes: [{ type: "rect", id: "pin-target", name: "pin-target", x: 300, y: 50, width: 80, height: 30 }] });
    const bad = await client.callTool({ name: "act_on_pin", arguments: { action: "reanchor", id: pin.id, nodeId: "pin-ghost" } });
    expect(bad.isError).toBe(true);
    const moved = (await call(client, "act_on_pin", { action: "reanchor", id: pin.id, nodeId: "pin-target" })) as WithStruct;
    assertOutput("act_on_pin", moved.structuredContent);
    expect(moved.structuredContent.pin).toMatchObject({ status: "claimed", nodeId: "pin-target", region: { x: 300, y: 50, width: 80, height: 30 } });
    expect((moved.structuredContent.pin as { nodeMissing?: boolean }).nodeMissing).toBeFalsy();
    const resolved = (await call(client, "act_on_pin", { action: "resolve", id: pin.id, text: "Título em 32px" })) as WithStruct;
    assertOutput("act_on_pin", resolved.structuredContent);
    expect(resolved.structuredContent.pin).toMatchObject({ status: "resolved", reply: "Título em 32px" });
    expect((resolved.structuredContent.pin as { replies: { author: string; text: string }[] }).replies).toEqual([
      expect.objectContaining({ author: expect.stringMatching(/^agent:/), text: "Título em 32px" }),
    ]);
    const replied = (await call(client, "act_on_pin", { action: "reply", id: pin.id, text: "Pode ser semibold?" })) as WithStruct;
    assertOutput("act_on_pin", replied.structuredContent);
    expect((replied.structuredContent.pin as { status: string; replies: { text: string }[] }).status).toBe("resolved");
    expect((replied.structuredContent.pin as { replies: { text: string }[] }).replies.map((r) => r.text)).toEqual([
      "Título em 32px",
      "Pode ser semibold?",
    ]);

    const waited = (await call(client, "wait_for_pins", { timeoutMs: 0, since: listed.structuredContent.rev as number })) as WithStruct;
    expect(waited.structuredContent.timedOut).toBe(true);
    const missing = await client.callTool({ name: "act_on_pin", arguments: { action: "claim", id: "nope" } });
    expect(missing.isError).toBe(true);
  });

  it("comentários com Para: só os de agentes viram tarefa, os de pessoas ficam só para leitura", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const make = async (text: string, to?: string) => {
      const res = await fetch(`${srv.url}/api/pins`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ region: { x: 0, y: 0, width: 10, height: 10 }, text, ...(to === undefined ? {} : { to }) }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { pin: { id: string; to: string } }).pin;
    };
    const forPeople = await make("Comentário para o time", "people");
    const forOther = await make("Só para outro agente", "agent:outro");
    const forAny = await make("Qualquer agente");
    expect(forPeople.to).toBe("people");
    expect(forAny.to).toBe("");
    const badTo = await fetch(`${srv.url}/api/pins`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ region: { x: 0, y: 0, width: 1, height: 1 }, text: "x", to: "ninguém" }),
    });
    expect(badTo.status).toBe(400);

    const texts = (r: unknown) => ((r as WithStruct).structuredContent.pins as { text: string }[]).map((p) => p.text);
    const agents = texts(await call(client, "list_pins", {}));
    expect(agents).toContain("Qualquer agente");
    expect(agents).not.toContain("Comentário para o time");
    expect(agents).not.toContain("Só para outro agente");
    expect(texts(await call(client, "list_pins", { to: "people" }))).toEqual(["Comentário para o time"]);
    expect(texts(await call(client, "list_pins", { to: "all" }))).toEqual(expect.arrayContaining(["Comentário para o time", "Só para outro agente"]));

    const refused = (await client.callTool({ name: "act_on_pin", arguments: { action: "claim", id: forPeople.id } })) as ToolResult;
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("comment for people");
    const other = (await client.callTool({ name: "act_on_pin", arguments: { action: "resolve", id: forOther.id, text: "feito" } })) as ToolResult;
    expect(other.isError).toBe(true);
    expect(textOf(other)).toContain("agent:outro");
    const replied = (await call(client, "act_on_pin", { action: "reply", id: forPeople.id, text: "Vi, obrigado" })) as WithStruct;
    expect((replied.structuredContent.pin as { status: string }).status).toBe("open");

    const patched = await fetch(`${srv.url}/api/pins/${forPeople.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: "" }),
    });
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as { pin: { to: string } }).pin.to).toBe("");
    const claimed = (await call(client, "act_on_pin", { action: "claim", id: forPeople.id })) as WithStruct;
    expect((claimed.structuredContent.pin as { status: string }).status).toBe("claimed");
    for (const id of [forPeople.id, forOther.id, forAny.id]) await fetch(`${srv.url}/api/pins/${id}`, { method: "DELETE" });
  });

  it("pin external references: upload image, attach links, expose in list_pins/wait_for_pins/claim (PAP-A-218)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    // Minimal 1x1 PNG
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const up = await fetch(`${srv.url}/api/pin-references?name=ref-card.png`, {
      method: "POST",
      headers: { "content-type": "image/png" },
      body: png,
    });
    expect(up.status).toBe(201);
    const { reference } = (await up.json()) as { reference: { id: string; kind: string; name: string; url: string; mime: string; width: number; height: number; size: number } };
    expect(reference).toMatchObject({ kind: "image", name: "ref-card.png", mime: "image/png", width: 1, height: 1, size: png.length });

    const fetchedImg = await fetch(`${srv.url}${reference.url}`);
    expect(fetchedImg.status).toBe(200);
    expect(fetchedImg.headers.get("content-type")).toBe("image/png");
    expect(fetchedImg.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await fetchedImg.arrayBuffer())).toEqual(png);

    const badSvg = await fetch(`${srv.url}/api/pin-references?name=x.svg`, {
      method: "POST",
      headers: { "content-type": "image/svg+xml" },
      body: "<svg xmlns='http://www.w3.org/2000/svg'/>",
    });
    expect(badSvg.status).toBe(415);

    const created = await fetch(`${srv.url}/api/pins`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        region: { x: 10, y: 20, width: 80, height: 40 },
        text: "Seguir referências externas",
        references: [
          { kind: "image", id: reference.id, name: "ref-card.png" },
          { kind: "link", url: "https://w3.org/WAI/WCAG22", label: "WCAG 2.2" },
        ],
      }),
    });
    expect(created.status).toBe(201);
    const { pin } = (await created.json()) as { pin: { id: string; references: { kind: string; url: string; label?: string; name?: string }[] } };
    expect(pin.references).toHaveLength(2);

    const listed = (await call(client, "list_pins", {})) as WithStruct;
    const found = (listed.structuredContent.pins as { id: string; references?: unknown[] }[]).find((p) => p.id === pin.id)!;
    expect(found.references).toHaveLength(2);
    expect(listed.content.some((c) => c.type === "image")).toBe(false);

    const listedImg = (await call(client, "list_pins", { includeImages: true })) as WithStruct;
    expect(listedImg.content.some((c) => c.type === "image")).toBe(true);

    const waited = (await call(client, "wait_for_pins", { since: 0, timeoutMs: 200 })) as WithStruct;
    const wFound = (waited.structuredContent.pins as { id: string; references?: unknown[] }[]).find((p) => p.id === pin.id)!;
    expect(wFound.references).toHaveLength(2);

    const claimed = (await call(client, "act_on_pin", { action: "claim", id: pin.id })) as WithStruct;
    expect((claimed.structuredContent.pin as { references?: unknown[] }).references).toHaveLength(2);
    expect(claimed.content.some((c) => c.type === "image")).toBe(true);

    await fetch(`${srv.url}/api/pins/${pin.id}`, { method: "DELETE" });
  });

  it("workspace chat: HTTP /api/chat and MCP post_chat, read_chat, wait_for_chat (PAP-A-158)", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const created = await call(client, "create_nodes", {
      nodes: [{ type: "frame", id: "chat-target", name: "Hero Card", width: 320, height: 180 }],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    // Human posts via HTTP citing the node.
    const postRes = await fetch(`${srv.url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Please refine the Hero Card contrast", to: "", nodeIds: ["chat-target"] }),
    });
    expect(postRes.status).toBe(201);
    const { message: humanMsg } = (await postRes.json()) as { message: { id: string; seq: number; nodes?: { id: string; name?: string }[] } };
    expect(humanMsg.nodes?.[0]?.id).toBe("chat-target");
    expect(humanMsg.nodes?.[0]?.name).toBe("Hero Card");

    // Agent reads via read_chat.
    const read = (await call(client, "read_chat", { since: 0, limit: 20 })) as WithStruct;
    const msgs = read.structuredContent.messages as { id: string; text: string }[];
    expect(msgs.some((m) => m.id === humanMsg.id)).toBe(true);
    const revAfterHuman = read.structuredContent.rev as number;

    // Agent replies via post_chat citing the node.
    const reply = (await call(client, "post_chat", {
      text: "Updated Hero Card contrast to AAA.",
      nodeIds: ["chat-target"],
    })) as WithStruct;
    const replyMsg = reply.structuredContent.message as { id: string; author: string; to: string; nodes?: { id: string }[] };
    expect(replyMsg.author).toMatch(/^agent:/);
    expect(replyMsg.to).toBe("people");
    expect(replyMsg.nodes?.[0]?.id).toBe("chat-target");
    const revAfterReply = reply.structuredContent.rev as number;
    expect(revAfterReply).toBeGreaterThan(revAfterHuman);

    // wait_for_chat wakes when a new human message arrives after revAfterReply.
    const waiter = call(client, "wait_for_chat", { since: revAfterReply, timeoutMs: 4000 }) as Promise<WithStruct>;
    await new Promise((r) => setTimeout(r, 120));
    const followUp = await fetch(`${srv.url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Now check mobile spacing", to: "" }),
    });
    expect(followUp.status).toBe(201);
    const woke = await waiter;
    expect(woke.structuredContent.timedOut).toBe(false);
    expect((woke.structuredContent.messages as { text: string }[]).some((m) => m.text === "Now check mobile spacing")).toBe(true);

    // HTTP GET /api/chat returns all messages in chronological order.
    const listed = (await (await fetch(`${srv.url}/api/chat`)).json()) as { messages: { text: string }[] };
    expect(listed.messages.map((m) => m.text)).toContain("Updated Hero Card contrast to AAA.");
  });

  it("radius aceita um valor ou [tl, tr, br, bl] em frame, rect e image", async () => {
    const c = client;
    expect(textOf(await call(c, "get_design_guide", {}))).toMatch(/\[tl, tr, br, bl\]/);
    expect(textOf(await call(c, "get_design_guide", { language: "pt-BR" }))).toMatch(/\[tl, tr, br, bl\]/);
    await call(c, "set_tokens", { tokens: { "radius.md": 10 } });
    const created = await call(c, "create_nodes", {
      nodes: [
        { type: "rect", id: "rc", width: 80, height: 40, fill: "#c8401f", radius: [24, "$radius.md", 0, 4] },
        { type: "image", id: "ri", width: 40, height: 40, src: "data:image/png;base64,aaaa", radius: [0, 8, 8, 0], alt: "a" },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();
    const html = textOf(await call(c, "export_code", { rootId: "rc", format: "html" }));
    expect(html).toContain("border-radius:24px 10px 0px 4px");
    const svg = textOf(await call(c, "export_code", { rootId: "rc", format: "svg" }));
    expect(svg).toContain("<path");
    expect(svg).not.toContain("rx=");
    const badShape = (await c.callTool({ name: "create_nodes", arguments: { nodes: [{ type: "ellipse", id: "re", radius: [1, 2, 3, 4] }] } })) as ToolResult;
    expect(badShape.isError).toBe(true);
    const short = (await c.callTool({ name: "create_nodes", arguments: { nodes: [{ type: "rect", id: "rs", radius: [1, 2] }] } })) as ToolResult;
    expect(short.isError).toBe(true);
  });

  it("posiciona frames de topo sem sobreposição (PAP-B-061)", async () => {
    expect(textOf(await call(client, "get_design_guide", { language: "en" }))).toContain("Placement:");
    expect(textOf(await call(client, "get_design_guide", { language: "pt-BR" }))).toContain("Posicionamento:");
    const { tools } = await client.listTools();
    for (const name of ["create_nodes", "duplicate_nodes", "import_markup", "import_image", "import_document"]) {
      expect(tools.find((t) => t.name === name)?.description).toContain("place");
    }
    const other = new Client({ name: "parity-place", version: "0" });
    await other.connect(mcpTransport(srv.url));
    try {
      const make = (c: Client, name: string) =>
        call(c, "create_nodes", { nodes: [{ type: "frame", name, width: 200, height: 100 }] });
      await Promise.all([0, 1, 2].flatMap((i) => [make(client, `A${i}`), make(other, `B${i}`)]));
    } finally {
      await other.close();
    }
    const doc = await srv.doc();
    const frames = doc.rootIds.map((id) => doc.nodes[id]).filter((n) => n?.type === "frame");
    expect(frames).toHaveLength(6);
    expect(frames.map((n) => `${n.x},${n.y}`).sort()).toEqual(["0,0", "1120,0", "1400,0", "280,0", "560,0", "840,0"]);
    expect(new Set(frames.map((n) => n.parentId))).toEqual(new Set([null]));
    const src = frames.find((n) => n.x === 1400 && n.y === 0)!;
    const dup = await call(client, "duplicate_nodes", { ids: [src.id], props: { mode: "dark", name: "Board dark" } });
    expect(dup.isError, textOf(dup)).toBeFalsy();
    const copyId = (jsonOf(dup) as { copies: string[] }).copies[0]!;
    const copy = (await srv.doc()).nodes[copyId]!;
    expect(copy.type).toBe("frame");
    if (copy.type !== "frame") return;
    expect(copy.x).toBe(1680);
    expect(copy.y).toBe(0);
    expect(copy.mode).toBe("dark");
    await call(client, "create_nodes", { nodes: [{ type: "rect", id: "pin", x: 12, y: 34, width: 10, height: 10 }] });
    const pin = (await srv.doc()).nodes.pin!;
    expect(pin.type).toBe("rect");
    if (pin.type !== "rect") return;
    expect([pin.x, pin.y]).toEqual([12, 34]);
    const warn = await call(client, "create_nodes", {
      place: "none",
      nodes: [{ type: "frame", id: "over", name: "Over", x: 0, y: 0, width: 200, height: 100, fill: "#111111" }],
    });
    expect(textOf(warn)).toContain("overlaps");
    expect(textOf(warn)).toContain("nearest free spot");
    const outline = textOf(await call(client, "get_document_outline", {}));
    expect(outline).toContain("content: x=");
    expect(outline).toContain("next: x=");
    const bounds = jsonOf(await call(client, "get_bounds", {})) as { content: { width: number }; next: { x: number } };
    expect(bounds.content.width).toBeGreaterThan(0);
    expect(typeof bounds.next.x).toBe("number");
    await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame", id: "card", name: "Card", x: 0, y: 4000, width: 220, height: 140, fill: "#f4f1ea",
          children: [{ type: "text", id: "label", name: "Landing page", text: "Landing page", x: 16, y: 16, width: 120, height: 24 }],
        },
        { type: "frame", id: "modal", name: "Delete", x: 8, y: 4008, width: 200, height: 100, fill: "#ffffff" },
      ],
    });
    await call(client, "update_nodes", { updates: [{ id: "modal", props: { index: "back" } }] });
    const lint = textOf(await call(client, "lint_design", {}));
    expect(lint).toContain("overlapping-boards");
    expect(lint).toContain("covered-by-overlay");
  }, 30_000);

  it("create_workspace com page cria a primeira página e devolve o pageId (PAP-A-129)", async () => {
    type Made = ToolResult & { structuredContent: { workspace: { id: string }; pageId?: string } };
    const made = (await call(client, "create_workspace", { name: "Pixel art", page: "Personagens" })) as Made;
    expect(made.isError, textOf(made)).toBeFalsy();
    const { workspace, pageId } = made.structuredContent;
    expect(pageId).toBeTruthy();
    const drawn = await call(client, "create_nodes", { workspaceId: workspace.id, parentId: pageId, nodes: [{ type: "rect", width: 10, height: 10 }] });
    expect(drawn.isError, textOf(drawn)).toBeFalsy();
    const bare = (await call(client, "create_workspace", { name: "Sem página" })) as Made;
    expect(bare.structuredContent.pageId).toBeUndefined();
  });

  it("bibliotecas: criar, publicar versão, buscar e ler componente (PAP-A-146)", async () => {
    type Lib = { id: string; version: number; components: number; unpublishedChanges: boolean; loaded: boolean };
    const made = (await call(client, "create_library", { name: "Marca e2e", description: "Controles da marca" })) as ToolResult & {
      structuredContent: { library: Lib; pageId: string };
    };
    expect(made.isError, textOf(made)).toBeFalsy();
    assertOutput("create_library", made.structuredContent);
    const { library, pageId } = made.structuredContent;
    const listedWs = (await call(client, "list_workspaces")) as ToolResult & { structuredContent: { workspaces: { id: string }[] } };
    expect(listedWs.structuredContent.workspaces.map((w) => w.id)).not.toContain(library.id);

    const drawn = await call(client, "create_nodes", {
      workspaceId: library.id, parentId: pageId,
      nodes: [{
        type: "frame", id: "e2eBtn", name: "Botão primário", notes: "Ação principal", width: 120, height: 40, component: true,
        componentProps: [{ name: "label", type: "text", default: "OK" }],
        children: [{ type: "text", id: "e2eLbl", text: "OK", bind: { text: "label" } }],
      }],
    });
    expect(drawn.isError, textOf(drawn)).toBeFalsy();

    const dry = (await call(client, "publish_library", { libraryId: library.id, dryRun: true })) as ToolResult & { structuredContent: { version: number } };
    expect(dry.isError, textOf(dry)).toBeFalsy();
    assertOutput("publish_library", dry.structuredContent);
    const pub = (await call(client, "publish_library", { libraryId: library.id, notes: "v1" })) as ToolResult & {
      structuredContent: { version: number; summary: { added: { key: string }[] } };
    };
    expect(pub.isError, textOf(pub)).toBeFalsy();
    assertOutput("publish_library", pub.structuredContent);
    expect(pub.structuredContent.version).toBe(1);
    expect(pub.structuredContent.summary.added.map((a) => a.key)).toEqual(["e2eBtn"]);
    const again = await call(client, "publish_library", { libraryId: library.id });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toContain("nothing changed");

    const libs = (await call(client, "list_libraries", { query: "marca" })) as ToolResult & { structuredContent: { libraries: Lib[] } };
    assertOutput("list_libraries", libs.structuredContent);
    const listed = libs.structuredContent.libraries.find((l) => l.id === library.id)!;
    expect(listed).toMatchObject({ version: 1, components: 1, unpublishedChanges: false, loaded: false });

    const found = (await call(client, "search_components", { query: "botao", includeLocal: false })) as ToolResult & {
      structuredContent: { components: { key: string; libraryId: string; link: string }[] };
    };
    assertOutput("search_components", found.structuredContent);
    const hit = found.structuredContent.components.find((c) => c.libraryId === library.id)!;
    expect(hit.key).toBe("e2eBtn");
    expect(hit.link).toContain(`/w/${library.id}?`);

    const spec = (await call(client, "get_component", { libraryId: library.id, key: "e2eBtn" })) as ToolResult & {
      structuredContent: { published: boolean; version: number; props: { name: string }[] };
    };
    expect(spec.isError, textOf(spec)).toBeFalsy();
    assertOutput("get_component", spec.structuredContent);
    expect(spec.structuredContent).toMatchObject({ published: true, version: 1 });
    expect(spec.structuredContent.props.map((p) => p.name)).toEqual(["label"]);

    const res = await fetch(`${srv.url}/api/workspaces/${library.id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
  });

  it("bibliotecas: carregar, instanciar cópia só leitura, atualizar e descarregar (PAP-A-147)", async () => {
    type Out<T> = ToolResult & { structuredContent: T };
    const made = (await call(client, "create_library", { name: "Kit e2e" })) as Out<{ library: { id: string }; pageId: string }>;
    const lib = made.structuredContent.library.id;
    await call(client, "set_tokens", { workspaceId: lib, tokens: { kitAccent: "#e5484d" }, type: "color" });
    const drawn = await call(client, "create_nodes", {
      workspaceId: lib, parentId: made.structuredContent.pageId,
      nodes: [{ type: "frame", id: "kitBtn", name: "Kit/Botão", width: 120, height: 40, fill: "$kitAccent", component: true }],
    });
    expect(drawn.isError, textOf(drawn)).toBeFalsy();
    await call(client, "publish_library", { libraryId: lib, notes: "v1" });
    const ws = (await call(client, "create_workspace", { name: "Usa o kit", page: "Tela" })) as Out<{ workspace: { id: string }; pageId: string }>;
    const wsId = ws.structuredContent.workspace.id;

    const loaded = (await call(client, "manage_library", { action: "load", libraryId: lib, workspaceId: wsId })) as Out<{ version: number }>;
    expect(loaded.isError, textOf(loaded)).toBeFalsy();
    assertOutput("manage_library", loaded.structuredContent);
    expect(loaded.structuredContent.version).toBe(1);

    const inst = (await call(client, "create_instance", { libraryId: lib, componentId: "kitBtn", workspaceId: wsId, id: "kitUse" })) as Out<{
      component: string; library: { version: number };
    }>;
    expect(inst.isError, textOf(inst)).toBeFalsy();
    assertOutput("create_instance", inst.structuredContent);
    const copy = inst.structuredContent.component;
    const refused = await call(client, "update_nodes", { workspaceId: wsId, updates: [{ id: copy, props: { width: 10 } }] });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("read-only copy");

    await call(client, "update_nodes", { workspaceId: lib, updates: [{ id: "kitBtn", props: { height: 48 } }] });
    await call(client, "publish_library", { libraryId: lib, notes: "mais alto" });
    const ups = (await call(client, "list_libraries", { includeUpdates: true, workspaceId: wsId })) as Out<{ updates: { available: boolean; latest: number }[] }>;
    assertOutput("list_libraries", ups.structuredContent);
    expect(ups.structuredContent.updates[0]).toMatchObject({ available: true, latest: 2 });
    const upd = (await call(client, "manage_library", { action: "update", libraryId: lib, workspaceId: wsId })) as Out<{ to: number }>;
    expect(upd.isError, textOf(upd)).toBeFalsy();
    assertOutput("manage_library", upd.structuredContent);
    const nodes = JSON.parse(textOf(await call(client, "get_nodes", { workspaceId: wsId, ids: ["kitUse"] }))).nodes;
    expect(nodes[0].height).toBe(48);

    const ask = (await call(client, "manage_library", { action: "unload", libraryId: lib, workspaceId: wsId })) as Out<{ confirmToken: string; instances: number }>;
    assertOutput("manage_library", ask.structuredContent);
    expect(ask.structuredContent.instances).toBe(1);
    const done = (await call(client, "manage_library", { action: "unload", libraryId: lib, workspaceId: wsId, confirmToken: ask.structuredContent.confirmToken })) as Out<{ unloaded: boolean }>;
    assertOutput("manage_library", done.structuredContent);
    expect(done.structuredContent.unloaded).toBe(true);

    // Favorite & unfavorite a library over HTTP and MCP
    const favHttp = await fetch(`${srv.url}/api/libraries/${lib}/favorite`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ favorited: true }),
    });
    expect(favHttp.status).toBe(200);
    expect(((await favHttp.json()) as { library: { favorited: boolean } }).library.favorited).toBe(true);
    const listedFav = (await call(client, "list_libraries", {})) as Out<{ libraries: { id: string; favorited: boolean }[] }>;
    assertOutput("list_libraries", listedFav.structuredContent);
    expect(listedFav.structuredContent.libraries.find((l) => l.id === lib)?.favorited).toBe(true);

    const unfavMcp = (await call(client, "manage_library", { action: "unfavorite", libraryId: lib })) as Out<{ favorited: boolean; library: { favorited: boolean } }>;
    expect(unfavMcp.isError, textOf(unfavMcp)).toBeFalsy();
    assertOutput("manage_library", unfavMcp.structuredContent);
    expect(unfavMcp.structuredContent.favorited).toBe(false);
    expect(unfavMcp.structuredContent.library.favorited).toBe(false);

    const favMcp = (await call(client, "manage_library", { action: "favorite", libraryId: lib })) as Out<{ favorited: boolean; library: { favorited: boolean } }>;
    expect(favMcp.isError, textOf(favMcp)).toBeFalsy();
    assertOutput("manage_library", favMcp.structuredContent);
    expect(favMcp.structuredContent.favorited).toBe(true);
    expect((await fetch(`${srv.url}/api/libraries/${lib}/favorite`, { method: "DELETE" })).status).toBe(200);
    expect((await fetch(`${srv.url}/api/libraries/${wsId}/favorite`, { method: "POST" })).status).toBe(400);
    expect((await fetch(`${srv.url}/api/libraries/missing/favorite`, { method: "POST" })).status).toBe(404);

    for (const id of [wsId, lib]) {
      const res = await fetch(`${srv.url}/api/workspaces/${id}`, { method: "DELETE" });
      expect(res.status).toBe(200);
    }
  });

  it("bibliotecas de fora: Explorar e federação desligados, pacote instalado marcado untrusted (PAP-A-175)", async () => {
    type Out<T> = ToolResult & { structuredContent: T };
    // Off by default: the tools say how a person turns them on, and no tool does it.
    for (const [tool, args, hint] of [
      ["search_explore", { query: "marca" }, "paprika explore consent"],
      ["install_library", { exploreId: "pub/lib" }, "paprika explore consent"],
      ["follow_library", { actor: "@marca@fed.example.org" }, "paprika federation consent"],
    ] as const) {
      const off = await call(client, tool, args);
      expect(off.isError, tool).toBe(true);
      expect(textOf(off)).toContain(hint);
    }

    const made = (await call(client, "create_library", { name: "Marca de fora" })) as Out<{ library: { id: string }; pageId: string }>;
    const lib = made.structuredContent.library.id;
    await call(client, "create_nodes", {
      workspaceId: lib, parentId: made.structuredContent.pageId,
      nodes: [{ type: "frame", id: "foraBtn", name: "Fora/Botão", width: 96, height: 32, fill: "#e5484d", component: true }],
    });
    await call(client, "publish_library", { libraryId: lib, notes: "v1" });
    const allowed = mkdtempSync(join(tmpdir(), "paprika-lib-"));
    const pkg = join(allowed, "marca.paprika-lib");
    const cli = spawnSync(srv.stdioCommand().command, ["lib", "export", lib, "--db", join(srv.dir, "doc.db"), "--key", join(srv.dir, "pub.key"), "-o", pkg], {
      encoding: "utf8",
      input: `${E2E_OWNER_PASSWORD}\n`,
    });
    expect(cli.status, cli.stderr).toBe(0);

    const previous = process.env.PAPRIKA_IMPORT_DIRS;
    process.env.PAPRIKA_IMPORT_DIRS = allowed;
    const other = await startServer();
    if (previous === undefined) delete process.env.PAPRIKA_IMPORT_DIRS;
    else process.env.PAPRIKA_IMPORT_DIRS = previous;
    const c = new Client({ name: "outside", version: "0" });
    try {
      await c.connect(mcpTransport(other.url));
      const both = await call(c, "install_library", { exploreId: "a/b", file: "marca.paprika-lib" });
      expect(both.isError).toBe(true);
      const inst = (await call(c, "install_library", { file: "marca.paprika-lib" })) as Out<{ libraryId: string; untrusted: boolean; readOnly: boolean; version: number }>;
      expect(inst.isError, textOf(inst)).toBeFalsy();
      assertOutput("install_library", inst.structuredContent);
      expect(inst.structuredContent).toMatchObject({ libraryId: lib, untrusted: true, readOnly: true, version: 1 });

      const libs = (await call(c, "list_libraries", {})) as Out<{ libraries: { id: string; untrusted?: boolean; origin?: { source: string } }[] }>;
      assertOutput("list_libraries", libs.structuredContent);
      expect(libs.structuredContent.libraries.find((l) => l.id === lib)).toMatchObject({ untrusted: true, origin: { source: "file" } });
      const found = (await call(c, "search_components", { query: "botao", includeLocal: false })) as Out<{ components: { key: string; untrusted?: boolean; origin?: string }[] }>;
      assertOutput("search_components", found.structuredContent);
      expect(found.structuredContent.components[0]).toMatchObject({ key: "foraBtn", untrusted: true, origin: "file" });
      const spec = (await call(c, "get_component", { libraryId: lib, key: "foraBtn" })) as Out<{ untrusted?: boolean }>;
      assertOutput("get_component", spec.structuredContent);
      expect(spec.structuredContent.untrusted).toBe(true);
      const refused = await call(c, "update_nodes", { workspaceId: lib, updates: [{ id: "foraBtn", props: { width: 10 } }] });
      expect(refused.isError).toBe(true);
    } finally {
      await c.close();
      await other.stop();
    }
    const res = await fetch(`${srv.url}/api/workspaces/${lib}`, { method: "DELETE" });
    expect(res.status).toBe(200);
  });

  it("bibliotecas: mover páginas para uma biblioteca nova (ADR 0007)", async () => {
    type Out<T> = ToolResult & { structuredContent: T };
    const ws = (await call(client, "create_workspace", { name: "Guia e2e", page: "Guia" })) as Out<{ workspace: { id: string }; pageId: string }>;
    const wsId = ws.structuredContent.workspace.id;
    const guide = ws.structuredContent.pageId;
    const drawn = await call(client, "create_nodes", {
      workspaceId: wsId, parentId: guide,
      nodes: [{ type: "frame", id: "mvBtn", name: "Botão", width: 120, height: 40, fill: "#c8372d", component: true, children: [{ type: "text", id: "mvLbl", text: "OK" }] }],
    });
    expect(drawn.isError, textOf(drawn)).toBeFalsy();
    const use = await call(client, "create_instance", { workspaceId: wsId, componentId: "mvBtn", id: "mvUse", overrides: { mvLbl: { text: "Pagar" } } });
    expect(use.isError, textOf(use)).toBeFalsy();

    const moved = (await call(client, "create_library", { name: "Marca movida", fromWorkspace: wsId, pages: [guide] })) as Out<{
      library: { id: string }; move: { version: number; components: string[]; retargeted: string[] };
    }>;
    expect(moved.isError, textOf(moved)).toBeFalsy();
    assertOutput("create_library", moved.structuredContent);
    expect(moved.structuredContent.move).toMatchObject({ version: 1, components: ["mvBtn"], retargeted: ["mvUse"] });
    const lib = moved.structuredContent.library.id;
    const nodes = JSON.parse(textOf(await call(client, "get_nodes", { workspaceId: wsId, ids: ["mvBtn", "mvUse"] }))).nodes as { instanceOf?: string; component?: boolean }[];
    expect(nodes[0]!.component).toBeFalsy();
    expect(nodes[0]!.instanceOf).toBe(nodes[1]!.instanceOf);
    const refused = await call(client, "update_nodes", { workspaceId: wsId, updates: [{ id: nodes[0]!.instanceOf, props: { width: 10 } }] });
    expect(textOf(refused)).toContain("read-only copy");
    const spec = (await call(client, "get_component", { libraryId: lib, key: "mvBtn" })) as Out<{ version: number }>;
    expect(spec.isError, textOf(spec)).toBeFalsy();

    const bad = await call(client, "create_library", { name: "Nada", fromWorkspace: wsId, pages: ["mvUse"] });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain("is not a page");
  });

  it("biblioteca em um projeto é escopada apenas para workspaces dele", async () => {
    type Out<T> = ToolResult & { structuredContent: T };
    const fA = (await call(client, "manage_folder", { action: "create", name: "Projeto Escopo A" })) as Out<{ folder: { id: string } }>;
    const fB = (await call(client, "manage_folder", { action: "create", name: "Projeto Escopo B" })) as Out<{ folder: { id: string } }>;
    const projA = fA.structuredContent.folder.id;
    const projB = fB.structuredContent.folder.id;

    const wsA = ((await call(client, "create_workspace", { name: "WS Escopo A" })) as Out<{ workspace: { id: string } }>).structuredContent.workspace.id;
    const wsB = ((await call(client, "create_workspace", { name: "WS Escopo B" })) as Out<{ workspace: { id: string } }>).structuredContent.workspace.id;
    expect((await call(client, "manage_workspace", { action: "move", id: wsA, folderId: projA })).isError).toBeFalsy();
    expect((await call(client, "manage_workspace", { action: "move", id: wsB, folderId: projB })).isError).toBeFalsy();

    const libRes = (await call(client, "create_library", { name: "Kit Escopo A", folderId: projA })) as Out<{ library: { id: string; folderId: string }; pageId: string }>;
    expect(libRes.isError, textOf(libRes)).toBeFalsy();
    assertOutput("create_library", libRes.structuredContent);
    expect(libRes.structuredContent.library.folderId).toBe(projA);
    const libId = libRes.structuredContent.library.id;

    await call(client, "create_nodes", {
      workspaceId: libId, parentId: libRes.structuredContent.pageId,
      nodes: [{ type: "frame", id: "scopeBtn", name: "EscopoBotao", width: 100, height: 36, component: true }],
    });
    const pub = await call(client, "publish_library", { libraryId: libId, notes: "v1" });
    expect(pub.isError, textOf(pub)).toBeFalsy();

    // wsA sees and can load libId; wsB does not see it and cannot load or instantiate it.
    const listA = (await call(client, "list_libraries", { workspaceId: wsA })) as Out<{ libraries: { id: string }[] }>;
    expect(listA.structuredContent.libraries.some((l) => l.id === libId)).toBe(true);
    const listB = (await call(client, "list_libraries", { workspaceId: wsB })) as Out<{ libraries: { id: string }[] }>;
    expect(listB.structuredContent.libraries.some((l) => l.id === libId)).toBe(false);
    const listAll = (await call(client, "list_libraries", { workspaceId: wsB, all: true })) as Out<{ libraries: { id: string }[] }>;
    expect(listAll.structuredContent.libraries.some((l) => l.id === libId)).toBe(true);

    const searchB = (await call(client, "search_components", { workspaceId: wsB, query: "EscopoBotao" })) as Out<{ components: { libraryId?: string }[] }>;
    expect(searchB.structuredContent.components.some((c) => c.libraryId === libId)).toBe(false);

    const loadB = await call(client, "manage_library", { action: "load", libraryId: libId, workspaceId: wsB });
    expect(loadB.isError).toBe(true);
    expect(textOf(loadB)).toContain("scoped to project");

    const loadA = (await call(client, "manage_library", { action: "load", libraryId: libId, workspaceId: wsA })) as Out<{ version: number }>;
    expect(loadA.isError, textOf(loadA)).toBeFalsy();
    assertOutput("manage_library", loadA.structuredContent);

    // Move library to global via manage_library action "move": wsB can now load it.
    const movedGlobal = (await call(client, "manage_library", { action: "move", libraryId: libId, folderId: null })) as Out<{ folderId: string }>;
    expect(movedGlobal.isError, textOf(movedGlobal)).toBeFalsy();
    assertOutput("manage_library", movedGlobal.structuredContent);
    expect(movedGlobal.structuredContent.folderId).toBe("");

    const loadBNow = await call(client, "manage_library", { action: "load", libraryId: libId, workspaceId: wsB });
    expect(loadBNow.isError, textOf(loadBNow)).toBeFalsy();

    // Move back to projA: wsB's existing load is preserved.
    const movedBack = (await call(client, "manage_library", { action: "move", libraryId: libId, folderId: projA })) as Out<{ folderId: string }>;
    expect(movedBack.isError, textOf(movedBack)).toBeFalsy();
    const listBAfter = (await call(client, "list_libraries", { workspaceId: wsB })) as Out<{ libraries: { id: string; loaded: boolean }[] }>;
    expect(listBAfter.structuredContent.libraries.find((l) => l.id === libId)?.loaded).toBe(true);
  });

  it("posicionamento segue a intenção do agente (PAP-A-008)", async () => {
    const made = (await call(client, "create_workspace", { name: "Placement intent" })) as ToolResult & { structuredContent: { workspace: { id: string } } };
    const workspaceId = made.structuredContent.workspace.id;
    const pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const nodeOf = async (id: string) => (JSON.parse(textOf(await call(client, "get_nodes", { workspaceId, ids: [id] }))).nodes as Record<string, unknown>[])[0]!;

    await call(client, "create_nodes", {
      workspaceId,
      nodes: [{ type: "frame", id: "col", x: 0, y: 0, width: 400, height: 400, layout: { mode: "column", gap: 8 } }],
    });
    const pinned = await call(client, "create_nodes", {
      workspaceId, parentId: "col", place: "none",
      nodes: [
        { type: "ellipse", id: "dot", x: 30, y: 40, width: 20, height: 20 },
        { type: "rect", id: "flow", width: 20, height: 20 },
        { type: "rect", id: "stay", x: 5, y: 5, width: 20, height: 20, layoutPositioning: "auto" },
      ],
    });
    expect(pinned.isError, textOf(pinned)).toBeFalsy();
    expect(textOf(pinned)).toContain("layoutPositioning was set to");
    expect(await nodeOf("dot")).toMatchObject({ layoutPositioning: "absolute", x: 30, y: 40 });
    expect((await nodeOf("flow")).layoutPositioning).toBeUndefined();
    expect((await nodeOf("stay")).layoutPositioning).toBe("auto");
    const img = await call(client, "import_image", { workspaceId, parentId: "col", place: "none", x: 720, y: 48, src: pixel });
    expect(img.isError, textOf(img)).toBeFalsy();
    expect(textOf(img)).toContain("layoutPositioning was set to");
    const html = (await call(client, "import_html", {
      workspaceId, parentId: "col", place: "none", x: 48, y: 36, html: '<div style="width:30px;height:10px;background:#f00"></div>',
    })) as ToolResult;
    expect(html.isError, textOf(html)).toBeFalsy();
    expect(textOf(html)).toContain("layoutPositioning was set to");
    const kids = ((await nodeOf("col")).children as string[]).slice(-2);
    const imported = await Promise.all(kids.map(nodeOf));
    expect(imported).toMatchObject([{ layoutPositioning: "absolute", x: 720, y: 48 }, { layoutPositioning: "absolute", x: 48, y: 36 }]);

    await call(client, "create_nodes", {
      workspaceId, place: "none",
      nodes: [
        { type: "frame", id: "far", x: 3000, y: 3000, width: 100, height: 100 },
        { type: "frame", id: "src", x: 10, y: 520, width: 100, height: 50 },
      ],
    });
    for (const [place, x, y] of [["right", 190, 520], ["below", 10, 650]] as const) {
      const dup = await call(client, "duplicate_nodes", { workspaceId, ids: ["src"], place });
      expect(dup.isError, textOf(dup)).toBeFalsy();
      expect(await nodeOf((jsonOf(dup) as { copies: string[] }).copies[0]!)).toMatchObject({ x, y });
    }

    await call(client, "create_page", { workspaceId, id: "pg1", name: "One" });
    await call(client, "create_page", { workspaceId, id: "pg2", name: "Two" });
    await call(client, "create_nodes", {
      workspaceId, parentId: "pg2", place: "none",
      nodes: [
        { type: "frame", id: "wide", x: 8000, y: 5000, width: 300, height: 200 },
        { type: "frame", id: "tiny", x: 100, y: 40, width: 50, height: 60 },
      ],
    });
    const bounds = jsonOf(await call(client, "get_bounds", { workspaceId, rootId: "pg2" })) as { content: { page: string; x: number; y: number; width: number; height: number } };
    expect(bounds.content).toMatchObject({ page: "pg2", x: 100, y: 40, width: 8200, height: 5160 });
    expect(textOf(await call(client, "get_document_outline", { workspaceId, rootId: "pg2" }))).toContain("w=8200 h=5160");
  }, 30_000);

  it("find_nodes devolve structuredContent e casa o nome inteiro com exact", async () => {
    const c = client;
    const made = await call(c, "create_nodes", {
      nodes: [
        { type: "frame", id: "capaX", name: "Capa · X", x: 0, y: 3000, width: 200, height: 100 },
        { type: "frame", id: "capaXClaro", name: "Capa · X · claro", x: 300, y: 3000, width: 200, height: 100 },
      ],
    });
    expect(made.isError, textOf(made)).toBeFalsy();
    const both = (await c.callTool({ name: "find_nodes", arguments: { name: "capa · x" } })) as ToolResult & { structuredContent: { nodes: { id: string }[]; truncated: boolean } };
    assertOutput("find_nodes", both.structuredContent);
    expect(both.structuredContent.nodes.map((n) => n.id).sort()).toEqual(["capaX", "capaXClaro"]);
    const exact = (await c.callTool({ name: "find_nodes", arguments: { name: "Capa · X", exact: true } })) as ToolResult & { structuredContent: { nodes: unknown[]; truncated: boolean } };
    assertOutput("find_nodes", exact.structuredContent);
    expect(exact.structuredContent.nodes).toEqual([
      expect.objectContaining({ id: "capaX", type: "frame", name: "Capa · X", x: 0, y: 3000, width: 200, height: 100 }),
    ]);
    expect(exact.structuredContent.truncated).toBe(false);
    expect(textOf(exact)).toContain("frame#capaX");
    expect(textOf(exact)).not.toContain("claro");
    const cut = (await c.callTool({ name: "find_nodes", arguments: { name: "Capa", limit: 1 } })) as ToolResult & { structuredContent: { nodes: unknown[]; truncated: boolean } };
    expect(cut.structuredContent.nodes).toHaveLength(1);
    expect(cut.structuredContent.truncated).toBe(true);
  });

  it("lint_design agrupa, limita por rootIds e aponta estouro, hug e geometria", async () => {
    const c = client;
    const created = await call(c, "create_nodes", {
      nodes: [
        {
          type: "frame", id: "board", name: "Board", width: 1000, height: 80, fill: "#ffffff",
          layout: { mode: "row", gap: 16 },
          children: [
            { type: "rect", id: "a", name: "A", width: 400, height: 40, fill: "#111111" },
            { type: "rect", id: "b", name: "B", width: 400, height: 40, fill: "#111111" },
            { type: "rect", id: "c", name: "C", width: 400, height: 40, fill: "#111111" },
          ],
        },
        {
          type: "frame", id: "mock", name: "Mock", x: 0, y: 500, width: 160, height: 40, fill: "#ffffff", scaledMock: true,
          children: [{ type: "text", id: "cap", text: "Cap", fontSize: 9, color: "#111111" }],
        },
        {
          type: "frame", id: "hug", name: "Hug", x: 0, y: 200, layout: { mode: "row", gap: 8 },
          children: [{ type: "rect", id: "wide", name: "Wide", width: 180, height: 40, fill: "#111111" }],
        },
        {
          type: "frame", id: "pair", name: "Pair", x: 0, y: 700, width: 200, height: 40, fill: "#ffffff",
          children: [
            { type: "rect", id: "left", name: "Left", x: 0, y: 0, width: 40, height: 40, fill: "#111111" },
            { type: "rect", id: "right", name: "Right", x: 42, y: 0, width: 40, height: 40, fill: "#222222" },
          ],
        },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();
    const lint = JSON.parse(textOf(await call(c, "lint_design", { rootIds: ["board"], maxIds: 2 })));
    assertOutput("lint_design", lint);
    expect(lint.issues.some((i: { nodeId: string }) => i.nodeId === "cap")).toBe(false);
    const group = lint.groups.find((g: { rule: string }) => g.rule === "layout-overflow");
    expect(group).toMatchObject({ severity: "warning", count: 1, nodeIds: ["board"] });
    expect(group.message).toContain("on width");
    const groupsOnly = JSON.parse(textOf(await call(c, "lint_design", { rootIds: ["board"], issues: false })));
    assertOutput("lint_design", groupsOnly);
    expect(groupsOnly).not.toHaveProperty("issues");
    expect(groupsOnly.groups.map((g: { rule: string }) => g.rule)).toContain("layout-overflow");
    const skipped = JSON.parse(textOf(await call(c, "lint_design", { rootIds: ["board"], ignoreRules: ["layout-overflow"] })));
    assertOutput("lint_design", skipped);
    expect(skipped.groups.map((g: { rule: string }) => g.rule)).not.toContain("layout-overflow");
    expect(skipped.issues.some((i: { rule: string }) => i.rule === "layout-overflow")).toBe(false);
    const quiet = JSON.parse(textOf(await call(c, "lint_design", { rootIds: ["board"], minSeverity: "error" })));
    expect(quiet.issues).toEqual([]);
    expect(quiet.groups).toEqual([]);
    const mock = JSON.parse(textOf(await call(c, "lint_design", { rootIds: ["mock"] })));
    expect(mock.issues.filter((i: { rule: string }) => i.rule === "small-text")).toEqual([]);
    const hug = JSON.parse(textOf(await call(c, "lint_design", { rootIds: ["hug"] })));
    expect(hug.groups.map((g: { rule: string }) => g.rule)).toContain("hug-was-meant");
    expect(hug.groups.map((g: { rule: string }) => g.rule)).not.toContain("layout-overflow");
    const pair = JSON.parse(textOf(await call(c, "lint_design", { rootIds: ["pair"] })));
    expect(pair.issues.some((i: { rule: string; nodeId: string }) => i.rule === "near-gap" && i.nodeId === "right")).toBe(true);
    expect(textOf(await call(c, "lint_design", { rootIds: ["missing"] }))).toBe('node "missing" does not exist');
  }, 30_000);
});

describe("API: MCP nas duas eras (2025-11-25 e 2026-07-28)", () => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "modern-e2e", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const modern = async (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
    const res = await fetch(`${srv.url}/mcp`, {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": method,
        ...(typeof params.name === "string" ? { "Mcp-Name": params.name } : {}),
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } }),
    });
    return { status: res.status, session: res.headers.get("mcp-session-id"), body: (await res.json()) as any };
  };

  it("2026-07-28: server/discover, tools/list e tools/call sem initialize e sem sessão", async () => {
    const contract = JSON.parse(readFileSync(join(repoRoot, "server/contract/mcp.json"), "utf8"));
    const discover = await modern("server/discover");
    expect(discover.status).toBe(200);
    expect(discover.session).toBeNull();
    expect(discover.body.result).toMatchObject({
      resultType: "complete",
      supportedVersions: ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"],
      capabilities: { tools: {} },
      cacheScope: "public",
      instructions: contract.instructions,
      _meta: { "io.modelcontextprotocol/serverInfo": { name: "paprika" } },
    });
    expect(discover.body.result.ttlMs).toBeGreaterThan(0);
    const list = await modern("tools/list");
    expect(list.body.result.tools).toEqual(contract.tools);
    expect(list.body.result).toMatchObject({ resultType: "complete", cacheScope: "public" });
    for (const t of list.body.result.tools as Record<string, unknown>[]) {
      expect("execution" in t, `${String(t.name)} must not have execution`).toBe(false);
      const ann = t.annotations as Record<string, unknown> | undefined;
      expect(ann, `${String(t.name)} missing annotations`).toBeDefined();
      for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const) {
        expect(typeof ann?.[hint], `${String(t.name)}.annotations.${hint}`).toBe("boolean");
      }
    }
    const modernToken = await createAgentToken(srv.url, "modern-e2e");
    const write = await modern("tools/call", { name: "create_nodes", arguments: { nodes: [{ type: "rect", id: "era", width: 8, height: 8 }] } }, { Authorization: `Bearer ${modernToken}` });
    expect(write.status).toBe(200);
    expect(write.body.result.resultType).toBe("complete");
    expect(write.body.result.isError).toBeUndefined();
    expect((await srv.doc()).nodes.era).toBeDefined();
    const history = await call(client, "get_history", {});
    expect(JSON.parse(textOf(history)).entries.map((h: { actor: string }) => h.actor)).toContain("agent:modern-e2e");
  });

  it("2026-07-28: erros modernos que um cliente das duas eras reconhece", async () => {
    const old = await modern("tools/list", {}, { "MCP-Protocol-Version": "2025-11-25" });
    expect(old.status).toBe(400);
    expect(old.body.error.code).toBe(-32020);
    const res = await fetch(`${srv.url}/mcp`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2099-01-01", "Mcp-Method": "tools/list" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: { _meta: { ...meta, "io.modelcontextprotocol/protocolVersion": "2099-01-01" } } }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toMatchObject({ code: -32022, data: { requested: "2099-01-01", supported: expect.arrayContaining(["2026-07-28", "2025-11-25"]) } });
    const wrongName = await modern("tools/call", { name: "get_nodes", arguments: { ids: ["x"] } }, { "Mcp-Name": "delete_nodes" });
    expect(wrongName.status).toBe(400);
    expect(wrongName.body.error.code).toBe(-32020);
    const ping = await modern("ping");
    expect(ping.status).toBe(404);
    expect(ping.body.error.code).toBe(-32601);
    const unknown = await modern("tools/call", { name: "nope" });
    expect(unknown.body.error).toMatchObject({ code: -32602, message: "Unknown tool: nope" });

    // Missing Mcp-Method is rejected with -32020; with Mcp-Method, an unsupported future version returns -32022 with data.
    const noMethod = await fetch(`${srv.url}/mcp`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2099-01-01" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list", params: { _meta: { ...meta, "io.modelcontextprotocol/protocolVersion": "2099-01-01" } } }),
    });
    expect(noMethod.status).toBe(400);
    expect(((await noMethod.json()) as any).error.code).toBe(-32020);

    const unsupportedFuture = await fetch(`${srv.url}/mcp`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2099-01-01", "Mcp-Method": "tools/list" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: { _meta: { ...meta, "io.modelcontextprotocol/protocolVersion": "2099-01-01" } } }),
    });
    expect(unsupportedFuture.status).toBe(400);
    expect(((await unsupportedFuture.json()) as any).error).toMatchObject({ code: -32022, data: { requested: "2099-01-01", supported: expect.arrayContaining(["2026-07-28", "2025-11-25"]) } });

    // Non-POST methods on /mcp return 405 with Allow: POST.
    const getRes = await fetch(`${srv.url}/mcp`, { method: "GET" });
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("allow")).toBe("POST");

    // Valid JSON that is not a valid JSON-RPC 2.0 request is rejected with 400.
    const invalidJsonRpc = await fetch(`${srv.url}/mcp`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "1.0", id: 1, method: "tools/list" }),
    });
    expect(invalidJsonRpc.status).toBe(400);

    // Headerless JSON batch carrying 2026-07-28 _meta is rejected with 400.
    const modernBatch = await fetch(`${srv.url}/mcp`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
      body: JSON.stringify([
        { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta } },
      ]),
    });
    expect(modernBatch.status).toBe(400);

    // Non-empty cursor in tools/list is rejected with -32602 (modern 2026-07-28 and legacy).
    const badCursor = await modern("tools/list", { cursor: "bogus" });
    expect([200, 400]).toContain(badCursor.status);
    expect(badCursor.body.error.code).toBe(-32602);
    await expect(client.listTools({ cursor: "bogus" })).rejects.toThrow();
  });

  it("login exige credencial em /mcp (nas duas eras), /api e /ws; instância nova começa em setup (423)", async () => {
    const fresh = await startServer({ fresh: true });
    try {
      expect((await rawFetch(`${fresh.url}/api/document`)).status).toBe(423);
      const lockedMcp = await rawFetch(`${fresh.url}/mcp`, {
        method: "POST",
        headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(lockedMcp.status).toBe(423);
      expect(await (await rawFetch(`${fresh.url}/api/health`)).json()).toEqual({ ok: true });
    } finally {
      await fresh.stop();
    }

    const open = new Client({ name: "no-token", version: "0" });
    await expect(open.connect(new StreamableHTTPClientTransport(new URL(`${srv.url}/mcp`)))).rejects.toThrow();
    const authed = new Client({ name: "with-token", version: "0" });
    await authed.connect(mcpTransport(srv.url));
    expect((await authed.listTools()).tools.length).toBeGreaterThan(0);
    await authed.close();
    const res = await rawFetch(`${srv.url}/mcp`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/list" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta } }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
    const health = await rawFetch(`${srv.url}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });
    expect((await rawFetch(`${srv.url}/api/document`)).status).toBe(401);
    expect((await rawFetch(`${srv.url}/api/team`)).status).toBe(401);
    // Agent bearer tokens work on /mcp only, never on /api/document.
    expect((await rawFetch(`${srv.url}/api/document`, { headers: srv.mcpHeaders })).status).toBe(401);
    expect((await rawFetch(`${srv.url}/api/document`, { headers: srv.authHeaders })).status).toBe(200);
    const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`);
    const wsOutcome = await new Promise<string>((resolve) => {
      ws.addEventListener("open", () => resolve("open"));
      ws.addEventListener("error", () => resolve("error"));
    });
    ws.close();
    expect(wsOutcome).toBe("error");
  });

  it("2025-11-25: o caminho com initialize continua, sem lote e sem listChanged", async () => {
    expect(client.getServerCapabilities()).toEqual({
      tools: {},
      resources: {},
      extensions: {
        "io.modelcontextprotocol/events": { listChanged: false },
        "io.modelcontextprotocol/skills": { directoryRead: true },
        "io.modelcontextprotocol/tasks": {},
      },
    });
    const res = await fetch(`${srv.url}/mcp`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-11-25" },
      body: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", id: 2, method: "tools/list" }]),
    });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("batching is not supported");
  });

  it("aliases legados ocultos funcionam via CallTool sem aparecer em tools/list", async () => {
    const legacyNames = [
      "show_all", "unlock_all",
      "align_nodes", "distribute_nodes",
      "wrap_nodes", "ungroup_nodes",
      "undo", "redo",
      "create_folder", "rename_folder",
      "open_workspace", "rename_workspace", "move_workspace", "archive_workspace", "unarchive_workspace",
      "claim_pin", "reply_pin", "resolve_pin", "update_pin",
      "detach_instance", "detach_tokens",
      "place_reference", "preview_animation", "get_library_updates",
    ];
    const listedLegacy = new Set((await client.listTools()).tools.map((t) => t.name));
    const listedModern = new Set(((await modern("tools/list")).body.result.tools as { name: string }[]).map((t) => t.name));
    for (const old of legacyNames) {
      expect(listedLegacy.has(old), `${old} must not appear in legacy tools/list`).toBe(false);
      expect(listedModern.has(old), `${old} must not appear in 2026-07-28 tools/list`).toBe(false);
    }

    const first = (await srv.doc()).id;
    await call(client, "create_nodes", {
      nodes: [{ type: "frame", id: "al-frame", width: 80, height: 40, children: [{ type: "rect", id: "al-hid", width: 10, height: 10, visible: false }] }],
    });
    const shown = await call(client, "show_all", {});
    expect(shown.isError, textOf(shown)).toBeFalsy();
    expect(JSON.parse(textOf(shown)).ids).toEqual(["al-hid"]);

    const undone = await call(client, "undo", {});
    expect(undone.isError, textOf(undone)).toBeFalsy();
    expect(JSON.parse(textOf(undone)).undone).toBe(true);
    const redone = await call(client, "redo", {});
    expect(redone.isError, textOf(redone)).toBeFalsy();
    expect(JSON.parse(textOf(redone)).redone).toBe(true);

    const modernUndo = await modern("tools/call", { name: "undo", arguments: {} });
    expect(modernUndo.status).toBe(200);
    expect(modernUndo.body.result.isError).toBeUndefined();

    const opened = await call(client, "open_workspace", { id: first });
    expect(opened.isError, textOf(opened)).toBeFalsy();

    const pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const placed = await call(client, "place_reference", { src: pixel, frameId: "al-frame" });
    expect(placed.isError, textOf(placed)).toBeFalsy();

    const updates = await call(client, "get_library_updates", {});
    expect(updates.isError, textOf(updates)).toBeFalsy();
  });

  it("withOpenPins não quebra outputSchema em import_image, fit_to_reference, get_component, load_library e publish_library", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const pinRes = await fetch(`${srv.url}/api/pins`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ region: { x: 0, y: 0, width: 40, height: 40 }, text: "Pin aberto para schema check" }),
    });
    expect(pinRes.status).toBe(201);

    const scene = encodePng(120, 80, (x, y) => {
      if ((x - 35) ** 2 + (y - 40) ** 2 <= 400) return [220, 30, 40];
      return [255, 255, 255];
    });
    const src = `data:image/png;base64,${scene.toString("base64")}`;
    await call(client, "create_nodes", {
      nodes: [{
        type: "frame", id: "op-frame", x: 0, y: 0, width: 120, height: 80, fill: "#ffffff",
        children: [{ type: "ellipse", id: "op-disc", x: 20, y: 24, width: 34, height: 34, fill: "#dc1e28" }],
      }],
      place: "none",
    });

    const img = (await call(client, "import_image", { src, x: 200, y: 0, place: "none" })) as WithStruct;
    expect(img.isError, textOf(img)).toBeFalsy();
    assertOutput("import_image", img.structuredContent);
    expect(img.structuredContent.openPins).toBeGreaterThanOrEqual(1);

    const ref = (await call(client, "import_image", { src, asReference: true, frameId: "op-frame" })) as WithStruct;
    expect(ref.isError, textOf(ref)).toBeFalsy();
    assertOutput("import_image", ref.structuredContent);
    expect(ref.structuredContent.openPins).toBeGreaterThanOrEqual(1);

    const fit = (await call(client, "fit_to_reference", { rootId: "op-frame", ids: ["op-disc"], reference: ref.structuredContent.id as string })) as WithStruct;
    if (!(fit.isError && /paprika-render/.test(textOf(fit)))) {
      expect(fit.isError, textOf(fit)).toBeFalsy();
      assertOutput("fit_to_reference", fit.structuredContent);
      expect(fit.structuredContent.applied).toBe(true);
      expect(fit.structuredContent.openPins).toBeGreaterThanOrEqual(1);
    }

    const ds = (await call(client, "get_design_system", {})) as WithStruct;
    expect(ds.isError, textOf(ds)).toBeFalsy();
    assertOutput("get_design_system", ds.structuredContent);
    expect("openPins" in ds.structuredContent).toBe(false);

    const lib = (await call(client, "create_library", { name: "PinSchemaLib" })) as WithStruct & {
      structuredContent: { library: { id: string }; pageId: string };
    };
    const libId = lib.structuredContent.library.id;
    await call(client, "create_nodes", {
      workspaceId: libId, parentId: lib.structuredContent.pageId,
      nodes: [{ type: "frame", id: "pinComp", name: "PinComp", width: 80, height: 32, component: true }],
    });

    const pub = (await call(client, "publish_library", { libraryId: libId, notes: "v1" })) as WithStruct;
    expect(pub.isError, textOf(pub)).toBeFalsy();
    assertOutput("publish_library", pub.structuredContent);
    expect("openPins" in pub.structuredContent).toBe(false);

    const comp = (await call(client, "get_component", { libraryId: libId, key: "pinComp" })) as WithStruct;
    expect(comp.isError, textOf(comp)).toBeFalsy();
    assertOutput("get_component", comp.structuredContent);
    expect("openPins" in comp.structuredContent).toBe(false);

    const loaded = (await call(client, "manage_library", { action: "load", libraryId: libId })) as WithStruct;
    expect(loaded.isError, textOf(loaded)).toBeFalsy();
    assertOutput("manage_library", loaded.structuredContent);
    expect("openPins" in loaded.structuredContent).toBe(false);
  }, 60_000);

  it("token viewer pode chamar render_screenshot, compare_reference e export_sprite sem path/dir e é recusado com path/dir", async () => {
    const loginSrv = await startServer({ fresh: true });
    const editor = new Client({ name: "editor-e2e", version: "0" });
    const viewer = new Client({ name: "viewer-e2e", version: "0" });
    try {
      const cookies = new Map<string, string>();
      const ownerReq = async (method: string, path: string, body?: unknown) => {
        const cookieHeader = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
        const res = await fetch(`${loginSrv.url}${path}`, {
          method,
          headers: {
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        for (const raw of res.headers.getSetCookie()) {
          const pair = raw.split(";")[0] ?? "";
          const eq = pair.indexOf("=");
          if (eq <= 0) continue;
          const k = pair.slice(0, eq).trim();
          const v = pair.slice(eq + 1).trim();
          if (raw.includes("Max-Age=-1") || raw.includes("Max-Age=0") || v === "") cookies.delete(k);
          else cookies.set(k, v);
        }
        return res;
      };

      await ownerReq("GET", "/");
      const setup = await ownerReq("POST", "/api/auth/setup", { name: "Owner", password: "a long owner password" });
      expect(setup.status).toBe(200);
      const { codes } = (await setup.json()) as { codes: string[] };
      const confirm = await ownerReq("POST", "/api/auth/setup/confirm", { code: codes[0] });
      expect(confirm.status).toBe(200);

      const mkAgent = async (name: string, scope: "editor" | "viewer") => {
        const res = await ownerReq("POST", "/api/auth/agents", { name, scope, expiresInDays: 1 });
        expect(res.status).toBe(201);
        return ((await res.json()) as { token: string }).token;
      };
      const editorToken = await mkAgent("e2e-editor", "editor");
      const viewerToken = await mkAgent("e2e-viewer", "viewer");

      await editor.connect(
        new StreamableHTTPClientTransport(new URL(`${loginSrv.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${editorToken}` } } }),
      );
      await viewer.connect(
        new StreamableHTTPClientTransport(new URL(`${loginSrv.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${viewerToken}` } } }),
      );

      expect((await call(editor, "create_nodes", { nodes: [{ type: "frame", id: "vf", width: 40, height: 40, fill: "#ffffff" }] })).isError).toBeFalsy();
      const sp = (await call(editor, "create_sprite", { name: "VBot", gridWidth: 4, gridHeight: 4, palette: ["#ff0000"], frames: 2 })) as ToolResult & {
        structuredContent: { spriteId: string };
      };
      expect(sp.isError, textOf(sp)).toBeFalsy();
      const spriteId = sp.structuredContent.spriteId;
      const refPng = `data:image/png;base64,${encodePng(40, 40, () => [255, 255, 255]).toString("base64")}`;

      // Viewer can read and call render_screenshot / compare_reference / export_sprite without path/dir.
      expect((await call(viewer, "get_document_outline", {})).isError).toBeFalsy();
      const deniedWrite = await call(viewer, "create_nodes", { nodes: [{ type: "rect", width: 10, height: 10 }] });
      expect(deniedWrite.isError).toBe(true);
      expect(textOf(deniedWrite)).toContain("viewer");

      const shotOk = await call(viewer, "render_screenshot", { rootId: "vf" });
      expect(shotOk.isError, textOf(shotOk)).toBeFalsy();
      const shotDenied = await call(viewer, "render_screenshot", { rootId: "vf", path: "viewer-shot.png" });
      expect(shotDenied.isError).toBe(true);
      expect(textOf(shotDenied)).toContain("viewer");

      const cmpOk = await call(viewer, "compare_reference", { rootId: "vf", reference: refPng });
      if (!(cmpOk.isError && /paprika-render/.test(textOf(cmpOk)))) {
        expect(cmpOk.isError, textOf(cmpOk)).toBeFalsy();
      }
      const cmpDenied = await call(viewer, "compare_reference", { rootId: "vf", reference: refPng, path: "viewer-cmp.png" });
      expect(cmpDenied.isError).toBe(true);
      expect(textOf(cmpDenied)).toContain("viewer");

      const expOk = await call(viewer, "export_sprite", { id: spriteId, format: "sheet" });
      expect(expOk.isError, textOf(expOk)).toBeFalsy();
      const expDirDenied = await call(viewer, "export_sprite", { id: spriteId, format: "sheet", dir: "viewer-out" });
      expect(expDirDenied.isError).toBe(true);
      expect(textOf(expDirDenied)).toContain("viewer");
      const expPathDenied = await call(viewer, "export_sprite", { id: spriteId, format: "filmstrip", path: "viewer-strip.png" });
      expect(expPathDenied.isError).toBe(true);
      expect(textOf(expPathDenied)).toContain("viewer");
    } finally {
      await viewer.close().catch(() => {});
      await editor.close().catch(() => {});
      await loginSrv.stop();
    }
  }, 60_000);
});

describe("API: HTTP + WebSocket", () => {

  it("delete_workspace exige dois passos e o log de operações mostra quem fez o quê", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const workspaces = async () =>
      (((await call(client, "list_workspaces")) as WithStruct).structuredContent.workspaces as { id: string; name: string; active: boolean }[]);
    const active = (await workspaces()).find((w) => w.active)!.id;
    const post = (path: string, body?: unknown) =>
      fetch(`${srv.url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

    const created = await post("/api/workspaces", { name: "Sobra" });
    expect(created.status).toBe(201);
    const spare = ((await created.json()) as { workspace: { id: string } }).workspace.id;

    const ask = (await call(client, "delete_workspace", { id: active })) as WithStruct;
    expect(ask.isError).toBeFalsy();
    expect(ask.structuredContent?.needsConfirmation).toBe(true);
    const summary = ask.structuredContent?.summary as { name: string; nodes: number; active: boolean; undoable: boolean; successor: string };
    expect(summary).toMatchObject({ active: true, undoable: false, successor: spare });
    const token = String(ask.structuredContent?.confirmToken ?? "");
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect((await workspaces()).length).toBe(2);

    const wrong = await call(client, "delete_workspace", { id: spare, confirmToken: token });
    expect(wrong.isError).toBe(true);
    expect(textOf(wrong)).toContain("not valid");
    expect((await workspaces()).length).toBe(2);

    const gone = await call(client, "delete_workspace", { id: active, confirmToken: token });
    expect(gone.isError, textOf(gone)).toBeFalsy();
    expect((await workspaces()).map((w) => w.id)).toEqual([spare]);
    const again = await call(client, "delete_workspace", { id: active, confirmToken: token });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toContain("confirmToken is not valid");
    expect(textOf(await call(client, "delete_workspace", { id: active }))).toContain("does not exist");

    const ops = (await call(client, "list_workspace_ops", { limit: 20 })) as WithStruct;
    const entries = ops.structuredContent?.entries as { op: string; actor: string; workspaceId: string; detail: Record<string, unknown> }[];
    expect(entries[0]).toMatchObject({ op: "delete", workspaceId: active });
    expect(entries.some((e) => e.op === "open" && e.workspaceId === spare)).toBe(true);
    expect(entries.some((e) => e.op === "create" && e.actor === "user" && e.workspaceId === spare)).toBe(true);
    const deleted = entries.find((e) => e.op === "delete" && e.workspaceId === active);
    expect(deleted).toBeTruthy();
    expect(deleted!.actor).not.toBe("user");
    expect(deleted!.detail).toMatchObject({ undoable: false, successor: spare });
    const narrowed = (await call(client, "list_workspace_ops", { workspaceId: active })) as WithStruct;
    expect((narrowed.structuredContent?.entries as unknown[]).length).toBeGreaterThan(0);
  });

  it("hello do WebSocket informa o renderizador ativo, e o outline lista cada aba (ou none)", async () => {
    const line = async () =>
      textOf(await call(client, "get_document_outline"))
        .split("\n")
        .find((l) => l.startsWith("renderer:"));
    expect(await line()).toBe("renderer: none");

    const open = async () => {
      const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`, { headers: { origin: srv.url, Cookie: srv.cookie } });
      const msgs: { type: string; renderer?: string; reqId?: string; message?: string; kind?: string }[] = [];
      ws.on("message", (m) => msgs.push(JSON.parse(String(m))));
      await new Promise((ok) => ws.once("open", ok));
      await waitFor(() => msgs.some((m) => m.type === "doc" && m.kind === "reload"));
      return { ws, msgs };
    };
    const a = await open();
    expect(a.msgs[0]?.type).toBe("doc");
    a.ws.send(JSON.stringify({ type: "hello", renderer: "wasm", reqId: "h1" }));
    await waitFor(() => a.msgs.some((m) => m.type === "hello" && m.reqId === "h1"));
    expect(a.msgs.find((m) => m.type === "hello")).toEqual({ type: "hello", renderer: "wasm", reqId: "h1" });
    await waitFor(async () => (await line()) === "renderer: wasm");

    a.ws.send(JSON.stringify({ type: "hello", renderer: "cpu", reqId: "bad" }));
    await waitFor(() => a.msgs.some((m) => m.type === "error"));
    expect(a.msgs.find((m) => m.type === "error")?.message).toContain("renderer");
    expect(await line()).toBe("renderer: wasm");

    a.ws.send(JSON.stringify({ type: "hello", renderer: "dom", reqId: "h1b" }));
    await waitFor(() => a.msgs.some((m) => m.type === "hello" && m.renderer === "dom"));
    expect(await line()).toBe("renderer: dom");

    const b = await open();
    b.ws.send(JSON.stringify({ type: "hello", renderer: "wasm", reqId: "h2" }));
    await waitFor(() => b.msgs.some((m) => m.type === "hello" && m.reqId === "h2"));
    expect(await line()).toBe("renderer: dom, wasm");

    a.ws.close();
    await waitFor(async () => (await line()) === "renderer: wasm");
    b.ws.close();
    await waitFor(async () => (await line()) === "renderer: none");
  });

  it("agente via MCP HTTP e canvas via WS veem as mesmas mudanças", async () => {
    const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`, { headers: { origin: srv.url, Cookie: srv.cookie } });
    const messages: {
      type: string;
      doc?: { nodes: Record<string, unknown> };
      nodes?: { set?: Record<string, { name?: string }>; del?: string[] };
      version?: number;
      base?: number;
      actor?: string;
      kind?: string;
      reqId?: string;
      message?: string;
    }[] = [];
    ws.on("message", (m) => messages.push(JSON.parse(String(m))));
    await new Promise((ok) => ws.once("open", ok));
    await waitFor(() => messages.length > 0);
    expect(messages[0]).toMatchObject({ type: "doc", actor: "server", kind: "reload", canUndo: false, canRedo: false });

    await client.callTool({ name: "create_nodes", arguments: { nodes: [{ type: "rect", id: "fromAgent" }] } });
    await waitFor(() => messages.some((m) => m.type === "delta" && !!m.nodes?.set?.fromAgent));
    const created = messages.find((m) => m.type === "delta")!;
    expect(created.actor).toMatch(/^agent:/);
    expect(created.base).toBe(created.version! - 1);
    expect(messages.filter((m) => m.type === "doc")).toHaveLength(1);

    ws.send(JSON.stringify({ type: "ops", reqId: "1", ops: [{ op: "update", id: "fromAgent", props: { name: "Movido pelo humano" } }] }));
    await waitFor(() => messages.some((m) => m.type === "ack" && m.reqId === "1"));
    const r = (await client.callTool({ name: "get_nodes", arguments: { ids: ["fromAgent"] } })) as ToolResult;
    expect(textOf(r)).toContain("Movido pelo humano");

    ws.send(JSON.stringify({ type: "ops", reqId: "2", ops: [{ op: "delete", id: "nao-existe" }] }));
    await waitFor(() => messages.some((m) => m.type === "error"));
    expect(messages.find((m) => m.type === "error")).toEqual({ type: "error", reqId: "2", message: 'op[0]: node "nao-existe" does not exist' });

    ws.send(JSON.stringify({ type: "undo", reqId: "3" }));
    await waitFor(() => messages.some((m) => m.type === "ack" && m.reqId === "3"));
    const sent = messages.filter((m) => m.type === "delta");
    expect(sent.at(-1)?.kind).toBe("undo");
    expect(sent.at(-2)?.nodes?.set?.fromAgent?.name).toBe("Movido pelo humano");
    expect(sent.at(-1)?.nodes?.set?.fromAgent?.name).toBe("");
    expect(sent.every((m, i) => i === 0 || m.base === sent[i - 1]!.version)).toBe(true);
    expect(messages.filter((m) => m.type === "doc")).toHaveLength(1);
    ws.close();
  });

  it("WebSocket: um delta traz so o que mudou e reaplicado sobre o snapshot reproduz o documento do servidor", async () => {
    type Patch = { set?: Record<string, unknown>; del?: string[] };
    type Msg = { type: string; doc?: Doc; version: number; base?: number; name?: string; rootIds?: string[]; nodes?: Patch & { patch?: Record<string, Patch> }; tokens?: Patch };
    const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`, { headers: { origin: srv.url, Cookie: srv.cookie } });
    const msgs: Msg[] = [];
    let model: Doc | undefined;
    let version = 0;
    const raws: string[] = [];
    ws.on("message", (m) => {
      const raw = String(m);
      const msg = JSON.parse(raw) as Msg;
      if (msg.type === "doc") {
        model = msg.doc;
        version = msg.version;
      } else if (msg.type === "delta") {
        raws.push(raw);
        expect(msg.base).toBe(version);
        if (msg.name !== undefined) model!.name = msg.name;
        if (msg.rootIds) model!.rootIds = msg.rootIds;
        for (const key of ["nodes", "tokens"] as const) {
          const p = msg[key];
          if (!p) continue;
          const bag = (model as unknown as Record<string, Record<string, unknown>>)[key]!;
          const merged = new Map(Object.entries(bag));
          for (const [k, v] of Object.entries(p.set ?? {})) merged.set(k, v);
          for (const k of p.del ?? []) merged.delete(k);
          (model as unknown as Record<string, unknown>)[key] = Object.fromEntries(merged);
        }
        for (const [id, kp] of Object.entries(msg.nodes?.patch ?? {})) {
          const node = new Map(Object.entries(model!.nodes[id] as unknown as Record<string, unknown>));
          const subs = new Map<string, Map<string, unknown>>();
          const at = (path: string): [Map<string, unknown>, string] => {
            const dot = path.indexOf(".");
            if (dot < 0) return [node, path];
            const field = path.slice(0, dot);
            if (!subs.has(field)) subs.set(field, new Map(Object.entries((node.get(field) ?? {}) as Record<string, unknown>)));
            return [subs.get(field)!, path.slice(dot + 1)];
          };
          for (const [path, v] of Object.entries(kp.set ?? {})) {
            const [o, k] = at(path);
            o.set(k, v);
          }
          for (const path of kp.del ?? []) {
            const [o, k] = at(path);
            o.delete(k);
          }
          for (const [field, sub] of subs) node.set(field, Object.fromEntries(sub));
          const all = new Map(Object.entries(model!.nodes as unknown as Record<string, unknown>));
          all.set(id, Object.fromEntries(node));
          (model as unknown as Record<string, unknown>).nodes = Object.fromEntries(all);
        }
        version = msg.version;
      } else return;
      msgs.push(msg);
    });
    await new Promise((ok) => ws.once("open", ok));
    await waitFor(() => model !== undefined);
    await call(client, "create_nodes", { nodes: [{ type: "frame", id: "dl1", name: "pai" }, { type: "rect", id: "dl2" }, { type: "rect", id: "dl3" }] });
    await waitFor(() => msgs.length >= 2);
    const before = raws.length;
    await call(client, "update_nodes", { updates: [{ id: "dl3", props: { opacity: 0.25 } }] });
    await waitFor(() => raws.length === before + 1);
    expect(raws.at(-1)!.length).toBeLessThan(2048);
    const last = msgs.at(-1)!;
    expect(Object.keys(last.nodes!.set!)).toEqual(["dl3"]);
    await call(client, "delete_nodes", { ids: ["dl2"] });
    await call(client, "step_history", { direction: "undo" });
    await call(client, "step_history", { direction: "undo" });
    await call(client, "step_history", { direction: "redo" });
    await call(client, "set_tokens", { tokens: { "dl-color": "#112233" } });
    let seed = 7;
    const cels: Record<string, unknown> = {};
    for (let f = 0; f < 4; f++) {
      const px = new Uint8Array(96 * 96 * 4);
      for (let i = 0; i < px.length; i++) px[i] = (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24;
      cels[f] = { x: 0, y: 0, w: 96, h: 96, data: encodeCel(px, 4) };
    }
    const frames = Array.from({ length: 4 }, () => ({ duration: 100 }));
    expect((await call(client, "apply_ops", { ops: [{ op: "create", node: { type: "sprite", id: "dlspr", colorMode: "rgba", gridWidth: 96, gridHeight: 96, frames, children: [{ type: "sprite_layer", id: "dllay", cels }] } }] })).isError).toBeFalsy();
    const painted = raws.length;
    expect((await call(client, "apply_ops", { ops: [{ op: "paint", id: "dllay", frame: 2, runs: [{ x: 3, y: 4, values: [255, 0, 0, 255] }] }] })).isError).toBeFalsy();
    await waitFor(() => raws.length > painted && raws.at(-1)!.includes('"patch"'));
    const paint = msgs.at(-1)!;
    expect(Object.keys(paint.nodes!.patch!)).toEqual(["dllay"]);
    expect(Object.keys(paint.nodes!.patch!.dllay!.set!)).toEqual(["cels.2"]);
    expect(raws.at(-1)!.length).toBeLessThan(JSON.stringify(cels).length / 2);
    await call(client, "step_history", { direction: "undo" });
    const target = await srv.version();
    await waitFor(() => version === target);
    expect(model).toEqual(await srv.doc());
    expect(Object.keys(model!.nodes)).toEqual(Object.keys((await srv.doc()).nodes));
    ws.close();
  });

  it("WebSocket: abrir com view recebe um único snapshot; sem view, o snapshot inicial continua chegando", async () => {
    const other = (await (await fetch(`${srv.url}/api/workspaces`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Outro" }) })).json()) as { workspace: { id: string } };
    const open = async (view?: string) => {
      const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`, { headers: { origin: srv.url, Cookie: srv.cookie } });
      const msgs: { type: string; doc?: { id: string }; reqId?: string }[] = [];
      ws.on("message", (m) => msgs.push(JSON.parse(String(m))));
      await new Promise((ok) => ws.once("open", ok));
      if (view) ws.send(JSON.stringify({ type: "view", workspaceId: view, reqId: "v" }));
      return { ws, msgs, docs: () => msgs.filter((m) => m.type === "doc") };
    };
    const viewed = await open(other.workspace.id);
    await waitFor(() => viewed.msgs.some((m) => m.type === "ack"));
    await new Promise((r) => setTimeout(r, 400));
    expect(viewed.docs().map((d) => d.doc?.id)).toEqual([other.workspace.id]);
    const plain = await open();
    await waitFor(() => plain.docs().length > 0);
    await new Promise((r) => setTimeout(r, 400));
    expect(plain.docs()).toHaveLength(1);
    viewed.ws.close();
    plain.ws.close();
  });

  it("WebSocket: aba lenta recebe o documento mais recente depois que as escritas param", async () => {
    const pad = "x".repeat(150);
    const nodes = Array.from({ length: 2500 }, (_, i) => ({ type: "rect", id: `s${i}`, name: pad }));
    const post = (ops: unknown[]) =>
      fetch(`${srv.url}/api/ops`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ops, actor: "script" }) });
    const allOps = nodes.map((node) => ({ op: "create", node }));
    // POST /api/ops enforces core.MaxOps (1000) per batch; seed in chunks of 1000.
    expect((await post(allOps)).status).toBe(400);
    for (let offset = 0; offset < allOps.length; offset += 1000) {
      expect((await post(allOps.slice(offset, offset + 1000))).status).toBe(200);
    }
    const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`, { headers: { origin: srv.url, Cookie: srv.cookie }, perMessageDeflate: false });
    let lastVersion = 0;
    let frames = 0;
    ws.on("message", (m) => {
      const raw = String(m);
      if (!raw.startsWith('{"type":"doc"') && !raw.startsWith('{"type":"delta"')) return;
      frames++;
      lastVersion = JSON.parse(raw).version;
    });
    await new Promise((ok) => ws.once("open", ok));
    await waitFor(() => frames > 0);
    ws.pause();
    const writes = 120;
    for (let i = 0; i < writes; i++) {
      await post(Array.from({ length: 400 }, (_, k) => ({ op: "update", id: `s${k}`, props: { opacity: 0.1 + (i % 8) / 10 } })));
    }
    const expected = ((await (await fetch(`${srv.url}/api/health`)).json()) as { version?: number }).version;
    ws.resume();
    await waitFor(() => lastVersion === (expected ?? lastVersion) && lastVersion > 0, 20_000);
    expect(frames).toBeLessThan(writes);
    ws.close();
  }, 60_000);

  it("presença do agente: cada chamada MCP vira cursor no canvas, com replay para quem conecta depois", async () => {
    type Msg = { type: string; agent?: string; actor?: string; tool?: string; nodes?: string[]; idle?: number };
    const open = async () => {
      const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`, { headers: { origin: srv.url, Cookie: srv.cookie } });
      const msgs: Msg[] = [];
      ws.on("message", (m) => msgs.push(JSON.parse(String(m))));
      await new Promise((ok) => ws.once("open", ok));
      return { ws, msgs, presences: () => msgs.filter((m) => m.type === "presence") };
    };
    const live = await open();
    const other = new Client({ name: "parity", version: "0" });
    await other.connect(mcpTransport(srv.url));
    try {
      await call(client, "create_nodes", { nodes: [{ type: "rect", id: "p1" }, { type: "rect", id: "p2" }] });
      await call(other, "get_nodes", { ids: ["p2", "zz"] });
      await call(client, "update_nodes", { updates: [{ id: "p1", props: { name: "x" } }] });
      await call(client, "step_history", { direction: "undo" });
      await waitFor(() => live.presences().length === 4);
      const [a, b, c, d] = live.presences();
      expect(a).toEqual({ type: "presence", agent: expect.stringMatching(/^s:[0-9a-f]{12}$/), actor: "agent:parity", tool: "create_nodes", nodes: ["p1", "p2"], idle: 0 });
      expect(b).toMatchObject({ actor: "agent:parity", tool: "get_nodes", nodes: ["p2"], idle: 0 });
      expect(b!.agent).not.toBe(a!.agent);
      expect(c).toMatchObject({ agent: a!.agent, tool: "update_nodes", nodes: ["p1"] });
      expect(d).toMatchObject({ agent: a!.agent, tool: "step_history", nodes: [] });

      const late = await open();
      await waitFor(() => late.msgs.length === 3);
      expect(late.msgs.map((m) => [m.type, m.agent, m.tool])).toEqual([
        ["doc", undefined, undefined],
        ["presence", b!.agent, "get_nodes"],
        ["presence", a!.agent, "step_history"],
      ]);
      expect(late.msgs[1]!.idle).toBeGreaterThanOrEqual(0);
      late.ws.close();
    } finally {
      await other.close();
      live.ws.close();
    }
  });

  it("API HTTP: documento, ops, render e erros", async () => {
    const post = (body: unknown) =>
      fetch(`${srv.url}/api/ops`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const ok = await post({ ops: [{ op: "create", node: { type: "rect", id: "api1" } }], actor: "script" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ created: ["api1"] });
    const bad = await post({ ops: [{ op: "delete", id: "nope" }] });
    expect(bad.status).toBe(422);
    expect(await bad.json()).toEqual({ error: 'op[0]: node "nope" does not exist' });
    const invalid = await post({ ops: [] });
    expect(invalid.status).toBe(400);
    expect(JSON.parse((await invalid.json()).error)[0].message).toBe("Too small: expected array to have >=1 items");
    const html = await (await fetch(`${srv.url}/api/render?root=api1`)).text();
    expect(html).toContain('data-paprika-id="api1"');
    expect((await srv.doc()).nodes.api1).toBeDefined();
    const health = await (await fetch(`${srv.url}/api/health`)).json();
    expect(health.ok).toBe(true);
  });

  it("workspaces: criar e abrir por MCP e HTTP; canvas e ferramentas seguem o ativo", async () => {
    const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`, { headers: { origin: srv.url, Cookie: srv.cookie } });
    const messages: { type: string; kind?: string; doc?: { id: string; name: string } }[] = [];
    ws.on("message", (m) => messages.push(JSON.parse(String(m))));
    await new Promise((ok) => ws.once("open", ok));
    const first = (await srv.doc()).id;
    await client.callTool({ name: "create_nodes", arguments: { nodes: [{ type: "rect", id: "r1" }] } });

    type Info = { id: string; name: string; nodes: number; updatedAt: number; active: boolean };
    const created = (await call(client, "create_workspace", { name: "  Landing  " })) as ToolResult & { structuredContent: { workspace: Info } };
    const landing = created.structuredContent.workspace;
    expect(Object.keys(landing)).toEqual(["id", "name", "nodes", "updatedAt", "lastOpenedAt", "active", "cover", "archived", "favorited", "folderId", "preview"]);
    expect(landing).toMatchObject({ archived: false });
    expect(landing).toMatchObject({ name: "Landing", nodes: 0, active: false });

    const post = (path: string, body?: unknown) =>
      fetch(`${srv.url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const viaHttp = await post("/api/workspaces", { name: "Outro" });
    expect(viaHttp.status).toBe(201);
    const outro = ((await viaHttp.json()) as { workspace: Info }).workspace;
    expect((await post("/api/workspaces", { name: 3 })).status).toBe(400);

    const list = (await (await fetch(`${srv.url}/api/workspaces`)).json()) as { active: string; workspaces: Info[] };
    expect(list.active).toBe(first);
    expect(list.workspaces.map((w) => w.id).sort()).toEqual([first, landing.id, outro.id].sort());
    expect(list.workspaces.find((w) => w.id === first)).toMatchObject({ active: true, nodes: 1 });
    const mcpList = (await call(client, "list_workspaces")) as ToolResult & { structuredContent: { active: string; workspaces: Info[] } };
    expect(mcpList.structuredContent.active).toBe(first);

    const opened = await post(`/api/workspaces/${landing.id}/open`);
    expect(opened.status).toBe(200);
    expect(((await opened.json()) as { workspace: Info }).workspace).toMatchObject({ id: landing.id, active: true });
    await waitFor(() => messages.some((m) => m.type === "doc" && m.kind === "open" && m.doc?.id === landing.id));
    expect(textOf(await call(client, "get_document_outline"))).toMatch(/^workspace \S+ "Landing" v\d+ · 0 nodes/);
    await client.callTool({ name: "create_nodes", arguments: { nodes: [{ type: "rect", id: "r2" }] } });
    expect(Object.keys((await srv.doc()).nodes)).toEqual(["r2"]);

    const back = await call(client, "manage_workspace", { action: "open", id: first });
    expect(back.isError, textOf(back)).toBeFalsy();
    await waitFor(() => messages.some((m) => m.type === "doc" && m.kind === "open" && m.doc?.id === first));
    expect(Object.keys((await srv.doc()).nodes)).toEqual(["r1"]);

    const bad = await call(client, "manage_workspace", { action: "open", id: "nope" });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toBe('workspace "nope" does not exist (see list_workspaces)');
    const missing = await post("/api/workspaces/nope/open");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'workspace "nope" does not exist' });
    expect((await fetch(`${srv.url}/api/workspaces/${first}/open`)).status).toBe(405);
    ws.close();
  });

  it("workspaces: capa por HTTP (PNG, JPEG, WebP, GIF; nunca SVG) e por MCP (imagem ou screenshot de um frame)", async () => {
    type Info = { id: string; name: string; cover: string | null };
    const list = async () => (await (await fetch(`${srv.url}/api/workspaces`)).json()) as { active: string; workspaces: Info[] };
    const ws = ((await (await fetch(`${srv.url}/api/workspaces`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Com capa" }) })).json()) as { workspace: Info }).workspace;
    expect(ws.cover).toBeNull();
    const url = `${srv.url}/api/workspaces/${ws.id}/cover`;
    expect((await fetch(url)).status).toBe(404);

    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const put = await fetch(url, { method: "PUT", body: png });
    expect(put.status).toBe(200);
    const withCover = ((await put.json()) as { workspace: Info }).workspace;
    expect(withCover.cover).toMatch(new RegExp(`^/api/workspaces/${ws.id}/cover\\?v=\\d+$`));
    expect((await list()).workspaces.find((w) => w.id === ws.id)?.cover).toBe(withCover.cover);
    const got = await fetch(`${srv.url}${withCover.cover}`);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect(got.headers.get("content-security-policy")).toBe("default-src 'none'");
    expect(Buffer.from(await got.arrayBuffer()).equals(png)).toBe(true);

    const svg = await fetch(url, { method: "PUT", body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' });
    expect(svg.status).toBe(415);
    expect((await fetch(`${srv.url}/api/workspaces/nope/cover`, { method: "PUT", body: png })).status).toBe(404);
    expect((await fetch(url, { method: "POST" })).status).toBe(405);

    const cleared = await fetch(url, { method: "DELETE" });
    expect(((await cleared.json()) as { workspace: Info }).workspace.cover).toBeNull();
    expect((await fetch(url)).status).toBe(404);

    const viaImage = (await call(client, "set_workspace_cover", { id: ws.id, image: `data:image/png;base64,${png.toString("base64")}` })) as ToolResult & { structuredContent: { workspace: Info } };
    expect(viaImage.isError, textOf(viaImage)).toBeFalsy();
    expect(viaImage.structuredContent.workspace.cover).not.toBeNull();
    const active = (await list()).active;
    await client.callTool({ name: "create_nodes", arguments: { nodes: [{ type: "frame", id: "capa", width: 240, height: 128, fill: "#e04a2b" }] } });
    const shot = (await call(client, "set_workspace_cover", { id: active, rootId: "capa" })) as ToolResult & { structuredContent: { workspace: Info } };
    expect(shot.isError, textOf(shot)).toBeFalsy();
    const shotRes = await fetch(`${srv.url}${shot.structuredContent.workspace.cover}`);
    expect(shotRes.headers.get("content-type")).toBe("image/png");
    expect((await call(client, "set_workspace_cover", { id: ws.id, image: "não é base64" })).isError).toBe(true);
    expect(textOf(await call(client, "set_workspace_cover", { id: ws.id, image: png.toString("base64"), clear: true }))).toBe("pass only one of rootId, image or clear");
    const clear = (await call(client, "set_workspace_cover", { id: ws.id, clear: true })) as ToolResult & { structuredContent: { workspace: Info } };
    expect(clear.structuredContent.workspace.cover).toBeNull();
    expect(textOf(await call(client, "set_workspace_cover", { id: "nope", clear: true }))).toBe('workspace "nope" does not exist (see list_workspaces)');
    await client.callTool({ name: "delete_nodes", arguments: { ids: ["capa"] } });
  });

  it("workspaces: renomear e excluir por MCP e HTTP; excluir o ativo troca para o mais recente", async () => {
    type Info = { id: string; name: string; nodes: number; updatedAt: number; active: boolean };
    const req = (method: string, path: string, body?: unknown) =>
      fetch(`${srv.url}${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const list = async () => (await (await fetch(`${srv.url}/api/workspaces`)).json()) as { active: string; workspaces: Info[] };
    const start = (await list()).active;
    const a = ((await (await req("POST", "/api/workspaces", { name: "A" })).json()) as { workspace: Info }).workspace;

    const renamed = await req("PATCH", `/api/workspaces/${a.id}`, { name: "  A2  " });
    expect(renamed.status).toBe(200);
    const info = ((await renamed.json()) as { workspace: Info }).workspace;
    expect(Object.keys(info)).toEqual(["id", "name", "nodes", "updatedAt", "lastOpenedAt", "active", "cover", "archived", "favorited", "folderId", "preview"]);
    expect(info).toMatchObject({ id: a.id, name: "A2", active: false });
    expect((await list()).workspaces.find((w) => w.id === a.id)?.name).toBe("A2");
    expect((await req("PATCH", `/api/workspaces/${a.id}`, { name: "  " })).status).toBe(400);
    expect((await req("PATCH", `/api/workspaces/${a.id}`, { name: 3 })).status).toBe(400);
    const missing = await req("PATCH", "/api/workspaces/nope", { name: "x" });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'workspace "nope" does not exist' });
    expect((await req("GET", `/api/workspaces/${a.id}`)).status).toBe(405);

    const mcp = (await call(client, "manage_workspace", { action: "rename", id: a.id, name: "A3" })) as ToolResult & { structuredContent: { workspace: Info } };
    expect(mcp.isError, textOf(mcp)).toBeFalsy();
    expect(mcp.structuredContent.workspace).toMatchObject({ id: a.id, name: "A3" });
    expect(textOf(await call(client, "manage_workspace", { action: "rename", id: "nope", name: "x" }))).toBe('workspace "nope" does not exist (see list_workspaces)');

    const activeName = (await srv.doc()).name;
    await call(client, "manage_workspace", { action: "rename", id: start, name: "Ativo" });
    expect((await srv.doc()).name).toBe("Ativo");
    await call(client, "step_history", { direction: "undo" });
    expect((await srv.doc()).name).toBe(activeName);

    await call(client, "manage_workspace", { action: "open", id: a.id });
    const del = await req("DELETE", `/api/workspaces/${a.id}`);
    expect(del.status).toBe(200);
    const after = (await del.json()) as { deleted: string; active: string };
    expect(after.deleted).toBe(a.id);
    expect(after.active).not.toBe(a.id);
    expect((await list()).active).toBe(after.active);
    expect((await srv.doc()).id).toBe(after.active);
    expect((await list()).workspaces.some((w) => w.id === a.id)).toBe(false);
    expect((await req("DELETE", `/api/workspaces/${a.id}`)).status).toBe(404);

    const b = ((await (await req("POST", "/api/workspaces", { name: "B" })).json()) as { workspace: Info }).workspace;
    const ask = (await call(client, "delete_workspace", { id: b.id })) as ToolResult & {
      structuredContent: { needsConfirmation: boolean; confirmToken: string; summary: { name: string; undoable: boolean } };
    };
    expect(ask.structuredContent).toMatchObject({ needsConfirmation: true, summary: { name: "B", undoable: false } });
    expect((await list()).workspaces.some((w) => w.id === b.id)).toBe(true);
    const mcpDel = (await call(client, "delete_workspace", { id: b.id, confirmToken: ask.structuredContent.confirmToken })) as ToolResult & {
      structuredContent: { deleted: string; active: string; notice: string };
    };
    expect(mcpDel.isError, textOf(mcpDel)).toBeFalsy();
    expect(mcpDel.structuredContent).toMatchObject({ deleted: b.id, active: after.active });
    expect(mcpDel.structuredContent.notice).toContain("list_workspace_ops");
    expect(textOf(await call(client, "delete_workspace", { id: "nope" }))).toBe('workspace "nope" does not exist (see list_workspaces)');
    await call(client, "manage_workspace", { action: "open", id: start });
  });

  it("workspaces: arquivar esconde da lista e restaurar devolve, sem apagar", async () => {
    type Info = { id: string; name: string; archived: boolean; active: boolean };
    type WithStruct = ToolResult & { structuredContent: { workspace: Info; active: string; workspaces: Info[] } };
    const list = async (q = "") => (await (await fetch(`${srv.url}/api/workspaces${q}`)).json()) as { active: string; workspaces: Info[] };
    const start = (await list()).active;
    expect((await fetch(`${srv.url}/api/workspaces/${start}/archive`, { method: "POST" })).status).toBe(409);
    const made = await fetch(`${srv.url}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Para arquivar" }),
    });
    const spare = ((await made.json()) as { workspace: Info }).workspace;
    expect(spare.archived).toBe(false);

    const archived = (await call(client, "manage_workspace", { action: "archive", id: spare.id })) as WithStruct;
    expect(archived.isError, textOf(archived)).toBeFalsy();
    assertOutput("manage_workspace", archived.structuredContent);
    expect(archived.structuredContent.workspace).toMatchObject({ id: spare.id, archived: true, active: false });
    expect(archived.structuredContent.active).toBe(start);
    expect((await list()).workspaces.some((w) => w.id === spare.id)).toBe(false);
    expect((await list("?archived=1")).workspaces.map((w) => w.id)).toEqual([spare.id]);
    const included = (await call(client, "list_workspaces", { includeArchived: true })) as WithStruct;
    assertOutput("list_workspaces", included.structuredContent);
    expect(included.structuredContent.workspaces.find((w) => w.id === spare.id)?.archived).toBe(true);
    expect((await call(client, "list_workspaces") as WithStruct).structuredContent.workspaces.some((w) => w.id === spare.id)).toBe(false);

    const restored = (await call(client, "manage_workspace", { action: "unarchive", id: spare.id })) as WithStruct;
    expect(restored.isError, textOf(restored)).toBeFalsy();
    assertOutput("manage_workspace", restored.structuredContent);
    expect(restored.structuredContent.workspace.archived).toBe(false);
    expect((await list()).workspaces.some((w) => w.id === spare.id)).toBe(true);

    const switched = await fetch(`${srv.url}/api/workspaces/${start}/archive`, { method: "POST" });
    expect(switched.status).toBe(200);
    const body = (await switched.json()) as { workspace: Info; active: string };
    expect(body.workspace.archived).toBe(true);
    expect(body.active).toBe(spare.id);
    expect((await list()).active).toBe(spare.id);
    expect((await list()).workspaces.some((w) => w.id === start)).toBe(false);

    const opened = await fetch(`${srv.url}/api/workspaces/${start}/open`, { method: "POST" });
    expect(opened.status).toBe(200);
    expect(((await opened.json()) as { workspace: Info }).workspace).toMatchObject({ id: start, archived: false, active: true });
    expect((await list()).workspaces.some((w) => w.id === start)).toBe(true);

    expect(textOf(await call(client, "manage_workspace", { action: "archive", id: "nope" }))).toBe('workspace "nope" does not exist (see list_workspaces)');
    expect((await fetch(`${srv.url}/api/workspaces/nope/archive`, { method: "POST" })).status).toBe(404);
    expect((await fetch(`${srv.url}/api/workspaces/${spare.id}/archive`, { method: "GET" })).status).toBe(405);
    const ops = (await call(client, "list_workspace_ops", { workspaceId: spare.id })) as ToolResult & { structuredContent: { entries: { op: string }[] } };
    assertOutput("list_workspace_ops", ops.structuredContent);
    expect(ops.structuredContent.entries.map((e) => e.op)).toContain("archive");
    expect(ops.structuredContent.entries.map((e) => e.op)).toContain("unarchive");

    // Favorites & lastOpenedAt (PAP-A-077, PAP-A-079)
    const favHttp = await fetch(`${srv.url}/api/workspaces/${spare.id}/favorite`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ favorited: true }),
    });
    expect(favHttp.status).toBe(200);
    expect(((await favHttp.json()) as { workspace: Info & { favorited: boolean; lastOpenedAt: number } }).workspace.favorited).toBe(true);
    const listedFav = (await call(client, "list_workspaces")) as WithStruct;
    assertOutput("list_workspaces", listedFav.structuredContent);
    const spareRow = listedFav.structuredContent.workspaces.find((w) => w.id === spare.id) as (Info & { favorited: boolean; lastOpenedAt: number }) | undefined;
    expect(spareRow?.favorited).toBe(true);

    const unfavMcp = (await call(client, "manage_workspace", { action: "unfavorite", id: spare.id })) as WithStruct;
    expect(unfavMcp.isError, textOf(unfavMcp)).toBeFalsy();
    assertOutput("manage_workspace", unfavMcp.structuredContent);
    expect((unfavMcp.structuredContent.workspace as Info & { favorited: boolean }).favorited).toBe(false);

    const favMcp = (await call(client, "manage_workspace", { action: "favorite", id: spare.id })) as WithStruct;
    expect(favMcp.isError, textOf(favMcp)).toBeFalsy();
    assertOutput("manage_workspace", favMcp.structuredContent);
    expect((favMcp.structuredContent.workspace as Info & { favorited: boolean }).favorited).toBe(true);
    expect((await fetch(`${srv.url}/api/workspaces/${spare.id}/favorite`, { method: "DELETE" })).status).toBe(200);
    expect((await fetch(`${srv.url}/api/workspaces/nope/favorite`, { method: "POST" })).status).toBe(404);

    // Create workspace directly inside a folder (PAP-A-098)
    const mkFolder = await fetch(`${srv.url}/api/folders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Pasta Direta" }),
    });
    const folderId = ((await mkFolder.json()) as { folder: { id: string } }).folder.id;
    const inFolder = await fetch(`${srv.url}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Dentro da pasta", folderId }),
    });
    expect(inFolder.status).toBe(201);
    const inFolderWs = ((await inFolder.json()) as { workspace: Info & { folderId?: string } }).workspace;
    expect(inFolderWs.folderId).toBe(folderId);
    expect(
      (
        await fetch(`${srv.url}/api/workspaces`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Invalido", folderId: "nope" }),
        })
      ).status,
    ).toBe(404);
    await fetch(`${srv.url}/api/workspaces/${inFolderWs.id}`, { method: "DELETE" });
  });

  it("bloqueia Host/Origin externos (DNS rebinding / CSRF)", async () => {
    const port = Number(new URL(srv.url).port);
    expect(await status(port, { host: `evil.example:${port}` })).toBe(403);
    expect(await status(port, { host: `127.0.0.1:${port}`, origin: "https://evil.example" })).toBe(403);
    expect(await status(port, { host: `127.0.0.1:${port}` })).toBe(200);
    const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`, { headers: { origin: "https://evil.example" } });
    const code = await new Promise<number>((ok) => ws.once("unexpected-response", (_req, res) => ok(res.statusCode ?? 0)));
    expect(code).toBe(403);
  });

  it("workspaceId desenha em outro workspace sem mover o canvas, e o undo de lá não toca o ativo", async () => {
    const ws = new WebSocket(`${srv.url.replace("http", "ws")}/ws`, { headers: { origin: srv.url, Cookie: srv.cookie } });
    const docs: { id?: string; kind?: string }[] = [];
    ws.on("message", (m) => {
      const msg = JSON.parse(String(m)) as { type: string; kind?: string; doc?: { id: string } };
      const d = msg as { type: string; kind?: string; doc?: { id: string }; id?: string };
      if (d.type === "doc") docs.push({ id: d.doc?.id, kind: d.kind });
      else if (d.type === "delta") docs.push({ id: d.id, kind: d.kind });
    });
    await new Promise((ok) => ws.once("open", ok));
    await waitFor(() => docs.length > 0);

    const active = await srv.doc();
    const drawn = (await call(client, "create_nodes", { nodes: [{ type: "rect", id: "on-a" }] })) as ToolResult & {
      structuredContent?: { workspaceId: string; workspaceName: string; created: string[] };
    };
    expect(drawn.structuredContent).toMatchObject({
      workspaceId: active.id,
      workspaceName: active.name,
      ids: ["on-a"],
      created: [{ id: "on-a", name: "", type: "rect", parentId: null }],
    });

    const created = (await call(client, "create_workspace", { name: "Board" })) as ToolResult & {
      structuredContent: { workspace: { id: string; name: string; active: boolean } };
    };
    const board = created.structuredContent.workspace;
    expect(board.active).toBe(false);

    const there = (await call(client, "create_nodes", {
      workspaceId: board.id,
      nodes: [{ type: "rect", id: "on-b", name: "No canvas" }],
    })) as ToolResult & { structuredContent?: { workspaceId: string; workspaceName: string; version: number; created: string[] } };
    expect(there.isError).toBeFalsy();
    expect(there.structuredContent).toEqual({
      ids: ["on-b"],
      roots: [{ id: "on-b", name: "No canvas", type: "rect", x: 0, y: 0, width: 100, height: 100 }],
      created: [{ id: "on-b", name: "No canvas", type: "rect", parentId: null }],
      version: 1,
      workspaceId: board.id,
      workspaceName: "Board",
      changes: anyChanges,
    });

    expect((await srv.doc()).id).toBe(active.id);
    expect(Object.keys((await srv.doc()).nodes)).toEqual(["on-a"]);
    await waitFor(() => docs.some((d) => d.kind === "apply" && d.id === active.id));
    expect(docs.every((d) => d.id === active.id)).toBe(true);

    const home = textOf(await call(client, "get_document_outline", {}));
    expect(home.startsWith(`workspace ${active.id} "${active.name}"`)).toBe(true);
    expect(home).not.toContain("on-b");
    const away = textOf(await call(client, "get_document_outline", { workspaceId: board.id }));
    expect(away.startsWith(`workspace ${board.id} "Board"`)).toBe(true);
    expect(away).toContain("on-b");
    const found = textOf(await call(client, "find_nodes", { workspaceId: board.id, name: "No canvas" }));
    expect(found).toContain("rect#on-b");

    const undone = (await call(client, "step_history", { direction: "undo", workspaceId: board.id })) as ToolResult & {
      structuredContent?: { direction: string; applied: boolean; undone: boolean; workspaceId: string; canUndo: boolean };
    };
    expect(undone.structuredContent).toMatchObject({ direction: "undo", applied: true, undone: true, workspaceId: board.id, canUndo: false });
    expect(textOf(await call(client, "get_document_outline", { workspaceId: board.id }))).not.toContain("on-b");
    expect(Object.keys((await srv.doc()).nodes)).toEqual(["on-a"]);
    expect((await srv.doc()).id).toBe(active.id);

    const back = (await call(client, "step_history", { direction: "undo" })) as ToolResult & {
      structuredContent?: { direction: string; applied: boolean; undone: boolean; workspaceId: string };
    };
    expect(back.structuredContent).toMatchObject({ direction: "undo", applied: true, undone: true, workspaceId: active.id });
    expect(Object.keys((await srv.doc()).nodes)).toEqual([]);

    const missing = await call(client, "create_nodes", { workspaceId: "nope", nodes: [{ type: "rect", id: "z" }] });
    expect(missing.isError).toBe(true);
    const err = textOf(missing);
    expect(err).toContain("workspace \"nope\" does not exist");
    expect(err).toContain(active.id);
    expect(err).toContain("Board");
    expect((await srv.doc()).id).toBe(active.id);
    ws.close();
  });

  it("frame presets and deviceFrame bezels (PAP-A-107): built-in presets, custom bezel hook, and unknown preset rejection", async () => {
    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "mobile-screen",
          name: "Mobile Screen",
          preset: "ios-phone",
          deviceFrame: { kind: "ios-phone", safeArea: true },
        },
      ],
    });
    expect(created.isError).toBeFalsy();

    const doc = await srv.doc();
    const frame = doc.nodes["mobile-screen"] as Record<string, unknown>;
    expect(frame.width).toBe(390);
    expect(frame.height).toBe(844);
    expect(frame.preset).toBeUndefined();
    expect(frame.deviceFrame).toEqual({ kind: "ios-phone", safeArea: true });

    const customUpdate = await call(client, "update_nodes", {
      updates: [
        {
          id: "mobile-screen",
          props: {
            deviceFrame: {
              kind: "custom",
              assetId: "$kiosk-shell",
              inset: { top: 24, right: 16, bottom: 32, left: 16 },
            },
          },
        },
      ],
    });
    expect(customUpdate.isError).toBeFalsy();
    const updatedDoc = await srv.doc();
    expect((updatedDoc.nodes["mobile-screen"] as Record<string, unknown>).deviceFrame).toEqual({
      kind: "custom",
      assetId: "$kiosk-shell",
      inset: { top: 24, right: 16, bottom: 32, left: 16 },
    });

    const cleared = await call(client, "update_nodes", {
      updates: [{ id: "mobile-screen", props: { deviceFrame: null } }],
    });
    expect(cleared.isError).toBeFalsy();
    expect(((await srv.doc()).nodes["mobile-screen"] as Record<string, unknown>).deviceFrame).toBeUndefined();

    const badPreset = await call(client, "create_nodes", {
      nodes: [{ type: "frame", id: "bad-preset", preset: "smartwatch-99" }],
    });
    expect(badPreset.isError).toBe(true);
    expect(textOf(badPreset)).toContain("unknown frame preset");
  });

  it("interactive flows and flowStart (PAP-A-221): persists triggers/actions/transitions and rejects invalid triggers", async () => {
    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "flow-start",
          name: "Onboarding",
          width: 390,
          height: 844,
          flowStart: { name: "Main Flow" },
          children: [
            {
              type: "rect",
              id: "flow-cta",
              name: "CTA",
              width: 320,
              height: 48,
              interactions: [
                {
                  id: "go-home",
                  trigger: "click",
                  action: "navigate",
                  targetId: "flow-home",
                  transition: { kind: "slide-left", durationMs: 220 },
                },
              ],
            },
          ],
        },
        {
          type: "frame",
          id: "flow-home",
          name: "Home",
          width: 390,
          height: 844,
        },
      ],
    });
    expect(created.isError).toBeFalsy();

    const doc = await srv.doc();
    expect((doc.nodes["flow-start"] as Record<string, unknown>).flowStart).toEqual({ name: "Main Flow" });
    expect((doc.nodes["flow-cta"] as Record<string, unknown>).interactions).toEqual([
      {
        id: "go-home",
        trigger: "click",
        action: "navigate",
        targetId: "flow-home",
        transition: { kind: "slide-left", durationMs: 220 },
      },
    ]);

    const cleared = await call(client, "update_nodes", {
      updates: [
        { id: "flow-start", props: { flowStart: null } },
        { id: "flow-cta", props: { interactions: null } },
      ],
    });
    expect(cleared.isError).toBeFalsy();
    const afterClear = await srv.doc();
    expect((afterClear.nodes["flow-start"] as Record<string, unknown>).flowStart).toBeUndefined();
    expect((afterClear.nodes["flow-cta"] as Record<string, unknown>).interactions).toBeUndefined();

    const bad = await call(client, "create_nodes", {
      nodes: [
        {
          type: "rect",
          id: "bad-int",
          interactions: [{ id: "x", trigger: "shake", action: "back" }],
        },
      ],
    });
    expect(bad.isError).toBe(true);
  });

  it("frame keyframe animations and smart-animate transitions (PAP-A-222): persists tracks/keyframes/easing and rejects invalid values", async () => {
    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "anim-hero",
          name: "Hero",
          width: 390,
          height: 844,
          animation: {
            durationMs: 1200,
            loop: true,
            tracks: [
              {
                id: "trk_1",
                nodeId: "anim-card",
                keyframes: [
                  { atMs: 0, y: 120, opacity: 0, scale: 0.92, easing: "ease-out" },
                  { atMs: 600, y: 40, opacity: 1, scale: 1, easing: "spring" },
                ],
              },
            ],
          },
          interactions: [
            {
              id: "go-detail",
              trigger: "click",
              action: "navigate",
              targetId: "anim-detail",
              transition: { kind: "smart-animate", durationMs: 320, easing: "spring" },
            },
          ],
          children: [
            { type: "rect", id: "anim-card", name: "Hero Card", x: 24, y: 40, width: 342, height: 180 },
          ],
        },
        {
          type: "frame",
          id: "anim-detail",
          name: "Detail",
          width: 390,
          height: 844,
          children: [
            { type: "rect", id: "anim-card-detail", name: "Hero Card", x: 16, y: 120, width: 358, height: 240 },
          ],
        },
      ],
    });
    expect(created.isError).toBeFalsy();

    const doc = await srv.doc();
    const hero = doc.nodes["anim-hero"] as Record<string, unknown>;
    expect(hero.animation).toEqual({
      durationMs: 1200,
      loop: true,
      tracks: [
        {
          id: "trk_1",
          nodeId: "anim-card",
          keyframes: [
            { atMs: 0, y: 120, opacity: 0, scale: 0.92, easing: "ease-out" },
            { atMs: 600, y: 40, opacity: 1, scale: 1, easing: "spring" },
          ],
        },
      ],
    });
    expect(hero.interactions).toEqual([
      {
        id: "go-detail",
        trigger: "click",
        action: "navigate",
        targetId: "anim-detail",
        transition: { kind: "smart-animate", durationMs: 320, easing: "spring" },
      },
    ]);

    const cleared = await call(client, "update_nodes", {
      updates: [{ id: "anim-hero", props: { animation: null } }],
    });
    expect(cleared.isError).toBeFalsy();
    expect(((await srv.doc()).nodes["anim-hero"] as Record<string, unknown>).animation).toBeUndefined();

    const badDur = await call(client, "create_nodes", {
      nodes: [{ type: "frame", id: "bad-anim-dur", animation: { durationMs: 25, tracks: [] } }],
    });
    expect(badDur.isError).toBe(true);

    const badEase = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "bad-anim-ease",
          interactions: [
            {
              id: "i1",
              trigger: "click",
              action: "navigate",
              targetId: "anim-detail",
              transition: { kind: "smart-animate", easing: "elastic" },
            },
          ],
        },
      ],
    });
    expect(badEase.isError).toBe(true);
  });

  it("overview import, raw export, and ?workspaceId= on /api/screenshot and /api/svg (PAP-A-082..084)", async () => {
    type WsInfo = { id: string; name: string; folderId?: string; nodes?: number };
    const beforeList = (await (await fetch(`${srv.url}/api/workspaces`)).json()) as { active: string; workspaces: WsInfo[] };
    const activeBefore = beforeList.active;

    const folderRes = await fetch(`${srv.url}/api/folders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Import Folder" }),
    });
    expect(folderRes.status).toBe(201);
    const folderId = ((await folderRes.json()) as { folder: { id: string } }).folder.id;

    // Unknown folder must 404 without leaving an orphan workspace.
    const badFolder = await fetch(`${srv.url}/api/workspaces/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "svg", svg: `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#123456"/></svg>`, name: "Orphan", folderId: "missing" }),
    });
    expect(badFolder.status).toBe(404);

    // Invalid SVG must 400 without leaving an orphan workspace.
    const badSvg = await fetch(`${srv.url}/api/workspaces/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "svg", svg: "not-an-svg" }),
    });
    expect(badSvg.status).toBe(400);
    const afterErrors = (await (await fetch(`${srv.url}/api/workspaces`)).json()) as { workspaces: WsInfo[] };
    expect(afterErrors.workspaces.length).toBe(beforeList.workspaces.length);

    // Valid SVG import creates workspace atomically inside the target folder.
    const impSvg = await fetch(`${srv.url}/api/workspaces/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "svg",
        svg: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect x="0" y="0" width="100" height="60" fill="#339966"/></svg>`,
        name: "Imported Banner",
        folderId,
      }),
    });
    expect(impSvg.status).toBe(201);
    const createdSvg = ((await impSvg.json()) as { workspace: WsInfo }).workspace;
    expect(createdSvg.name).toBe("Imported Banner");
    expect(createdSvg.folderId).toBe(folderId);

    // Valid HTML import (inferred kind).
    const impHtml = await fetch(`${srv.url}/api/workspaces/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        html: `<div style="width:120px;height:60px;background:#224488"><p style="color:#ffffff">Hi</p></div>`,
        name: "Imported Card",
      }),
    });
    expect(impHtml.status).toBe(201);
    const createdHtml = ((await impHtml.json()) as { workspace: WsInfo }).workspace;

    // GET /api/workspaces/:id/raw exports the stored JSON and can be re-imported as kind: "document".
    const rawRes = await fetch(`${srv.url}/api/workspaces/${createdSvg.id}/raw`);
    expect(rawRes.status).toBe(200);
    expect(rawRes.headers.get("content-disposition")).toContain(".paprika.json");
    const rawDoc = (await rawRes.json()) as { id: string; name: string; nodes: Record<string, unknown> };
    expect(rawDoc.id).toBe(createdSvg.id);
    expect(Object.keys(rawDoc.nodes).length).toBeGreaterThan(0);

    const missingRaw = await fetch(`${srv.url}/api/workspaces/nope-raw/raw`);
    expect(missingRaw.status).toBe(404);

    const impDoc = await fetch(`${srv.url}/api/workspaces/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "document", document: rawDoc, name: "Cloned From Raw" }),
    });
    expect(impDoc.status).toBe(201);
    const createdDoc = ((await impDoc.json()) as { workspace: WsInfo }).workspace;
    expect(createdDoc.id).not.toBe(createdSvg.id);

    // ?workspaceId= on /api/svg and /api/screenshot renders the non-active workspace without switching active.
    const svgOther = await fetch(`${srv.url}/api/svg?workspaceId=${encodeURIComponent(createdSvg.id)}`);
    expect(svgOther.status).toBe(200);
    const svgBody = (await svgOther.json()) as { svg: string };
    expect(svgBody.svg).toContain("#339966");

    const shotOther = await fetch(`${srv.url}/api/screenshot?workspaceId=${encodeURIComponent(createdSvg.id)}`);
    expect(shotOther.status).toBe(200);
    expect(shotOther.headers.get("content-type")).toContain("image/png");
    expect((await shotOther.arrayBuffer()).byteLength).toBeGreaterThan(100);

    expect((await fetch(`${srv.url}/api/svg?workspaceId=nope-ws`)).status).toBe(404);
    expect((await fetch(`${srv.url}/api/screenshot?workspaceId=nope-ws`)).status).toBe(404);

    const afterList = (await (await fetch(`${srv.url}/api/workspaces`)).json()) as { active: string };
    expect(afterList.active).toBe(activeBefore);

    // Clean up imported workspaces so shared server state stays tidy.
    for (const id of [createdSvg.id, createdHtml.id, createdDoc.id]) {
      await fetch(`${srv.url}/api/workspaces/${id}`, { method: "DELETE" });
    }
  });

  it("related pins with region snapshot (PAP-A-044) and canonical wordmark component helper (PAP-A-038)", async () => {
    const wsRes = await fetch(`${srv.url}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "p3-slice3-test" }),
    });
    expect(wsRes.status).toBe(201);
    const ws = ((await wsRes.json()) as { workspace: { id: string } }).workspace;

    try {
      // Seed a frame + badge node on the new workspace.
      const seeded = await call(client, "create_nodes", {
        workspaceId: ws.id,
        nodes: [
          {
            type: "frame",
            id: "hero-card",
            name: "Hero Card",
            x: 0,
            y: 0,
            width: 420,
            height: 220,
            fill: "#141827",
            children: [
              { type: "rect", id: "hero-badge", name: "Badge", x: 32, y: 24, width: 120, height: 36, fill: "#e23b2e", radius: 8 },
            ],
          },
        ],
      });
      expect(seeded.isError).toBeFalsy();

      // PAP-A-044: create first pin -> server captures automatic compact region snapshot.
      const p1Res = await fetch(`${srv.url}/api/pins`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId: ws.id,
          nodeId: "hero-badge",
          region: { x: 32, y: 24, width: 120, height: 36 },
          text: "Badge needs more contrast",
        }),
      });
      expect(p1Res.status).toBe(201);
      const p1 = ((await p1Res.json()) as { pin: { id: string; n: number; snapshot?: { url: string; width: number; height: number; size: number } } }).pin;
      expect(p1.snapshot).toBeDefined();
      expect(p1.snapshot!.url).toBe(`/api/pins/${p1.id}/snapshot`);
      expect(p1.snapshot!.width).toBeGreaterThan(0);
      expect(p1.snapshot!.width).toBeLessThanOrEqual(480);

      const snapRes = await fetch(`${srv.url}${p1.snapshot!.url}`);
      expect(snapRes.status).toBe(200);
      expect(snapRes.headers.get("content-type")).toBe("image/png");
      expect((await snapRes.arrayBuffer()).byteLength).toBe(p1.snapshot!.size);

      // Create second pin linked to first pin via relatedPinId.
      const p2Res = await fetch(`${srv.url}/api/pins`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId: ws.id,
          nodeId: "hero-card",
          relatedPinId: p1.id,
          region: { x: 10, y: 10, width: 200, height: 90 },
          text: "Here too",
        }),
      });
      expect(p2Res.status).toBe(201);
      const p2 = ((await p2Res.json()) as { pin: { id: string; relatedPinId?: string; relatedPin?: { id: string; n: number; status: string; text: string }; snapshot?: { url: string } } }).pin;
      expect(p2.relatedPinId).toBe(p1.id);
      expect(p2.relatedPin).toEqual({ id: p1.id, n: p1.n, status: "open", text: "Badge needs more contrast" });
      expect(p2.snapshot?.url).toBe(`/api/pins/${p2.id}/snapshot`);

      // Reject bogus relatedPinId.
      const badRel = await fetch(`${srv.url}/api/pins`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId: ws.id, relatedPinId: "no-such-pin", region: { x: 0, y: 0, width: 10, height: 10 }, text: "bad" }),
      });
      expect(badRel.status).toBe(400);

      // MCP list_pins (includeImages: true), wait_for_pins, and act_on_pin (claim) match outputSchema & inline snapshots.
      const listed = (await client.callTool({ name: "list_pins", arguments: { workspaceId: ws.id, includeImages: true } })) as ToolResult & { structuredContent?: any };
      expect(listed.isError).toBeFalsy();
      expect(schemaErrors(outputSchema("list_pins"), listed.structuredContent)).toEqual([]);
      expect(listed.content.filter((c) => c.type === "image").length).toBeGreaterThanOrEqual(2);

      const waited = (await client.callTool({ name: "wait_for_events", arguments: { channels: ["pins"], workspaceId: ws.id, since: 0, timeoutMs: 0 } })) as ToolResult & { structuredContent?: any };
      expect(waited.isError).toBeFalsy();
      expect(schemaErrors(outputSchema("wait_for_events"), waited.structuredContent)).toEqual([]);

      const claimed = (await client.callTool({ name: "act_on_pin", arguments: { action: "claim", id: p2.id } })) as ToolResult & { structuredContent?: any };
      expect(claimed.isError).toBeFalsy();
      expect(schemaErrors(outputSchema("act_on_pin"), claimed.structuredContent)).toEqual([]);
      expect(claimed.structuredContent.pin.relatedPinId).toBe(p1.id);
      expect(claimed.structuredContent.pin.relatedPin.text).toBe("Badge needs more contrast");
      expect(claimed.content.some((c) => c.type === "image")).toBe(true);

      // PAP-A-038: canonical wordmark component helper creates one reusable component + instances with exact official viewBox.
      const trioSpec = pathToFileURL(join(repoRoot, "scripts/brand/trio-pixel.mjs")).href;
      const trio = (await import(/* @vite-ignore */ trioSpec)) as {
        WORDMARK_COMPONENT_IDS: { dark: string; light: string };
        wordmark: () => { viewBox: number[]; stroke: string; dot: string; sw: number };
        ensureWordmarkComponent: (
          callFn: (name: string, args: Record<string, unknown>) => Promise<any>,
          opts?: Record<string, unknown>,
        ) => Promise<{ id: string; width: number; height: number; viewBox: number[] }>;
        wordmarkInstance: (componentId: string, opts?: Record<string, unknown>) => Record<string, unknown>;
      };
      const mcpCall = async (name: string, args: Record<string, unknown>) => {
        const res = (await client.callTool({ name, arguments: args })) as ToolResult & { structuredContent?: any };
        if (res.isError) throw new Error(`${name}: ${textOf(res)}`);
        return res.structuredContent ?? JSON.parse(textOf(res));
      };
      const comp = await trio.ensureWordmarkComponent(mcpCall, { workspaceId: ws.id, theme: "dark", height: 96, visible: false });
      expect(comp.id).toBe(trio.WORDMARK_COMPONENT_IDS.dark);
      expect(comp.viewBox).toEqual(trio.wordmark().viewBox);

      const placed = await mcpCall("create_nodes", {
        workspaceId: ws.id,
        nodes: [
          trio.wordmarkInstance(comp.id, { id: "wm-inst-1", name: "Board 1 · wordmark", x: 10, y: 260, height: 96 }),
          trio.wordmarkInstance(comp.id, { id: "wm-inst-2", name: "Board 2 · wordmark", x: 420, y: 260, height: 48 }),
        ],
        place: "none",
      });
      expect(placed.ids).toContain("wm-inst-1");
      expect(placed.ids).toContain("wm-inst-2");
      const readBack = await mcpCall("get_nodes", { workspaceId: ws.id, ids: [comp.id, "wm-inst-1", "wm-inst-2"] });
      const byId = new Map<string, any>(readBack.nodes.map((n: any) => [n.id, n]));
      expect(byId.get(comp.id)?.component).toBe(true);
      expect(byId.get("wm-inst-1")?.instanceOf).toBe(comp.id);
      expect(byId.get("wm-inst-2")?.instanceOf).toBe(comp.id);
      expect(byId.get("wm-inst-2")?.scale).toBeCloseTo(0.5, 3);
      expect(byId.get("wm-inst-2")?.width).toBeCloseTo(comp.width / 2, 1);
      expect(byId.get("wm-inst-2")?.height).toBeCloseTo(48, 1);
    } finally {
      await fetch(`${srv.url}/api/workspaces/${ws.id}`, { method: "DELETE" });
    }
  });

  it("MCP ergonomics (PAP-A-028, 030, 043, 045, 046, 048, 050): token guide, parent child order, lintIgnore hints, cover contain, stretched paths, and grid/SVG export", async () => {
    const guideEn = textOf(await call(client, "get_design_guide", { language: "en" }));
    const guidePt = textOf(await call(client, "get_design_guide", { language: "pt-BR" }));
    expect(guideEn).toContain("semantic tokens first");
    expect(guidePt).toContain("tokens semânticos primeiro");

    await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "erA",
          name: "Frame A",
          x: 0,
          y: 0,
          width: 200,
          height: 120,
          fill: "#ffffff",
          children: [
            { type: "rect", id: "er1", x: 10, y: 10, width: 30, height: 30, fill: "#111111" },
            { type: "rect", id: "er2", x: 50, y: 10, width: 30, height: 30, fill: "#222222" },
          ],
        },
        {
          type: "frame",
          id: "erB",
          name: "Frame B",
          x: 240,
          y: 0,
          width: 200,
          height: 120,
          fill: "#ffffff",
          children: [{ type: "text", id: "erLow", x: 10, y: 10, text: "Low contrast", color: "#dddddd", fontSize: 14 }],
        },
        {
          type: "path",
          id: "erPath",
          name: "Stretched",
          x: 0,
          y: 160,
          width: 180,
          height: 60,
          viewBox: [0, 0, 100, 100],
          preserveAspectRatio: "none",
          d: "M0 0H100V100H0Z",
          fill: "#2563eb",
        },
      ],
    });

    // PAP-A-030: move_nodes and group_nodes return updated parent child order matching outputSchema.
    const mv = (await call(client, "move_nodes", { moves: [{ id: "er1", parentId: "erB", index: 0 }] })) as ToolResult & { structuredContent?: any };
    expect(schemaErrors(outputSchema("move_nodes"), mv.structuredContent)).toEqual([]);
    expect(mv.structuredContent.parents).toEqual([
      { parentId: "erA", children: ["er2"] },
      { parentId: "erB", children: ["er1", "erLow"] },
    ]);

    const grp = (await call(client, "group_nodes", { action: "group", ids: ["er1", "erLow"], id: "erGrp" })) as ToolResult & { structuredContent?: any };
    expect(schemaErrors(outputSchema("group_nodes"), grp.structuredContent)).toEqual([]);
    expect(grp.structuredContent.parents).toEqual([
      { parentId: "erB", children: ["erGrp"] },
      { parentId: "erGrp", children: ["er1", "erLow"] },
    ]);

    const ungrp = (await call(client, "group_nodes", { action: "ungroup", ids: ["erGrp"] })) as ToolResult & { structuredContent?: any };
    expect(schemaErrors(outputSchema("group_nodes"), ungrp.structuredContent)).toEqual([]);
    expect(ungrp.structuredContent.parents).toEqual([{ parentId: "erB", children: ["er1", "erLow"] }]);

    // PAP-A-050: lint_design includes lintIgnore hint per fired rule.
    const lint = (await call(client, "lint_design", { rootId: "erB" })) as ToolResult & { structuredContent?: any };
    expect(schemaErrors(outputSchema("lint_design"), lint.structuredContent)).toEqual([]);
    const contrastGroup = lint.structuredContent.groups.find((g: { rule: string }) => g.rule === "contrast");
    expect(contrastGroup?.ignoreHint).toContain('lintIgnore: ["contrast"]');

    // PAP-A-045 + PAP-A-048: path preserveAspectRatio="none" in SVG + structuredContent.svg populated.
    const svgExp = (await call(client, "render_screenshot", { rootId: "erPath", format: "svg" })) as ToolResult & { structuredContent?: any };
    expect(schemaErrors(outputSchema("render_screenshot"), svgExp.structuredContent)).toEqual([]);
    expect(svgExp.structuredContent.svg).toBe(svgExp.content[0]?.text);
    expect(svgExp.structuredContent.svg).toContain('preserveAspectRatio="none"');

    // PAP-A-046: render_screenshot grid contact sheet (PNG and SVG).
    const gridPng = (await call(client, "render_screenshot", { rootIds: ["erA", "erB"], layout: "grid", columns: 2, gap: 16, format: "png" })) as ToolResult & { structuredContent?: any };
    expect(schemaErrors(outputSchema("render_screenshot"), gridPng.structuredContent)).toEqual([]);
    expect(gridPng.structuredContent.items).toHaveLength(2);
    expect(gridPng.structuredContent.width).toBeGreaterThanOrEqual(400);

    const gridSvg = (await call(client, "render_screenshot", { rootIds: ["erA", "erB"], layout: "grid", columns: 2, gap: 16, format: "svg" })) as ToolResult & { structuredContent?: any };
    expect(schemaErrors(outputSchema("render_screenshot"), gridSvg.structuredContent)).toEqual([]);
    expect(gridSvg.structuredContent.svg).toContain("<svg ");
    expect(gridSvg.structuredContent.items).toHaveLength(2);

    // PAP-A-043: manage_workspace set_cover fit:"contain" stores a 2:1 cover without cropping.
    const doc = await srv.doc();
    const cov = await call(client, "manage_workspace", { action: "set_cover", id: doc.id, rootId: "erA", fit: "contain", background: "#f4f4f5" });
    expect(cov.isError).not.toBe(true);
    const covResp = await fetch(`${srv.url}/api/workspaces/${doc.id}/cover`);
    expect(covResp.status).toBe(200);
    const pngBytes = Buffer.from(await covResp.arrayBuffer());
    const w = pngBytes.readUInt32BE(16);
    const h = pngBytes.readUInt32BE(20);
    expect(w).toBe(h * 2);
  });

  it("blend modes e múltiplos preenchimentos (PAP-A-102): CRUD, detach tokens, export HTML/Tailwind/SVG e render_screenshot", async () => {
    const setTok = await call(client, "set_tokens", {
      tokens: { bmInk: "#1e293b", bmGlow: "#38bdf8" },
      type: "color",
    });
    expect(setTok.isError, textOf(setTok)).toBeFalsy();

    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "bmCard",
          name: "Aurora Card",
          x: 0,
          y: 260,
          width: 240,
          height: 160,
          radius: 12,
          fills: [
            { kind: "solid", color: "$bmInk" },
            {
              kind: "gradient",
              gradient: {
                type: "linear",
                angle: 135,
                stops: [
                  { color: "$bmGlow", offset: 0 },
                  { color: "#f43f5e", offset: 1 },
                ],
              },
              opacity: 0.75,
              blendMode: "screen",
            },
            { kind: "solid", color: "#00ff00", visible: false },
          ],
          children: [
            { type: "rect", id: "bmBase", name: "Base", x: 20, y: 20, width: 100, height: 100, fill: "#fbbf24" },
            { type: "ellipse", id: "bmMult", name: "Lens", x: 70, y: 20, width: 100, height: 100, fill: "#38bdf8", blendMode: "multiply" },
          ],
        },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    // HTML export includes multi-fill background-image + background-blend-mode and mix-blend-mode (omitting visible:false layer).
    const html = textOf(await call(client, "export_code", { rootId: "bmCard", format: "html" }));
    expect(html).toContain("background-image:");
    expect(html).toContain("background-blend-mode:screen");
    expect(html).toContain("mix-blend-mode:multiply");
    expect(html).not.toContain("#00ff00");

    // Tailwind export maps mixBlendMode to mix-blend-multiply.
    const tw = textOf(await call(client, "export_code", { rootId: "bmCard", format: "tailwind" }));
    expect(tw).toContain("mix-blend-multiply");

    // SVG export emits isolation:isolate for multi-fill stack and mix-blend-mode on blended node.
    const svg = textOf(await call(client, "export_code", { rootId: "bmCard", format: "svg" }));
    expect(svg).toContain("isolation:isolate");
    expect(svg).toContain("mix-blend-mode:multiply");

    // Detach tokens inside fills resolves both solid color and gradient stop tokens.
    const det = await call(client, "detach", { target: "tokens", ids: ["bmCard"], fields: ["fills"] });
    expect(det.isError, textOf(det)).toBeFalsy();
    const afterDoc = await srv.doc();
    const card = afterDoc.nodes.bmCard as { fills: { kind: string; color?: string; gradient?: { stops: { color: string }[] } }[] };
    expect(card.fills[0]?.color).toBe("#1e293b");
    expect(card.fills[1]?.gradient?.stops[0]?.color).toBe("#38bdf8");

    // render_screenshot via paprika-render draws blend modes and multi-fills natively without warnings.
    const shot = (await client.callTool({ name: "render_screenshot", arguments: { rootId: "bmCard" } })) as ToolResult & {
      structuredContent?: { warnings?: string[] };
    };
    if (!shot.isError) {
      const img = shot.content.find((c) => c.type === "image");
      expect(img?.data).toBeTruthy();
      expect(shot.structuredContent?.warnings ?? []).toEqual([]);
    }
  });

  it("preenchimento de imagem, padrão (tile) e ruído procedural (PAP-A-103): CSS, SVG, assets e render_screenshot", async () => {
    const tinyPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAADklEQVR4nGP4z8DAwMAAABcAAwF+Q5q7AAAAAElFTkSuQmCC";
    const assetRes = await call(client, "set_assets", { assets: { grainTex: tinyPng } });
    expect(assetRes.isError, textOf(assetRes)).toBeFalsy();

    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "matCard",
          name: "Textured Card",
          x: 0,
          y: 460,
          width: 240,
          height: 160,
          radius: 12,
          fills: [
            { kind: "solid", color: "#1e1b4b" },
            { kind: "image", src: "$grainTex", fit: "tile", tileSize: 32, opacity: 0.85, blendMode: "soft-light" },
            { kind: "noise", amount: 0.25, scale: 1.5, monochrome: true, seed: 7, blendMode: "overlay" },
          ],
        },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    const html = textOf(await call(client, "export_code", { rootId: "matCard", format: "html" }));
    expect(html).toContain("background-size:96px 96px, 32px auto, 100% 100%");
    expect(html).toContain("background-repeat:repeat, repeat, no-repeat");
    expect(html).toContain("background-blend-mode:overlay, soft-light, normal");

    const svg = textOf(await call(client, "export_code", { rootId: "matCard", format: "svg" }));
    expect(svg).toContain('patternUnits="userSpaceOnUse"');
    expect(svg).toContain('width="32" height="24"');
    expect(svg).toContain('width="96" height="96"');
    expect(svg).toContain("isolation:isolate");

    const shot = (await client.callTool({ name: "render_screenshot", arguments: { rootId: "matCard" } })) as ToolResult & {
      structuredContent?: { warnings?: string[] };
    };
    if (!shot.isError) {
      const img = shot.content.find((c) => c.type === "image");
      expect(img?.data).toBeTruthy();
      expect(shot.structuredContent?.warnings ?? []).toEqual([]);
    }
  });

  it("supports variable fontAxes, OpenType fontFeatures, italic fontStyle, and auto lineHeight", async () => {
    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "typeCard",
          name: "Advanced Typography",
          x: 0,
          y: 660,
          width: 360,
          height: 180,
          fill: "#ffffff",
          children: [
            {
              type: "text",
              id: "typeHeading",
              name: "Heading",
              x: 20,
              y: 20,
              width: 320,
              height: "hug",
              text: "Optical 0123456789 fi fl",
              fontFamily: "Fraunces, serif",
              fontSize: 28,
              fontWeight: 600,
              fontStyle: "italic",
              lineHeight: "auto",
              fontAxes: { opsz: 32, GRAD: 50 },
              fontFeatures: { liga: true, tnum: 1, ss01: 2, kern: false },
            },
          ],
        },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    // HTML export includes italic, line-height: normal, font-variation-settings, font-feature-settings, and Google Fonts italic face.
    const html = textOf(await call(client, "export_code", { rootId: "typeCard", format: "html", fonts: "link" }));
    expect(html).toContain("font-style:italic");
    expect(html).toContain("line-height:normal");
    expect(html).toContain("font-variation-settings:&quot;GRAD&quot; 50, &quot;opsz&quot; 32");
    expect(html).toContain("font-feature-settings:&quot;kern&quot; 0, &quot;liga&quot; 1, &quot;ss01&quot; 2, &quot;tnum&quot; 1");
    expect(html).toContain("family=Fraunces:ital,wght@1,600");

    // Tailwind export emits italic and leading-normal classes alongside OpenType inline styles.
    const tw = textOf(await call(client, "export_code", { rootId: "typeCard", format: "tailwind" }));
    expect(tw).toContain("italic");
    expect(tw).toContain("leading-normal");
    expect(tw).toContain("fontVariationSettings");
    expect(tw).toContain("fontFeatureSettings");

    // SVG export includes font-style="italic" and OpenType variation/feature CSS styles.
    const svg = textOf(await call(client, "export_code", { rootId: "typeCard", format: "svg" }));
    expect(svg).toContain('font-style="italic"');
    expect(svg).toContain("font-variation-settings:");
    expect(svg).toContain("font-feature-settings:");

    // Clearing via null removes optional advanced typography fields cleanly.
    const cleared = await call(client, "update_nodes", {
      updates: [{ id: "typeHeading", props: { fontStyle: null, fontAxes: null, fontFeatures: null, lineHeight: 1.4 } }],
    });
    expect(cleared.isError, textOf(cleared)).toBeFalsy();
    const afterDoc = await srv.doc();
    const heading = afterDoc.nodes.typeHeading as Record<string, unknown>;
    expect(heading.fontStyle).toBeUndefined();
    expect(heading.fontAxes).toBeUndefined();
    expect(heading.fontFeatures).toBeUndefined();
    expect(heading.lineHeight).toBe(1.4);

    // Invalid OpenType tag is rejected.
    const invalid = await call(client, "update_nodes", {
      updates: [{ id: "typeHeading", props: { fontAxes: { bad: 10 } } }],
    });
    expect(invalid.isError).toBe(true);
  });

  it("supports 3D transforms and perspective (PAP-A-104): get_bounds projection, HTML/Tailwind/SVG exports, and validation", async () => {
    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "spatialStage",
          name: "Spatial Stage",
          x: 0,
          y: 660,
          width: 400,
          height: 300,
          clip: false,
          perspective: 800,
          transformStyle: "preserve-3d",
          fill: "#0f172a",
          children: [
            {
              type: "rect",
              id: "spatialCard",
              name: "Tilted Card",
              x: 100,
              y: 50,
              width: 200,
              height: 200,
              rotateX: 15,
              rotateY: -30,
              rotation: 5,
              translateZ: 40,
              backfaceVisible: false,
              fill: "#3b82f6",
            },
          ],
        },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    // get_bounds returns 3D-projected corners reflecting perspective foreshortening.
    const boundsRes = (await call(client, "get_bounds", { ids: ["spatialCard"] })) as ToolResult & {
      structuredContent?: { boxes?: Record<string, { corners: { x: number; y: number }[] }> };
    };
    const corners = boundsRes.structuredContent?.boxes?.spatialCard?.corners;
    expect(corners).toHaveLength(4);
    const leftH = Math.hypot(corners![3]!.x - corners![0]!.x, corners![3]!.y - corners![0]!.y);
    const rightH = Math.hypot(corners![2]!.x - corners![1]!.x, corners![2]!.y - corners![1]!.y);
    expect(Math.abs(leftH - rightH)).toBeGreaterThan(5);

    // HTML export emits CSS 3D properties natively.
    const html = textOf(await call(client, "export_code", { rootId: "spatialStage", format: "html" }));
    expect(html).toContain("perspective:800px");
    expect(html).toContain("transform-style:preserve-3d");
    expect(html).toContain("translateZ(40px) rotateX(15deg) rotateY(-30deg) rotate(5deg)");
    expect(html).toContain("backface-visibility:hidden");

    // Tailwind export preserves 3D inline styles cleanly.
    const tw = textOf(await call(client, "export_code", { rootId: "spatialStage", format: "tailwind" }));
    expect(tw).toContain("perspective");
    expect(tw).toContain("transformStyle");
    expect(tw).toContain("backfaceVisibility");

    // SVG export approximates with a 2D affine matrix and surfaces a warning.
    const svgRes = await call(client, "export_code", { rootId: "spatialStage", format: "svg" });
    const svgText = textOf(svgRes);
    expect(svgText).toContain("matrix(");
    expect(svgText).toContain("3D transform");

    // Clearing optional 3D fields with null works cleanly.
    const cleared = await call(client, "update_nodes", {
      updates: [
        { id: "spatialStage", props: { perspective: null, transformStyle: null } },
        { id: "spatialCard", props: { rotateX: null, rotateY: null, translateZ: null, backfaceVisible: null } },
      ],
    });
    expect(cleared.isError, textOf(cleared)).toBeFalsy();
    const afterDoc = await srv.doc();
    const st = afterDoc.nodes.spatialStage as Record<string, unknown>;
    const cd = afterDoc.nodes.spatialCard as Record<string, unknown>;
    expect(st.perspective).toBeUndefined();
    expect(st.transformStyle).toBeUndefined();
    expect(cd.rotateX).toBeUndefined();
    expect(cd.rotateY).toBeUndefined();
    expect(cd.translateZ).toBeUndefined();
    expect(cd.backfaceVisible).toBeUndefined();

    // Out-of-range perspective is rejected.
    const invalid = await call(client, "update_nodes", {
      updates: [{ id: "spatialStage", props: { perspective: 0 } }],
    });
    expect(invalid.isError).toBe(true);
  });

  it("suporta tokens container/breakpoint e frames responsivos com @container no export", async () => {
    const t1 = await call(client, "set_tokens", { type: "container", tokens: { "cnt.sm": 320, "cnt.lg": 1200 } });
    expect(t1.isError, textOf(t1)).toBeFalsy();
    const t2 = await call(client, "set_tokens", { type: "breakpoint", tokens: { "bp.mobile": 640 } });
    expect(t2.isError, textOf(t2)).toBeFalsy();

    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "respBoard",
          name: "RespBoard",
          x: 0,
          y: 0,
          width: 1000,
          height: "hug",
          minWidth: "$cnt.sm",
          maxWidth: "$cnt.lg",
          containerName: "board",
          layout: { mode: "row", gap: 20, padding: 20 },
          responsive: [
            {
              name: "mobile",
              maxWidth: "$bp.mobile",
              layout: { mode: "column", gap: 8, padding: 12 },
              children: { respSide: { visible: false } },
            },
          ],
          children: [
            { type: "rect", id: "respHero", width: 200, height: 80, fill: "#c43d27" },
            { type: "rect", id: "respSide", width: 120, height: 80, fill: "#1e2336" },
          ],
        },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    // Desktop width (1000): both children placed side-by-side
    const deskBounds = (await call(client, "get_bounds", { ids: ["respHero", "respSide"] })) as ToolResult & {
      structuredContent?: { boxes?: Record<string, { x: number; y: number }> };
    };
    expect(deskBounds.structuredContent?.boxes?.respSide).toBeDefined();
    expect(deskBounds.structuredContent?.boxes?.respSide?.x).toBeGreaterThan(deskBounds.structuredContent!.boxes!.respHero!.x);

    // Resize below $bp.mobile (500 <= 640): respSide becomes hidden (unplaced)
    await call(client, "update_nodes", { updates: [{ id: "respBoard", props: { width: 500 } }] });
    const mobBounds = (await call(client, "get_bounds", { ids: ["respHero", "respSide"] })) as ToolResult & {
      structuredContent?: { boxes?: Record<string, { x: number; y: number }> };
    };
    expect(mobBounds.structuredContent?.boxes?.respSide).toBeUndefined();

    // HTML & Tailwind exports emit @container CSS
    const html = textOf(await call(client, "export_code", { rootId: "respBoard", format: "html" }));
    expect(html).toContain("@container board (max-width:640px)");
    expect(html).toContain("min-width:320px");
    const tw = textOf(await call(client, "export_code", { rootId: "respBoard", format: "tailwind" }));
    expect(tw).toContain("@container/board");
    expect(tw).toContain("responsiveCss");
  });

  it("suporta small conveniences: sql_query, get_nodes resolve, create_nodes pageId/default e openBatch", async () => {
    await call(client, "set_tokens", { tokens: { "conv.bg": "#112233", "conv.fs": 18 } });
    await call(client, "set_tokens", { mode: "dark", tokens: { "conv.bg": "#05070a" } });
    const p1 = (await call(client, "create_page", { name: "Conv Page 1" })) as ToolResult & { structuredContent?: { page?: string } };
    const p2 = (await call(client, "create_page", { name: "Conv Page 2" })) as ToolResult & { structuredContent?: { page?: string } };
    const page1 = p1.structuredContent!.page!;
    const page2 = p2.structuredContent!.page!;

    // Default page on paged document when parentId & pageId are omitted, plus openBatch tracking.
    const c1 = await call(client, "create_nodes", {
      batch: "conv-batch",
      historyLabel: "Conv batch",
      nodes: [
        {
          type: "frame",
          id: "convFrame",
          mode: "dark",
          x: 10,
          y: 10,
          width: 120,
          height: 60,
          fill: "$conv.bg",
          children: [{ type: "text", id: "convText", text: "Hello", fontSize: "$conv.fs" }],
        },
      ],
    });
    expect(c1.isError, textOf(c1)).toBeFalsy();

    // Explicit pageId places on page 2.
    const c2 = await call(client, "create_nodes", {
      pageId: page2,
      nodes: [{ type: "rect", id: "convRectP2", x: 0, y: 0, width: 40, height: 40 }],
    });
    expect(c2.isError, textOf(c2)).toBeFalsy();

    const doc = await srv.doc();
    expect((doc.nodes.convFrame as { parentId?: string }).parentId).toBe(page1);
    expect((doc.nodes.convRectP2 as { parentId?: string }).parentId).toBe(page2);

    // get_nodes with resolve: true
    const got = (await call(client, "get_nodes", { ids: ["convFrame", "convText"], resolve: true })) as ToolResult & {
      structuredContent?: { nodes: Array<{ id: string; resolved?: Record<string, unknown> }> };
    };
    const [fNode, tNode] = got.structuredContent!.nodes;
    expect(fNode?.resolved).toMatchObject({ mode: "dark", fill: "#05070a" });
    expect(tNode?.resolved).toMatchObject({ mode: "dark", fontSize: 18 });

    // sql_query (read-only)
    const sq = (await call(client, "sql_query", {
      query: "SELECT id, type FROM nodes WHERE id IN ('convFrame', 'convRectP2') ORDER BY id",
    })) as ToolResult & { structuredContent?: { columns: string[]; rows: unknown[][]; rowCount: number; truncated: boolean } };
    expect(sq.isError, textOf(sq)).toBeFalsy();
    expect(sq.structuredContent).toEqual({
      columns: ["id", "type"],
      rows: [
        ["convFrame", "frame"],
        ["convRectP2", "rect"],
      ],
      rowCount: 2,
      truncated: false,
    });
    const sqWrite = await call(client, "sql_query", { query: "DELETE FROM nodes" });
    expect(sqWrite.isError).toBe(true);

    // get_history openBatch
    const hist = (await call(client, "get_history", { limit: 5 })) as ToolResult & {
      structuredContent?: { openBatch?: { key: string; actor: string; label: string } };
    };
    // Latest write (c2) had no batch, so openBatch is absent; a new batched write opens one.
    expect(hist.structuredContent?.openBatch).toBeUndefined();
    await call(client, "update_nodes", {
      batch: "conv-open",
      historyLabel: "Open batch edit",
      updates: [{ id: "convRectP2", props: { width: 50 } }],
    });
    const hist2 = (await call(client, "get_history", { limit: 5 })) as ToolResult & {
      structuredContent?: { openBatch?: { key: string; actor: string; label: string } };
    };
    expect(hist2.structuredContent?.openBatch).toMatchObject({ key: "conv-open", label: "Open batch edit" });
  });

  it("supports calc() and color-mix() tokens and copying tokens between workspaces via set_tokens and HTTP", async () => {
    const srcWs = await call(client, "create_workspace", { name: "Token Source Kit" });
    expect(srcWs.isError, textOf(srcWs)).toBeFalsy();
    const srcId = (JSON.parse(textOf(srcWs)) as { workspace: { id: string } }).workspace.id;

    const dstWs = await call(client, "create_workspace", { name: "Token Dest App" });
    expect(dstWs.isError, textOf(dstWs)).toBeFalsy();
    const dstId = (JSON.parse(textOf(dstWs)) as { workspace: { id: string } }).workspace.id;

    expect((await call(client, "set_tokens", { workspaceId: srcId, type: "length", collection: "spacing", tokens: { "sp.base": 8, "sp.lg": "calc($sp.base * 3)" } })).isError).toBeFalsy();
    expect((await call(client, "set_tokens", { workspaceId: srcId, type: "color", collection: "brand", tokens: { bg: "#ffffff", accent: "#e23b2e", "accent.soft": "color-mix(in srgb, $accent 25%, $bg)" } })).isError).toBeFalsy();
    expect((await call(client, "set_tokens", { workspaceId: srcId, mode: "dark", tokens: { bg: "#141827", accent: "#ff6b57" } })).isError).toBeFalsy();
    expect((await call(client, "set_tokens", { workspaceId: dstId, type: "color", tokens: { bg: "#000000" } })).isError).toBeFalsy();

    // Copy without overwrite preserves existing bg and copies computed tokens + dark mode.
    const copied = await call(client, "set_tokens", { workspaceId: dstId, fromWorkspaceId: srcId });
    expect(copied.isError, textOf(copied)).toBeFalsy();
    const copyData = JSON.parse(textOf(copied)) as { copied: string[]; skipped: string[]; modes: string[] };
    expect(copyData.skipped).toEqual(["bg"]);
    expect(copyData.copied).toEqual(expect.arrayContaining(["sp.base", "sp.lg", "accent", "accent.soft"]));
    expect(copyData.modes).toEqual(["dark"]);

    // Export HTML with cssVariables preserves live calc() and color-mix() vars.
    const nodeRes = await call(client, "create_nodes", {
      workspaceId: dstId,
      nodes: [{ type: "frame", id: "tokBox", name: "Token Box", x: 0, y: 0, width: 120, height: 80, fill: "$accent.soft", radius: "$sp.lg" }],
    });
    expect(nodeRes.isError, textOf(nodeRes)).toBeFalsy();
    const html = textOf(await call(client, "export_code", { workspaceId: dstId, rootId: "tokBox", format: "html", cssVariables: true }));
    expect(html).toContain("--sp\\.lg:calc(var(--sp\\.base) * 3)");
    expect(html).toContain("--accent\\.soft:color-mix(in srgb, var(--accent) 25%, var(--bg))");

    // HTTP GET /api/workspaces/:id/tokens returns portable TokenBundle.
    const res = await fetch(`${srv.url}/api/workspaces/${srcId}/tokens`);
    expect(res.status).toBe(200);
    const bundle = (await res.json()) as { paprikaTokens: number; tokens: Record<string, string | number>; modes?: Record<string, Record<string, string | number>> };
    expect(bundle.paprikaTokens).toBe(1);
    expect(bundle.tokens["sp.lg"]).toBe("calc($sp.base * 3)");
    expect(bundle.modes?.dark?.accent).toBe("#ff6b57");
  });
});

describe("API: MCP Hardening (unified tools, batch, cursors, extensions)", () => {
  const modernMeta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "hardening-e2e", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const rpc2026 = async (
    method: string,
    params: Record<string, unknown> = {},
    extraHeaders: Record<string, string> = {},
    capabilities?: Record<string, unknown>,
  ) => {
    const _meta = capabilities ? { ...modernMeta, "io.modelcontextprotocol/clientCapabilities": capabilities } : modernMeta;
    const headers: Record<string, string> = {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": method,
      ...extraHeaders,
    };
    const res = await fetch(`${srv.url}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta } }),
    });
    return { status: res.status, headers: res.headers, body: (await res.json()) as any };
  };

  it("batch execution: apply_ops $ref, dryRun, best_effort, compact, structured errors + field hints, delete_nodes ignoreMissing", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const dry = (await call(client, "apply_ops", {
      ops: [
        { op: "create", ref: "card", node: { type: "frame", width: 200, height: 100 } },
        { op: "create", ref: "lbl", parentId: "$ref:card", node: { type: "text", text: "Dry" } },
      ],
      dryRun: true,
    })) as WithStruct;
    expect(dry.isError, textOf(dry)).toBeFalsy();
    expect(dry.structuredContent.dryRun).toBe(true);
    expect((dry.structuredContent.refs as Record<string, string>).card).toBeTruthy();
    expect(Object.keys((await srv.doc()).nodes)).toHaveLength(0);

    const applied = (await call(client, "apply_ops", {
      ops: [
        { op: "create", ref: "card", node: { type: "frame", width: 240, height: 120, children: [{ type: "rect", ref: "box", width: 40, height: 40 }] } },
        { op: "create", ref: "title", parentId: "$ref:card", node: { type: "text", text: "Hello" } },
        { op: "update", ids: ["$ref:box", "$ref:title"], props: { opacity: 0.8 } },
        { op: "create", ref: "link", parentId: "$ref:card", node: { type: "connector", from: { nodeId: "$ref:box" }, to: { nodeId: "$ref:title" } } },
        { op: "update_document", name: "Hardened Batch" },
      ],
      compact: true,
    })) as WithStruct;
    expect(applied.isError, textOf(applied)).toBeFalsy();
    const refs = applied.structuredContent.refs as Record<string, string>;
    expect(refs.card).toBeTruthy();
    expect(refs.box).toBeTruthy();
    expect(refs.title).toBeTruthy();
    expect((await srv.doc()).name).toBe("Hardened Batch");

    // best_effort: commits valid ops and returns structured failed[]
    const partial = (await call(client, "apply_ops", {
      mode: "best_effort",
      ops: [
        { op: "update", id: refs.box, props: { fill: "#123456" } },
        { op: "update", id: "missing_node", props: { opacity: 0.5 } },
      ],
    })) as WithStruct;
    expect(partial.isError, textOf(partial)).toBeFalsy();
    expect(partial.structuredContent.succeeded).toBe(1);
    expect((partial.structuredContent.failed as Array<{ opIndex: number; code: string }>)).toEqual([
      expect.objectContaining({ opIndex: 1, code: "not_found" }),
    ]);

    // Structured error + unknown field hint (cornerRadius -> radius)
    const hinted = (await call(client, "apply_ops", {
      ops: [{ op: "create", node: { type: "rect", width: 20, height: 20, cornerRadius: 8 } }],
    })) as WithStruct;
    expect(hinted.isError).toBe(true);
    const errs = hinted.structuredContent?.errors as Array<{ opIndex: number; field?: string; code?: string; suggestion?: string }> | undefined;
    expect(errs?.[0]).toMatchObject({ opIndex: 0, field: "cornerRadius", code: "unknown_field" });
    expect(errs?.[0]?.suggestion).toContain("radius");

    // delete_nodes with ignoreMissing succeeds when some IDs are missing
    const del = (await call(client, "delete_nodes", { ids: [refs.link!, "does_not_exist"], ignoreMissing: true })) as WithStruct;
    expect(del.isError, textOf(del)).toBeFalsy();
    expect((await srv.doc()).nodes[refs.link!]).toBeUndefined();
  });

  it("unified tools (wait_for_events, edit_rig, edit_path batch, paint_pixels transform/edits) + hidden legacy aliases", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    const listed = new Set((await client.listTools()).tools.map((t) => t.name));
    const absorbed = [
      "wait_for_pins", "wait_for_chat", "import_svg", "import_html", "create_component",
      "export_image", "set_assets", "repeat_nodes", "convert_to_path", "transform_pixels",
      "set_workspace_cover", "load_library", "update_library", "unload_library",
      "set_rig", "pose_rig", "interpolate_rig", "bake_rig",
      "round_path_corners", "outline_stroke", "normalize_paths", "resize_image", "follow_library",
    ];
    for (const old of absorbed) expect(listed.has(old), `${old} must stay hidden`).toBe(false);

    // Unified edit_rig + paint_pixels (transform + edits[])
    const sp = (await call(client, "create_sprite", { name: "Hero", gridWidth: 6, gridHeight: 6, frames: 2, palette: ["#111111", "#e06040"] })) as WithStruct;
    expect(sp.isError, textOf(sp)).toBeFalsy();
    const { spriteId, layerIds } = sp.structuredContent as { spriteId: string; layerIds: string[] };
    const ppBatch = (await call(client, "paint_pixels", {
      id: layerIds[0],
      edits: [
        { frame: 0, points: [[2, 2, 1]] },
        { frame: 0, transform: { action: "outline", color: 2, connectivity: 4 } },
      ],
    })) as WithStruct;
    expect(ppBatch.isError, textOf(ppBatch)).toBeFalsy();

    for (const args of [
      { action: "set", id: spriteId, bones: [{ id: "b0", name: "Root", parentId: null, x: 2, y: 2, rotation: 0, length: 2 }], bindings: { [layerIds[0]!]: "b0" } },
      { action: "pose", id: spriteId, frame: 1, bones: { b0: { dx: 1 } } },
      { action: "interpolate", id: spriteId, from: 0, to: 1 },
      { action: "bake", id: spriteId, frames: [1], keepRig: true },
    ]) {
      const r = await call(client, "edit_rig", args);
      expect(r.isError, `${args.action}: ${textOf(r)}`).toBeFalsy();
    }

    // Unified edit_path batch (from_shape + normalize)
    await call(client, "create_nodes", {
      nodes: [
        { type: "rect", id: "ep1", x: 0, y: 0, width: 30, height: 20, fill: "#3355ff" },
        { type: "rect", id: "ep2", x: 40, y: 0, width: 30, height: 20, fill: "#3355ff" },
      ],
    });
    const toPath = await call(client, "edit_path", { action: "from_shape", ids: ["ep1", "ep2"] });
    expect(toPath.isError, textOf(toPath)).toBeFalsy();
    const norm = await call(client, "edit_path", { action: "normalize", ids: ["ep1", "ep2"] });
    expect(norm.isError, textOf(norm)).toBeFalsy();

    // Unified wait_for_events across pins + chat
    const ev = (await call(client, "wait_for_events", { channels: ["pins", "chat"], since: 0, timeoutMs: 0 })) as WithStruct;
    expect(ev.isError, textOf(ev)).toBeFalsy();
    assertOutput("wait_for_events", ev.structuredContent);

    // Hidden legacy aliases smoke checks
    const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    await call(client, "create_nodes", { nodes: [{ type: "frame", id: "legF", width: 50, height: 50 }, { type: "rect", id: "legR", width: 20, height: 20 }] });
    for (const [name, args] of [
      ["wait_for_pins", { since: 0, timeoutMs: 0 }],
      ["wait_for_chat", { since: 0, timeoutMs: 0 }],
      ["import_svg", { svg: '<svg width="10" height="10"><rect width="10" height="10"/></svg>' }],
      ["create_component", { id: "legF" }],
      ["export_image", { rootId: "legF", format: "svg" }],
      ["set_assets", { assets: { legImg: tinyPng } }],
      ["repeat_nodes", { id: "legR", count: 2, mode: "grid", columns: 2, gap: 10 }],
      ["convert_to_path", { ids: ["legR"] }],
      ["transform_pixels", { id: layerIds[0], action: "shift", dx: 1, dy: 0 }],
    ] as const) {
      const r = await call(client, name, args as Record<string, unknown>);
      expect(r.isError, `legacy alias ${name}: ${textOf(r)}`).toBeFalsy();
    }
  });

  it("opaque cursor pagination across find_nodes, get_history, list_workspaces and invalid cursor rejection", async () => {
    type WithStruct = ToolResult & { structuredContent: Record<string, unknown> };
    await call(client, "create_nodes", {
      nodes: Array.from({ length: 5 }, (_, i) => ({ type: "rect", id: `pg_${i}`, width: 20, height: 20 })),
    });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const r = (await call(client, "find_nodes", { type: "rect", limit: 2, ...(cursor ? { cursor } : {}) })) as WithStruct;
      expect(r.isError, textOf(r)).toBeFalsy();
      const ids = (r.structuredContent.nodes as Array<{ id: string }>).map((n) => n.id);
      seen.push(...ids);
      cursor = r.structuredContent.nextCursor as string | undefined;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);

    // Malformed cursor fails with clear error
    const badFind = await call(client, "find_nodes", { type: "rect", cursor: "not-a-valid-cursor" });
    expect(badFind.isError).toBe(true);

    // get_history pagination
    await call(client, "update_nodes", { updates: [{ id: "pg_0", props: { opacity: 0.5 } }] });
    await call(client, "update_nodes", { updates: [{ id: "pg_1", props: { opacity: 0.5 } }] });
    const h1 = (await call(client, "get_history", { limit: 1 })) as WithStruct;
    expect(h1.isError, textOf(h1)).toBeFalsy();
    expect(h1.structuredContent.nextCursor).toBeTruthy();
    const h2 = (await call(client, "get_history", { limit: 1, cursor: h1.structuredContent.nextCursor })) as WithStruct;
    expect(h2.isError, textOf(h2)).toBeFalsy();

    // list_workspaces pagination
    await call(client, "create_workspace", { name: "Cursor WS 2" });
    const w1 = (await call(client, "list_workspaces", { limit: 1 })) as WithStruct;
    expect(w1.isError, textOf(w1)).toBeFalsy();
    expect(w1.structuredContent.nextCursor).toBeTruthy();
    const w2 = (await call(client, "list_workspaces", { limit: 1, cursor: w1.structuredContent.nextCursor })) as WithStruct;
    expect(w2.isError, textOf(w2)).toBeFalsy();
    expect((w2.structuredContent.workspaces as Array<{ id: string }>)[0]?.id).not.toBe(
      (w1.structuredContent.workspaces as Array<{ id: string }>)[0]?.id,
    );
  });

  it("MCP 2026-07-28 extensions over HTTP /mcp: skills, resources, events (poll + SSE stream), and tasks", async () => {
    // 1. Skills + resources + directory/read
    const sl = await rpc2026("skills/list");
    expect(sl.status).toBe(200);
    expect(sl.body.result.skills).toHaveLength(6);
    const firstSkill = sl.body.result.skills[0];
    expect(firstSkill.uri).toMatch(/^skill:\/\/paprika\/.+\/SKILL\.md$/);
    expect(firstSkill.resources[0].digest).toMatch(/^sha256:[0-9a-f]{64}$/);

    const sg = await rpc2026("skills/get", { uri: firstSkill.uri }, { "Mcp-Name": firstSkill.uri });
    expect(sg.status).toBe(200);
    expect(sg.body.result.skill.uri).toBe(firstSkill.uri);

    const rr = await rpc2026("resources/read", { uri: firstSkill.uri }, { "Mcp-Name": firstSkill.uri });
    expect(rr.status).toBe(200);
    expect(rr.body.result.contents[0].text).toContain("---");

    const wsId = (await srv.doc()).id;
    const dsUri = `paprika://workspace/${wsId}/design-system`;
    const dsRes = await rpc2026("resources/read", { uri: dsUri }, { "Mcp-Name": dsUri });
    expect(dsRes.status).toBe(200);
    expect(JSON.parse(dsRes.body.result.contents[0].text)).toHaveProperty("tokens");

    const dirUri = "skill://paprika/design-workflow";
    const dr = await rpc2026("resources/directory/read", { uri: dirUri }, { "Mcp-Name": dirUri });
    expect(dr.status).toBe(200);
    expect((dr.body.result.resources as Array<{ uri: string }>).some((e) => e.uri.endsWith("/SKILL.md"))).toBe(true);

    // 2. Events: events/list + events/poll + events/stream SSE
    const el = await rpc2026("events/list");
    expect(el.status).toBe(200);
    expect((el.body.result.events as Array<{ name: string }>).map((e) => e.name).sort()).toEqual([
      "chat.message", "document.changed", "library.published", "pin.activity", "workspace.op",
    ]);

    const p0 = await rpc2026("events/poll", { name: "pin.activity", cursor: null }, { "Mcp-Name": "pin.activity" });
    expect(p0.status).toBe(200);
    expect(typeof p0.body.result.cursor).toBe("string");

    const ac = new AbortController();
    const streamRes = await fetch(`${srv.url}/mcp`, {
      method: "POST",
      signal: ac.signal,
      headers: {
        Accept: "text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "events/stream",
        "Mcp-Name": "pin.activity",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 77,
        method: "events/stream",
        params: { name: "pin.activity", cursor: p0.body.result.cursor, _meta: modernMeta },
      }),
    });
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get("content-type")).toContain("text/event-stream");
    const reader = streamRes.body!.getReader();
    const dec = new TextDecoder();
    let sseBuf = "";
    const readUntil = async (needle: string) => {
      for (let k = 0; k < 20 && !sseBuf.includes(needle); k++) {
        const chunk = await reader.read();
        if (chunk.done) break;
        sseBuf += dec.decode(chunk.value, { stream: true });
      }
      expect(sseBuf).toContain(needle);
    };
    await readUntil("notifications/events/active");
    await fetch(`${srv.url}/api/pins`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ region: { x: 0, y: 0, width: 20, height: 20 }, text: "SSE pin" }),
    });
    await readUntil("SSE pin");
    ac.abort();
    await reader.cancel().catch(() => {});

    // 3. Tasks: refused with -32021 without tasks capability; -32602 for unknown taskId with capability
    const noCap = await rpc2026("tasks/get", { taskId: "task_missing" }, { "Mcp-Name": "task_missing" });
    expect(noCap.body.error.code).toBe(-32021);
    const withCap = await rpc2026(
      "tasks/get",
      { taskId: "task_missing" },
      { "Mcp-Name": "task_missing" },
      { extensions: { "io.modelcontextprotocol/tasks": {} } },
    );
    expect(withCap.body.error.code).toBe(-32602);
  });

  it("procedural effect layers (mesh, halftone, warp) e filtros de imagem (texture, glass, distortion) no MCP e exports", async () => {
    await call(client, "set_tokens", { type: "color", tokens: { "sh.warm": "#ee4a35", "sh.cool": "#1fa3b5" } });
    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "shaderBoard",
          name: "ShaderBoard",
          x: 0,
          y: 0,
          width: 320,
          height: 200,
          fill: "#141827",
          children: [
            {
              type: "rect",
              id: "shMesh",
              x: 16,
              y: 16,
              width: 120,
              height: 120,
              fills: [
                {
                  kind: "mesh",
                  smoothness: 2,
                  points: [
                    { x: 0.2, y: 0.2, color: "$sh.warm" },
                    { x: 0.8, y: 0.8, color: "$sh.cool" },
                  ],
                },
                { kind: "halftone", shape: "dot", size: 10, density: 0.4, angle: 45, color: "#ffffff", opacity: 0.35, blendMode: "overlay" },
              ],
            },
            {
              type: "rect",
              id: "shWarp",
              x: 152,
              y: 16,
              width: 120,
              height: 120,
              fills: [{ kind: "warp", style: "fluid", colors: ["$sh.warm", "$sh.cool"], amplitude: 0.5, frequency: 2, seed: 5 }],
              filter: { texture: 0.4, glass: 0.5, distortion: 0.2 },
            },
          ],
        },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    const html = textOf(await call(client, "export_code", { rootId: "shaderBoard", format: "html" }));
    expect(html).toContain("data:image/png;base64,");
    expect(html).toContain("paprika-fx-t40-g50-d20");
    expect(html).toContain("feDisplacementMap");

    const svgRes = await call(client, "render_screenshot", { rootId: "shaderBoard", format: "svg" });
    expect(svgRes.isError, textOf(svgRes)).toBeFalsy();
    expect(textOf(svgRes)).toContain("feDiffuseLighting");

    const detached = await call(client, "detach", { target: "tokens", ids: ["shMesh", "shWarp"] });
    expect(detached.isError, textOf(detached)).toBeFalsy();
    const doc = await srv.doc();
    expect((doc.nodes.shWarp as { fills: Array<{ colors: string[] }> }).fills[0]!.colors).toEqual(["#ee4a35", "#1fa3b5"]);
  });

  it("exportação de vídeo de frames animados (MP4, WebM, GIF, animated-webp) via HTTP /api/video e MCP render_screenshot", async () => {
    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "vidFrame",
          name: "VideoHero",
          x: 0,
          y: 0,
          width: 160,
          height: 120,
          fill: "#FBF8F3",
          animation: {
            durationMs: 400,
            loop: true,
            tracks: [
              {
                id: "trk_1",
                nodeId: "vidBox",
                keyframes: [
                  { atMs: 0, x: 12, y: 20, opacity: 0.3, scale: 0.9, easing: "ease-out" },
                  { atMs: 400, x: 88, y: 44, opacity: 1, scale: 1, easing: "spring" },
                ],
              },
            ],
          },
          children: [{ type: "rect", id: "vidBox", name: "Card", x: 12, y: 20, width: 48, height: 36, fill: "#D93D26" }],
        },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    // MCP render_screenshot video (mp4 resource + gif image)
    const mp4 = (await call(client, "render_screenshot", { rootId: "vidFrame", format: "mp4", fps: 10, scale: 1 })) as ToolResult & {
      structuredContent: Record<string, unknown>;
    };
    expect(mp4.isError, textOf(mp4)).toBeFalsy();
    expect(mp4.structuredContent).toMatchObject({ format: "mp4", mimeType: "video/mp4", frames: 4, fps: 10, durationMs: 400, width: 160, height: 120 });
    expect(mp4.content.some((c) => c.type === "resource")).toBe(true);

    const gifRes = (await call(client, "render_screenshot", { rootId: "vidFrame", format: "gif", fps: 10, loop: false })) as ToolResult & {
      structuredContent: Record<string, unknown>;
    };
    expect(gifRes.isError, textOf(gifRes)).toBeFalsy();
    expect(gifRes.structuredContent).toMatchObject({ format: "gif", mimeType: "image/gif", frames: 4, loop: false });
    expect(gifRes.content.some((c) => c.type === "image")).toBe(true);

    // HTTP /api/video for webm and animated-webp
    const doc = await srv.doc();
    const webmHttp = await fetch(`${srv.url}/api/video?workspaceId=${doc.id}&root=vidFrame&format=webm&fps=10&scale=1`);
    expect(webmHttp.status).toBe(200);
    expect(webmHttp.headers.get("content-type")).toContain("video/webm");
    expect(webmHttp.headers.get("x-paprika-video")).toContain("160x120;frames=4;fps=10;durationMs=400");
    const webmBytes = new Uint8Array(await webmHttp.arrayBuffer());
    expect(webmBytes[0]).toBe(0x1a);
    expect(webmBytes[1]).toBe(0x45);

    const webpHttp = await fetch(`${srv.url}/api/video?workspaceId=${doc.id}&root=vidFrame&format=animated-webp&fps=10&scale=1`);
    expect(webpHttp.status).toBe(200);
    expect(webpHttp.headers.get("content-type")).toContain("image/webp");

    // Non-animated node returns 400
    const badHttp = await fetch(`${srv.url}/api/video?workspaceId=${doc.id}&root=vidBox&format=mp4&fps=10`);
    expect(badHttp.status).toBe(400);
  });

  it("embeds (video, lottie, rive): create_nodes, $asset poster, export_code, render_screenshot and unsafe scheme rejection", async () => {
    const posterPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
    const lottieJson = JSON.stringify({
      v: "5.7.4",
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      layers: [{ ty: 1, nm: "bg", sw: 100, sh: 100, sc: "#D93D26", ip: 0, op: 30 }],
    });
    const lottieUri = `data:application/json;base64,${Buffer.from(lottieJson, "utf8").toString("base64")}`;
    const riveUri = `data:application/octet-stream;base64,${Buffer.from([0x52, 0x49, 0x56, 0x45, 7, 0, 1, 2]).toString("base64")}`;

    const setAssets = await call(client, "apply_ops", {
      ops: [{ op: "set_assets", assets: { poster_emb: posterPng, lottie_emb: lottieUri } }],
    });
    expect(setAssets.isError, textOf(setAssets)).toBeFalsy();

    const created = await call(client, "create_nodes", {
      nodes: [
        {
          type: "frame",
          id: "embFrame",
          name: "Embeds Frame",
          x: 0,
          y: 0,
          width: 480,
          height: 200,
          fill: "#FBF8F3",
          children: [
            {
              type: "embed",
              id: "embVideo",
              name: "Demo Video",
              kind: "video",
              src: "https://example.com/demo.mp4",
              poster: "$poster_emb",
              fit: "cover",
              autoplay: true,
              loop: true,
              muted: true,
              controls: true,
              speed: 1.5,
              title: "Demo clip",
              x: 16,
              y: 16,
              width: 140,
              height: 100,
              radius: 8,
            },
            {
              type: "embed",
              id: "embLottie",
              name: "Badge Lottie",
              kind: "lottie",
              src: "$lottie_emb",
              title: "Success badge",
              x: 170,
              y: 16,
              width: 140,
              height: 100,
            },
            {
              type: "embed",
              id: "embRive",
              name: "Hero Rive",
              kind: "rive",
              src: riveUri,
              artboard: "Hero",
              stateMachine: "Main",
              title: "Interactive mascot",
              x: 324,
              y: 16,
              width: 140,
              height: 100,
            },
          ],
        },
      ],
    });
    expect(created.isError, textOf(created)).toBeFalsy();

    // Unsafe URL schemes must be rejected
    for (const badSrc of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "file:///etc/passwd"]) {
      const bad = await call(client, "create_nodes", {
        nodes: [{ type: "embed", id: "embBad", kind: "video", src: badSrc, x: 0, y: 0, width: 100, height: 100 }],
      });
      expect(bad.isError).toBe(true);
    }

    // HTML, React, and Tailwind code exports
    const htmlExp = await call(client, "export_code", { rootId: "embFrame", format: "html" });
    expect(htmlExp.isError, textOf(htmlExp)).toBeFalsy();
    const htmlText = textOf(htmlExp);
    expect(htmlText).toContain("<video");
    expect(htmlText).toContain('src="https://example.com/demo.mp4"');
    expect(htmlText).toContain('data-paprika-embed="lottie"');
    expect(htmlText).toContain('data-paprika-embed="rive"');
    expect(htmlText).toContain('data-artboard="Hero"');

    const reactExp = await call(client, "export_code", { rootId: "embFrame", format: "react" });
    expect(reactExp.isError, textOf(reactExp)).toBeFalsy();
    expect(textOf(reactExp)).toContain("<video");
    expect(textOf(reactExp)).toContain("playsInline");

    // SVG and PNG screenshots via paprika-render
    const svgShot = (await call(client, "render_screenshot", { rootId: "embFrame", format: "svg" })) as ToolResult & {
      structuredContent: Record<string, unknown>;
    };
    expect(svgShot.isError, textOf(svgShot)).toBeFalsy();
    expect(String(svgShot.structuredContent.svg)).toContain("LOTTIE");
    expect(String(svgShot.structuredContent.svg)).toContain("RIVE");

    const pngShot = await call(client, "render_screenshot", { rootId: "embFrame", format: "png", scale: 1 });
    expect(pngShot.isError, textOf(pngShot)).toBeFalsy();
    expect(pngShot.content.some((c) => c.type === "image")).toBe(true);
  });
});

function status(port: number, headers: Record<string, string>): Promise<number> {
  return new Promise((ok, fail) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/health", headers }, (res) => {
      res.resume();
      ok(res.statusCode ?? 0);
    });
    req.on("error", fail);
    req.end();
  });
}
