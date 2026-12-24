#!/usr/bin/env node
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const core = await import(join(root, "packages/core/dist/index.js"));
const {
  applyOps, createDocument, parseDocument, copyId, History, outline, describeNode, lintDocument, renderHTML, describeDesignSystem,
  exportReact, exportTailwind, exportCssModules, exportAngular, exportSvelte, renderTailwindHTML, renderFrameworkHTML, nodeStyle, cssToString, queryNodes, parsePath, pathBounds, serializePath, pathError,
  parseColor, contrastRatio, Op, Document, groupOps, ungroupOps, addPageOps, duplicateOps, combinePathsOps, alignOps, distributeOps, wrapOps, revealOps, importSVG, importHTML, exportSVG,
  diagramOps, shapeOutline, tailwindClassesFor, layout, displayList, measureText, FONT_AVG, normalizePath, pathOrigin,
  pathToSubpaths, subpathsToPath, moveAnchor, moveHandle, pathEditProps, anchorByFlatIndex, roundPathCorners, shapePath, repeatOps, outlineStrokeOps,
  encodeCel, rleEncode, rleDecode, base64Encode, base64Decode, spriteRaster, spriteFrameDoc, rigWorldBones, bakeRigOps, interpolateRigOps, spritePlaySequence, spriteOnionRaster, spriteOnionFrameDoc, spriteAuditAnimation, reframeSpriteOps,
  BLEND_MODES, transformSpritePixels, paletteRampFromTokens, extractTilesetFromLayer,
} = core;

const json = (v) => JSON.stringify(v, null, 2);
const sha = (s) => createHash("sha256").update(s).digest("hex");
const err = (f) => {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    return { ok: false, error: e.message };
  }
};

const base = () => createDocument("Teste", "doc1");
const outlined = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "frame", id: "ring", width: 200, height: 80, fill: "#ffffff", radius: [8, 4, 8, 0],
        layout: { mode: "row", gap: 12, padding: 0 },
        children: [
          { type: "ellipse", id: "dot", width: 24, height: 24, fill: "#ff0000", outline: { color: "#0000ff", width: 2 } },
          { type: "rect", id: "sq", width: 24, height: 24, radius: 6, fill: "#00ff00", outline: { color: "#0000ff", width: 2, style: "dashed", offset: 1 } },
          { type: "rect", id: "uneven", width: 24, height: 24, radius: [8, 0, 8, 0], outline: { color: "#0000ff", width: 3, style: "dotted" } },
          { type: "group", id: "grp", children: [{ type: "rect", id: "inner", x: 0, y: 0, width: 20, height: 20, outline: { color: "#ff00ff", width: 4, offset: 2 } }] },
          { type: "frame", id: "wrap", clip: false, width: 24, height: 24, children: [{ type: "rect", id: "deep", width: 10, height: 10, outline: { color: "#00ffff", width: 5 } }] },
        ],
      },
    },
  ]).doc;

const card = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "frame", id: "card", name: "Card", width: 320, height: 200, fill: "#ffffff",
        layout: { mode: "column", gap: 8, padding: 16 },
        children: [
          { type: "text", id: "title", name: "Título", text: "Olá", fontSize: 24, width: "fill", height: "hug" },
          { type: "rect", id: "bar", width: "fill", height: 4, fill: "#ff278c" },
        ],
      },
    },
  ]).doc;

const computedTokens = () =>
  applyOps(base(), [
    { op: "set_tokens", tokens: { "space.base": 8, "space.md": "calc($space.base * 2)", "space.lg": "calc($space.md + 8)" }, type: "length", collection: "spacing" },
    { op: "set_tokens", tokens: { bg: "#ffffff", accent: "#c43d27", "accent.soft": "color-mix(in srgb, $accent 25%, $bg)", "accent.deep": "color-mix(in oklch, $accent 80%, black)" }, type: "color", collection: "brand" },
    { op: "set_tokens", mode: "dark", tokens: { bg: "#14161f", accent: "#ff6b57" } },
    {
      op: "create",
      node: {
        type: "frame", id: "ct-light", name: "Computed Light", x: 0, y: 0, width: 200, height: 120,
        fill: "$accent.soft", radius: "$space.md",
        layout: { mode: "column", gap: "$space.lg", padding: "$space.md" },
        children: [{ type: "rect", id: "ct-chip", width: 80, height: 32, fill: "$accent.deep", radius: "$space.base" }],
      },
    },
    {
      op: "create",
      node: {
        type: "frame", id: "ct-dark", name: "Computed Dark", mode: "dark", x: 220, y: 0, width: 200, height: 120,
        fill: "$accent.soft", radius: "$space.lg",
      },
    },
  ]).doc;

const themed = () =>
  applyOps(base(), [
    { op: "set_tokens", tokens: { bg: "#ffffff", fg: "#1e2336", "brand.main": "#c43d27", accent: "$brand.main", size: 16, "10": "#000" } },
    { op: "set_tokens", mode: "dark", tokens: { bg: "#14161f", fg: "#f2f2f2", only: "rgba(0,0,0,.5)", size: 18 } },
    { op: "set_tokens", mode: "odd", tokens: { fg: "#777777", raw: "a;b}<\\/style>" } },
    ...["light", "dark"].map((m, i) => ({
      op: "create",
      node: {
        type: "frame", id: `t-${m}`, name: `Tema ${m}`, x: i * 340, width: 320, height: 160, fill: "$bg", ...(m === "dark" ? { mode: "dark" } : {}),
        layout: { mode: "column", gap: 8, padding: 16 },
        stroke: { color: "$accent", width: 1 }, shadow: { x: 0, y: 2, blur: 4, spread: 0, color: "$only" },
        children: [
          { type: "text", id: `t-${m}-title`, text: "Olá", color: "$fg", fontSize: "$size", width: "fill", height: "hug" },
          { type: "path", id: `t-${m}-icon`, d: "M0 0 L10 10", width: 10, height: 10, fill: "$accent", stroke: { color: "$fg", width: 1 } },
          { type: "frame", id: `t-${m}-inner`, mode: "odd", width: 40, height: 20, fill: "$fg" },
        ],
      },
    })),
    { op: "create", node: { type: "frame", id: "t-ghost", mode: "ghost", x: 700, width: 20, height: 20, fill: "$bg" } },
  ]).doc;

const free = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "frame", id: "board", name: "Board", width: 400, height: 300, fill: "#fbf8f4",
        children: [
          { type: "rect", id: "r1", x: 40, y: 50, width: 20, height: 10, fill: "#c43d27" },
          { type: "ellipse", id: "e1", x: 100.5, y: 20.25, width: 30, height: 30, fill: "#1e2336", rotation: 30 },
          { type: "text", id: "t1", x: 10, y: 200, width: "hug", height: "hug", text: "Livre", color: "#1e2336" },
          { type: "path", id: "p1", x: 200, y: 100, d: "M0 0 C 20 -30 60 30 80 0", stroke: { color: "#c43d27", width: 3 } },
        ],
      },
    },
  ]).doc;
const combo = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "frame", id: "cb", name: "Combo", width: 400, height: 300, fill: "#fbf8f4",
        children: [
          { type: "ellipse", id: "disc", x: 0, y: 0, width: 100, height: 100, fill: "#c43d27", stroke: { color: "#1e2336", width: 2 } },
          {
            type: "path", id: "dome", x: 20, y: 0, width: 60, height: 40, d: "M0 40 L0 0 L60 0 L60 40 Z", fill: "#1e2336",
            gradient: { type: "linear", angle: 90, stops: [{ color: "#ffffff", offset: 0 }, { color: "#000000", offset: 1 }] },
          },
          { type: "ellipse", id: "hole", x: 30, y: 30, width: 40, height: 40, fill: "#000000" },
          { type: "rect", id: "clip", x: -10, y: -10, width: 60, height: 120, fill: "#00ff00", opacity: 0.5 },
        ],
      },
    },
  ]).doc;
const coin = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "frame", id: "co", name: "Coincident", width: 800, height: 600, fill: "#fbf8f4",
        children: [
          { type: "ellipse", id: "disc", x: 0, y: 0, width: 100, height: 100, fill: "#c43d27", stroke: { color: "#1e2336", width: 2 } },
          { type: "path", id: "dome", x: 20, y: 0, width: 60, height: 40, d: "M0 40 L0 0 L60 0 L60 40 Z", fill: "#1e2336" },
          { type: "rect", id: "clip", x: 0, y: 0, width: 50, height: 100, fill: "#00ff00", opacity: 0.5 },
          { type: "rect", id: "sa", x: 200, y: 0, width: 50, height: 50, fill: "#c43d27" },
          { type: "rect", id: "sb", x: 250, y: 0, width: 50, height: 50, fill: "#1e2336" },
          { type: "rect", id: "ro", x: 400, y: 0, width: 100, height: 100, fill: "#c43d27" },
          { type: "rect", id: "ri", x: 400, y: 0, width: 50, height: 50, fill: "#1e2336" },
          { type: "rect", id: "ri2", x: 450, y: 50, width: 50, height: 50, fill: "#1e2336" },
          { type: "ellipse", id: "ca", x: 0, y: 200, width: 100, height: 100, fill: "#c43d27" },
          { type: "ellipse", id: "cb", x: 100, y: 200, width: 100, height: 100, fill: "#1e2336" },
          { type: "ellipse", id: "ro2", x: 400, y: 200, width: 100, height: 100, fill: "#c43d27" },
          { type: "ellipse", id: "rh", x: 400, y: 225, width: 50, height: 50, fill: "#000000" },
          { type: "rect", id: "rcut", x: 400, y: 250, width: 100, height: 50, fill: "#000000" },
          { type: "rect", id: "same", x: 400, y: 0, width: 100, height: 100, fill: "#000000" },
        ],
      },
    },
  ]).doc;
const grouped = () => {
  const d = free();
  return applyOps(d, groupOps(d, ["e1", "r1"], { id: "g1", name: "Par" }).ops).doc;
};
const paged = () => {
  const d = grouped();
  const d2 = applyOps(d, addPageOps(d, { id: "pg2", name: "Rascunhos", firstId: "pg1" }).ops).doc;
  return applyOps(d2, [
    { op: "update", id: "pg2", props: { fill: "#101418" } },
    { op: "create", parentId: "pg2", node: { type: "frame", id: "f2", x: 500, y: 600, width: 120, height: 80, fill: "#ffffff",
      children: [{ type: "group", id: "g2", children: [{ type: "rect", id: "r2", x: 10, y: 10, width: 30, height: 20, fill: "#c43d27" }] }] } },
  ]).doc;
};

const comp = () => {
  const d = applyOps(free(), [
    { op: "update", id: "board", props: { width: 1200 } },
    { op: "create", parentId: "board", node: { type: "frame", id: "btn", name: "Botão", component: true, x: 20, y: 240, width: 120, height: 40, radius: 8, fill: "$brand",
      stroke: { color: "#1e2336", width: 1.5 }, shadow: { x: 0, y: 2, blur: 4, color: "#0003" }, layout: { mode: "row", gap: 4, padding: [8, 12, 8, 12], align: "center" },
      children: [
        { type: "text", id: "lbl", text: "Enviar", color: "#ffffff", fontSize: 14, letterSpacing: 0.5, width: "hug", height: "hug" },
        { type: "path", id: "ico", d: "M0 0 L8 8 M8 0 L0 8", width: 8, height: 8, stroke: { color: "#ffffff", width: 1 } },
      ] } },
    { op: "create", parentId: "board", node: { type: "frame", id: "badge", component: true, x: 600, y: 20, width: 60, height: 60, fill: "#ffffff",
      children: [{ type: "group", id: "bg", children: [{ type: "ellipse", id: "dot", x: 5, y: 5, width: 20, height: 20, fill: "#c43d27" }, { type: "rect", id: "bar", x: 30, y: 12, width: 20, height: 6, rotation: 30 }] }] } },
    { op: "create", parentId: "board", node: { type: "frame", id: "i1", name: "Enviar", instanceOf: "btn", x: 200, y: 240 } },
    { op: "create", parentId: "board", node: { type: "frame", id: "i2", instanceOf: "btn", x: 400, y: 240, scale: 1.5, rotation: 10 } },
    { op: "create", parentId: "board", node: { type: "frame", id: "i3", instanceOf: "badge", x: 700, y: 20, scale: 0.75 } },
  ]).doc;
  return applyOps(d, [{ op: "update", id: copyId("i2", "lbl"), props: { text: "Cancelar", color: "#c43d27" } }, { op: "update", id: "i2", props: { fill: "#ffffff" } }]).doc;
};

const diagram = () => {
  const d0 = applyOps(base(), [{ op: "set_tokens", tokens: { ink: "#1e2336", note: "#ffe8a3" } }]).doc;
  const plan = diagramOps(d0, {
    nodes: [
      { id: "start", text: "Início", shape: "ellipse" },
      { id: "ask", text: "Tudo certo?\nRevisar", shape: "diamond", fill: "$note", color: "$ink" },
      { id: "yes", text: "Publicar" },
      { id: "no", text: "Corrigir", radius: 0, stroke: { color: "$ink", width: 3 } },
      { id: "memo", text: "Lembrar <de> revisar", shape: "note", x: 600, y: -20.5, rotation: 5, fontSize: 14 },
    ],
    edges: [
      { from: "start", to: "ask" }, { from: "ask", to: "yes", toSide: "left", label: "sim" }, { from: "ask", to: "no", dashed: true, label: "não <já>" },
      { from: "no", to: "ask", route: "straight", startArrow: "arrow" }, { from: "memo", to: "no", route: "straight", endArrow: "none", stroke: { color: "$ink", width: 1 }, label: "nota" },
    ],
  });
  const d1 = applyOps(d0, plan.ops).doc;
  return applyOps(d1, [
    { op: "create", node: { type: "frame", id: "box", x: 900, y: 0, width: 300, height: 200, fill: "#fbf8f4", children: [
      { type: "shape", id: "in1", x: 20, y: 20, width: 80, height: 40, text: "A" },
      { type: "group", id: "gq", children: [{ type: "shape", id: "in2", x: 180, y: 120, width: 80, height: 50, shape: "ellipse", opacity: 0.5 }] },
      { type: "connector", id: "k1", from: { nodeId: "in1", side: "right" }, to: { nodeId: "in2", side: "top" }, route: "elbow", label: "dentro" },
      { type: "connector", id: "k2", from: { x: 10.5, y: 190 }, to: { nodeId: "in1" }, visible: false },
    ] } },
    { op: "create", parentId: "gq", node: { type: "connector", id: "k3", from: { nodeId: "in2" }, to: { nodeId: "start" }, label: "volta" } },
    { op: "create", node: { type: "frame", id: "flow", component: true, x: 0, y: 500, width: 300, height: 80, children: [
      { type: "shape", id: "c1", x: 0, y: 10, width: 80, height: 50, text: "x" },
      { type: "shape", id: "c2", x: 200, y: 10, width: 80, height: 50, shape: "diamond" },
      { type: "connector", id: "ck", from: { nodeId: "c1" }, to: { nodeId: "c2" }, route: "elbow" },
      { type: "connector", id: "cf", from: { x: 0, y: 0 }, to: { nodeId: "c2", side: "bottom" } },
    ] } },
    { op: "create", node: { type: "frame", id: "flowi", instanceOf: "flow", x: 400, y: 500, scale: 1.5 } },
  ]).doc;
};

const corners = () =>
  applyOps(base(), [
    { op: "set_tokens", tokens: { "radius.md": 12, brand: "#ff0000" } },
    {
      op: "create",
      node: {
        type: "frame", id: "board", name: "Cantos", width: 360, height: 220, fill: "#ffffff", clip: true, radius: [24, 8, 0, 16],
        children: [
          { type: "rect", id: "mix", x: 16, y: 16, width: 120, height: 80, fill: "#c8401f", radius: ["$radius.md", 4, 0, 8] },
          { type: "rect", id: "same", x: 160, y: 16, width: 80, height: 80, fill: "#111111", radius: [8, 8, 8, 8] },
          { type: "image", id: "img", x: 16, y: 120, width: 64, height: 48, src: "data:image/png;base64,aaaa", radius: [0, 12, 12, 0], alt: "a" },
          { type: "image", id: "pix", x: 90, y: 120, width: 48, height: 48, src: "data:image/png;base64,bbbb", rendering: "pixelated", alt: "p" },
          { type: "frame", id: "btn", component: true, x: 160, y: 120, width: 80, height: 32, fill: "#333333", radius: [10, 0, 4, 8] },
        ],
      },
    },
    { op: "create", node: { type: "frame", id: "inst", instanceOf: "btn", x: 260, y: 120, scale: 2 } },
  ]).doc;

const oval = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "frame", id: "badge", name: "Oval", width: 200, height: 120, fill: "#ffcc00", radius: 12, contour: "ellipse",
        stroke: { color: "#222222", width: 4 }, outline: { color: "#0000ff", width: 2, offset: 2 }, shadow: { x: 0, y: 2, blur: 6, spread: 0, color: "rgba(0,0,0,0.3)" },
        layout: { mode: "row", gap: 0, padding: 24, align: "center", justify: "center" },
        children: [{ type: "text", id: "label", text: "Oval", fontSize: 20 }],
      },
    },
    {
      op: "create",
      node: {
        type: "frame", id: "halo", x: 240, width: 80, height: 80, contour: "ellipse", clip: true,
        gradient: { type: "linear", angle: 90, stops: [{ color: "#ff0000", offset: 0 }, { color: "#0000ff", offset: 1 }] },
        children: [{ type: "rect", id: "spill", x: -10, y: -10, width: 50, height: 50, fill: "#00ff00" }],
      },
    },
    { op: "create", node: { type: "frame", id: "plain", x: 360, width: 40, height: 40, contour: "rect", fill: "#111111" } },
  ]).doc;

const STAR = "M50 0L61 35L98 35L68 57L79 91L50 70L21 91L32 57L2 35L39 35Z";
const contourPath = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "frame", id: "star", name: "Star", width: 300, height: 200, fill: "#fbbf24", radius: 12, contour: "path",
        contourPath: { d: STAR, viewBox: [0, 0, 100, 100] }, stroke: { color: "#111111", width: 4 }, outline: { color: "#0000ff", width: 2 },
        children: [{ type: "text", id: "starLabel", text: "Star", x: 110, y: 85, fontSize: 20 }],
      },
    },
    {
      op: "create",
      node: {
        type: "frame", id: "blob", x: 320, width: 160, height: 90, contour: "path", clip: true,
        contourPath: { d: "M0 50 C0 0 100 0 100 50 C100 100 0 100 0 50Z", viewBox: [-10, -5, 120, 110], fillRule: "evenodd" },
        gradient: { type: "linear", angle: 90, stops: [{ color: "#ff0000", offset: 0 }, { color: "#0000ff", offset: 1 }] },
        stroke: { color: "#222222", width: 3, position: "center", style: "dashed" },
        children: [{ type: "rect", id: "blobSpill", x: -10, y: -10, width: 60, height: 60, fill: "#00ff00" }],
      },
    },
    {
      op: "create",
      node: {
        type: "frame", id: "ring", x: 500, width: 80, height: 80, contour: "path", clip: false, fill: "#ffffff",
        contourPath: { d: STAR, viewBox: [0, 0, 100, 100] }, stroke: { color: "#ff00ff", width: 2.5, position: "outside" },
      },
    },
  ]).doc;

const absflow = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "frame", id: "row", x: 10, y: 20, width: "hug", height: "hug", fill: "#ffffff",
        layout: { mode: "row", gap: 8, padding: 0, align: "start" },
        children: [
          { type: "rect", id: "a", width: 40, height: 20, fill: "#111111" },
          { type: "rect", id: "pin", width: 16, height: 16, x: 100, y: 4, fill: "#c43d27", layoutPositioning: "absolute" },
          { type: "rect", id: "b", width: 30, height: 20, fill: "#222222" },
        ],
      },
    },
  ]).doc;

const TINY_FILL_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAADklEQVR4nGP4z8DAwMAAABcAAwF+Q5q7AAAAAElFTkSuQmCC";

const responsiveFrames = () =>
  applyOps(base(), [
    { op: "set_tokens", type: "container", tokens: { "container.sm": 360, "container.lg": 1200 } },
    { op: "set_tokens", type: "breakpoint", tokens: { "bp.sm": 640, "bp.md": 900 } },
    {
      op: "create",
      node: {
        type: "frame",
        id: "respShell",
        name: "Responsive Shell",
        x: 0,
        y: 0,
        width: 480,
        height: "hug",
        minWidth: "$container.sm",
        maxWidth: "$container.lg",
        containerName: "shell",
        fill: "#ffffff",
        layout: { mode: "row", gap: 24, padding: 20, align: "center", justify: "between" },
        responsive: [
          {
            name: "mobile",
            maxWidth: "$bp.sm",
            layout: { mode: "column", gap: 12, padding: 12, align: "stretch", justify: "start" },
            children: {
              respAside: { visible: false },
              respTitle: { fontSize: 18 },
              respMain: { width: "fill" },
            },
          },
        ],
        children: [
          { type: "text", id: "respTitle", text: "Dashboard", fontSize: 28, color: "#111111" },
          { type: "rect", id: "respMain", width: 220, height: 60, fill: "#c43d27" },
          { type: "rect", id: "respAside", width: 120, height: 60, fill: "#1e2336" },
        ],
      },
    },
  ]).doc;

const spatial3d = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "frame",
        id: "stage3d",
        name: "Spatial Stage",
        x: 0,
        y: 0,
        width: 400,
        height: 300,
        clip: false,
        perspective: 800,
        transformStyle: "preserve-3d",
        fill: "#0f172a",
        children: [
          {
            type: "rect",
            id: "back3d",
            name: "Back Layer",
            x: 60,
            y: 40,
            width: 180,
            height: 140,
            translateZ: -40,
            rotateY: 16,
            fill: "#334155",
          },
          {
            type: "frame",
            id: "card3d",
            name: "Hero Card",
            x: 110,
            y: 70,
            width: 200,
            height: 160,
            radius: 12,
            rotateX: 12,
            rotateY: -18,
            rotation: 4,
            translateZ: 32,
            backfaceVisible: false,
            fill: "#ffffff",
            children: [
              { type: "text", id: "lbl3d", x: 16, y: 16, text: "Spatial UI", fontSize: 18, fontWeight: 700, color: "#0f172a" },
            ],
          },
        ],
      },
    },
  ]).doc;

const imageNoiseFills = () =>
  applyOps(base(), [
    { op: "set_assets", assets: { tex: TINY_FILL_PNG } },
    {
      op: "create",
      node: {
        type: "frame",
        id: "mat",
        name: "Material",
        x: 0,
        y: 0,
        width: 240,
        height: 160,
        radius: 12,
        fills: [
          { kind: "solid", color: "#1e1b4b" },
          { kind: "image", src: "$tex", fit: "tile", tileSize: 32, opacity: 0.85, blendMode: "soft-light" },
          { kind: "noise", amount: 0.25, scale: 1.5, monochrome: true, seed: 7, blendMode: "overlay" },
        ],
      },
    },
    {
      op: "create",
      node: {
        type: "rect",
        id: "photo",
        name: "Photo",
        x: 260,
        y: 0,
        width: 120,
        height: 80,
        fills: [
          { kind: "image", src: "$tex", fit: "cover" },
          { kind: "noise", amount: 0.3, scale: 1, monochrome: false, seed: 3, blendMode: "screen" },
        ],
      },
    },
  ]).doc;

const blendFills = () =>
  applyOps(base(), [
    { op: "set_tokens", tokens: { brand: "#4cc7d8", warm: "#f59e0b" }, tokenMeta: { brand: { type: "color" }, warm: { type: "color" } } },
    {
      op: "create",
      node: {
        type: "frame",
        id: "aurora",
        name: "Aurora",
        x: 10,
        y: 10,
        width: 240,
        height: 160,
        radius: 12,
        fills: [
          {
            kind: "gradient",
            gradient: { type: "linear", angle: 135, stops: [{ color: "#1a1f31", offset: 0 }, { color: "#7c2d12", offset: 1 }] },
            opacity: 1,
            blendMode: "normal",
            visible: true,
          },
          {
            kind: "gradient",
            gradient: { type: "radial", cx: 0.3, cy: 0.3, radius: 0.7, stops: [{ color: "$brand", offset: 0 }, { color: "rgba(76, 199, 216, 0)", offset: 1 }] },
            opacity: 0.8,
            blendMode: "screen",
            visible: true,
          },
          {
            kind: "solid",
            color: "#000000",
            opacity: 0.5,
            blendMode: "multiply",
            visible: false,
          },
          {
            kind: "solid",
            color: "$warm",
            opacity: 0.35,
            blendMode: "overlay",
            visible: true,
          },
        ],
      },
    },
    {
      op: "create",
      node: {
        type: "rect",
        id: "mul",
        x: 160,
        y: 60,
        width: 120,
        height: 80,
        fill: "#c43d27",
        blendMode: "multiply",
      },
    },
    {
      op: "create",
      node: {
        type: "ellipse",
        id: "el",
        x: 20,
        y: 190,
        width: 90,
        height: 90,
        fills: [
          { kind: "solid", color: "#1e2336" },
          { kind: "solid", color: "$brand", opacity: 0.5, blendMode: "screen" },
        ],
      },
    },
    {
      op: "create",
      node: {
        type: "path",
        id: "pt",
        x: 140,
        y: 190,
        width: 80,
        height: 80,
        d: "M0 0 H80 V80 H0 Z",
        blendMode: "darken",
        fills: [
          { kind: "solid", color: "#c43d27" },
          { kind: "gradient", gradient: { type: "linear", angle: 90, stops: [{ color: "#ffffff", offset: 0 }, { color: "$warm", offset: 1 }] }, opacity: 0.6, blendMode: "overlay" },
        ],
      },
    },
  ]).doc;

const advancedType = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "text",
        id: "t_var",
        x: 20,
        y: 20,
        width: 320,
        height: "hug",
        text: "Variable 0123456789 fi fl",
        fontFamily: "Inter, sans-serif",
        fontSize: 28,
        fontWeight: 600,
        fontStyle: "italic",
        lineHeight: "auto",
        fontAxes: { opsz: 32, GRAD: 50 },
        fontFeatures: { liga: true, tnum: 1, ss01: 2, kern: false },
      },
    },
    {
      op: "create",
      node: {
        type: "shape",
        id: "sh_type",
        shape: "rect",
        x: 20,
        y: 120,
        width: 220,
        height: 80,
        text: "Italic Shape 42",
        fontFamily: "Fraunces, serif",
        fontSize: 18,
        fontWeight: 500,
        fontStyle: "italic",
        lineHeight: "auto",
        fontAxes: { SOFT: 80 },
        fontFeatures: { onum: true },
      },
    },
  ]).doc;

const grad = () =>
  applyOps(base(), [
    { op: "set_tokens", tokens: { brand: "#4cc7d8" } },
    {
      op: "create",
      node: {
        type: "rect", id: "lin", name: "Linear", x: 10, y: 10, width: 120, height: 48,
        gradient: { type: "linear", angle: 90, stops: [{ color: "#c8401f", offset: 0 }, { color: "$brand", offset: 1 }] },
      },
    },
    {
      op: "create",
      node: {
        type: "ellipse", id: "rad", x: 150, y: 10, width: 80, height: 48,
        gradient: { type: "radial", cx: 0.3, cy: 0.4, radius: 0.8, stops: [{ color: "#ffffff", offset: 0 }, { color: "#112233", offset: 1 }] },
      },
    },
    {
      op: "create",
      node: {
        type: "rect", id: "con", x: 250, y: 10, width: 64, height: 48,
        gradient: { type: "conic", angle: 20, stops: [{ color: "red", offset: 0 }, { color: "blue", offset: 0.5 }, { color: "#ffffff", offset: 1 }] },
      },
    },
    {
      op: "create",
      node: {
        type: "path", id: "pth", x: 10, y: 80, width: 40, height: 40, d: "M0 0 L40 0 L40 40 Z",
        gradient: { type: "linear", stops: [{ color: "#aabbcc", offset: 0.25 }, { color: "#ddeeff", offset: 0.75 }] },
      },
    },
    {
      op: "create",
      node: {
        type: "shape", id: "shp", x: 70, y: 80, width: 90, height: 48, shape: "diamond", text: "A",
        gradient: { type: "radial", stops: [{ color: "#eeeeee", offset: 0 }, { color: "#333333", offset: 1 }] },
      },
    },
  ]).doc;

const chips = (prefix, n, w, h, extra = {}) =>
  Array.from({ length: n }, (_, i) => ({ type: "rect", id: `${prefix}${i}`, width: w, height: typeof h === "function" ? h(i) : h, fill: "#c43d27", ...extra }));
const wrapped = () =>
  applyOps(base(), [
    { op: "create", node: { type: "frame", id: "wrow", x: 0, y: 0, width: 300, height: "hug", layout: { mode: "row", gap: 12, padding: 10, wrap: true }, children: chips("wr", 7, 88, 40) } },
    { op: "create", node: { type: "frame", id: "wspread", x: 400, y: 0, width: 400, height: 200, layout: { mode: "row", gap: 8, wrap: true, align: "center", justify: "between" }, children: chips("ws", 9, 90, (i) => 20 + (i % 3) * 10) } },
    { op: "create", node: { type: "frame", id: "wcol", x: 0, y: 400, width: "hug", height: 120, layout: { mode: "column", gap: 8, wrap: true, padding: [4, 6, 4, 6] }, children: [...chips("wc", 6, 50, 40), { type: "rect", id: "wcw", width: 70, height: 30, fill: "#112233" }] } },
    {
      op: "create",
      node: {
        type: "frame", id: "wpage", x: 0, y: 700, width: 360, height: "hug", layout: { mode: "column", gap: 16, padding: 8 },
        children: [
          { type: "frame", id: "wgrid", width: "fill", height: "hug", layout: { mode: "row", gap: 12, wrap: true }, children: chips("wg", 5, 100, 30) },
          { type: "rect", id: "wtail", width: "fill", height: 10, fill: "#445566" },
        ],
      },
    },
    {
      op: "create",
      node: {
        type: "frame", id: "wside", x: 500, y: 700, width: 500, height: "hug", layout: { mode: "row", gap: 10, align: "start" },
        children: [
          { type: "frame", id: "wsg", width: "fill", height: "hug", layout: { mode: "row", gap: 6, wrap: true }, children: chips("wq", 6, 90, 20) },
          { type: "rect", id: "wsr", width: 100, height: 50, fill: "#778899" },
        ],
      },
    },
    {
      op: "create",
      node: {
        type: "frame", id: "wfill", x: 0, y: 1000, width: 320, height: "hug", layout: { mode: "row", gap: 8, wrap: true, align: "stretch" },
        children: [
          { type: "rect", id: "wf0", width: 200, height: 30, fill: "#111111" },
          { type: "rect", id: "wf1", width: "fill", height: "hug", fill: "#222222" },
          { type: "text", id: "wf2", text: "wrapped label", width: "hug", height: "hug", fontSize: 14 },
          { type: "rect", id: "wf3", width: 150, height: "fill", fill: "#333333" },
          { type: "rect", id: "wf4", width: 140, height: 44, fill: "#444444" },
        ],
      },
    },
    { op: "create", node: { type: "frame", id: "wend", x: 400, y: 1000, width: 200, height: 150, layout: { mode: "row", gap: 4, wrap: true, justify: "end", align: "end" }, children: chips("we", 5, 70, 24) } },
    {
      op: "create",
      node: {
        type: "frame", id: "grow", x: 0, y: 1300, width: 400, height: 60, layout: { mode: "row", gap: 10, padding: 20 },
        children: [
          { type: "rect", id: "ga", width: 50, height: 20, fill: "#112233" },
          { type: "rect", id: "gs", width: 0, height: 0, layoutGrow: 1 },
          { type: "text", id: "gt", text: "Title", width: "hug", height: "hug", fontSize: 16, layoutGrow: 2 },
          { type: "rect", id: "gz", width: 50, height: 20, fill: "#445566", layoutGrow: 0.5 },
          { type: "rect", id: "gf", width: "fill", height: 20, layoutGrow: 3 },
        ],
      },
    },
    {
      op: "create",
      node: {
        type: "frame", id: "gcol", x: 500, y: 1300, width: 200, height: 300, layout: { mode: "column" },
        children: [{ type: "rect", id: "gca", width: 50, height: 100, layoutGrow: 1 }, { type: "rect", id: "gcb", width: 50, height: 40 }],
      },
    },
    {
      op: "create",
      node: {
        type: "frame", id: "hugfill", x: 800, y: 1300, width: 420, height: "hug", layout: { mode: "column", padding: 24 },
        children: [{ type: "text", id: "hft", text: "The quick brown fox jumps over the lazy dog again and again", width: "fill", height: "hug", fontSize: 16 }],
      },
    },
  ]).doc;

const gridded = () => {
  const r = (id, w, h, extra = {}) => ({ type: "rect", id, width: w, height: h, fill: "#c43d27", ...extra });
  const g = (id, x, y, layout, children, w = 600, h = "hug", extra = {}) => ({ type: "frame", id, x, y, width: w, height: h, fill: "#eeeeee", layout: { mode: "grid", ...layout }, children, ...extra });
  const nodes = [
    g("gb", 0, 0, { columns: ["1fr", "1fr", "1fr"], gap: 12, padding: 16 }, [
      r("gb1", "fill", 200, { gridColumn: { span: 2 }, gridRow: { span: 2 } }), r("gb2", "fill", 90), r("gb3", "fill", 98), r("gb4", "fill", 120), r("gb5", "fill", "fill", { gridColumn: { span: 2 } })]),
    g("gf", 700, 0, { columns: [240, "1fr", "2fr"], gap: 10 }, [r("gf1", "fill", 50), r("gf2", "fill", 60), r("gf3", "fill", 40), r("gf4", 100, 30), r("gf5", "fill", "fill")]),
    g("gh", 0, 500, { columns: ["hug", "hug", "1fr"], columnGap: 8, rowGap: "$grid.gap" }, [r("gh1", 80, 30), r("gh2", 120, 30), r("gh3", "fill", 30), r("gh4", 200, 40, { gridColumn: { span: 2 } }), r("gh5", 50, 50)]),
    g("gw", 700, 500, { columns: ["hug", "1fr", "1fr"], gap: 4, padding: [4, 8, 4, 8] }, [r("gw1", 60, 20), r("gw2", 70, 20), r("gw3", 30, 50), r("gw4", 100, 10, { gridColumn: { span: 3 } })], "hug"),
    g("gp", 0, 800, { columns: ["1fr", "1fr", "1fr", "1fr"], gap: 6 }, [
      r("gp1", "fill", 40, { gridColumn: { start: 3 } }), r("gp2", "fill", 40), r("gp3", "fill", 40, { gridRow: { start: 2 } }), r("gp4", "fill", 40, { gridColumn: { start: 2, span: 2 }, gridRow: { start: 3 } }),
      r("gp5", "fill", 40, { gridColumn: { span: 3 } }), r("gp6", "fill", 40), r("gp7", "fill", 40, { gridColumn: { start: 1 } }), r("gp8", 10, 10, { layoutPositioning: "absolute", x: 4, y: 4 })]),
    g("ga", 700, 800, { columns: ["$grid.col", 100], rows: [80, 80], gap: 10, align: "center", justify: "center" }, [r("ga1", 40, 30), r("ga2", "fill", 20), r("ga3", 60, "fill"), r("ga4", 120, 100)], 400, 300),
    g("ge", 0, 1200, { columns: [80, 80, 80], gap: 10, align: "end", justify: "between" }, [r("ge1", 40, 30), r("ge2", 50, 60), r("ge3", "fill", "fill"), r("ge4", 20, 20)], 500),
    g("gr", 700, 1200, { columns: ["1fr"], rows: ["1fr", "2fr", 50], gap: 10 }, [r("gr1", "fill", "fill"), r("gr2", "fill", "fill"), r("gr3", "fill", "fill")], 200, 400),
    g("gs", 0, 1700, { columns: ["hug", "hug", "hug"], gap: 10 }, [r("gs1", 50, 20), r("gs2", 200, 20, { gridColumn: { start: 1, span: 2 } }), r("gs3", 30, 20, { gridColumn: { start: 3 } }), r("gs4", 300, 20, { gridColumn: { span: 3 } })], "hug"),
    g("gi", 700, 1700, { columns: ["1fr", "1fr"], gap: 10 }, [r("gi1", "fill", 20, { gridColumn: { start: 2, span: 2 } }), r("gi2", 40, 20), r("gi3", "fill", 30), r("gi4", "fill", 20, { gridRow: { start: 1 } })], 400),
    g("gt", 0, 2000, { columns: ["1fr", "2fr"], gap: 16, padding: 12, justify: "end" }, [
      { type: "text", id: "gt1", text: "A long caption that wraps inside the narrow column", width: "fill", height: "hug", fontSize: 14 },
      { type: "frame", id: "gt2", width: "fill", height: "fill", layout: { mode: "row", gap: 8, align: "center" }, children: [r("gt2a", 40, 40), r("gt2b", "fill", 20)] },
      { type: "text", id: "gt3", text: "Hug", width: "hug", height: "hug", fontSize: 12 },
      { type: "frame", id: "gt4", width: "hug", height: "hug", layout: { mode: "grid", columns: ["hug", "hug"], gap: 4 }, children: [r("gt4a", 30, 30), r("gt4b", 40, 20), r("gt4c", 50, 10)] }], 360),
    { type: "frame", id: "gc", x: 700, y: 2000, width: 500, height: "hug", layout: { mode: "row", gap: 10 }, children: [
      r("gc0", 100, 60), { type: "frame", id: "gc1", width: "fill", height: "hug", layout: { mode: "grid", columns: ["1fr", 50], gap: 8 }, children: [{ type: "text", id: "gc1a", text: "Wrapping words in a grid inside a row", width: "fill", height: "hug", fontSize: 14 }, r("gc1b", "fill", 50)] }] },
  ];
  return applyOps(base(), [
    { op: "set_tokens", tokens: { "grid.gap": 20, "grid.col": 120 }, type: "length" },
    ...nodes.map((node) => ({ op: "create", node })),
  ]).doc;
};

const spriteCel = (x, y, w, h, px, bpp = 1) => ({ x, y, w, h, data: encodeCel(Uint8Array.from(px), bpp) });
const sprites = () =>
  applyOps(base(), [
    { op: "set_tokens", tokens: { brand: "#0000ff", skin: "rgba(250, 200, 150, 0.5)" } },
    { op: "set_tokens", mode: "night", tokens: { brand: "#112233" } },
    {
      op: "create",
      node: {
        type: "sprite", id: "hero", name: "Hero", x: 10, y: 20, width: 64, height: 32, gridWidth: 4, gridHeight: 2, fill: "#eeeeee", radius: 4,
        palette: [{ color: "#00000000" }, { color: "#ff0000", name: "red" }, { color: "#00ff0080" }, { color: "$brand" }, { color: "$skin" }, { color: "$missing" }],
        frames: [{ duration: 100 }, { duration: 50 }, { duration: 80 }],
        tags: [{ name: "walk", from: 0, to: 1, direction: "pingpong_reverse", repeat: 2 }, { name: "idle", from: 2, to: 2 }],
        children: [
          { type: "sprite_layer", id: "hero-base", name: "base", cels: { "0": spriteCel(0, 0, 4, 2, [0, 1, 1, 1, 2, 0, 0, 3]), "1": { link: 0 }, "2": spriteCel(1, 1, 3, 1, [4, 5, 9]) } },
          { type: "sprite_layer", id: "hero-ink", opacity: 0.5, cels: { "0": spriteCel(0, 0, 2, 1, [3, 1]), "2": spriteCel(3, 0, 2, 2, [1, 1, 3, 3]) } },
          { type: "sprite_layer", id: "hero-ref", reference: true, cels: { "0": spriteCel(0, 0, 4, 2, [1, 1, 1, 1, 1, 1, 1, 1]) } },
          { type: "sprite_layer", id: "hero-off", visible: false, cels: { "1": spriteCel(0, 0, 1, 1, [3]) } },
        ],
      },
    },
    {
      op: "create",
      node: {
        type: "frame", id: "night", x: 200, width: 100, height: 60, mode: "night",
        children: [{ type: "sprite", id: "moon", colorMode: "rgba", gridWidth: 2, gridHeight: 2, width: 20, height: 20, transparentIndex: null,
          children: [
            { type: "sprite_layer", id: "moon-a", cels: { "0": spriteCel(0, 0, 2, 1, [10, 20, 30, 255, 200, 100, 50, 128], 4) } },
            { type: "sprite_layer", id: "moon-b", opacity: 0.3, cels: { "0": spriteCel(1, 0, 1, 2, [0, 0, 255, 200, 9, 9, 9, 0], 4) } },
          ] }],
      },
    },
  ]).doc;

const riggedSprites = () =>
  applyOps(base(), [
    {
      op: "create",
      node: {
        type: "sprite", id: "puppet", name: "Puppet", x: 0, y: 0, width: 96, height: 96, gridWidth: 12, gridHeight: 12,
        palette: [{ color: "#00000000" }, { color: "#e53935" }, { color: "#1e88e5" }, { color: "#43a047" }],
        frames: [{ duration: 100 }, { duration: 100 }, { duration: 100 }],
        rig: {
          bones: [
            { id: "hip", name: "Hip", parentId: null, x: 6, y: 6, rotation: 0, length: 3 },
            { id: "arm", name: "Arm", parentId: "hip", x: 2, y: -1, rotation: 0, length: 3 },
          ],
          poses: {
            "1": { hip: { dx: 1, dy: 0, rotation: 90 } },
            "2": { hip: { dx: 0, dy: -1, rotation: 15 }, arm: { rotation: -37.5 } },
          },
        },
        children: [
          { type: "sprite_layer", id: "puppet-body", name: "Body", boneId: "hip", cels: { "0": spriteCel(4, 4, 4, 4, [1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1]), "1": { link: 0 }, "2": { link: 0 } } },
          { type: "sprite_layer", id: "puppet-arm", name: "Arm", boneId: "arm", cels: { "0": spriteCel(8, 5, 3, 2, [2, 2, 3, 2, 3, 3]), "1": { link: 0 }, "2": { link: 0 } } },
        ],
      },
    },
  ]).doc;

const rich = () =>
  applyOps(base(), [
    { op: "set_tokens", tokens: { brand: "#c43d27", "text.lg": 28 } },
    {
      op: "create",
      node: {
        type: "frame", id: "box", width: 320, height: 80, fill: "#ffffff",
        children: [
          {
            type: "text", id: "hello", text: "Hello bold link", width: 280, height: 40,
            runs: [
              { start: 6, end: 10, fontWeight: 700, color: "$brand" },
              { start: 11, end: 15, italic: true, href: "https://paprika.dev", fontSize: "$text.lg" },
            ],
          },
        ],
      },
    },
  ]).doc;

/** PAP-A-203: an instance whose slot content vanished outside any op (as the move to a library left it). */
function danglingSlot() {
  const doc = structuredClone(
    applyOps(createDocument("Slots", "ds"), [
      { op: "create", node: { type: "frame", id: "btn", component: true, width: 120, height: 40, children: [{ type: "frame", id: "icon", slot: "icon", width: 16, height: 16 }] } },
      { op: "create", node: { type: "frame", id: "box", x: 300, width: 40, height: 40, children: [{ type: "rect", id: "dot", width: 4, height: 4 }] } },
      { op: "create", node: { type: "frame", id: "i1", instanceOf: "btn", x: 0, y: 100, slots: { icon: ["box"] } } },
      { op: "create", node: { type: "frame", id: "i2", instanceOf: "btn", x: 0, y: 200 } },
    ]).doc,
  );
  delete doc.nodes.box;
  delete doc.nodes.dot;
  doc.rootIds = doc.rootIds.filter((id) => id !== "box");
  return doc;
}

function vectorNetwork() {
  return parseDocument(
    applyOps(createDocument("Vector Network", "vn"), [
      {
        op: "create",
        node: {
          type: "frame",
          id: "board",
          name: "Network Board",
          width: 320,
          height: 240,
          fill: "#ffffff",
          children: [
            {
              type: "path",
              id: "net1",
              name: "Branching Star",
              x: 20,
              y: 20,
              fill: "#dbeafe",
              stroke: { color: "#1d4ed8", width: 2 },
              network: {
                vertices: [
                  { x: 10, y: 10 },
                  { x: 110, y: 10 },
                  { x: 110, y: 110 },
                  { x: 10, y: 110 },
                  { x: 60, y: 60 },
                  { x: 160, y: 60 },
                ],
                segments: [
                  { start: 0, end: 1 },
                  { start: 1, end: 2 },
                  { start: 2, end: 3 },
                  { start: 3, end: 0 },
                  { start: 4, end: 1, tangentStart: { x: 20, y: -10 }, tangentEnd: { x: -10, y: 20 } },
                  { start: 4, end: 5 },
                ],
                regions: [{ loops: [[0, 1, 2, 3]] }],
              },
            },
          ],
        },
      },
    ]).doc,
  );
}

function handDrawn() {
  return parseDocument(
    applyOps(createDocument("Hand-Drawn", "hd"), [
      {
        op: "create",
        node: {
          type: "frame",
          id: "board",
          name: "Sketch Board",
          width: 480,
          height: 320,
          fill: "#fffdf9",
          children: [
            { type: "shape", id: "s1", shape: "rect", text: "Start", x: 24, y: 24, width: 140, height: 64, fill: "#fef3c7", stroke: { color: "#1e2336", width: 2 }, radius: 8, handDrawn: true, roughness: 1.2 },
            { type: "shape", id: "s2", shape: "ellipse", text: "Check", x: 260, y: 24, width: 140, height: 64, fill: "#dbeafe", stroke: { color: "#1e2336", width: 2 }, handDrawn: true, roughness: 1 },
            { type: "shape", id: "s3", shape: "note", text: "Idea", x: 24, y: 140, width: 120, height: 120, fill: "#ffe8a3", handDrawn: true, roughness: 1.6 },
            { type: "path", id: "p1", x: 220, y: 160, width: 160, height: 90, d: "M10 45 L80 10 L150 45 L80 80 Z", fill: "#fce7f3", stroke: { color: "#9d174d", width: 2 }, handDrawn: true, roughness: 1.4 },
            { type: "connector", id: "c1", from: { nodeId: "s1", side: "right" }, to: { nodeId: "s2", side: "left" }, route: "elbow", label: "next", stroke: { color: "#1e2336", width: 2 }, handDrawn: true, roughness: 1.2 },
          ],
        },
      },
    ]).doc,
  );
}

function embedsDoc() {
  const poster = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const lottie = "data:application/json;base64," + Buffer.from(JSON.stringify({ v: "5.7.4", fr: 30, ip: 0, op: 60, w: 100, h: 100, layers: [] })).toString("base64");
  const rive = "data:application/octet-stream;base64," + Buffer.from([0x52, 0x49, 0x56, 0x45, 7, 0]).toString("base64");
  return applyOps(createDocument("Embeds", "emb"), [
      { op: "set_assets", assets: { p1: poster, l1: lottie } },
      {
        op: "create",
        node: {
          type: "frame",
          id: "board",
          name: "Embeds Board",
          x: 0,
          y: 0,
          width: 420,
          height: 280,
          fill: "#fbf8f3",
          children: [
            {
              type: "embed",
              id: "eVid",
              name: "Demo Video",
              kind: "video",
              src: "https://cdn.example.com/demo.mp4",
              poster: "$p1",
              x: 16,
              y: 16,
              width: 180,
              height: 110,
              radius: 10,
              autoplay: true,
              loop: true,
              muted: true,
              controls: true,
              speed: 1.5,
              title: "Product demo",
            },
            {
              type: "embed",
              id: "eLot",
              name: "Confetti",
              kind: "lottie",
              src: "$l1",
              x: 212,
              y: 16,
              width: 120,
              height: 110,
              radius: 8,
              fill: "#ffffff",
              title: "Celebration",
            },
            {
              type: "embed",
              id: "eRiv",
              name: "Mascot",
              kind: "rive",
              src: rive,
              x: 16,
              y: 142,
              width: 180,
              height: 110,
              radius: 8,
              fill: "#ffffff",
              artboard: "Hero",
              stateMachine: "Hover",
              title: "Mascot",
            },
          ],
        },
      },
    ]).doc;
}

function proceduralShaders() {
  return parseDocument(
    applyOps(createDocument("Procedural Shaders", "ps"), [
      { op: "set_tokens", type: "color", tokens: { warm: "#ee4a35", gold: "#ffc233", teal: "#1fa3b5" } },
      {
        op: "create",
        node: {
          type: "frame",
          id: "board",
          name: "Shader Board",
          width: 480,
          height: 320,
          fill: "#141827",
          children: [
            {
              type: "rect",
              id: "meshCard",
              x: 20,
              y: 20,
              width: 140,
              height: 120,
              radius: 12,
              fills: [
                {
                  kind: "mesh",
                  smoothness: 2,
                  points: [
                    { x: 0.15, y: 0.2, color: "$warm" },
                    { x: 0.85, y: 0.25, color: "$gold" },
                    { x: 0.5, y: 0.85, color: "$teal" },
                  ],
                },
                {
                  kind: "halftone",
                  shape: "dot",
                  size: 10,
                  density: 0.4,
                  angle: 45,
                  color: "#ffffff",
                  opacity: 0.35,
                  blendMode: "overlay",
                },
              ],
            },
            {
              type: "rect",
              id: "warpCard",
              x: 180,
              y: 20,
              width: 140,
              height: 120,
              radius: 12,
              fills: [
                {
                  kind: "warp",
                  style: "fluid",
                  colors: ["$warm", "$gold", "$teal"],
                  amplitude: 0.5,
                  frequency: 2.2,
                  seed: 7,
                },
              ],
              filter: { texture: 0.45, distortion: 0.2 },
            },
            {
              type: "rect",
              id: "glassCard",
              x: 340,
              y: 20,
              width: 120,
              height: 120,
              radius: 12,
              fill: "rgba(255,255,255,0.22)",
              filter: { blur: 1, glass: 0.6 },
              backdropFilter: { blur: 8, glass: 0.4 },
            },
          ],
        },
      },
    ]).doc,
  );
}

const docs = {
  empty: base(),
  rich: rich(),
  absflow: absflow(),
  comp: comp(),
  compNested: applyOps(comp(), [
    { op: "create", parentId: "board", node: { type: "frame", id: "wrap", component: true, x: 0, y: 400, width: 200, height: 60, children: [{ type: "frame", id: "wb", instanceOf: "btn" }] } },
    { op: "create", parentId: "board", node: { type: "frame", id: "w1", instanceOf: "wrap", x: 300, y: 400 } },
  ]).doc,
  card: card(),
  outlined: outlined(),
  free: free(),
  combo: combo(),
  coin: coin(),
  grouped: grouped(),
  paged: paged(),
  themed: parseDocument(themed()),
  computedTokens: parseDocument(computedTokens()),
  demo: parseDocument(JSON.parse(readFileSync(join(root, "packages/e2e/fixtures/demo.paprika.json"), "utf8"))),
  bezier: parseDocument(JSON.parse(readFileSync(join(root, "packages/e2e/fixtures/bezier.paprika.json"), "utf8"))),
  styles: parseDocument(JSON.parse(readFileSync(join(root, "packages/e2e/fixtures/styles.paprika.json"), "utf8"))),
  diagram: diagram(),
  corners: corners(),
  grad: grad(),
  blendFills: blendFills(),
  imageNoiseFills: imageNoiseFills(),
  advancedType: advancedType(),
  spatial3d: spatial3d(),
  responsiveFrames: parseDocument(responsiveFrames()),
  wrapped: wrapped(),
  oval: oval(),
  contourPath: contourPath(),
  gridded: parseDocument(gridded()),
  sprites: parseDocument(sprites()),
  rigged: parseDocument(riggedSprites()),
  danglingSlot: danglingSlot(),
  vectorNetwork: vectorNetwork(),
  handDrawn: handDrawn(),
  proceduralShaders: proceduralShaders(),
  embeds: embedsDoc(),
};

const chain = (n, p) => {
  let node = { type: "frame", id: `${p}${n}` };
  for (let i = n - 1; i >= 1; i--) node = { type: "frame", id: `${p}${i}`, children: [node] };
  return node;
};
const R = (extra) => ({ op: "create", node: { type: "rect", id: "r", ...extra } });
const PA = (o) => ({ op: "paint", ...o });
const SF = (o) => ({ op: "sprite_frames", id: "hero", ...o });
const SL = (cels, extra = {}) => ({ op: "create", parentId: "hero", node: { type: "sprite_layer", id: "x", cels, ...extra } });
const DS = (designSystem) => ({ op: "set_design_system", designSystem });
const dsFull = {
  groups: [{ name: "Botões", components: ["btn", "badge", "lbl", "nope"] }],
  rules: [
    { id: "r1", text: "Ações primárias usam o Botão.", check: { kind: "prefer-component", component: "btn", match: "button" } },
    { id: "r2", text: "Cores vêm de tokens.", check: { kind: "token-only", props: ["fill", "stroke", "color"] } },
    { id: "r3", text: "Espaços na escala.", check: { kind: "scale", props: ["gap", "padding"], collection: "space" } },
    { id: "r4", text: "Fonte do sistema.", check: { kind: "font", tokens: ["font.body", "brand"] } },
    { id: "r5", text: "Só texto." },
    { id: "r6", text: "Componente sumido.", check: { kind: "prefer-component", component: "ghost", match: "x" } },
  ],
};
const opCases = [
  ["danglingSlot", [R({ x: 500, width: 10, height: 10 })]],
  ["danglingSlot", [{ op: "update", id: "i1", props: { x: 10 } }]],
  ["danglingSlot", [{ op: "update", id: "i2", props: { slots: { icon: ["ghost"] } } }]],
  ["danglingSlot", [{ op: "update", id: "i1", props: { slots: { icon: [] } } }]],
  ["danglingSlot", [{ op: "delete", id: "i1" }]],
  ["sprites", [SL({ "0": spriteCel(0, 0, 1, 1, [1]) }, { name: "new" })]],
  ["sprites", [SL({ "5": spriteCel(0, 0, 1, 1, [1]) })]],
  ["sprites", [SL({ "0": spriteCel(0, 0, 2, 1, [1]) })]],
  ["sprites", [SL({ "0": { x: 0, y: 0, w: 2, h: 1, data: "AQ" } })]],
  ["sprites", [SL({ "0": { x: 0, y: 0, w: 2, h: 1, data: "AwE=" } })]],
  ["sprites", [SL({ "0": { x: 0, y: 0, w: 1, h: 1, data: "gQEB" } })]],
  ["sprites", [SL({ "0": { link: 1 } })]],
  ["sprites", [SL({ "0": { x: 0, link: 1 } })]],
  ["sprites", [SL({ "0": { x: 1020, y: 0, w: 5, h: 1, data: encodeCel(Uint8Array.from([1, 1, 1, 1, 1]), 1) } })]],
  ["sprites", [SL({ "01": { link: 1 } })]],
  ["sprites", [SL({ "0": { x: -1, y: 0, w: 1, h: 1, data: "AAE=" } })]],
  ["sprites", [{ op: "create", parentId: "hero", node: { type: "rect", id: "x" } }]],
  ["sprites", [{ op: "create", node: { type: "sprite_layer", id: "x" } }]],
  ["sprites", [{ op: "create", parentId: "night", node: { type: "sprite_layer", id: "x" } }]],
  ["sprites", [{ op: "move", id: "hero-ink", parentId: null }]],
  ["sprites", [{ op: "move", id: "hero-ink", parentId: "moon" }]],
  ["sprites", [{ op: "move", id: "hero-ink", parentId: "hero", index: 0 }]],
  ["sprites", [{ op: "update", id: "hero-ink", props: { index: "front" } }]],
  ["sprites", [{ op: "move", id: "hero", parentId: "night" }]],
  ["sprites", [{ op: "update", id: "hero", props: { colorMode: "rgba" } }]],
  ["sprites", [{ op: "update", id: "hero", props: { colorMode: "indexed", gridWidth: 8 } }]],
  ["sprites", [{ op: "update", id: "hero", props: { frames: [{ duration: 1 }] } }]],
  ["sprites", [{ op: "update", id: "hero", props: { tags: [{ name: "a", from: 2, to: 1 }] } }]],
  ["sprites", [{ op: "update", id: "hero", props: { tags: [{ name: "a", from: 0, to: 3 }] } }]],
  ["sprites", [{ op: "update", id: "hero", props: { tags: [{ name: "a", from: 0, to: 1, direction: "sideways" }] } }]],
  ["sprites", [{ op: "update", id: "hero", props: { palette: [{ color: "red" }] } }]],
  ["sprites", [{ op: "update", id: "hero", props: { gridWidth: 0, transparentIndex: 256 } }]],
  ["sprites", [{ op: "update", id: "hero", props: { frames: [] } }]],
  ["sprites", [{ op: "update", id: "hero", props: { "palette.0": { color: "#123456" } } }]],
  ["sprites", [{ op: "update", id: "hero-base", props: { cels: { "0": { link: 0 } } } }]],
  ["sprites", [{ op: "update", id: "hero-base", props: { x: 1 } }]],
  ["sprites", [{ op: "update", id: "moon", props: { colorMode: "indexed" } }]],
  ["sprites", [{ op: "delete", id: "hero" }]],
  ["sprites", [{ op: "delete", id: "hero-ink" }]],
  ["sprites", [{ op: "delete", id: "night" }]],
  ["sprites", [{ op: "create", node: { type: "frame", id: "c", component: true } }, { op: "move", id: "hero", parentId: "c" }, { op: "create", node: { type: "frame", id: "ci", instanceOf: "c", x: 200, y: 0, scale: 2 } }]],
  ["sprites", [{ op: "update", id: "night", props: { component: true } }, { op: "create", node: { type: "frame", id: "ni", instanceOf: "night", x: 200, y: 0 } }]],
  ["sprites", [{ op: "update", id: "hero", props: { component: true } }, { op: "create", node: { type: "sprite", id: "hi", instanceOf: "hero", x: 120, y: 0, scale: 2, fill: "#112233" } }]],
  ["sprites", [{ op: "update", id: "hero", props: { component: true } }, { op: "create", node: { type: "sprite", id: "hi", instanceOf: "hero", x: 120, y: 0 } }, { op: "detach", ids: ["hi"] }]],
  ["sprites", [{ op: "update", id: "hero", props: { component: true } }, { op: "create", node: { type: "frame", id: "bad", instanceOf: "hero" } }]],
  ["sprites", [{ op: "group", ids: ["hero"], id: "g1", name: "Sprites" }]],
  ["sprites", [{ op: "group", ids: ["hero-base"] }]],
  ["sprites", [{ op: "create", node: { type: "sprite", id: "many", children: Array.from({ length: 65 }, (_, i) => ({ type: "sprite_layer", id: `m${i}` })) } }]],
  ["sprites", [{ op: "create", node: { type: "sprite", id: "s2", children: [{ type: "rect", id: "r2" }] } }]],
  ["sprites", [{ op: "create", node: { type: "rect", id: "r3", children: [{ type: "sprite_layer", id: "l3" }] } }]],
  ["sprites", [PA({ id: "hero-base", frame: 0, runs: [{ x: 1, y: 0, values: [3, 3] }, { x: 0, y: 1, values: [5] }] })]],
  ["sprites", [PA({ id: "hero-base", frame: 2, runs: [{ x: 0, y: 0, values: [1] }], rect: { x: 3, y: 0, w: 1, h: 2, data: encodeCel(Uint8Array.from([2, 2]), 1) } })]],
  ["sprites", [PA({ id: "hero-off", frame: 0, runs: [{ x: 3, y: 1, values: [2] }] })]],
  ["sprites", [PA({ id: "hero-base", frame: 1, runs: [{ x: 0, y: 0, values: [1] }] })]],
  ["sprites", [PA({ id: "hero-base", frame: 1, unlink: true, runs: [{ x: 0, y: 0, values: [3] }] })]],
  ["sprites", [PA({ id: "hero-base", frame: 1, unlink: true })]],
  ["sprites", [PA({ id: "hero-base", frame: 1, cel: null })]],
  ["sprites", [PA({ id: "hero-base", frame: 2, cel: null })]],
  ["sprites", [PA({ id: "hero-base", frame: 2, cel: { link: 0 } })]],
  ["sprites", [PA({ id: "hero-base", frame: 2, cel: { link: 1 } })]],
  ["sprites", [PA({ id: "hero-ink", frame: 2, cel: { x: 2, y: 0, w: 1, h: 1 } })]],
  ["sprites", [PA({ id: "hero-ink", frame: 1, cel: { x: 0, y: 0, w: 2, h: 2 } })]],
  ["sprites", [PA({ id: "hero-ink", frame: 0, runs: [{ x: 0, y: 0, values: [3, 1] }] })]],
  ["sprites", [PA({ id: "hero-ink", frame: 0, runs: [{ x: 3, y: 0, values: [1, 1] }] })]],
  ["sprites", [PA({ id: "hero-ink", frame: 0, runs: [{ x: 0, y: 2, values: [1] }] })]],
  ["sprites", [PA({ id: "hero-ink", frame: 0, rect: { x: 0, y: 0, w: 2, h: 1, data: "AQ==" } })]],
  ["sprites", [PA({ id: "hero-ink", frame: 0, rect: { x: 0, y: 0, w: 1, h: 1, data: "@" } })]],
  ["sprites", [PA({ id: "hero-ink", frame: 3, runs: [] })]],
  ["sprites", [PA({ id: "hero", frame: 0, runs: [] })]],
  ["sprites", [PA({ id: "nope", frame: 0, runs: [] })]],
  ["sprites", [PA({ id: "hero-ink", frame: 0, runs: [{ x: 0, y: 0, values: [256] }] })]],
  ["sprites", [PA({ id: "hero-ink", frame: 0, cel: { link: 0, x: 1 } })]],
  ["sprites", [PA({ id: "moon-a", frame: 0, runs: [{ x: 0, y: 1, values: [1, 2, 3, 4, 5, 6, 7, 8] }] })]],
  ["sprites", [PA({ id: "moon-a", frame: 0, runs: [{ x: 0, y: 1, values: [1, 2, 3] }] })]],
  ["sprites", [PA({ id: "moon-b", frame: 0, cel: { x: 0, y: 0, w: 2, h: 2 } })]],
  ["sprites", [PA({ id: "hero-base", frame: 0, runs: [{ x: 0, y: 0, values: [4] }] }), PA({ id: "hero-base", frame: 0, runs: [{ x: 0, y: 0, values: [1] }, { x: 3, y: 1, values: [0] }] })]],
  ["sprites", [SF({ action: "insert", at: 1 })]],
  ["sprites", [SF({ action: "insert", at: 3, count: 2, durations: [7, 9] })]],
  ["sprites", [SF({ action: "insert", at: 0, count: 2 })]],
  ["sprites", [SF({ action: "duplicate", at: 0, count: 2 })]],
  ["sprites", [SF({ action: "duplicate", at: 2 })]],
  ["sprites", [SF({ action: "move", at: 0, to: 2 })]],
  ["sprites", [SF({ action: "move", at: 1, count: 2, to: 0 })]],
  ["sprites", [SF({ action: "move", at: 1, to: 1 })]],
  ["sprites", [SF({ action: "delete", at: 0 })]],
  ["sprites", [SF({ action: "delete", at: 1, count: 2 })]],
  ["sprites", [SF({ action: "delete", at: 2 })]],
  ["sprites", [SF({ action: "delete", at: 0, count: 3 })]],
  ["sprites", [SF({ action: "delete", at: 2, count: 2 })]],
  ["sprites", [SF({ action: "insert", at: 4 })]],
  ["sprites", [SF({ action: "insert", at: 0, count: 510 })]],
  ["sprites", [SF({ action: "move", at: 0 })]],
  ["sprites", [SF({ action: "move", at: 0, to: 3 })]],
  ["sprites", [SF({ action: "delete", at: 0, to: 1 })]],
  ["sprites", [SF({ action: "duplicate", at: 0, durations: [1] })]],
  ["sprites", [SF({ action: "insert", at: 0, count: 2, durations: [1] })]],
  ["sprites", [SF({ action: "rotate", at: 0 })]],
  ["sprites", [SF({ id: "hero-base", action: "insert", at: 0 })]],
  ["sprites", [SF({ id: "moon", action: "duplicate", at: 0 }), PA({ id: "moon-b", frame: 1, unlink: true, runs: [{ x: 0, y: 0, values: [1, 1, 1, 1] }] })]],
  ["themed", [{ op: "set_tokens", mode: "dark", tokens: { bg: null, fg: null, only: null, size: null } }]],
  ["themed", [{ op: "set_tokens", mode: "new", tokens: { fg: "#123", gone: null } }]],
  ["themed", [{ op: "set_tokens", mode: "bad mode", tokens: { fg: "#123" } }]],
  ["themed", [{ op: "update", id: "t-light", props: { mode: "dark" } }, { op: "update", id: "t-dark", props: { mode: "x y" } }]],
  ["themed", [{ op: "set_tokens", mode: "odd", tokens: { fg: null } }, { op: "set_tokens", mode: "dark", tokens: { bg: null, fg: null, only: null, size: null } }]],
  ["comp", [{ op: "create", node: { type: "frame", id: "px", instanceOf: "btn", overrides: JSON.parse('{"__proto__":{"text":"x"},"ok":{"fill":"#fff","bad-key":1,"__proto__":2}}') } }]],
  ["comp", [{ op: "update", id: "i1", props: { overrides: { "a b": {}, lbl: { text: "ok" } } } }]],
  ["comp", [{ op: "create", node: { type: "frame", id: "py", instanceOf: "btn", overrides: JSON.parse('{"__proto__":{"text":"x"},"lbl":{"text":"ok","__proto__":2}}') } }]],
  ["card", [{ op: "set_tokens", tokens: JSON.parse('{"__proto__":"#fff","ok":1}') }]],
  ["themed", [{ op: "set_tokens", mode: "__proto__", tokens: { fg: "#123" } }]],
  ["card", [{ op: "create", node: { type: "rect", id: "__proto__" } }]],
  ["card", [{ op: "create", node: { type: "rect", id: "constructor" } }, { op: "update", id: "constructor", props: { name: "c" } }]],
  ["card", [{ op: "update", id: "__proto__", props: { name: "x" } }]],
  ["card", [{ op: "update", id: "toString", props: { name: "x" } }]],
  ["card", [{ op: "delete", id: "__proto__" }]],
  ["card", [{ op: "move", id: "card", parentId: "__proto__", index: 0 }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", contour: "diamond" } }]],
  ["empty", [{ op: "create", node: { type: "rect", id: "r", contour: "ellipse" } }]],
  ["oval", [{ op: "update", id: "badge", props: { contour: null } }]],
  ["oval", [{ op: "update", id: "badge", props: { contour: "path" } }]],
  ["oval", [{ op: "update", id: "badge", props: { contourPath: { d: STAR, viewBox: [0, 0, 100, 100] } } }]],
  ["oval", [{ op: "update", id: "badge", props: { contour: "path", contourPath: { d: STAR, viewBox: [0, 0, 100, 100] } } }]],
  ["contourPath", [{ op: "update", id: "blob", props: { gradient: { type: "conic", stops: [{ color: "#fff", offset: 0 }, { color: "#000", offset: 1 }] } } }]],
  ["contourPath", [{ op: "update", id: "star", props: { contourPath: { d: STAR } } }]],
  ["contourPath", [{ op: "update", id: "star", props: { contourPath: { d: "M0 0 Q", viewBox: [0, 0, 10, 10] } } }]],
  ["contourPath", [{ op: "update", id: "star", props: { contour: "rect", contourPath: null } }]],
  ["empty", [{ op: "create", node: chain(64, "d") }]],
  ["empty", [{ op: "create", node: chain(65, "d") }]],
  ["empty", [{ op: "create", node: chain(40, "a") }, { op: "create", node: chain(30, "b") }, { op: "move", id: "b1", parentId: "a40", index: 0 }]],
  ["empty", [R({ layoutPositioning: "pinned" })]],
  ["empty", [R({ layoutPositioning: "absolute", x: 3, y: 4 })]],
  ["empty", [R({ constraints: { horizontal: "stretch" } })]],
  ["free", [
    { op: "create", parentId: "board", node: { type: "rect", id: "cL", x: 10, y: 10, width: 20, height: 10, constraints: { horizontal: "left", vertical: "top" } } },
    { op: "create", parentId: "board", node: { type: "rect", id: "cR", x: 340, y: 250, width: 40, height: 20, constraints: { horizontal: "right", vertical: "bottom" } } },
    { op: "create", parentId: "board", node: { type: "rect", id: "cC", x: 180, y: 140, width: 40, height: 20, constraints: { horizontal: "center", vertical: "center" } } },
    { op: "create", parentId: "board", node: { type: "rect", id: "cS", x: 40, y: 40, width: 50, height: 30, constraints: { horizontal: "scale", vertical: "scale" } } },
    { op: "update", id: "board", props: { width: 600, height: 450 } },
  ]],
  ["card", [
    { op: "create", parentId: "card", node: { type: "rect", id: "flow", x: 5, y: 5, width: 40, height: 10, constraints: { horizontal: "right" } } },
    { op: "create", parentId: "card", node: { type: "rect", id: "abs", x: 280, y: 8, width: 16, height: 16, layoutPositioning: "absolute", constraints: { horizontal: "right", vertical: "top" } } },
    { op: "update", id: "card", props: { width: 400, height: 240 } },
  ]],
  ["empty", [
    { op: "create", node: { type: "frame", id: "nroot", x: 0, y: 0, width: 400, height: 200, layout: { mode: "column", gap: 0, padding: 0 }, children: [
      { type: "frame", id: "nhead", width: "fill", height: 50, children: [
        { type: "rect", id: "npin", x: 340, y: 10, width: 40, height: 20, constraints: { horizontal: "right" } },
        { type: "rect", id: "nmid", x: 180, y: 10, width: 40, height: 20, constraints: { horizontal: "center" } },
      ] },
      { type: "frame", id: "nrow", width: "fill", height: 50, layout: { mode: "row", gap: 0, padding: 0 }, children: [
        { type: "frame", id: "ncell", width: "fill", height: 50, children: [{ type: "rect", id: "ncpin", x: 150, y: 5, width: 40, height: 20, constraints: { horizontal: "right" } }] },
        { type: "frame", id: "ncell2", width: "fill", height: 50 },
      ] },
    ] } },
    { op: "update", id: "nroot", props: { width: 600 } },
  ]],
  ["empty", [R({})]],
  ["empty", [{ op: "create", node: { type: "rect", id: "g", width: 40, height: 20, gradient: { type: "linear", angle: 12, stops: [{ color: "#111111", offset: 0 }, { color: "#eeeeee", offset: 1 }] } } }]],
  ["empty", [{ op: "create", node: { type: "rect", id: "g", gradient: { type: "linear", stops: [{ color: "#111111", offset: 0 }] } } }]],
  ["empty", [{ op: "create", node: { type: "rect", id: "g", width: 10, height: 10, gradient: { type: "linear", stops: [{ color: "#111111", offset: 0 }, { color: "#eeeeee", offset: 1 }] } } }, { op: "update", id: "g", props: { gradient: null } }]],
  ["empty", [R({ width: "big" })]],
  ["empty", [R({ width: -1 })]],
  ["empty", [R({ opacity: 2 })]],
  ["empty", [R({ fill: "red;" })]],
  ["empty", [R({ fill: "" })]],
  ["empty", [R({ stroke: { color: "#000" } })]],
  ["empty", [R({ stroke: { color: "#000", width: 1, extra: 1 } })]],
  ["empty", [R({ shadow: { x: 1 } })]],
  ["empty", [R({ x: "1", visible: 1, name: 5 })]],
  ["empty", [R({ width: 100001 })]],
  ["empty", [R({ text: "x" })]],
  ["empty", [R({ parentId: "x" })]],
  ["empty", [R({ children: [] })]],
  ["empty", [{ op: "create", node: { type: "rect", id: "a b" } }]],
  ["empty", [{ op: "create", node: { type: "bogus" } }]],
  ["empty", [{ op: "create", node: {} }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", children: [{ type: "x" }] } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", fontWeight: 150.5 } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", fontWeight: 50 } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", textAlign: "middle" } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", fontSize: "big" } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", fontSize: "$text.md", text: "a\nb", letterSpacing: 1.5 } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", text: 5, color: 3 } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", fontFamily: "x;background:url(http://evil)" } }]],
  ["empty", [{ op: "create", node: { type: "image", id: "i", src: ["ftp", "//x"].join(":") } }]],
  ["empty", [{ op: "create", node: { type: "image", id: "i" } }]],
  ["empty", [{ op: "create", node: { type: "image", id: "i", src: "https://e.x/a.png", alt: "  " } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { mode: "grid" } } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { mode: "grid", columns: ["1fr", 120, "hug", "$c", "0.5fr"], rows: ["hug"], columnGap: 4, rowGap: "$g" } } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { mode: "grid", columns: [] } } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { mode: "grid", columns: ["1px"] } } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { mode: "grid", columns: ["0fr", -2] } } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { mode: "grid", columns: Array.from({ length: 25 }, () => "1fr") } } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { mode: "row", columns: ["1fr"], columnGap: -1 } } }]],
  ["empty", [R({ gridColumn: { start: 2, span: 3 }, gridRow: { span: 2 } })]],
  ["empty", [R({ gridColumn: { start: 0 } })]],
  ["empty", [R({ gridRow: { span: 1.5 } })]],
  ["empty", [R({ gridColumn: { start: 26, span: 25 } })]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { padding: [1, 2] } } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { mode: "row", padding: [1, 2, 3, 4], wrap: true, justify: "between", align: "center" } } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { padding: [1, 2, 3] } } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { padding: ["$p", -1] } } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", layout: { padding: { top: 1 } } } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", text: "a", lineHeight: 22 } }]],
  ["empty", [{ op: "create", node: { type: "rect", id: "r", width: "$space.8" } }]],
  ["empty", [{ op: "create", node: { type: "rect", id: "r", height: 200000 } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M0 0 L10 10", fill: "linear-gradient(90deg, #fff, #000)" } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f", children: [{ type: "text", id: "t", text: "a", runs: [{ start: 0, end: 1, color: "url(#x)" }] }] } }]],
  ["empty", [{ op: "create", node: { type: "rect", id: "r" } }, { op: "update", id: "r", props: { stroke: { color: "radial-gradient(red, blue)", width: 1 } } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p" } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "" } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M0 0 C 10 10 20" } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M0 0", viewBox: [0, 0, 0, 1] } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M0 0", viewBox: [0, 0] } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M2 2 L22 22", viewBox: [0, 0, 24, 24], stroke: { color: "#000", width: 2 } } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "wave", d: "M0 40 C 30 -10 70 90 100 40", stroke: { color: "#c43d27", width: 4 } } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M40 30 L80 30 L60 70 Z", normalize: true, fill: "#c43d27" } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M0 0 L10 10", width: null, height: 5 } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", x: 5, y: 7, d: "M40.123 30.456 C 60 -10 90 80 120 55.5 Z", fill: "#c43d27" } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M40 30 L80 30 L60 70 Z", normalize: false, fill: "#c43d27" } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M40 30 L80 30 L60 70 Z", width: 100, height: 100 } }]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M40 30 L80 30 L60 70 Z", normalize: "yes" } }]],
  ["empty", [
    { op: "create", node: { type: "path", id: "p", d: "M40 30 L80 30 L60 70 Z", normalize: false } },
    { op: "update", id: "p", props: { d: "M10.5 10 L50 10 L50 30.25 Z" } },
  ]],
  ["empty", [
    { op: "create", node: { type: "path", id: "p", x: 3, d: "M40 30 L80 30 L60 70 Z", normalize: false } },
    { op: "update", id: "p", props: { d: "M10 10 L50 10 L50 30 Z", x: 20, normalize: false } },
  ]],
  ["empty", [
    { op: "create", node: { type: "path", id: "p", d: "M40 30 L80 30 L60 70 Z", normalize: false } },
    { op: "update", id: "p", props: { d: "M10 10 L50 10 L50 30 Z", width: 60 } },
  ]],
  ["empty", [
    { op: "create", node: { type: "path", id: "p", d: "M40 30 L80 30 L60 70 Z", normalize: false } },
    { op: "update", id: "p", props: { d: "M10 10 L50 10 L50 30 Z", normalize: 1 } },
  ]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M0 0 L10 10", shadow: { x: 1, y: 2, blur: 3, color: "#0008" } } }]],
  ["empty", [{ op: "x" }]],
  ["empty", [{ op: "update" }]],
  ["empty", [{ op: "move", id: "a" }]],
  ["empty", [{ op: "set_tokens", tokens: { "a b": 1 } }]],
  ["empty", [{ op: "set_tokens", tokens: { brand: "#c43d27", "text.md": 16, gone: null } }]],
  ["empty", [{ op: "rename_document", name: "" }]],
  ["empty", [{ op: "rename_document", name: "Novo nome" }]],
  ["empty", [{ ...R({}), index: -1 }]],
  ["empty", [{ ...R({}), index: 1.5 }]],
  ["empty", [5]],
  ["empty", [null]],
  ["card", [{ op: "update", id: "title", props: { text: "Mudou", fontSize: null, color: "#ff0000" } }]],
  ["card", [{ op: "update", id: "title", props: { colour: "#000" } }]],
  ["card", [{ op: "update", id: "title", props: { type: "rect" } }]],
  ["card", [{ op: "update", id: "title", props: { opacity: 2 } }]],
  ["card", [{ op: "update", id: "nao", props: { x: 1 } }]],
  ["card", [{ op: "update", id: "title", props: { text: "ok" } }, { op: "update", id: "nao", props: { x: 1 } }]],
  ["card", [{ op: "delete", id: "card" }]],
  ["card", [{ op: "delete", id: "bar" }]],
  ["card", [{ op: "delete", id: "nao" }]],
  ["card", [{ op: "move", id: "bar", parentId: null }]],
  ["card", [{ op: "move", id: "bar", parentId: "card", index: 0 }]],
  ["card", [{ op: "move", id: "card", parentId: "card" }]],
  ["card", [{ op: "move", id: "card", parentId: "bar" }]],
  ["card", [{ op: "move", id: "title", parentId: "nao" }]],
  ["card", [{ op: "create", parentId: "title", node: { type: "rect", id: "x" } }]],
  ["card", [{ op: "create", parentId: "card", index: 1, node: { type: "ellipse", id: "dot", fill: "$brand", stroke: { color: "$ink", width: 2 } } }]],
  ["card", [{ op: "create", node: { type: "rect", id: "title" } }]],
  ["card", [{ op: "create", parentId: "card", node: { type: "frame", id: "f2", clip: false, children: [{ type: "text", id: "t2", text: "{x} <y>" }, { type: "frame", id: "f3" }] } }]],
  ["card", [{ op: "set_tokens", tokens: { "10": "#000", b: 2, "2": "x", a: "#fff" } }]],
  ["card", [{ op: "restore", nodes: [{ type: "zz" }], rootId: "a", parentId: null, index: 0 }]],
  ["demo", [{ op: "update", id: "login", props: { x: 10, rotation: 12.345, opacity: 0.5, shadow: { x: 0, y: 4, blur: 12, color: "#0003" } } }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "group", id: "g", children: [{ type: "rect", id: "a", x: 33.3, y: 7.7, width: 10, height: 10, rotation: 45 }] } }]],
  ["free", [{ op: "create", node: { type: "group", id: "g", width: 5 } }]],
  ["free", [{ op: "create", node: { type: "group", id: "g", fill: "#000" } }]],
  ["free", [{ op: "create", node: { type: "group", id: "g", rotation: 5 } }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "group", id: "g" } }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "group", id: "g" } }, { op: "move", id: "t1", parentId: "g" }, { op: "move", id: "p1", parentId: "g" }]],
  ["grouped", [{ op: "update", id: "r1", props: { x: -10.5, y: -3 } }]],
  ["grouped", [{ op: "update", id: "g1", props: { x: 0, y: 0, opacity: 0.4, visible: false, name: "Movido" } }]],
  ["grouped", [{ op: "update", id: "g1", props: { width: 10 } }]],
  ["grouped", [{ op: "delete", id: "r1" }]],
  ["grouped", [{ op: "delete", id: "r1" }, { op: "delete", id: "e1" }]],
  ["grouped", [{ op: "move", id: "t1", parentId: "g1", index: 0 }]],
  ["grouped", [{ op: "move", id: "g1", parentId: null }]],
  ["grouped", [{ op: "create", parentId: "g1", node: { type: "frame", id: "inner", x: -20, y: 90, width: "hug", height: 10, children: [{ type: "rect", id: "x1" }] } }]],
  ["grouped", [{ op: "create", parentId: "g1", node: { type: "group", id: "g9", children: [{ type: "ellipse", id: "x2", x: 300, y: 300, width: 5, height: 5 }] } }]],
  ["free", [{ op: "create", node: { type: "page", id: "pg" } }]],
  ["free", [{ op: "create", index: 0, node: { type: "page", id: "pg", name: "P", fill: "$paper" } }, { op: "move", id: "board", parentId: "pg" }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "page", id: "pg" } }]],
  ["free", [{ op: "create", node: { type: "page", id: "pg", x: 1 } }]],
  ["paged", [{ op: "create", node: { type: "rect", id: "loose" } }]],
  ["paged", [{ op: "move", id: "board", parentId: null }]],
  ["paged", [{ op: "move", id: "pg2", parentId: "pg1" }]],
  ["paged", [{ op: "move", id: "pg2", parentId: null, index: 0 }]],
  ["paged", [{ op: "move", id: "board", parentId: "pg2" }]],
  ["paged", [{ op: "delete", id: "pg1" }]],
  ["paged", [{ op: "delete", id: "pg1" }, { op: "delete", id: "pg2" }, { op: "create", node: { type: "rect", id: "back" } }]],
  ["paged", [{ op: "update", id: "pg1", props: { name: "Home", fill: "#000", notes: "n" } }]],
  ["paged", [{ op: "update", id: "pg1", props: { x: 3 } }]],
  ["paged", [{ op: "restore", nodes: [{ type: "page", id: "pz", children: [] }], rootId: "pz", parentId: "board", index: 0 }]],
  ["free", [{ op: "update", id: "r1", props: { x: 0 } }, { op: "group", ids: ["r1", "t1"], id: "g", name: "G" }]],
  ["free", [{ op: "group", ids: ["r1", "board"] }]],
  ["free", [{ op: "group", ids: [] }]],
  ["grouped", [{ op: "update", id: "g1", props: { x: 7, opacity: 0.5 } }, { op: "ungroup", ids: ["g1"] }]],
  ["grouped", [{ op: "ungroup", ids: ["r1"] }]],
  ["free", [{ op: "add_page", id: "p2", firstId: "p1", firstName: "Início", name: "Dois" }]],
  ["paged", [{ op: "add_page", id: "p3" }, { op: "create", parentId: "p3", node: { type: "rect", id: "r3" } }]],
  ["paged", [{ op: "add_page", id: "pg1" }]],
  ["coin", [{ op: "combine_paths", ids: ["clip", "disc", "dome"], operation: "union", id: "k1" }]],
  ["coin", [{ op: "combine_paths", ids: ["disc", "dome", "clip"], operation: "union", id: "k2" }]],
  ["coin", [{ op: "combine_paths", ids: ["dome", "clip", "disc"], operation: "union", id: "k3" }]],
  ["coin", [{ op: "combine_paths", ids: ["disc", "clip"], operation: "subtract", id: "k4" }]],
  ["coin", [{ op: "combine_paths", ids: ["disc", "clip"], operation: "intersect", id: "k5" }]],
  ["coin", [{ op: "combine_paths", ids: ["sa", "sb"], operation: "union", id: "u1" }]],
  ["coin", [{ op: "combine_paths", ids: ["sb", "sa"], operation: "union", id: "u2" }]],
  ["coin", [{ op: "combine_paths", ids: ["sa", "sb"], operation: "subtract", id: "u3" }]],
  ["coin", [{ op: "combine_paths", ids: ["sa", "sb"], operation: "intersect", id: "u4" }]],
  ["coin", [{ op: "combine_paths", ids: ["sa", "sb"], operation: "exclude", id: "u5" }]],
  ["coin", [{ op: "combine_paths", ids: ["ro", "ri"], operation: "union", id: "t1" }]],
  ["coin", [{ op: "combine_paths", ids: ["ro", "ri"], operation: "subtract", id: "t2" }]],
  ["coin", [{ op: "combine_paths", ids: ["ro", "ri"], operation: "intersect", id: "t3" }]],
  ["coin", [{ op: "combine_paths", ids: ["ro", "ri"], operation: "exclude", id: "t4" }]],
  ["coin", [{ op: "combine_paths", ids: ["ri", "ro"], operation: "subtract", id: "t5" }]],
  ["coin", [{ op: "combine_paths", ids: ["ro", "ri", "ri2"], operation: "subtract", id: "t6" }]],
  ["coin", [{ op: "combine_paths", ids: ["ro", "same"], operation: "union", id: "t7" }]],
  ["coin", [{ op: "combine_paths", ids: ["ro", "same"], operation: "subtract", id: "t8" }]],
  ["coin", [{ op: "combine_paths", ids: ["ro", "same"], operation: "intersect", id: "t9" }]],
  ["coin", [{ op: "combine_paths", ids: ["ca", "cb"], operation: "union", id: "c1" }]],
  ["coin", [{ op: "combine_paths", ids: ["ca", "cb"], operation: "subtract", id: "c2" }]],
  ["coin", [{ op: "combine_paths", ids: ["ca", "cb"], operation: "intersect", id: "c3" }]],
  ["coin", [{ op: "combine_paths", ids: ["ca", "cb"], operation: "exclude", id: "c4" }]],
  ["coin", [{ op: "combine_paths", ids: ["ro2", "rh"], operation: "subtract", id: "h1" }]],
  ["coin", [{ op: "combine_paths", ids: ["ro2", "rh"], operation: "union", id: "h2" }]],
  ["coin", [{ op: "combine_paths", operations: [{ op: "subtract", ids: ["ro2", "rh"], as: "ring" }, { op: "subtract", ids: ["ring", "rcut"] }], id: "h3" }]],
  ["coin", [{ op: "combine_paths", operations: [{ op: "subtract", ids: ["ro2", "rh"], as: "ring" }, { op: "union", ids: ["ring", "rcut"] }], id: "h4" }]],
  ["combo", [{ op: "combine_paths", operations: [{ op: "union", ids: ["disc", "dome"], as: "body" }, { op: "subtract", ids: ["body", "hole"] }], id: "ring", name: "Ring" }]],
  ["combo", [{ op: "combine_paths", operations: [{ op: "subtract", ids: ["disc", "hole"], as: "ring" }, { op: "intersect", ids: ["ring", "clip"], as: "half" }, { op: "union", ids: ["half", "dome"] }], id: "mix", style: "top" }]],
  ["combo", [{ op: "combine_paths", ids: ["clip", "disc", "dome"], operation: "union", id: "s1", style: "first" }]],
  ["combo", [{ op: "combine_paths", ids: ["clip", "disc", "dome"], operation: "union", id: "s2", style: "last" }]],
  ["combo", [{ op: "combine_paths", ids: ["clip", "disc", "dome"], operation: "union", id: "s3", style: { from: "dome", opacity: 0.25 } }]],
  ["combo", [{ op: "combine_paths", ids: ["disc", "dome"], operation: "union", id: "s4", style: { fill: "#abcdef" } }]],
  ["combo", [{ op: "combine_paths", ids: ["disc", "dome"], operation: "union", id: "s5", style: { gradient: { type: "radial", stops: [{ color: "#fff", offset: 0 }, { color: "#000", offset: 1 }] } } }]],
  ["combo", [{ op: "combine_paths", operations: [{ op: "union", ids: ["disc", "dome"], as: "u" }, { op: "subtract", ids: ["hole", "u"] }] }]],
  ["combo", [{ op: "combine_paths", operations: [{ op: "union", ids: ["disc", "dome"], as: "u" }, { op: "subtract", ids: ["u", "nope"] }] }]],
  ["combo", [{ op: "combine_paths", operations: [{ op: "union", ids: ["disc", "dome"], as: "disc" }] }]],
  ["combo", [{ op: "combine_paths", operations: [{ op: "union", ids: ["disc", "dome"], as: "u" }, { op: "union", ids: ["u", "hole"], as: "u" }] }]],
  ["combo", [{ op: "combine_paths", ids: ["disc", "dome"], operation: "union", style: { from: "cb" } }]],
  ["combo", [{ op: "combine_paths", ids: ["disc", "dome"], operation: "union", operations: [{ op: "union", ids: ["disc", "dome"] }] }]],
  ["combo", [{ op: "combine_paths" }]],
  ["free", [{ op: "combine_paths", ids: ["r1", "e1"], operation: "union", id: "cu" }]],
  ["free", [{ op: "combine_paths", ids: ["r1", "e1"], operation: "subtract", id: "cs" }]],
  ["free", [{ op: "combine_paths", ids: ["r1", "e1"], operation: "intersect", id: "ci" }]],
  ["free", [{ op: "combine_paths", ids: ["r1", "e1"], operation: "exclude", id: "ce" }]],
  ["free", [{ op: "combine_paths", ids: ["r1"], operation: "union" }]],
  ["free", [{ op: "combine_paths", ids: ["r1", "board"], operation: "union" }]],
  ["free", [{ op: "combine_paths", ids: ["r1", "t1"], operation: "union" }]],
  ["free", [{ op: "convert_to_path", ids: ["r1"] }]],
  ["free", [{ op: "convert_to_path", ids: ["e1"] }]],
  ["free", [{ op: "convert_to_path", ids: ["t1"] }]],
  ["free", [{ op: "convert_to_path", ids: ["r1", "e1"] }]],
  ["free", [{ op: "convert_to_frame", id: "r1" }]],
  ["free", [{ op: "convert_to_frame", id: "e1" }]],
  ["free", [{ op: "convert_to_frame", id: "t1" }]],
  ["free", [{ op: "convert_to_frame", id: "board" }]],
  ["free", [{ op: "convert_to_frame", id: "nope" }]],
  ["free", [{ op: "convert_to_frame", id: "e1", adopt: ["r1"] }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "ellipse", id: "oval", x: 10, y: 10, width: 80, height: 40 } }, { op: "convert_to_frame", id: "oval" }]],
  ["free", [{ op: "convert_to_frame", id: "r1", adopt: ["r1"] }]],
  ["free", [{ op: "convert_to_frame", id: "r1", adopt: ["board"] }]],
  ["free", [{ op: "convert_to_frame", id: "r1", adopt: ["ghost"] }]],
  ["free", [{ op: "create", node: { type: "frame", id: "far", x: 900, y: 0, width: 10, height: 10 } }, { op: "convert_to_frame", id: "r1", adopt: ["far"] }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "rect", id: "k", name: "Botão", x: 50, y: 100, width: 200, height: 80, radius: 12, fill: "#c43d27", stroke: { color: "#1e2336", width: 2 } } },
    { op: "create", parentId: "board", node: { type: "text", id: "kt", x: 70, y: 120, text: "Salvar" } },
    { op: "create", parentId: "board", node: { type: "path", id: "ki", x: 150.5, y: 130, width: 10, height: 10, d: "M0 0 L10 0 L10 10 Z" } },
    { op: "convert_to_frame", id: "k", adopt: ["ki", "kt", "kt"] },
    { op: "update", id: "k", props: { layout: { mode: "row", gap: 0, padding: 0, align: "center", justify: "center", wrap: false } } }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "ellipse", id: "seal", name: "Selo", x: 200, y: 150, width: 60, height: 60, fill: "#1e2336", radius: 3 } },
    { op: "create", parentId: "board", node: { type: "path", id: "si", x: 220, y: 170, width: 10, height: 10, d: "M0 0 L10 0 L10 10 Z" } },
    { op: "convert_to_frame", id: "seal", adopt: ["si"] }]],
  ["free", [{ op: "convert_to_frame", id: "r1" }, { op: "convert_to_shape", id: "r1", shape: "rect" }]],
  ["free", [{ op: "convert_to_frame", id: "r1" }, { op: "convert_to_shape", id: "r1", shape: "ellipse" }]],
  ["free", [{ op: "convert_to_frame", id: "r1" }, { op: "convert_to_shape", id: "r1", shape: "rect", radius: 4 }]],
  ["free", [{ op: "convert_to_frame", id: "r1" }, { op: "update", id: "r1", props: { layout: { mode: "row" } } }, { op: "convert_to_shape", id: "r1", shape: "rect" }]],
  ["free", [{ op: "convert_to_frame", id: "r1" }, { op: "update", id: "r1", props: { clip: false } }, { op: "convert_to_shape", id: "r1", shape: "rect" }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "ellipse", id: "c1", x: 5, y: 5, width: 20, height: 20, radius: 2 } }, { op: "convert_to_frame", id: "c1" }, { op: "convert_to_shape", id: "c1", shape: "ellipse", radius: 2 }]],
  ["free", [{ op: "convert_to_shape", id: "r1", shape: "rect" }]],
  ["free", [{ op: "convert_to_shape", id: "nope", shape: "rect" }]],
  ["free", [{ op: "convert_to_frame", id: "r1", adopt: [] }, { op: "convert_to_frame", id: "r1" }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "path", id: "p1", x: 10, y: 10, width: 140, height: 70, d: STAR, viewBox: [0, 0, 100, 100], fill: "#f0c000", strokeJoin: "bevel", stroke: { color: "#111111", width: 2 } } }, { op: "convert_to_frame", id: "p1" }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "path", id: "p1", x: 10, y: 10, width: 80, height: 60, d: "M0 0L80 0L40 60Z", fill: "#ffffff", stroke: { color: "#111111", width: 3, position: "outside" } } }, { op: "create", parentId: "board", node: { type: "text", id: "pt", x: 30, y: 20, text: "A" } }, { op: "convert_to_frame", id: "p1", adopt: ["pt"] }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "path", id: "p1", x: 10, y: 10, width: 100, height: 100, d: STAR, viewBox: [0, 0, 100, 100] } }, { op: "convert_to_frame", id: "p1" }, { op: "convert_to_shape", id: "p1", shape: "path" }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "path", id: "p1", x: 10, y: 10, width: 100, height: 100, d: STAR, viewBox: [0, 0, 100, 100] } }, { op: "convert_to_frame", id: "p1" }, { op: "update", id: "p1", props: { width: 300 } }, { op: "convert_to_shape", id: "p1", shape: "path" }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "path", id: "p1", x: 10, y: 10, width: 100, height: 100, d: STAR } }, { op: "convert_to_frame", id: "p1" }, { op: "convert_to_shape", id: "p1", shape: "rect" }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "path", id: "p1", x: 10, y: 10, width: 100, height: 100, d: STAR } }, { op: "convert_to_frame", id: "p1" }, { op: "convert_to_shape", id: "p1", shape: "path", props: { layout: { mode: "row" } } }]],
  ["free", [{ op: "set_tokens", tokens: { line: 2 } }, { op: "create", parentId: "board", node: { type: "path", id: "p1", width: 200, height: 200, d: STAR, viewBox: [0, 0, 100, 100], stroke: { color: "#111111", width: "$line" } } }, { op: "convert_to_frame", id: "p1" }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "ellipse", id: "oval", x: 10, y: 10, width: 80, height: 40, radius: 3, rotation: 20 } }, { op: "convert_to_frame", id: "oval" }, { op: "convert_to_shape", id: "oval", shape: "ellipse" }]],
  ["free", [{ op: "update", id: "board", props: { layout: { mode: "row", gap: 8 } } }, { op: "convert_to_frame", id: "r1" }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "ellipse", id: "b1", width: 160, height: 80, children: [{ type: "text", id: "b1t", text: "Novo", x: 40, y: 30 }] } },
    { op: "create", parentId: "board", node: { type: "path", id: "b2", d: STAR, children: [] } },
    { op: "create", parentId: "board", node: { type: "rect", id: "b3", width: 40, height: 40, radius: 8, children: [{ type: "rect", id: "b3r", width: 10, height: 10 }] } }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "text", id: "bt", text: "x", children: [] } }]],
  ["comp", [{ op: "convert_to_frame", id: "bar" }]],
  ["comp", [{ op: "convert_to_frame", id: "dot" }]],
  ["comp", [{ op: "convert_to_frame", id: copyId("i3", "dot") }]],
  ["free", [{ op: "set_assets", assets: { logo: "https://example.com/a.png" } }, { op: "create", parentId: "board", node: { type: "image", id: "im", src: "$logo", width: 40, height: 40, decorative: true } }]],
  ["free", [{ op: "create", node: { type: "image", id: "im", src: "$missing", width: 10, height: 10 } }]],
  ["free", [{ op: "update", id: "board", props: { href: "https://example.com", minWidth: 320, maxWidth: 960 } }]],
  ["free", [{ op: "update", id: "t1", props: { href: "/docs" } }]],
  ["free", [{ op: "update", id: "board", props: { href: "javascript:alert(1)" } }]],
  ["free", [{ op: "update", id: "board", props: { href: "https://example.com/card" } }, { op: "update", id: "t1", props: { runs: [{ start: 0, end: 2, href: "https://example.com/inner" }] } }]],
  ["free", [{ op: "update", id: "board", props: { href: "https://example.com/card" } }, { op: "update", id: "t1", props: { name: "Titulo", href: "/docs", runs: [{ start: 0, end: 2, href: "https://example.com/inner" }] } }]],
  ["free", [{ op: "update", id: "board", props: { href: "https://example.com/card" } }, { op: "create", parentId: "board", node: { type: "frame", id: "sub", name: "Cartão interno", x: 4, y: 4, width: 60, height: 40, href: "/sub", children: [{ type: "text", id: "subt", text: "Olá mundo", runs: [{ start: 0, end: 3, href: "/deep" }] }] } }]],
  ["free", [{ op: "update", id: "board", props: { href: "https://example.com/card" } }, { op: "create", parentId: "board", node: { type: "frame", id: "sub2", x: 4, y: 4, width: 60, height: 40, href: "/sub2" } }]],
  ["free", [{ op: "update", id: "t1", props: { href: "/docs", runs: [{ start: 0, end: 2, fontWeight: 700 }] } }]],
  ["free", [{ op: "update", id: "board", props: { minWidth: 400, maxWidth: 100 } }]],
  ["free", [{ op: "update", id: "r1", props: { minWidth: 10 } }]],
  ["free", [{ op: "create", parentId: "board", node: { type: "frame", id: "inner", width: 40, height: 40, minWidth: 10 } }]],
  ["comp", [{ op: "update", id: "lbl", props: { text: "Salvar", fontSize: 16 } }]],
  ["comp", [{ op: "update", id: "btn", props: { fill: "#000000", radius: 2, layout: { mode: "column", gap: 2 } } }]],
  ["comp", [{ op: "update", id: "i1", props: { scale: 2.5, x: 3 } }]],
  ["comp", [{ op: "update", id: "i1", props: { scale: 0.001 } }]],
  ["comp", [{ op: "update", id: "i1", props: { instanceOf: "badge" } }]],
  ["comp", [{ op: "update", id: "i1", props: { instanceOf: "board" } }]],
  ["comp", [{ op: "update", id: "i1", props: { instanceOf: "nada" } }]],
  ["compNested", [{ op: "update", id: "w1", props: { instanceOf: "badge" } }, { op: "delete", id: "wrap" }, { op: "delete", id: "i1" }, { op: "delete", id: "i2" }, { op: "delete", id: "btn" }]],
  ["compNested", [{ op: "update", id: "w1", props: { instanceOf: "badge" } }, { op: "delete", id: "btn" }]],
  ["comp", [{ op: "update", id: "i1", props: { width: 5, radius: 1 } }]],
  ["comp", [{ op: "update", id: "i1", props: { fill: "#00ff00", name: "Verde" } }]],
  ["comp", [{ op: "update", id: "i2", props: { fill: null } }]],
  ["comp", [{ op: "update", id: "i2", props: { fill: "#zzz;" } }]],
  ["comp", [{ op: "update", id: "i1", props: { component: true } }]],
  ["comp", [{ op: "update", id: "i1", props: { overrides: { lbl: { text: "Direto" }, nada: { text: "x" } } } }]],
  ["comp", [{ op: "update", id: "i1", props: { overrides: { lbl: { x: 4 } } } }]],
  ["comp", [{ op: "update", id: "i1", props: { overrides: { lbl: { opacity: 9 } } } }]],
  ["comp", [{ op: "update", id: "i1", props: { overrides: { btn: { fill: "#123456" } } } }]],
  ["comp", [{ op: "update", id: "i1", props: { overrides: { btn: { radius: 3 } } } }]],
  ["comp", [{ op: "update", id: copyId("i1", "lbl"), props: { text: "Ok", visible: false } }]],
  ["comp", [{ op: "update", id: copyId("i2", "lbl"), props: { text: null, color: "#ffffff" } }]],
  ["comp", [{ op: "update", id: copyId("i2", "lbl"), props: { color: 5 } }]],
  ["comp", [{ op: "update", id: copyId("i1", "lbl"), props: { x: 3, fontSize: 2 } }]],
  ["comp", [{ op: "update", id: copyId("i1", "ico"), props: { text: "x" } }]],
  ["comp", [{ op: "update", id: copyId("i1", "ico"), props: { sourceId: "x" } }]],
  ["comp", [{ op: "delete", id: copyId("i1", "lbl") }]],
  ["comp", [{ op: "move", id: copyId("i1", "lbl"), parentId: "board" }]],
  ["comp", [{ op: "move", id: "r1", parentId: "i1" }]],
  ["comp", [{ op: "move", id: "r1", parentId: copyId("i3", "bg") }]],
  ["comp", [{ op: "create", parentId: "i1", node: { type: "rect", id: "x" } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "i4", instanceOf: "btn", children: [{ type: "rect", id: "x" }] } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "rect", id: "x", sourceId: "lbl" } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "a_really_long_instance_identifier_0123456789_abcdef", instanceOf: "badge", scale: 2 } }]],
  ["comp", [{ op: "create", parentId: "btn", node: { type: "frame", id: "i5", instanceOf: "badge" } }]],
  ["comp", [{ op: "delete", id: "btn" }]],
  ["comp", [{ op: "delete", id: "i1" }, { op: "delete", id: "i2" }, { op: "delete", id: "btn" }]],
  ["comp", [{ op: "update", id: "badge", props: { component: null } }]],
  ["comp", [{ op: "update", id: "dot", props: { x: -10, fill: "#00aa00" } }]],
  ["comp", [{ op: "delete", id: "bar" }, { op: "create", parentId: "badge", node: { type: "image", id: "img", src: "https://x.test/a.png", width: 10, height: 10 } }]],
  ["comp", [{ op: "group", ids: ["i1", "i2"], id: "gg" }, { op: "update", id: "i2", props: { scale: 3 } }]],
  ["comp", [{ op: "detach", ids: ["i2"] }]],
  ["comp", [{ op: "update", id: "lbl", props: { text: "Antes" } }, { op: "detach", ids: ["i1", "i1"] }, { op: "update", id: "lbl", props: { text: "Depois" } }]],
  ["comp", [{ op: "detach", ids: ["btn"] }]],
  ["comp", [{ op: "detach", ids: ["zz"] }]],
  ["comp", [{ op: "update", id: copyId("i1", "lbl"), props: { text: "Novo" } }, { op: "detach", ids: ["i1"] }, { op: "update", id: copyId("i1", "lbl"), props: { x: 1 } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "pb", component: true, width: 100, height: 40,
    componentProps: [{ name: "label", type: "text", default: "OK" }, { name: "pressed", type: "boolean", default: false }, { name: "size", type: "variant", options: ["sm", "md"], default: "md" }],
    children: [{ type: "frame", id: "pw", width: 50, height: 20, children: [
      { type: "text", id: "pt", text: "x", bind: { text: "label" } },
      { type: "rect", id: "pr", width: 5, height: 5, bind: { visible: "pressed" } },
      { type: "rect", id: "ps", width: 5, height: 5, bind: { variant: { size: "sm" } } }] }] } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "vc", component: true, x: 20, y: 400, width: 200, height: 100, fill: "#ffffff",
    layout: { mode: "column", gap: 0, padding: 0 },
    componentProps: [{ name: "estado", type: "variant", options: ["vazio", "importando", "pronto"], default: "vazio" }],
    children: [
      { type: "rect", id: "v0", width: 200, height: 40, fill: "#ff0000", bind: { variant: { estado: "vazio" } } },
      { type: "rect", id: "v1", width: 200, height: 40, fill: "#00ff00", bind: { variant: { estado: ["importando", "pronto"] } } },
      { type: "rect", id: "v2", width: 200, height: 40, fill: "#0000ff", bind: { variant: { estado: "pronto" } } }] } },
    { op: "create", parentId: "board", node: { type: "frame", id: "vi", instanceOf: "vc", x: 300, y: 400, propValues: { estado: "importando" } } },
    { op: "create", parentId: "board", node: { type: "frame", id: "vj", instanceOf: "vc", x: 560, y: 400 } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "vc", component: true, width: 200, height: 100,
    componentProps: [{ name: "estado", type: "variant", options: ["a", "b"], default: "a" }],
    children: [{ type: "rect", id: "v1", width: 5, height: 5, bind: { variant: { estado: ["a", "x"] } } }] } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "vc", component: true, width: 200, height: 100,
    componentProps: [{ name: "estado", type: "variant", options: ["a", "b"], default: "a" }],
    children: [{ type: "rect", id: "v1", width: 5, height: 5, bind: { variant: { estado: [] } } }] } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "ifill", instanceOf: "btn", x: 400, y: 300, fill: "#ff0000" } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "ifill", instanceOf: "btn", x: 400, y: 300, fill: "$brand" } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "ifill", instanceOf: "btn", x: 400, y: 300, fill: "#ff0000", overrides: { lbl: { text: "Oi" } } } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "pb", width: 100, height: 40, children: [{ type: "rect", id: "pr", width: 5, height: 5, bind: { visible: "pressed" } }] } },
    { op: "update", id: "pb", props: { component: true, componentProps: [{ name: "pressed", type: "boolean", default: false }] } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "pb", width: 100, height: 40, children: [{ type: "rect", id: "pr", width: 5, height: 5, bind: { visible: "pressed" } }] } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "rect", id: "pr", width: 5, height: 5, bind: { visible: "pressed" } } }]],
  ["comp", [{ op: "update", id: copyId("i1", "lbl"), props: { bind: { visible: "x" } } }]],
  ["comp", [{ op: "create", parentId: "i1", node: { type: "rect", id: "pr", width: 5, height: 5, bind: { visible: "pressed" } } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "pb", component: true, width: 100, height: 40, children: [{ type: "rect", id: "pr", width: 5, height: 5, bind: { visible: "nope" } }] } }]],
  ["comp", [{ op: "create", parentId: "board", node: { type: "frame", id: "pb", component: true, width: 100, height: 40,
    componentProps: [{ name: "label", type: "text", default: "OK" }, { name: "pressed", type: "boolean", default: true }],
    children: [{ type: "text", id: "pt", text: "x", bind: { text: "label" } }, { type: "rect", id: "pr", width: 5, height: 5, bind: { visible: "pressed" } }] } },
    { op: "create", parentId: "board", node: { type: "frame", id: "pi", instanceOf: "pb", propValues: { label: "Salvar" } } },
    { op: "detach", ids: ["pi"] }]],
  ["comp", [{ op: "detach_tokens", ids: ["i1"] }]],
  ["comp", [{ op: "set_tokens", tokens: { alt: "#112233" } }, { op: "update", id: "i1", props: { fill: "$alt" } }, { op: "detach_tokens", ids: ["i1"] }]],
  ["comp", [{ op: "set_tokens", tokens: { alt: "#112233" } }, { op: "update", id: "i1", props: { fill: "$alt" } }, { op: "detach_tokens", ids: ["i1"], fields: ["fill"] }]],
  ["comp", [{ op: "set_tokens", tokens: { alt: "#112233" } }, { op: "update", id: "i1", props: { fill: "$alt" } }, { op: "detach_tokens", ids: ["i1"], fields: ["radius"] }]],
  ["comp", [{ op: "update", id: "lbl", props: { color: "$brand" } }, { op: "detach_tokens", ids: [copyId("i1", "lbl")] }]],
  ["comp", [{ op: "set_tokens", tokens: { alt: "#112233" } }, { op: "update", id: "lbl", props: { color: "$brand" } }, { op: "update", id: copyId("i1", "lbl"), props: { color: "$alt" } }, { op: "detach_tokens", ids: [copyId("i1", "lbl")] }]],
  ["comp", [{ op: "update", id: "btn", props: { gap: 1 } }]],
  ["comp", [{ op: "detach_tokens", ids: ["btn", "i1", "i2"] }]],
  ["comp", [{ op: "detach_tokens", ids: ["btn"] }]],
  ["empty", [{ op: "create", node: { type: "shape", id: "s" } }, { op: "create", node: { type: "shape", id: "n", shape: "note", stroke: { color: "#000", width: 1 } } }]],
  ["empty", [{ op: "create", node: { type: "shape", id: "s", width: "hug" } }]],
  ["empty", [{ op: "create", node: { type: "shape", id: "s", shape: "star" } }]],
  ["empty", [{ op: "create", node: { type: "shape", id: "s", shape: 3, text: 4 } }]],
  ["empty", [{ op: "create", node: { type: "connector", id: "c" } }]],
  ["empty", [{ op: "create", node: { type: "connector", id: "c", from: { x: 1 }, to: { x: 1, y: 2 } } }]],
  ["empty", [{ op: "create", node: { type: "connector", id: "c", from: { x: 1, y: 2, bogus: 1 }, to: { x: 1, y: 2 } } }]],
  ["empty", [{ op: "create", node: { type: "connector", id: "c", from: { nodeId: "a b" }, to: { x: 1, y: 2 } } }]],
  ["empty", [{ op: "create", node: { type: "connector", id: "c", from: { x: 0, y: 0 }, to: { x: 0, y: 0 }, route: "spiral" } }]],
  ["empty", [{ op: "create", node: { type: "connector", id: "c", from: { x: 0, y: 0 }, to: { x: 0, y: 0 }, x: 3 } }]],
  ["empty", [{ op: "create", node: { type: "connector", id: "c", from: { x: 0, y: 0 }, to: { x: 30, y: 40 }, route: "elbow", startArrow: "arrow", stroke: { color: "#c43d27", width: 0.5 } } }]],
  ["empty", [{ op: "create", node: { type: "connector", id: "c", from: { x: 0, y: 0 }, to: { x: 80, y: 40 }, route: "rounded", radius: 12, endArrow: "none" } }]],
  ["empty", [{ op: "create", node: { type: "connector", id: "c", from: { x: 0, y: 0 }, to: { x: 80, y: 40 }, route: "curve", control: { x: 40, y: -30 } } }]],
  ["diagram", [{ op: "update", id: "no", props: { x: 333.3, y: 420.7 } }]],
  ["diagram", [{ op: "update", id: "ask", props: { shape: "rect", width: 40 } }, { op: "update", id: "yes", props: { shape: "ellipse" } }]],
  ["diagram", [{ op: "update", id: "ask-to-yes", props: { x: 1 } }]],
  ["diagram", [{ op: "update", id: "ask-to-yes", props: { route: "straight", from: { nodeId: "ask", side: "right" }, endArrow: "none" } }]],
  ["diagram", [{ op: "update", id: "ask-to-yes", props: { to: { nodeId: "ask-to-no" } } }]],
  ["diagram", [{ op: "update", id: "ask-to-yes", props: { to: { nodeId: "zz" } } }]],
  ["diagram", [{ op: "update", id: "ask-to-yes", props: { to: { nodeId: "ask-to-yes" } } }]],
  ["diagram", [{ op: "delete", id: "ask" }]],
  ["diagram", [{ op: "delete", id: "box" }]],
  ["diagram", [{ op: "delete", id: "c1" }]],
  ["diagram", [{ op: "delete", id: "ask" }, { op: "delete", id: "ask-to-yes" }]],
  ["diagram", [{ op: "delete", id: "ask" }, { op: "delete", id: "ask-to-yes" }, { op: "delete", id: "ask-to-yes" }]],
  ["diagram", [{ op: "delete", id: "ask-to-yes" }, { op: "delete", id: "ask-to-yes" }]],
  ["diagram", [{ op: "update", id: "c2", props: { x: 100, y: 40 } }]],
  ["diagram", [{ op: "move", id: "in2", parentId: null }, { op: "update", id: "box", props: { x: 50 } }]],
  ["diagram", [{ op: "ungroup", ids: ["gq"] }]],
  ["diagram", [{ op: "detach", ids: ["flowi"] }, { op: "update", id: "flow", props: { x: -100 } }]],
  ["diagram", [{ op: "update", id: copyId("flowi", "ck"), props: { visible: false } }]],
  ["free", [{ op: "update", id: "r1", props: { index: "front" } }]],
  ["free", [{ op: "update", id: "p1", props: { index: "back", opacity: 0.5 } }]],
  ["free", [{ op: "update", id: "e1", props: { index: "forward" } }]],
  ["free", [{ op: "update", id: "e1", props: { index: "backward" } }]],
  ["free", [{ op: "update", id: "t1", props: { index: 2 } }]],
  ["free", [{ op: "update", id: "board", props: { index: "front" } }]],
  ["free", [{ op: "update", id: "r1", props: { index: "sideways" } }]],
  ["free", [{ op: "update", id: "r1", props: { index: -1 } }]],
  ["free", [{ op: "update", id: "r1", props: { index: 1.5 } }]],
  ["free", [{ op: "update", id: "r1", props: { index: null } }]],
  ["free", [{ op: "move", id: "p1", parentId: "board", index: "forward" }]],
  ["free", [{ op: "move", id: "r1", parentId: "board", index: "backward" }]],
  ["grouped", [{ op: "update", id: "e1", props: { index: "front" } }]],
  ["grouped", [{ op: "move", id: "r1", parentId: "g1", index: "front" }]],
  ["paged", [{ op: "update", id: "pg1", props: { index: "front" } }]],
  ["paged", [{ op: "update", id: "r2", props: { index: "forward" } }]],
  ["diagram", [{ op: "update", id: "k1", props: { index: "front" } }]],
  ["empty", [
    { op: "create", node: { type: "shape", id: "a", x: 0, y: 0, width: 160, height: 80, text: "A" } },
    { op: "create", node: { type: "shape", id: "b", x: 0, y: 300, width: 160, height: 80, text: "B" } },
    { op: "create", node: { type: "shape", id: "block", x: 40, y: 160, width: 80, height: 40, text: "X" } },
    { op: "create", node: { type: "connector", id: "c", from: { nodeId: "a" }, to: { nodeId: "b" }, route: "elbow" } },
  ]],
  ["empty", [
    { op: "create", node: { type: "shape", id: "a", x: 0, y: 0, width: 160, height: 80, text: "A" } },
    { op: "create", node: { type: "shape", id: "b", x: 400, y: 0, width: 160, height: 80, text: "B" } },
    { op: "create", node: { type: "shape", id: "block", x: 240, y: 10, width: 80, height: 60, text: "X" } },
    { op: "create", node: { type: "connector", id: "c", from: { nodeId: "a" }, to: { nodeId: "b" }, route: "elbow" } },
  ]],
  ["empty", [
    { op: "create", node: { type: "shape", id: "a", x: 0, y: 0, width: 160, height: 80, text: "A" } },
    { op: "create", node: { type: "shape", id: "b", x: 0, y: 300, width: 160, height: 80, text: "B" } },
    { op: "create", node: { type: "shape", id: "block", x: 40, y: 160, width: 80, height: 40, text: "X" } },
    { op: "create", node: { type: "connector", id: "c", from: { nodeId: "a" }, to: { nodeId: "b" }, route: "straight" } },
  ]],
  ["empty", [
    { op: "create", node: { type: "shape", id: "a", x: 0, y: 0, width: 160, height: 80, text: "A" } },
    { op: "create", node: { type: "shape", id: "b", x: 0, y: 300, width: 160, height: 80, text: "B" } },
    { op: "create", node: { type: "shape", id: "block", x: 40, y: 160, width: 80, height: 40, text: "X" } },
    { op: "create", node: { type: "connector", id: "c", from: { nodeId: "a" }, to: { nodeId: "b" }, route: "rounded", radius: 8 } },
  ]],
  ["empty", [
    { op: "create", node: { type: "shape", id: "a", x: 100, y: -120, width: 80, height: 40, text: "A" } },
    { op: "create", node: { type: "shape", id: "b", x: 220, y: 0, width: 80, height: 40, text: "B" } },
    { op: "create", node: { type: "shape", id: "block", x: 120, y: 0, width: 40, height: 40, text: "X" } },
    { op: "create", node: { type: "connector", id: "c", from: { nodeId: "a", side: "bottom" }, to: { nodeId: "b", side: "left" }, route: "elbow" } },
  ]],
  ["empty", [
    { op: "create", node: { type: "shape", id: "a", x: 0, y: 0, width: 72, height: 80, text: "A" } },
    { op: "create", node: { type: "shape", id: "b", x: 0, y: 300, width: 72, height: 80, text: "B" } },
    { op: "create", node: { type: "shape", id: "second", x: 20, y: 170, width: 20, height: 20, text: "S" } },
    { op: "create", node: { type: "shape", id: "first", x: 46, y: 160, width: 20, height: 50, text: "F" } },
    { op: "create", node: { type: "connector", id: "c", from: { nodeId: "a" }, to: { nodeId: "b" }, route: "elbow" } },
  ]],
  ["comp", [{ op: "update", id: copyId("i1", "lbl"), props: { index: "front" } }]],
  ["comp", [{ op: "move", id: copyId("i1", "lbl"), parentId: "i1", index: "front" }]],
  ["diagram", [{ op: "update", id: copyId("flowi", "ck"), props: { index: "sideways" } }]],
  ["empty", [{ op: "set_tokens", tokens: { brand: "#ff0000" } }, { op: "create", node: { type: "rect", id: "r", radius: "$brand" } }]],
  ["empty", [R({ radius: [8, 4, 0, 2] })]],
  ["empty", [R({ radius: [1, 2] })]],
  ["empty", [{ op: "create", node: { type: "ellipse", id: "e", radius: [1, 2, 3, 4] } }]],
  ["empty", [{ op: "set_tokens", tokens: { "radius.md": 12, brand: "#ff0000" } }, { op: "create", node: { type: "rect", id: "r", radius: ["$radius.md", "$brand", 0, 1] } }]],
  ["empty", [{ op: "set_tokens", tokens: { "text.huge": 2000 } }, { op: "create", node: { type: "text", id: "t", text: "a", fontSize: "$text.huge" } }]],
  ["empty", [{ op: "set_tokens", tokens: { ink: "#10182880" }, type: "color" }, { op: "set_tokens", tokens: { "elev.2": "0 4px 12px $ink, inset 0 1px 0 rgba(255, 255, 255, 0.5)" }, type: "shadow" }, { op: "set_tokens", mode: "dark", tokens: { "elev.2": "0 6px 16px #000c" } }, { op: "create", node: { type: "rect", id: "r", width: 40, height: 40, shadow: "$elev.2" } }]],
  ["empty", [{ op: "set_tokens", tokens: { "elev.2": "0 4px 12px #0003, 0 1px 2px #0001" }, type: "shadow" }, { op: "create", node: { type: "rect", id: "r", width: 40, height: 40, shadow: "$elev.2" } }, { op: "detach_tokens", ids: ["r"], fields: ["shadow"] }]],
  ["empty", [{ op: "set_tokens", tokens: { e1: 4 }, type: "shadow" }]],
  ["empty", [{ op: "set_tokens", tokens: { e1: "0 1px" }, type: "shadow" }]],
  ["empty", [{ op: "set_tokens", tokens: { e1: "0 4px 2em #000" }, type: "shadow" }]],
  ["empty", [{ op: "set_tokens", tokens: { e1: "inset inset 0 1px #000" }, type: "shadow" }]],
  ["empty", [{ op: "set_tokens", tokens: { ink: "#112233" }, type: "color" }, { op: "create", node: { type: "rect", id: "r", width: 10, height: 10, shadow: "$ink" } }]],
  ["empty", [{ op: "set_tokens", tokens: { odd: "big" } }, { op: "create", node: { type: "rect", id: "r", width: 10, height: 10, shadow: "$odd" } }]],
  ["empty", [{ op: "create", node: { type: "rect", id: "r", width: 10, height: 10, shadow: "0 1px 2px #000" } }]],
  ["empty", [{ op: "set_tokens", tokens: { "space.md": 8, "radius.md": 12 } }, { op: "create", node: { type: "frame", id: "f", radius: "$radius.md", stroke: { color: "#111", width: "$space.md" }, layout: { mode: "column", gap: "$space.md", padding: ["$space.md", 4, "$space.md", 4] }, children: [{ type: "text", id: "t", text: "a", fontSize: "$space.md", lineHeight: 1.4, letterSpacing: "$space.md" }] } }]],
  ["empty", [{ op: "create", place: "free", node: { type: "frame", id: "a", name: "A", width: 200, height: 100 } }, { op: "create", place: "free", node: { type: "frame", id: "b", name: "B", width: 200, height: 100 } }, { op: "create", place: "free", node: { type: "frame", id: "c", name: "C", width: 2200, height: 100 } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "light", name: "Light", x: 0, y: 0, width: 400, height: 300, fill: "#ffffff" } }, { op: "create", place: "none", node: { type: "frame", id: "dark", name: "Dark", x: 40, y: 40, width: 400, height: 300, fill: "#111111" } }]],
  ["free", [{ op: "create", place: "right", node: { type: "frame", id: "side", width: 100, height: 80 } }]],
  ["free", [{ op: "create", place: "below", node: { type: "frame", id: "under", width: 100, height: 80 } }]],
  ["free", [{ op: "create", place: { near: "board", side: "right" }, node: { type: "frame", id: "by", width: 50, height: 40 } }]],
  ["free", [{ op: "create", place: { near: "missing", side: "left" }, node: { type: "frame", id: "no", width: 10, height: 10 } }]],
  ["paged", [{ op: "create", place: "free", node: { type: "frame", id: "onpage", name: "On page", width: 80, height: 40 } }]],
  ["paged", [{ op: "create", parentId: "pg2", place: "free", node: { type: "frame", id: "onpg2", name: "On page 2", width: 80, height: 40 } }]],
  ["paged", [{ op: "create", parentId: "pg2", place: { near: "f2", side: "right" }, node: { type: "frame", id: "besidef2", width: 80, height: 40 } }]],
  ["empty", [
    { op: "create", node: { type: "frame", id: "card", name: "Card", x: 0, y: 0, width: 220, height: 140, fill: "#f4f1ea", children: [{ type: "text", id: "label", x: 16, y: 16, width: 120, height: 24, text: "Landing page", color: "#111111" }] } },
    { op: "create", node: { type: "frame", id: "modal", name: "Delete", x: 8, y: 8, width: 200, height: 100, fill: "#ffffff" } },
    { op: "update", id: "modal", props: { index: "back" } },
  ]],
  ["empty", [R({
    shadow: [
      { x: 0, y: 8, blur: 16, spread: 0, color: "#00000055" },
      { x: 0, y: 2, blur: 6, color: "#4cc7d8", inner: true },
    ],
    outline: { color: "#4cc7d8", width: 2, style: "dashed", offset: 2 },
    filter: { blur: 1, saturate: 1.2, grayscale: 0, hueRotate: 15 },
    backdropFilter: { blur: 8 },
  })]],
  ["empty", [{ op: "create", node: { type: "path", id: "p", d: "M0 0 L10 10", shadow: [{ x: 1, y: 2, blur: 3, color: "#000" }, { x: 0, y: 0, blur: 4, color: "#fff", inner: true }] } }]],
  ["empty", [R({ filter: {} })]],
  ["empty", [R({ shadow: [] })]],
  ["empty", [R({ shadow: { x: 0, y: 1, blur: 2, color: "#000", inner: true } })]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", text: "Hi", width: 40, height: 20, runs: [{ start: 0, end: 2, fontWeight: 700 }] } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", text: "Hi", width: 40, height: 20, runs: [{ start: 0, end: 9, fontWeight: 700 }] } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", text: "Hi", width: 40, height: 20, runs: [{ start: 2, end: 2, fontWeight: 700 }] } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", text: "Hi", width: 40, height: 20, runs: [{ start: 0, end: 1 }, { start: 0, end: 2, fontWeight: 700 }] } }]],
  ["empty", [{ op: "create", node: { type: "text", id: "t", text: "Hi", width: 40, height: 20, runs: [{ start: 0, end: 2, href: "javascript:alert(1)" }] } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "card", x: 0, y: 0, width: 300, height: 200, href: "/card", children: [{ type: "frame", id: "mid", x: 10, y: 10, width: 250, height: 150, opacity: 0.5, children: [{ type: "text", id: "t", text: "Olá mundo", x: 20, y: 20, width: 160, height: 24, runs: [{ start: 0, end: 3, href: "/inner" }] }] }] } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "card", x: 0, y: 0, width: 300, height: 200, href: "/card", children: [{ type: "frame", id: "mid", x: 10, y: 10, width: 250, height: 150, rotation: 1, children: [{ type: "frame", id: "inner", x: 0, y: 0, width: 100, height: 40, href: "/inner" }] }] } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "card", x: 0, y: 0, width: 300, height: 200, href: "/card", children: [{ type: "group", id: "grp", opacity: 0.8, children: [{ type: "frame", id: "mid", x: 10, y: 10, width: 250, height: 150, filter: { blur: 2 }, children: [{ type: "text", id: "t", text: "Olá mundo", x: 20, y: 20, width: 160, height: 24, runs: [{ start: 0, end: 3, href: "/inner" }] }] }] }] } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "card", x: 0, y: 0, width: 300, height: 200, href: "/card", children: [{ type: "frame", id: "sub", x: 10, y: 10, width: 250, height: 150, href: "/sub", opacity: 0.5, children: [{ type: "text", id: "t", text: "Olá mundo", x: 20, y: 20, width: 160, height: 24, runs: [{ start: 0, end: 3, href: "/inner" }] }] }] } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "card", name: "Cartão \"x\" {y} \\ &amp; \n fim", href: "/a?b=1&amp;d", mode: "dark", x: 0, y: 0, width: 300, height: 200, children: [{ type: "text", id: "t", text: "Olá mundo", x: 20, y: 20, width: 160, height: 24, name: "T \"q\" {{z}}", href: "/t&#39;u" }, { type: "image", id: "im", name: "I \"1\"", src: "https://example.com/a%22b.png", alt: "um \"alt\" {x}", width: 20, height: 20 }] } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "card", x: 0, y: 0, width: 300, height: 200, href: "/card", children: [{ type: "text", id: "t", text: "Olá mundo", x: 20, y: 20, width: 160, height: 24, visible: false, runs: [{ start: 0, end: 3, href: "/inner" }] }] } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "card", x: 0, y: 0, width: 300, height: 200, href: "/card", children: [{ type: "frame", id: "hid", x: 0, y: 0, width: 100, height: 40, href: "/hid", visible: false, children: [{ type: "text", id: "t", text: "Olá mundo", x: 20, y: 20, width: 160, height: 24, href: "/deep", runs: [{ start: 0, end: 3, href: "/inner" }] }] }, { type: "text", id: "u", text: "Olá mundo", x: 20, y: 20, width: 160, height: 24 }] } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "card", x: 0, y: 0, width: 300, height: 200, href: "/card", children: [{ type: "text", id: "t", text: "Olá mundo", x: 20, y: 20, width: 160, height: 24, runs: [{ start: 0, end: 3, href: "/inner" }] }, { type: "text", id: "h", text: "Olá mundo", x: 20, y: 20, width: 160, height: 24, visible: false, runs: [{ start: 0, end: 3, href: "/hidden" }] }] } }]],
];

const structureCases = [
  ["free", "group", { ids: ["e1", "r1"], id: "g", name: "Par" }],
  ["free", "group", { ids: ["t1"], id: "g" }],
  ["free", "group", { ids: [] }],
  ["free", "group", { ids: ["zz", "r1", "yy"] }],
  ["free", "group", { ids: ["board", "r1"] }],
  ["card", "group", { ids: ["title"] }],
  ["paged", "group", { ids: ["pg1"] }],
  ["grouped", "ungroup", { ids: ["g1"] }],
  ["paged", "ungroup", { ids: ["g2", "g1", "g2"] }],
  ["grouped", "ungroup", { ids: ["r1"] }],
  ["grouped", "ungroup", { ids: ["nope"] }],
  ["grouped", "ungroup", { ids: [] }],
  ["free", "page", { id: "pn", name: "Nova", firstId: "pf" }],
  ["empty", "page", { id: "pn" }],
  ["paged", "page", { id: "pn" }],
  ["card", "duplicate", { ids: ["card"] }],
  ["sprites", "duplicate", { ids: ["hero"], offset: 10 }],
  ["sprites", "duplicate", { ids: ["hero-ink"] }],
  ["sprites", "duplicate", { ids: ["night"], offset: 5 }],
  ["card", "duplicate", { ids: ["card"], place: "right" }],
  ["card", "duplicate", { ids: ["card"], place: "below" }],
  ["paged", "duplicate", { ids: ["f2"], place: "right" }],
  ["card", "duplicate", { ids: ["card"], offset: 0, scale: 2, props: { fill: "#101010" } }],
  ["card", "duplicate", { ids: ["card"], parentId: null, offset: -12.5 }],
  ["card", "duplicate", { ids: ["card", "title", "card"] }],
  ["card", "duplicate", { ids: ["title", "bar"], offset: 10, scale: 0.5 }],
  ["themed", "duplicate", { ids: ["t-light"], offset: 680, props: { mode: "dark", name: "Tema dark" } }],
  ["free", "duplicate", { ids: ["e1", "r1"], scale: 1.5 }],
  ["free", "duplicate", { ids: ["p1"], scale: 2 }],
  ["grouped", "duplicate", { ids: ["g1"], scale: 2, offset: 5 }],
  ["paged", "duplicate", { ids: ["board"], parentId: "pg2", offset: 0 }],
  ["comp", "duplicate", { ids: ["i1"], scale: 2 }],
  ["comp", "duplicate", { ids: ["i1", "i2"], props: { name: "Cópia" } }],
  ["diagram", "duplicate", { ids: ["box"] }],
  ["diagram", "duplicate", { ids: ["box", "start"], scale: 2 }],
  ["diagram", "duplicate", { ids: ["start", "ask", "yes"], offset: 0 }],
  ["diagram", "duplicate", { ids: ["gq"], props: { opacity: 0.5 } }],
  ["diagram", "duplicate", { ids: ["flow"], scale: 0.5 }],
  ["diagram", "duplicate", { ids: ["flowi"], scale: 2 }],
  ["diagram", "duplicate", { ids: ["flowi", "flow"] }],
  ["diagram", "duplicate", { ids: ["k1"] }],
  ["paged", "duplicate", { ids: ["pg1"] }],
  ["comp", "duplicate", { ids: [copyId("i1", "lbl")] }],
  ["card", "duplicate", { ids: [] }],
  ["card", "duplicate", { ids: ["card", "zz", "yy"] }],
  ["card", "duplicate", { ids: ["card"], scale: 0 }],
  ["card", "duplicate", { ids: ["card"], scale: -2 }],
  ["card", "duplicate", { ids: ["card"], props: { id: "x", children: [] } }],
  ["card", "duplicate", { ids: ["card"], props: { width: 5 } }],
  ["card", "duplicate", { ids: ["card"], parentId: "nope" }],
  ["free", "repeat", { id: "r1", count: 6, mode: "radial", rotate: true }],
  ["free", "repeat", { id: "e1", count: 4, mode: "radial", angle: 90, rotate: true, center: { x: 200, y: 150 } }],
  ["free", "repeat", { id: "r1", count: 3, mode: "radial", angle: -180, center: { x: 100.5, y: 75.25 } }],
  ["grouped", "repeat", { id: "g1", count: 3, mode: "radial", angle: 270 }],
  ["free", "repeat", { id: "p1", count: 3, mode: "linear", step: { x: 30, y: 12.5 } }],
  ["free", "repeat", { id: "r1", count: 2, mode: "linear", step: { y: 40 } }],
  ["free", "repeat", { id: "r1", count: 5, mode: "grid", columns: 2, gap: 6 }],
  ["free", "repeat", { id: "e1", count: 4, mode: "grid", columns: 2, rows: 2 }],
  ["free", "repeat", { id: "board", count: 2, mode: "linear", step: { x: 500, y: 0 } }],
  ["free", "repeat", { id: "r1", count: 1, mode: "radial" }],
  ["free", "repeat", { id: "r1", count: 2.5, mode: "linear", step: { x: 1, y: 1 } }],
  ["free", "repeat", { id: "r1", count: 3, mode: "spiral" }],
  ["free", "repeat", { id: "zz", count: 3, mode: "radial" }],
  ["free", "repeat", { id: "board", count: 3, mode: "radial" }],
  ["free", "repeat", { id: "t1", count: 3, mode: "radial" }],
  ["free", "repeat", { id: "r1", count: 3, mode: "radial", center: { x: 50, y: 55 } }],
  ["free", "repeat", { id: "r1", count: 3, mode: "radial", angle: 0 }],
  ["free", "repeat", { id: "r1", count: 3, mode: "linear" }],
  ["free", "repeat", { id: "r1", count: 3, mode: "linear", step: { x: 0, y: 0 } }],
  ["free", "repeat", { id: "r1", count: 3, mode: "linear", step: { x: 1 }, angle: 90 }],
  ["free", "repeat", { id: "r1", count: 3, mode: "grid" }],
  ["free", "repeat", { id: "r1", count: 5, mode: "grid", columns: 2, rows: 2 }],
  ["free", "repeat", { id: "r1", count: 3, mode: "grid", columns: 2, rows: 0 }],
  ["free", "repeat", { id: "t1", count: 3, mode: "grid", columns: 2 }],
  ["free", "align", { ids: ["r1", "e1"], edge: "left" }],
  ["free", "align", { ids: ["r1"], edge: "left" }],
  ["free", "align", { ids: ["r1", "e1"], edge: "sideways" }],
  ["card", "align", { ids: ["title", "bar"], edge: "top" }],
  ["free", "distribute", { ids: ["r1", "e1", "t1"], axis: "horizontal" }],
  ["free", "distribute", { ids: ["r1", "e1"], axis: "vertical" }],
  ["free", "wrap", { ids: ["e1", "r1"], id: "wf", name: "Quadro" }],
  ["free", "wrap", { ids: ["p1"], id: "wp" }],
  ["card", "wrap", { ids: ["title"], id: "wt" }],
  ["free", "reveal", { kind: "hidden" }],
  ["free", "reveal", { kind: "locked", pageId: "nope" }],
  ["combo", "combine", { operations: [{ op: "union", ids: ["disc", "dome"], as: "body" }, { op: "subtract", ids: ["body", "hole"] }], id: "ring", name: "Ring" }],
  ["combo", "combine", { operations: [{ op: "subtract", ids: ["disc", "hole"], as: "ring" }, { op: "union", ids: ["ring", "clip"] }], id: "m", style: "last" }],
  ["combo", "combine", { ids: ["disc", "dome"], operation: "union", style: { from: "dome", fill: "#112233" }, id: "st" }],
  ["combo", "combine", { ids: ["disc", "dome"], operation: "union", style: "sideways" }],
  ["combo", "combine", { operations: [{ op: "union", ids: ["disc", "dome"], as: "u" }, { op: "subtract", ids: ["hole", "u"] }] }],
  ["free", "combine", { ids: ["r1", "e1"], operation: "union", id: "cu" }],
  ["free", "combine", { ids: ["r1", "e1"], operation: "subtract", id: "cs" }],
  ["free", "combine", { ids: ["r1"], operation: "union" }],
];
const structure = structureCases.map(([docName, kind, args]) => {
  const d = docs[docName];
  const r = err(() => {
    if (kind === "group") {
      const p = groupOps(d, args.ids, { id: args.id, name: args.name });
      return { ops: p.ops, id: p.id };
    }
    if (kind === "ungroup") return ungroupOps(d, args.ids);
    if (kind === "duplicate") {
      const p = duplicateOps(d, args.ids, args);
      return { ops: p.ops, map: p.map };
    }
    if (kind === "repeat") {
      const p = repeatOps(d, args.id, args);
      return { ops: p.ops, map: p.map };
    }
    if (kind === "combine") {
      const p = combinePathsOps(d, args);
      return { ops: p.ops, id: p.id };
    }
    if (kind === "align") return alignOps(d, args.ids, args.edge);
    if (kind === "distribute") return distributeOps(d, args.ids, args.axis);
    if (kind === "wrap") {
      const p = wrapOps(d, args.ids, { id: args.id, name: args.name });
      return { ops: p.ops, id: p.id };
    }
    if (kind === "reveal") {
      const p = revealOps(d, args.kind, args.pageId);
      return { ops: p.ops, released: p.ids };
    }
    const p = addPageOps(d, { id: args.id, name: args.name, firstId: args.firstId });
    return { ops: p.ops, id: p.id };
  });
  if (!r.ok) return { doc: docName, kind, args, ok: false, error: r.error };
  const applied = err(() => applyOps(d, r.value.ops));
  const pairs = Object.entries(r.value.map ?? {});
  const derived = applied.ok
    ? Object.values(applied.value.doc.nodes).flatMap((n) =>
        typeof n.sourceId === "string" ? pairs.filter(([, to]) => n.id === copyId(to, n.sourceId)).map(([from, to]) => [n.id, `@${from}~${n.sourceId}`]) : [])
    : [];
  const stable = (text) => [...derived, ...pairs.map(([from, to]) => [to, `@${from}`])].reduce((acc, [from, to]) => acc.split(from).join(to), text);
  return {
    doc: docName, kind, args, ok: true, ops: stable(JSON.stringify(r.value.ops)), id: r.value.id, released: r.value.released,
    result: applied.ok ? stable(json(applied.value.doc)) : undefined, applyError: applied.ok ? undefined : stable(applied.error),
  };
});

opCases.push(
  ["comp", [DS(dsFull)]],
  ["comp", [DS(dsFull), DS(null)]],
  ["comp", [DS({})]],
  ["comp", [DS({ pages: ["board", "pg-missing"], groups: [{ name: "Só o selo", components: ["badge"] }] })]],
  ["comp", [DS({ rules: [{ id: "a", text: "x" }, { id: "a", text: "y" }] })]],
  ["comp", [DS({ rules: [{ id: "s", text: "x", check: { kind: "scale", props: ["gap"] } }] })]],
  ["comp", [DS({ rules: [{ id: "bad id", text: "x" }] })]],
  ["comp", [DS({ rules: [{ id: "k", text: "x", check: { kind: "token-only", props: ["width"] } }] })]],
  ["comp", [DS({ rules: [{ id: "k", text: "", check: { kind: "nope" } }] })]],
  ["themed", [{ op: "set_tokens", tokens: { "font.body": "Inter", "space.2": 8 }, collection: "space" }, DS({ rules: dsFull.rules.slice(2, 4) })]],
  ["paged", [DS({ pages: ["pg2"] })]],
  ["empty", [{ op: "set_tokens", tokens: { "lib.ink": "#112233", "lib.gap": 8 }, library: { libraryId: "lib1", version: 2 } }]],
  ["empty", [{ op: "set_tokens", tokens: { ink: "#112233" }, type: "color" }, { op: "set_tokens", tokens: { ink: "#112234" }, library: { libraryId: "lib1", version: 3 } }, { op: "set_tokens", tokens: { ink: "#112235" }, library: null }]],
  ["empty", [{ op: "set_tokens", tokens: { ink: "#112233" }, library: { libraryId: "lib1", version: 1 } }, { op: "set_tokens", tokens: { ink: null } }]],
  ["empty", [{ op: "set_tokens", tokens: { ink: "#1" }, library: { libraryId: "", version: 0 } }]],
  ["empty", [{ op: "create", node: { type: "page", id: "sys", name: "Libraries", system: "libraries" } }, { op: "create", parentId: "sys", node: { type: "frame", id: "cp", component: true, libraryRef: { libraryId: "lib1", key: "btn", version: 2 } } }]],
  ["empty", [{ op: "create", node: { type: "page", id: "sys", name: "Libraries", system: "other" } }]],
  ["themed", [
    { op: "set_tokens", tokens: { "space.4": 4, "space.8": 8, "font.body": "Inter", red: "#ee4a35", ink: "#1d1a1f" }, collection: "space" },
    { op: "create", node: { type: "frame", id: "dsA", name: "Save Button", width: 120, height: 40, fill: "#EE4A35", radius: [4, 6, 0, "$space.4"], stroke: { color: "#abc", width: 3 }, shadow: { x: 0, y: 2, blur: 4, color: "#00000033" }, layout: { mode: "row", gap: 7, padding: [4, 8, 13, 0] } } },
    { op: "create", parentId: "dsA", node: { type: "text", id: "dsT", text: "Go", fontFamily: "'Comic Sans MS', cursive", color: "$ink", fontSize: 15, runs: [{ start: 0, end: 1, color: "rgb(1,2,3)", fontSize: 9 }] } },
    { op: "create", node: { type: "frame", id: "dsB", name: "Hug", width: 10, height: 10, fill: "$ink", layout: { mode: "column", gap: "$space.4", padding: 12 } } },
    DS({ rules: [
      ...dsFull.rules.slice(0, 4),
      { id: "r7", text: "Raios e sombras de tokens.", check: { kind: "token-only", props: ["radius", "shadow", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "fontFamily"] } },
      { id: "r8", text: "Escala por lista.", check: { kind: "scale", props: ["strokeWidth", "radius", "fontSize"], tokens: ["space.4", "space.8", "nope"] } },
    ] }),
  ]],
  // Unified canonical ops + $ref + field hints parity cases
  ["empty", [{ op: "update_document", name: "Unified", assets: { logo: "data:image/png;base64,iVBORw0KGgo=" }, designSystem: { pages: ["p1"] } }]],
  ["empty", [{ op: "update_document" }]],
  ["free", [{ op: "group", id: "grouped", ids: ["r1", "t1"] }, { op: "group", action: "ungroup", ids: ["grouped"] }]],
  ["free", [{ op: "group", action: "wrap", id: "wrapped", ids: ["r1", "t1"] }]],
  ["free", [{ op: "arrange", action: "align", ids: ["r1", "t1"], edge: "left" }]],
  ["free", [{ op: "arrange", action: "align", ids: ["r1", "t1"], axis: "horizontal" }]],
  ["free", [{ op: "arrange", action: "distribute", ids: ["r1", "t1"], axis: "horizontal" }]],
  ["themed", [{ op: "detach", target: "tokens", ids: ["box"], fields: ["fill"] }]],
  ["free", [{ op: "convert", to: "frame", id: "r1" }, { op: "convert", to: "shape", id: "r1", shape: "rect" }]],
  ["free", [{ op: "convert", to: "path", ids: ["r1"] }]],
  ["free", [{ op: "update", ids: ["r1", "t1"], props: { opacity: 0.5 } }]],
  ["free", [{ op: "delete", ids: ["r1", "missing_id"], ignoreMissing: true }]],
  ["free", [{ op: "update", id: "r1", props: { visible: false } }, { op: "update", id: "t1", props: { locked: true } }, { op: "reveal", kind: "all" }]],
  ["empty", [
    { op: "create", ref: "card", node: { type: "frame", id: "c_id", width: 200, height: 100, children: [{ type: "rect", id: "b_id", ref: "box", width: 40, height: 40 }] } },
    { op: "create", parentId: "$ref:card", ref: "lbl", node: { type: "text", id: "t_id", text: "Hi" } },
    { op: "update", ids: ["$ref:box", "$ref:lbl"], props: { opacity: 0.8 } },
    { op: "create", parentId: "$ref:card", node: { type: "connector", id: "conn_id", from: { nodeId: "$ref:box" }, to: { nodeId: "$ref:lbl" } } },
  ]],
  ["empty", [{ op: "update", id: "$ref:missing", props: { opacity: 0.5 } }]],
  ["empty", [{ op: "create", ref: "dup", node: { type: "rect", id: "a", width: 10, height: 10 } }, { op: "create", ref: "dup", node: { type: "rect", id: "b", width: 10, height: 10 } }]],
  ["empty", [{ op: "create", node: { type: "rect", id: "r_bad", width: 10, height: 10, cornerRadius: 8 } }]],
  ["empty", [{ op: "create", node: { type: "frame", id: "f_bad", width: 10, height: 10, align: "center" } }]],
  ["free", [{ op: "update", id: "r1", props: { opacit: 0.5 } }]],
);

const opResults = opCases.map(([docName, ops]) => {
  const r = err(() => applyOps(docs[docName], ops));
  return r.ok
    ? { doc: docName, ops, ok: true, result: json(r.value.doc), inverse: JSON.stringify(r.value.inverse), created: r.value.created }
    : { doc: docName, ops, ok: false, error: r.error };
});

const zodCases = [{ op: "x" }, { op: "update", id: 1, props: {} }, 5, { op: "create", node: { type: "rect" }, index: -1 },
  { op: "set_tokens", tokens: { "a b": 1, ok: true } }, { op: "restore", nodes: [{ type: "zz" }], rootId: "a", parentId: null, index: 0 },
  { op: "rename_document", name: "x".repeat(201) }, { op: "move", id: "a", parentId: 3 }, { op: "group", ids: [] }, { op: "ungroup" },
  { op: "add_page", name: 3 }, { op: "move", id: "a", parentId: null, index: "sideways" }, { op: "move", id: "a", parentId: null, index: 1.5 },
  { op: "move", id: "a", parentId: null, index: 0 }, { op: "move", id: "a", parentId: null, index: "front" },
  { op: "set_design_system" }, { op: "set_design_system", designSystem: { rules: [{ id: "r", text: "t", check: { kind: "scale", props: [] } }] } },
  { op: "set_design_system", designSystem: { groups: [{ name: "", components: [1] }], pages: "x" } },
  { op: "update_document", name: "" }, { op: "arrange", action: "bogus", ids: ["a", "b"] }, { op: "convert", to: "bogus", id: "a" },
  { op: "create", ref: "__proto__", node: { type: "rect" } }, { op: "create", ref: "bad ref!", node: { type: "rect" } }];
const diagramCases = [
  ["empty", { nodes: [{ id: "a", text: "A" }, { id: "b", shape: "note" }, { id: "c", shape: "diamond", width: 100, height: 100 }], edges: [{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: "a", to: "c" }, { from: "c", to: "a", id: "back" }] }],
  ["empty", { nodes: [{ id: "p", shape: "parallelogram", x: 0, y: 0, width: 160, height: 80 }, { id: "e", shape: "ellipse", x: 300, y: 0, width: 160, height: 80 }, { id: "cy", shape: "cylinder", x: 0, y: 200 }, { id: "cl", shape: "cloud", x: 300, y: 200 }], edges: [{ from: "p", to: "e", route: "straight" }] }],
  ["empty", { direction: "right", gap: 30, x: 10, y: 20, nodes: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d", x: 5, y: 6 }], edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }, { from: "a", to: "a" }] }],
  ["free", { nodes: [{ id: "a", text: "x" }], edges: [{ from: "a", to: "r1", fromSide: "left", toSide: "bottom", route: "straight", dashed: true }] }],
  ["free", { parentId: "board", nodes: [{ id: "a" }] }],
  ["paged", { nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b", id: "ab" }, { from: "a", to: "b", id: "ab" }] }],
  ["diagram", { nodes: [{ id: "x" }], edges: [{ from: "x", to: "start" }, { from: "x", to: "start" }] }],
  ["empty", { nodes: [] }],
  ["free", { nodes: [{ id: "r1" }] }],
  ["empty", { nodes: [{ id: "a" }, { id: "a" }] }],
  ["empty", { nodes: [{ id: "a" }], edges: [{ from: "a", to: "zz" }] }],
  ["free", { parentId: "r1", nodes: [{ id: "a" }] }],
  ["free", { parentId: "nope", nodes: [{ id: "a" }] }],
  ["empty", { nodes: [{ id: "" }] }],
  ["diagram", { relayout: true, nodes: [{ id: "yes", x: 10, y: 420 }] }],
  ["diagram", { relayout: true, nodes: [{ id: "start" }] }],
  ["diagram", { relayout: true, nodes: [{ id: "memo", y: 40 }, { id: "fresh", text: "N" }], edges: [{ from: "fresh", to: "memo" }] }],
  ["diagram", { relayout: true, nodes: [{ id: "ask-to-yes" }] }],
  ["free", { relayout: true, nodes: [{ id: "r1", x: 4, y: 8 }] }],
];
const diagrams = diagramCases.map(([docName, input]) => {
  const r = err(() => diagramOps(docs[docName], input));
  if (!r.ok) return { doc: docName, input, ok: false, error: r.error };
  const applied = err(() => applyOps(docs[docName], r.value.ops));
  return { doc: docName, input, ok: true, plan: JSON.stringify(r.value), result: applied.ok ? json(applied.value.doc) : undefined, applyError: applied.ok ? undefined : applied.error };
});
const outlines = [
  ...["rect", "ellipse", "diamond", "triangle", "cylinder", "parallelogram", "cloud", "note"].flatMap((shape) => [
    { shape, width: 160, height: 80, radius: 8, stroke: { color: "#000", width: 2 } },
    { shape, width: 30.5, height: 10, radius: 40 },
    { shape, width: 1, height: 1, radius: 0, stroke: { color: "#000", width: 5 } },
  ]),
].map((n) => ({ n, out: shapeOutline(n) }));

const zodResults = zodCases.map((input) => ({ input, error: Op.safeParse(input).error?.message ?? null }));

const history = (() => {
  const h = new History(docs.card);
  const steps = [];
  const snap = (label) => steps.push({ label, doc: json(h.doc), canUndo: h.canUndo, canRedo: h.canRedo });
  h.apply([{ op: "update", id: "title", props: { text: "A" } }], "user", "a");
  snap("apply a");
  h.apply([{ op: "delete", id: "bar" }, { op: "set_tokens", tokens: { ink: "#111" } }], "agent", "b");
  snap("apply b");
  h.undo();
  snap("undo");
  h.undo();
  snap("undo 2");
  h.redo();
  snap("redo");
  h.apply([{ op: "move", id: "title", parentId: null }], "user", "c");
  snap("apply c (clears redo)");
  h.undo();
  snap("undo c");
  return steps;
})();

const DOC_KEYS = ["format", "id", "name", "tokens", "modes", "tokenMeta", "rootIds", "nodes"];
const topLevelOrder = (d) => Object.fromEntries([...DOC_KEYS.filter((k) => k in d).map((k) => [k, d[k]]), ...Object.entries(d).filter(([k]) => !DOC_KEYS.includes(k))]);
const viewDocs = { ...Object.fromEntries(Object.entries(docs).map(([k, d]) => [k, d])) };
opResults.forEach((r, i) => {
  if (r.ok) viewDocs[`op${i}`] = topLevelOrder(JSON.parse(r.result));
});
const views = Object.entries(viewDocs).map(([name, doc]) => {
  const ids = Object.keys(doc.nodes);
  return {
    name,
    doc: json(doc),
    outline: outline(doc),
    outlineDepth0: outline(doc, { depth: 0 }),
    outlineDepth1: outline(doc, { depth: 1 }),
    lint: JSON.stringify(lintDocument(doc)),
    designSystem: JSON.stringify(describeDesignSystem(doc)),
    lintRoots: Object.fromEntries(doc.rootIds.map((id) => [id, JSON.stringify(lintDocument(doc, { rootId: id }))])),
    html: renderHTML(doc).html,
    htmlRoots: Object.fromEntries(doc.rootIds.map((id) => [id, renderHTML(doc, { rootId: id, background: "transparent" }).html])),
    htmlPages: Object.fromEntries(doc.rootIds.filter((id) => doc.nodes[id].type === "page").map((id) => [id, renderHTML(doc, { rootId: id }).html])),
    react: Object.fromEntries(ids.map((id) => {
      const r = err(() => exportReact(doc, id));
      return [id, r.ok ? r.value : `ERROR: ${r.error}`];
    })),
    htmlVars: renderHTML(doc, { cssVariables: true }).html,
    htmlVarsRoots: Object.fromEntries(ids.map((id) => [id, renderHTML(doc, { rootId: id, cssVariables: true }).html])),
    reactVars: Object.fromEntries(ids.map((id) => {
      const r = err(() => exportReact(doc, id, { cssVariables: true }));
      return [id, r.ok ? r.value : `ERROR: ${r.error}`];
    })),
    tailwind: Object.fromEntries(ids.map((id) => {
      const r = err(() => exportTailwind(doc, id));
      return [id, r.ok ? r.value : `ERROR: ${r.error}`];
    })),
    tailwindVars: Object.fromEntries(doc.rootIds.map((id) => {
      const r = err(() => exportTailwind(doc, id, { cssVariables: true }));
      return [id, r.ok ? r.value : `ERROR: ${r.error}`];
    })),
    tailwindHtml: renderTailwindHTML(doc).html,
    tailwindHtmlVars: renderTailwindHTML(doc, { cssVariables: true }).html,
    tailwindHtmlRoots: Object.fromEntries(doc.rootIds.map((id) => [id, renderTailwindHTML(doc, { rootId: id, cssVariables: true }).html])),
    cssModules: Object.fromEntries(doc.rootIds.map((id) => {
      const r = err(() => exportCssModules(doc, id));
      return [id, r.ok ? JSON.stringify(r.value) : `ERROR: ${r.error}`];
    })),
    cssModulesVars: Object.fromEntries(doc.rootIds.map((id) => {
      const r = err(() => exportCssModules(doc, id, { cssVariables: true }));
      return [id, r.ok ? JSON.stringify(r.value) : `ERROR: ${r.error}`];
    })),
    angular: Object.fromEntries(doc.rootIds.map((id) => {
      const r = err(() => exportAngular(doc, id));
      return [id, r.ok ? JSON.stringify(r.value) : `ERROR: ${r.error}`];
    })),
    angularVars: Object.fromEntries(doc.rootIds.map((id) => {
      const r = err(() => exportAngular(doc, id, { cssVariables: true }));
      return [id, r.ok ? JSON.stringify(r.value) : `ERROR: ${r.error}`];
    })),
    svelte: Object.fromEntries(doc.rootIds.map((id) => {
      const r = err(() => exportSvelte(doc, id));
      return [id, r.ok ? JSON.stringify(r.value) : `ERROR: ${r.error}`];
    })),
    svelteVars: Object.fromEntries(doc.rootIds.map((id) => {
      const r = err(() => exportSvelte(doc, id, { cssVariables: true }));
      return [id, r.ok ? JSON.stringify(r.value) : `ERROR: ${r.error}`];
    })),
    frameworkHtml: renderFrameworkHTML(doc).html,
    frameworkHtmlVars: renderFrameworkHTML(doc, { cssVariables: true }).html,
    describe: Object.fromEntries(ids.map((id) => [id, describeNode(doc.nodes[id])])),
    style: Object.fromEntries(ids.map((id) => [id, cssToString(nodeStyle(doc, doc.nodes[id]))])),
    find: {
      text: queryNodes(doc, { type: "text" }).map((n) => n.id),
      nameA: queryNodes(doc, { name: "A", limit: 3 }).map((n) => n.id),
      textE: queryNodes(doc, { text: "E" }).map((n) => n.id),
      within: doc.rootIds[0] ? queryNodes(doc, { within: doc.rootIds[0] }).map((n) => n.id) : [],
    },
  };
});

const pathCases = [
  "m10 10 20 0 h10 v10 c0 10 10 10 10 0 s10 -10 10 0 q5 5 10 0 t10 0 z",
  "M0,0A5 5 0 1110 0L.5.5-1e1-2",
  "L 0 0", "M0 0 C 1 2 3", "M0 0 X 1", "M0 0 Z 4", "M0 0 A 1 1 0 2 0 3 3", "M0 0 L 1 1 url(#x)", "M0 0 C 0 -10 10 -10 10 0",
  "M0 0 C 0 -40 100 -40 100 0", "M0 0 Q 50 100 100 0", "M0 50 A 50 50 0 0 1 100 50", "M10 10 A 30 20 45 1 0 80 60 Z",
  "M0 0 L 1e8 0", "", "   ", "M 1. 2.5e1 l -3.25 .75 Z m 5 5 h 1", "M0 0 A 0 5 0 0 1 10 10", "M0 0 L 3 4 5", "M0 0 L 1 1",
  "M12 2 C 6.48 2 2 6.48 2 12 s 4.48 10 10 10 10 -4.48 10 -10 S 17.52 2 12 2 z",
];
const paths = pathCases.map((d) => {
  const e = pathError(d);
  if (e) return { d, error: e };
  const segs = parsePath(d);
  return { d, normalized: serializePath(segs), bounds: pathBounds(segs), cmds: segs.map((s) => s.cmd).join("") };
});

const colors = ["#fff", "#ffffff80", "#abcd", "rgb(1, 2, 3)", "rgba(10 20 30 / 50%)", "rgba(1,2,3,0.25)", "white", " Black ", "transparent",
  "#12345", "linear-gradient(red, blue)", "hsl(1 2 3)", "red", "oklch(0.7 0.15 30)", "oklch(62% 50% 40 / 50%)",
  "color(srgb 1 0 0)", "color(display-p3 1 0 0)", "color-mix(in srgb, red 25%, blue)", "color-mix(in oklch, white, black)",
  "color-mix(in display-p3, #fff, #000 25%)", "oklch(from red l c h)"].map((c) => ({ c, rgba: parseColor(c) ?? null }));
const contrast = [["#777777", "#ffffff"], ["#000000", "#ffffff"], ["#c43d27", "#fbf8f4"]].map(([a, b]) => ({ a, b, ratio: contrastRatio(parseColor(a), parseColor(b)), fixed: contrastRatio(parseColor(a), parseColor(b)).toFixed(2) }));

const badDocs = [
  {},
  { format: "paprika/2", id: "x" },
  { format: "paprika/1", id: "x", rootIds: ["a"] },
  { format: "paprika/1", id: "x", nodes: { a: { type: "rect", id: "a" } } },
  { format: "paprika/1", id: "x", rootIds: ["a", "a"], nodes: { a: { type: "rect", id: "a" } } },
  { format: "paprika/1", id: "x", rootIds: ["a"], nodes: { a: { type: "rect", id: "a", parentId: "z" } } },
  { format: "paprika/1", id: "x", tokens: { "bad key": 1, ok: [] } },
].map((input) => {
  const r = err(() => parseDocument(input));
  return { input, ok: r.ok, error: r.ok ? undefined : r.error, doc: r.ok ? json(r.value) : undefined };
});

function rng(seed) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
}
const randomRuns = [];
const runBase = (run) => (run < 25 ? (run % 2 ? "demo" : "bezier") : run >= 45 ? "diagram" : run >= 35 ? "comp" : run % 2 ? "paged" : "grouped");
for (let run = 0; run < 52; run++) {
  const rand = rng(run + 1);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const h = new History(docs[runBase(run)]);
  const extra = run >= 25;
  const steps = [];
  let n = 0;
  for (let k = 0; k < 20; k++) {
    const ids = Object.keys(h.doc.nodes);
    const frames = ids.filter((id) => (extra ? ["frame", "group", "page"] : ["frame"]).includes(h.doc.nodes[id].type));
    const r = rand();
    let step;
    if (r < 0.12) step = { kind: "undo" };
    else if (r < 0.2) step = { kind: "redo" };
    else {
      const id = pick(ids);
      const ops = [];
      const count = 1 + Math.floor(rand() * 3);
      for (let j = 0; j < count; j++) {
        const t = rand();
        if (t < 0.25) ops.push({ op: "create", parentId: rand() < 0.7 ? pick(frames) ?? null : null, ...(rand() < 0.3 ? { index: Math.floor(rand() * 4) } : {}),
          node: pick([{ type: "rect", id: `n${run}_${n++}`, width: Math.round(rand() * 200), fill: pick(["#ff0000", "$brand", "$paper", "rgba(0,0,0,0.5)"]) },
            { type: "text", id: `n${run}_${n++}`, text: pick(["Olá", "", "Texto longo ".repeat(8)]), fontSize: pick([10, 16, 24, "$text.md"]), color: pick(["$ink", "#777", "#fff"]) },
            { type: "path", id: `n${run}_${n++}`, d: pick(["M0 0 L10 10", "M0 0 C 0 -40 100 -40 100 0", "M0 0 Q 50 100 100 0 Z", "M0 0 C 1"]) },
            { type: "frame", id: `n${run}_${n++}`, layout: { mode: pick(["row", "column", "none"]), gap: 4 }, children: [{ type: "ellipse", id: `n${run}_${n++}` }] },
            ...(extra ? [{ type: "group", id: `n${run}_${n++}`, children: [{ type: "rect", id: `n${run}_${n++}`, x: -7.5, y: 12, width: 9, height: 4, rotation: 15 }] },
              { type: "page", id: `n${run}_${n++}`, name: "Pg" }] : []),
            ...(run >= 45 ? [{ type: "shape", id: `n${run}_${n++}`, shape: pick(["rect", "ellipse", "diamond", "note"]), text: pick(["", "Oi", "Dois\nlinhas"]), x: Math.round(rand() * 400), y: Math.round(rand() * 300) },
              { type: "connector", id: `n${run}_${n++}`, from: { nodeId: pick(ids) }, to: pick([{ nodeId: pick(ids), side: pick(["auto", "top", "left"]) }, { x: 10, y: -20 }]), route: pick(["straight", "elbow"]) }] : [])]) });
        else if (t < 0.5) ops.push({ op: "update", id, props: pick([{ x: Math.round(rand() * 500) - 50 }, { name: "Renomeado" }, { fill: null }, { opacity: rand() }, { width: "fill" }, { visible: false }, { bogus: 1 },
          { index: pick(["front", "back", "forward", "backward"]) }, { index: Math.floor(rand() * 3) },
          ...(extra ? [{ y: -Math.round(rand() * 80) }, { rotation: Math.round(rand() * 90) }] : []),
          ...(run >= 35 ? [{ scale: pick([0.5, 2, 1.25]) }, { text: "Trocado" }, { color: "#00ff00" }, { component: true }, { instanceOf: pick(["btn", "badge"]) }] : [])]) });
        else if (run >= 35 && t < 0.55) ops.push(pick([{ op: "detach", ids: [pick(["i1", "i2", "i3", id])] },
          { op: "create", parentId: pick(frames) ?? null, node: { type: "frame", id: `n${run}_${n++}`, instanceOf: pick(["btn", "badge"]), scale: pick([1, 2]) } }]));
        else if (t < 0.65) ops.push({ op: "delete", id: pick(ids) });
        else if (t < 0.85) ops.push({ op: "move", id, parentId: rand() < 0.3 ? null : pick(frames) ?? null, ...(rand() < 0.5 ? { index: pick([0, 1, 2, "front", "back", "forward", "backward"]) } : {}) });
        else ops.push({ op: "set_tokens", tokens: { [pick(["brand", "ink", "novo", "10"])]: pick(["#123456", 12, null]) } });
      }
      step = { kind: "apply", ops };
    }
    const res = err(() => (step.kind === "undo" ? h.undo() : step.kind === "redo" ? h.redo() : h.apply(step.ops, "fuzz", "")));
    steps.push({ ...step, error: res.ok ? undefined : res.error, sha256: sha(json(h.doc)), canUndo: h.canUndo, canRedo: h.canRedo });
  }
  randomRuns.push({ base: runBase(run), steps });
}

const svgCases = [
  ['<svg viewBox="0 0 24 24" width="48" height="48"><path d="M2 2 L22 2 L12 20 Z" fill="#c43d27"/></svg>', {}],
  ['<svg xmlns="http://www.w3.org/2000/svg"><title>Ícone</title><rect x="1" y="2" width="30" height="20" rx="4" fill="#ff0000" stroke="#000" stroke-width="2"/><circle cx="10" cy="10" r="5" fill-opacity="0.5" fill="#00ff00"/></svg>', { x: 100, y: 50 }],
  ['<svg><g transform="rotate(30 10 10)" fill="blue"><rect width="20" height="10"/><ellipse cx="5" cy="5" rx="4" ry="2"/></g></svg>', {}],
  ['<svg><g id="grupo" opacity="0.5" transform="translate(5,5) scale(2)"><line x1="0" y1="0" x2="10" y2="10" stroke="red" stroke-linecap="round"/><polyline points="0,0 5,5 10,0" fill="none" stroke="#333" stroke-linejoin="bevel"/></g><polygon points="0 0 10 0 5 8" fill-rule="evenodd"/></svg>', { name: "Meu SVG" }],
  ['<svg><path d="M0 0 A10 10 0 0 1 20 0 A5 8 30 1 0 30 10 Z" transform="skewX(10) matrix(1 0 0 1 3 4)" stroke="currentColor"/></svg>', {}],
  ['<svg><defs><linearGradient id="g"/></defs><style>.a{fill:red}</style><rect width="10" height="10" fill="url(#g)" style="stroke: #123; stroke-width: 3"/><text>oi</text><image href="x.png"/><rect width="5" height="5" display="none"/><path d="M0 0 L" /><path d="M0 0 L5 5" clip-path="url(#c)" transform="bogus(1)"/></svg>', {}],
  ['<svg viewBox="10 10 100 50" width="200" height="200"><svg x="5" y="5"><rect x="10" y="10" width="20" height="20" rx="3" ry="6"/></svg><rect x="20" y="20" width="10" height="10" transform="scale(2 1)" rx="2"/></svg>', {}],
  ['<div>sem svg</div>', {}],
  ['<svg><g><g></g></g></svg>', {}],
  ['<svg opacity="0.4"><rect width="1" height="1" fill="rgba(1,2,3,0.5)" fill-opacity=".5" stroke="#abc" stroke-opacity="0.2"/></svg>', {}],
  ['<SVG><RECT WIDTH="4" HEIGHT="4" FILL="#fff"/><!-- c --><![CDATA[x]]><?pi?></SVG>', {}],
];
const htmlCases = [
  '<div style="display: flex; flex-direction: column; gap: 8px; padding: 16px 24px; background: #fff; border-radius: 8px; width: 320px"><h1>Título</h1><p style="color: #555; font-size: 14px; line-height: 20px">Um parágrafo <b>com negrito</b><br>e quebra.</p><button style="background: #c43d27; color: white; padding: 8px 16px; border-radius: 6px; text-align: center">Entrar</button><img src="https://x.test/a.png" width="40" height="30" alt="a"></div>',
  '<body><section class="x" style="position: absolute; left: 10px; top: 20px; width: 100px; height: 50px; opacity: 0.5; box-shadow: 0px 2px 4px 1px rgba(0,0,0,.2); border: 1px solid #ddd; transform: rotate(15deg)"><span style="font-weight: 600; letter-spacing: 1px; white-space: pre">  pre  texto </span></section><svg viewBox="0 0 10 10" width="20" height="20"><circle cx="5" cy="5" r="5"/></svg><script>x()</script></body>',
  '<div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap"><div style="flex: 1; height: 100%">a</div><div style="width: 50%; align-self: stretch">b</div><div style="width: max-content; font-size: 2em">c</div><img src="javascript:alert(1)"></div>',
  '<div style="display:flex; gap:8px"><span>Olá</span><span>mundo</span></div>',
  'texto solto',
  '',
  '<div data-paprika-type="rect" style="position:absolute;left:0px;top:0px;width:100px;height:80px;background:#fff;box-shadow:0px 8px 16px 0px #00000055, inset 0px 2px 4px 0px #4cc7d8;outline:2px dashed #4cc7d8;outline-offset:2px;filter:blur(1px) saturate(1.2) hue-rotate(15deg);backdrop-filter:blur(8px)"></div>',
  '<div style="display:flex; width:400px; gap:8px"><div style="width:80px; flex-grow:1; background:#eee">a</div><div style="flex-grow:2.5; background:#ddd">b</div><div style="flex:3 1 0%; background:#ccc">c</div><div style="flex:1; background:#bbb">d</div><div style="position:absolute; left:10px; top:10px; flex-grow:4">e</div><div style="flex:2; flex-grow:0">f</div></div>',
];
for (const [name, doc] of Object.entries(docs)) {
  htmlCases.push(renderHTML(doc).html);
  for (const id of doc.rootIds) htmlCases.push(renderHTML(doc, { rootId: id }).html);
  void name;
}
const htmlComputedCases = [
  `<style>.card{display:flex;gap:8px;background:#abcdef;width:120px;padding:4px;color:#112233}</style><div class="card"><span>Oi</span></div>`,
  `<style>:root{--accent:#c43d27;--pad:1rem;font-size:16px} .box{display:flex;flex-direction:column;padding:var(--pad);background:var(--bg, #ffffff)} #hero.box{background:#111111} .box > p{color:var(--accent);font-size:1.5rem} .box > p:hover{color:#00ff00} .box > p::after{content:"x"} .box > p + span{font-size:1.25em;color:#334455}</style><div id="hero" class="box" style="width:200px"><p>Title</p><span>Sub</span></div>`,
  `<style>.a{color:#111111 !important;padding-top:4px;padding-left:8px;border-width:2px;border-style:solid;border-color:#222222} [data-role="btn"]:not(.muted){background:#0055ff;color:#ffffff}</style><div class="a" style="color:#ff0000" data-role="btn">Go</div>`,
  `<style>@import url("https://evil.example/a.css"); @media screen { .ok { width: 80px; background: #eeeeee; } } @media (max-width: 600px) { .ok { width: 10px; } } .cycle { --x: var(--y); --y: var(--x); color: var(--x, #445566); }</style><link rel="stylesheet" href="https://evil.example/b.css"><script>window.pwn=1</script><div class="ok cycle">Safe</div>`,
];
const imports = {
  svg: svgCases.map(([src, opts]) => ({ src, opts, result: err(() => JSON.stringify(importSVG(src, opts))) })),
  html: htmlCases.map((src) => ({ src, result: err(() => JSON.stringify(importHTML(src, { x: src.length % 3, y: 0 }))) })),
  htmlComputed: htmlComputedCases.map((src) => ({ src, result: err(() => JSON.stringify(importHTML(src, { computed: true }))) })),
};
const fakeMeasure = (doc) => {
  const boxes = {};
  const lines = {};
  Object.keys(doc.nodes).forEach((id, i) => {
    if (i % 7 === 6) return;
    boxes[id] = [i * 10.123, i * 5.5, 50 + i, 20 + i / 3];
    const n = doc.nodes[id];
    if ((n.type === "text" || n.type === "shape") && i % 2) lines[id] = [{ t: n.text.slice(0, 5), x: 1.5, y: 12.25 }, { t: "<&>", x: 0, y: 30 }];
  });
  return { boxes, lines };
};
const svgExports = Object.entries(docs).map(([name, doc]) => {
  const targets = [undefined, ...Object.keys(doc.nodes)];
  const measure = fakeMeasure(doc);
  return {
    name,
    plain: Object.fromEntries(targets.map((id) => [id ?? "", err(() => JSON.stringify(exportSVG(doc, { rootId: id })))])),
    measured: Object.fromEntries(targets.map((id) => [id ?? "", err(() => JSON.stringify(exportSVG(doc, { rootId: id, measure })))])),
    measure: JSON.stringify(measure),
  };
});

const tailwindMapCases = [
  ["boxSizing", "border-box"], ["boxSizing", "content-box"], ["boxSizing", "initial"], ["position", "absolute"], ["position", "weird"],
  ["left", "0px"], ["top", "calc(1px + 2px)"], ["width", "100%"], ["width", "fit-content"], ["width", "320px"], ["height", "auto"],
  ["minWidth", "0"], ["minHeight", "0px"], ["minWidth", "10px"], ["maxWidth", "50%"], ["maxHeight", "9px"], ["flex", "1 1 0"],
  ["flexShrink", 0], ["flexShrink", 2], ["flexGrow", 1], ["flexGrow", "2"], ["alignItems", "center"], ["alignItems", "weird"],
  ["alignSelf", "auto"], ["justifyContent", "space-evenly"], ["flexDirection", "column-reverse"], ["flexWrap", "wrap"], ["flexWrap", "wrap-reverse"],
  ["gap", "8px"], ["padding", "16px"], ["padding", "1px 2px"], ["padding", "1px 2px 3px 4px"], ["padding", "1px 2px 3px"], ["padding", "  4px  "],
  ["margin", 0], ["margin", "auto"], ["display", "none"], ["display", "table"], ["opacity", 0.5], ["transform", "rotate(-12.5deg)"], ["transform", "scale(2)"],
  ["background", "var(--bg)"], ["background", "rgba(0, 0, 0, 0.5)"], ["backgroundColor", "#fff"], ["border", "1px solid #c43d27"], ["border", "2px dashed red"],
  ["border", "1px groove red"], ["border", "thin solid red"], ["borderRadius", "50%"], ["boxShadow", "0px 2px 4px 0px rgba(0,0,0,.2)"],
  ["filter", "drop-shadow(0px 1px 2px #000)"], ["filter", "blur(2px)"], ["overflow", "hidden"], ["overflow", "clip"], ["color", "#111"],
  ["fontFamily", "Inter, sans-serif"], ["fontFamily", "a_b c"], ["fontFamily", "a]b"], ["fontFamily", "a;b"], ["fontSize", "16px"], ["fontWeight", "normal"],
  ["fontWeight", "bold"], ["fontWeight", 600], ["lineHeight", 1.4], ["letterSpacing", "0.5px"], ["textAlign", "justify"], ["textAlign", "weird"],
  ["whiteSpace", "pre-wrap"], ["overflowWrap", "anywhere"], ["overflowWrap", "break-word"], ["overflowWrap", "normal"], ["objectFit", "scale-down"],
  ["objectFit", "weird"], ["unknownProp", "1"],
  ["gridTemplateColumns", "minmax(0, 1fr) 240px auto"], ["gridTemplateRows", "auto var(--row\\.h)"], ["columnGap", "8px"], ["rowGap", "var(--g)"],
  ["gridColumn", "2 / span 3"], ["gridColumn", "span 2"], ["gridRow", "4"], ["gridRow", " 1 / span 2 "], ["gridColumn", "1 / 3"], ["justifyItems", "center"],
  ["justifyItems", "baseline"], ["justifySelf", "stretch"], ["alignContent", "start"], ["alignItems", "end"], ["justifyContent", "start"],
].map(([key, value]) => ({ key, value, classes: tailwindClassesFor(key, value) ?? null }));

const stableLayout = (doc, opts) => {
  const boxes = layout(doc, opts);
  return JSON.stringify(Object.fromEntries(Object.keys(boxes).sort((a, b) => a.localeCompare(b)).map((id) => [id, boxes[id]])));
};
const layouts = Object.entries(docs).map(([name, doc]) => ({
  name,
  layout: err(() => stableLayout(doc)),
  byRoot: Object.fromEntries(
    doc.rootIds.slice(0, 8).map((id) => [id, err(() => stableLayout(doc, { rootId: id }))]),
  ),
}));
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const displayCase = (doc) => {
  const pages = doc.rootIds.filter((id) => doc.nodes[id]?.type === "page");
  return (pages.length ? pages : [undefined]).map((pageId) => {
    const boxes = layout(doc, pageId ? { rootId: pageId } : {});
    const map = new Map(Object.entries(boxes).map(([id, b]) => [id, { x: b.x, y: b.y, w: b.width, h: b.height }]));
    const list = displayList(doc, map, pageId);
    return { pageId: pageId ?? "", data: Array.from(list.data).join(" "), paths: list.paths, texts: list.texts, gradients: list.gradients, images: list.images.map(sha), count: list.count, painted: [...list.painted].sort(byCodeUnit), domPainted: [...list.domPainted].sort(byCodeUnit) };
  });
};
const displayFixtures = readdirSync(join(root, "packages/e2e/fixtures")).filter((f) => f.endsWith(".paprika.json") && !(f.replace(".paprika.json", "") in docs)).sort();
const displayLists = [
  ...Object.entries(docs).map(([name, doc]) => ({ name, pages: displayCase(doc) })),
  ...displayFixtures.map((file) => ({ fixture: file, pages: displayCase(parseDocument(JSON.parse(readFileSync(join(root, "packages/e2e/fixtures", file), "utf8")))) })),
];
const textMetrics = [
  { text: "Olá", fontSize: 16, fontWeight: 400, lineHeight: 1.4, letterSpacing: 0 },
  { text: "Olá", fontSize: 32, fontWeight: 400, lineHeight: 1.4, letterSpacing: 0 },
  { text: "a\nb", fontSize: 10, fontWeight: 400, lineHeight: 1.4, letterSpacing: 0 },
  { text: "wrap me please", fontSize: 14, fontWeight: 600, lineHeight: 1.2, letterSpacing: 0.5, maxWidth: 40 },
  { text: "", fontSize: 12, fontWeight: 400, lineHeight: 1.4, letterSpacing: 0 },
].map((c) => ({
  ...c,
  fontAvg: FONT_AVG,
  result: measureText(c.text, c.fontSize, {
    fontWeight: c.fontWeight,
    lineHeight: c.lineHeight,
    letterSpacing: c.letterSpacing,
    maxWidth: c.maxWidth,
  }),
}));
function pathEditResult(c) {
  const subs = pathToSubpaths(parsePath(c.d));
  if (c.op === "subpaths") return serializePath(subpathsToPath(subs));
  if (c.op === "moveAnchor") return serializePath(subpathsToPath(moveAnchor(subs, { sub: c.sub, index: c.index }, { x: c.x, y: c.y })));
  if (c.op === "moveHandle") {
    const m = moveHandle(subs, { sub: c.sub, index: c.index }, c.side, { x: c.x, y: c.y }, c.mirror);
    const a = m[c.sub].anchors[c.index];
    return { x: a.x, y: a.y, in: a.in ?? null, out: a.out ?? null };
  }
  if (c.op === "props") {
    const moved = c.to ? moveAnchor(subs, { sub: c.sub, index: c.index }, c.to) : subs;
    return pathEditProps({ x: c.node.x, y: c.node.y, ...(c.node.viewBox ? { viewBox: c.node.viewBox } : {}) }, moved, c.moveBox);
  }
  if (c.op === "flat") return anchorByFlatIndex(subs, c.index);
  throw new Error(c.op);
}
const pathEditInputs = [
  { name: "quadratic-to-cubic", op: "subpaths", d: "M0 0 Q10 0 10 10" },
  { name: "arc-to-cubics", op: "subpaths", d: "M0 10 A10 10 0 0 1 20 10" },
  { name: "move-anchor", op: "moveAnchor", d: "M0 0 C5 0 10 5 10 10", sub: 0, index: 1, x: 20, y: 20 },
  { name: "move-handle-mirror", op: "moveHandle", d: "M0 0 C0 0 5 10 10 10 C15 10 20 0 20 0", sub: 0, index: 1, side: "out", x: 10, y: 0, mirror: true },
  { name: "move-handle", op: "moveHandle", d: "M0 0 C0 0 5 10 10 10 C15 10 20 0 20 0", sub: 0, index: 1, side: "out", x: 10, y: 0, mirror: false },
  { name: "props-move-box", op: "props", d: "M0 0 L10 0 L10 10", sub: 0, index: 0, to: { x: -5, y: -3 }, node: { x: 100, y: 50 }, moveBox: true },
  { name: "props-keep-origin", op: "props", d: "M0 0 L10 0 L10 10", sub: 0, index: 0, to: { x: -5, y: -3 }, node: { x: 100, y: 50 }, moveBox: false },
  { name: "props-viewbox", op: "props", d: "M-2 0 L30 0", node: { x: 0, y: 0, viewBox: [0, 0, 24, 24] }, moveBox: true },
  { name: "flat-0", op: "flat", d: "M0 0 L4 0 Z M10 10 L14 10 L14 14 Z", index: 0 },
  { name: "flat-3", op: "flat", d: "M0 0 L4 0 Z M10 10 L14 10 L14 14 Z", index: 3 },
  { name: "flat-out", op: "flat", d: "M0 0 L4 0 Z M10 10 L14 10 L14 14 Z", index: 9 },
];
const pathEdits = pathEditInputs.map((c) => ({ ...c, result: pathEditResult(c) }));
const pathNorm = ["M40 30 L80 30 L60 70 Z", "M0 0 L10 10", "M10 10 C 20 0 30 0 40 10"].map((d) => {
  const segs = parsePath(d);
  const n = normalizePath(segs);
  return { d, origin: pathOrigin(segs), normalized: serializePath(n.segs), bounds: n.bounds };
});

const shapeInputs = [
  { name: "round-square", op: "round", d: "M0 0 L100 0 L100 100 L0 100 Z", radius: 10 },
  { name: "round-clamped", op: "round", d: "M0 0 L20 0 L20 100 L0 100 Z", radius: 50 },
  { name: "round-radii", op: "round", d: "M0 0 L100 0 L100 100 L0 100 Z", radius: 10, radii: [0, 20, null, 0] },
  { name: "round-open", op: "round", d: "M0 0 L50 0 L50 50", radius: 10 },
  { name: "round-triangle-multi", op: "round", d: "M40 30 L80 30 L60 70 Z M100 0 H140 V40 H100 Z", radius: 6 },
  { name: "round-collinear", op: "round", d: "M0 0 L10 0 L20 0 L20 20 L0 0 Z", radius: 4 },
  { name: "round-curve", op: "round", d: "M0 0 C10 0 10 10 0 10", radius: 5 },
  { name: "star-5", op: "shape", kind: "star", params: { points: 5, radius: 50 } },
  { name: "star-rounded", op: "shape", kind: "star", params: { points: 7, radius: 60, innerRadius: 30, angle: 15, cornerRadius: 4 } },
  { name: "polygon-6", op: "shape", kind: "polygon", params: { sides: 6, radius: 40 } },
  { name: "polygon-rounded", op: "shape", kind: "polygon", params: { sides: 3, radius: 40, cornerRadius: 8, angle: 180 } },
  { name: "ring", op: "shape", kind: "ring", params: { radius: 50, thickness: 10 } },
  { name: "ring-inner", op: "shape", kind: "ring", params: { radius: 50, innerRadius: 20 } },
  { name: "arc", op: "shape", kind: "arc", params: { radius: 50, thickness: 10, startAngle: 0, endAngle: 90 } },
  { name: "arc-big-caps", op: "shape", kind: "arc", params: { radius: 50, thickness: 10, startAngle: 200, endAngle: 120, roundCaps: true } },
  { name: "arc-full", op: "shape", kind: "arc", params: { radius: 50, thickness: 10, startAngle: 0, endAngle: 360 } },
  { name: "sector", op: "shape", kind: "sector", params: { radius: 50, startAngle: 270, endAngle: 90 } },
  { name: "sector-full", op: "shape", kind: "sector", params: { radius: 50, startAngle: 10, endAngle: 370 } },
  { name: "err-points", op: "shape", kind: "star", params: { radius: 10 } },
  { name: "err-hole", op: "shape", kind: "ring", params: { radius: 10, thickness: 10 } },
  { name: "err-both", op: "shape", kind: "ring", params: { radius: 10, thickness: 2, innerRadius: 5 } },
  { name: "err-corner", op: "shape", kind: "sector", params: { radius: 10, cornerRadius: 2, startAngle: 0, endAngle: 90 } },
  { name: "err-empty", op: "shape", kind: "arc", params: { radius: 10, thickness: 2, startAngle: 5, endAngle: 5 } },
  { name: "err-kind", op: "shape", kind: "blob", params: { radius: 10 } },
];
const shapeCases = shapeInputs.map((c) => ({
  ...c,
  result: err(() => (c.op === "round" ? roundPathCorners(c.d, { radius: c.radius, radii: c.radii }) : shapePath(c.kind, c.params))),
}));

const strokePath = (extra) => ({ type: "path", id: "p", x: 10, y: 20, width: 100, height: 60, d: "M0 0 L100 0", stroke: { color: "#112233", width: 10 }, ...extra });
const strokeInputs = [
  { name: "line-butt", node: strokePath({ strokeCap: "butt" }) },
  { name: "line-round", node: strokePath({}) },
  { name: "line-square", node: strokePath({ strokeCap: "square" }) },
  { name: "zigzag-miter", node: strokePath({ d: "M0 40 L40 0 L80 40 L120 0 L160 40", strokeCap: "butt", strokeJoin: "miter" }) },
  { name: "zigzag-bevel", node: strokePath({ d: "M0 40 L40 0 L80 40", strokeCap: "square", strokeJoin: "bevel" }) },
  { name: "spike-miter-limit", node: strokePath({ d: "M0 0 L100 0 L0 17.6", strokeCap: "butt", strokeJoin: "miter" }) },
  { name: "turn-round", node: strokePath({ d: "M0 0 L60 0 L60 50 L10 50", strokeJoin: "round" }) },
  { name: "reversal", node: strokePath({ d: "M0 0 L50 0 L0 0", strokeCap: "butt", strokeJoin: "round" }) },
  { name: "cubic", node: strokePath({ d: "M10 50 C 40 -20, 80 -20, 110 50", stroke: { color: "$brand", width: 6 } }) },
  { name: "quad", node: strokePath({ d: "M0 0 Q50 60 100 0", stroke: { color: "#000000", width: 3 } }) },
  { name: "circle", node: strokePath({ d: "M50 0 A50 50 0 1 1 50 100 A50 50 0 1 1 50 0 Z", width: 100, height: 100, strokeCap: "butt" }) },
  { name: "wide-circle", node: strokePath({ d: "M50 45 A5 5 0 1 1 50 55 A5 5 0 1 1 50 45 Z", stroke: { color: "#abcdef", width: 30 } }) },
  { name: "square-closed-miter", node: strokePath({ d: "M0 0 L50 0 L50 50 L0 50 Z", strokeJoin: "miter" }) },
  { name: "two-subpaths", node: strokePath({ d: "M0 0 L40 0 M0 20 L40 40", strokeCap: "round" }) },
  { name: "dot-round", node: strokePath({ d: "M30 30 L30 30", stroke: { color: "#ff0000", width: 8 } }) },
  { name: "dot-butt", node: strokePath({ d: "M30 30 L30 30", strokeCap: "butt" }) },
  { name: "rotated", node: strokePath({ rotation: 30, d: "M0 30 L100 30", strokeCap: "square" }) },
  { name: "viewbox", node: strokePath({ viewBox: [0, 0, 50, 10], width: 100, height: 20, d: "M0 5 L50 5", strokeCap: "butt" }) },
  { name: "keep-stroke", keep: true, node: strokePath({ strokeCap: "butt" }) },
  { name: "err-fill", node: strokePath({ fill: "#ff0000" }) },
  { name: "err-gradient", node: strokePath({ gradient: { type: "linear", angle: 0, cx: 0.5, cy: 0.5, radius: 1, stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#ffffff" }] } }) },
  { name: "err-dashed", node: strokePath({ stroke: { color: "#000000", width: 4, style: "dashed" } }) },
  { name: "err-no-stroke", node: strokePath({ stroke: undefined }) },
  { name: "err-width-0", node: strokePath({ stroke: { color: "#000000", width: 0 } }) },
  { name: "err-rect", node: { type: "rect", id: "p", width: 10, height: 10, stroke: { color: "#000000", width: 2 } } },
  { name: "err-missing", id: "zz", node: strokePath({}) },
];
const strokeCases = strokeInputs.map((c) => {
  const doc = applyOps(applyOps(createDocument("Untitled", "abc"), [{ op: "set_tokens", tokens: { brand: "#c43d27" } }]).doc, [{ op: "create", node: c.node }]).doc;
  const r = err(() => {
    const p = outlineStrokeOps(doc, c.id ?? "p", { keepStroke: c.keep });
    return { ops: p.ops, id: p.id, d: p.d, bounds: p.bounds };
  });
  return { name: c.name, id: c.id ?? "p", keep: !!c.keep, node: c.node, result: r };
});

const rleInputs = [[[], 1], [[7], 1], [new Array(130).fill(7), 1], [Array.from({ length: 129 }, (_, i) => i), 1], [[1, 2, 2, 3, 3, 3, 4], 1], [[1, 2, 3, 4, 1, 2, 3, 4, 9, 9, 9, 9], 4], [[...new Array(200).fill(5), 6, 7, ...new Array(3).fill(8)], 1]];
const rleDecodeInputs = [[[130, 1], 1, 5], [[130, 1], 1, 3], [[3, 1], 1, 4], [[0, 1, 2, 3, 4], 4, 1], [[255, 0], 1, 129], [[], 1, 0]];
const b64Inputs = ["", "AA==", "AAA=", "AAAA", "//79AQ==", "ab$=", "abc", "====", "A===", "AB=A", "AQ\nI=", "QUJD"];
const spriteCodec = {
  rle: rleInputs.map(([px, bpp]) => ({ px, bpp, packed: [...rleEncode(Uint8Array.from(px), bpp)], cel: encodeCel(Uint8Array.from(px), bpp) })),
  decode: rleDecodeInputs.map(([data, bpp, n]) => {
    const r = rleDecode(Uint8Array.from(data), bpp, n);
    return { data, bpp, n, result: typeof r === "string" ? r : [...r] };
  }),
  b64: b64Inputs.map((s) => {
    const r = base64Decode(s);
    return { s, result: r ? [...r] : null, again: r ? base64Encode(r) : null };
  }),
};
const spriteRasters = [];
for (const [docName, doc] of Object.entries(docs)) {
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "sprite") continue;
    for (let f = 0; f <= n.frames.length; f++) {
      const r = err(() => spriteRaster(doc, n.id, f));
      spriteRasters.push({ doc: docName, id: n.id, frame: f, result: r.ok ? { width: r.value.width, height: r.value.height, data: [...r.value.data] } : undefined, error: r.ok ? undefined : r.error });
    }
  }
}
spriteRasters.push({ doc: "sprites", id: "hero-base", frame: 0, error: err(() => spriteRaster(docs.sprites, "hero-base", 0)).error });
spriteRasters.push({ doc: "sprites", id: "hero", frame: 1.5, error: err(() => spriteRaster(docs.sprites, "hero", 1.5)).error });

const spriteFrames = [0, 1, 2, 3, 9].map((frame) => ({ frame, html: renderHTML(spriteFrameDoc(docs.sprites, frame)).html }));
const riggedFrames = [0, 1, 2].map((frame) => ({ frame, html: renderHTML(spriteFrameDoc(docs.rigged, frame)).html }));
const riggedRotSpriteDoc = applyOps(docs.rigged, [
  { op: "update", id: "puppet", props: { rig: { ...docs.rigged.nodes.puppet.rig, rotationFilter: "rotsprite" } } },
]).doc;
const spriteRigCases = {
  worldBones: [undefined, 0, 1, 2].map((frame) => ({ frame: frame ?? null, bones: rigWorldBones(docs.rigged.nodes.puppet.rig, frame) })),
  bakeAll: bakeRigOps(docs.rigged, "puppet"),
  bakeSubset: bakeRigOps(docs.rigged, "puppet", { frames: [1], keepRig: true }),
  rotSpriteRasters: [0, 1, 2].map((frame) => {
    const r = spriteRaster(riggedRotSpriteDoc, "puppet", frame);
    return { frame, width: r.width, height: r.height, data: [...r.data] };
  }),
  bakeRotSprite: bakeRigOps(riggedRotSpriteDoc, "puppet", { rotationFilter: "rotsprite" }),
  bakePostProcess: bakeRigOps(riggedRotSpriteDoc, "puppet", {
    rotationFilter: "rotsprite",
    cleanupOrphans: true,
    postOutline: { color: [1], connectivity: 4 },
    smear: [{ boneId: "arm", color: [2], thickness: 1, frames: [1, 2] }],
  }),
  rigOps: [
    ["rigged", [{ op: "sprite_frames", id: "puppet", action: "insert", at: 1, count: 1 }]],
    ["rigged", [{ op: "sprite_frames", id: "puppet", action: "duplicate", at: 1, count: 1 }]],
    ["rigged", [{ op: "sprite_frames", id: "puppet", action: "move", at: 2, count: 1, to: 0 }]],
    ["rigged", [{ op: "sprite_frames", id: "puppet", action: "delete", at: 1, count: 1 }]],
    ["rigged", [{ op: "update", id: "puppet", props: { rig: null } }]],
    ["empty", [{ op: "create", node: { type: "sprite", id: "bad-dup", rig: { bones: [{ id: "a", name: "A" }, { id: "a", name: "B" }] } } }]],
    ["empty", [{ op: "create", node: { type: "sprite", id: "bad-par", rig: { bones: [{ id: "a", name: "A", parentId: "nope" }] } } }]],
    ["empty", [{ op: "create", node: { type: "sprite", id: "bad-cyc", rig: { bones: [{ id: "a", name: "A", parentId: "b" }, { id: "b", name: "B", parentId: "a" }] } } }]],
    ["empty", [{ op: "create", node: { type: "sprite", id: "bad-frm", rig: { bones: [{ id: "a", name: "A" }], poses: { "2": { a: { rotation: 10 } } } } } }]],
    ["empty", [{ op: "create", node: { type: "sprite", id: "bad-bn", rig: { bones: [{ id: "a", name: "A" }], poses: { "0": { ghost: { dx: 1 } } } } } }]],
    ["empty", [{ op: "create", node: { type: "sprite", id: "bad-lay", rig: { bones: [{ id: "a", name: "A" }] }, children: [{ type: "sprite_layer", id: "l", boneId: "z" }] } }]],
  ].map(([doc, ops]) => {
    const r = err(() => applyOps(docs[doc], ops));
    return r.ok
      ? { doc, ops, ok: true, nodes: JSON.stringify(r.value.doc.nodes), inverse: JSON.stringify(r.value.inverse) }
      : { doc, ops, ok: false, error: r.error };
  }),
};

const spriteAnimCases = {
  sequences: [
    { doc: "sprites", id: "hero", tag: "" },
    { doc: "sprites", id: "hero", tag: "walk" },
    { doc: "sprites", id: "hero", tag: "idle" },
    { doc: "sprites", id: "hero", tag: "missing" },
    { doc: "rigged", id: "puppet", tag: "" },
  ].map((c) => {
    const r = err(() => spritePlaySequence(docs[c.doc], c.id, c.tag || undefined));
    return r.ok ? { ...c, result: r.value } : { ...c, error: r.error };
  }),
  onions: [
    { doc: "sprites", id: "hero", frame: 1, options: { before: 1, after: 1, opacity: 0.35, tint: true } },
    { doc: "sprites", id: "hero", frame: 1, options: { before: 1, after: 1, opacity: 0.35, tint: true, includeCurrent: false } },
    { doc: "sprites", id: "hero", frame: 0, options: { before: 0, after: 0, includeCurrent: false } },
    { doc: "sprites", id: "hero", frame: 0, options: { before: 2, after: 2, opacity: 0.5, tint: false, loop: true } },
    { doc: "sprites", id: "hero", frame: 0, options: { before: 1, after: 1, tag: "walk", loop: true, beforeColor: "#f90", afterColor: "#09f" } },
    { doc: "rigged", id: "puppet", frame: 1, options: { before: 1, after: 1, opacity: 0.4, tint: true } },
    { doc: "sprites", id: "hero", frame: 0, options: { before: 9 } },
    { doc: "sprites", id: "hero", frame: 0, options: { opacity: 0.01 } },
    { doc: "sprites", id: "hero", frame: 0, options: { beforeColor: "bad" } },
  ].map((c) => {
    const r = err(() => spriteOnionRaster(docs[c.doc], c.id, c.frame, c.options));
    return r.ok
      ? { ...c, result: { width: r.value.width, height: r.value.height, data: [...r.value.data] } }
      : { ...c, error: r.error };
  }),
  onionDocs: [
    { doc: "sprites", frame: 1, options: { before: 1, after: 1, opacity: 0.35, tint: true } },
    { doc: "rigged", frame: 1, options: { before: 1, after: 1, opacity: 0.4, tint: true } },
  ].map((c) => ({ ...c, html: renderHTML(spriteOnionFrameDoc(docs[c.doc], c.frame, c.options)).html })),
  audits: [
    { doc: "sprites", id: "hero", options: {} },
    { doc: "sprites", id: "hero", options: { tag: "walk" } },
    { doc: "sprites", id: "hero", options: { tag: "walk", playOrder: false } },
    { doc: "sprites", id: "hero", options: { tag: "idle" } },
    { doc: "rigged", id: "puppet", options: {} },
    { doc: "sprites", id: "hero", options: { tag: "missing" } },
  ].map((c) => {
    const r = err(() => spriteAuditAnimation(docs[c.doc], c.id, c.options));
    return r.ok ? { ...c, result: r.value } : { ...c, error: r.error };
  }),
  reframes: [
    { doc: "sprites", id: "hero", options: { scale: 1.5, anchor: "bottom" } },
    { doc: "rigged", id: "puppet", options: { scale: 1.5, anchor: "center" } },
    { doc: "sprites", id: "hero", options: { gridWidth: 6, gridHeight: 6, anchor: "center", fill: { kind: "color", value: [1] } } },
    { doc: "sprites", id: "hero", options: { gridWidth: 6, gridHeight: 6, anchor: "top-left", fill: { kind: "edge-extend" } } },
    { doc: "sprites", id: "hero", options: { gridWidth: 2, gridHeight: 2, anchor: "top-left" } },
    { doc: "sprites", id: "hero", options: { gridWidth: 2, gridHeight: 2, anchor: "top-left", allowCrop: true } },
    { doc: "sprites", id: "hero", options: { scale: 1.5, gridWidth: 8 } },
  ].map((c) => {
    const r = err(() => reframeSpriteOps(docs[c.doc], c.id, c.options));
    return r.ok ? { ...c, result: r.value } : { ...c, error: r.error };
  }),
  interpolations: [
    { doc: "rigged", id: "puppet", options: { keyframes: { "0": { root: { dx: 0, rotation: 350 } }, "2": { root: { dx: 4, rotation: 10 } } }, easing: "linear", lockBones: ["arm"] } },
    { doc: "rigged", id: "puppet", options: { keyframes: { "0": {}, "2": { root: { dy: -4, rotation: 40 } } }, easing: "ease-in-out" } },
    { doc: "rigged", id: "puppet", options: { keyframes: { "0": {}, "1": { root: { dy: -2, rotation: 20 } } }, easing: "overshoot", loop: true } },
    { doc: "rigged", id: "puppet", options: { easing: "ease-out" } },
    { doc: "rigged", id: "puppet", options: { lockBones: ["missing"] } },
  ].map((c) => {
    const r = err(() => interpolateRigOps(docs[c.doc], c.id, c.options));
    return r.ok ? { ...c, result: r.value } : { ...c, error: r.error };
  }),
};

const spriteTransformCases = (() => {
  const blends = BLEND_MODES.map((mode) => {
    const d = applyOps(docs.sprites, [
      { op: "update", id: "hero-ink", props: { blendMode: mode, opacity: 0.75 } },
    ]).doc;
    const r = spriteRaster(d, "hero", 0);
    return { mode, width: r.width, height: r.height, data: [...r.data] };
  });
  const transforms = [
    { doc: "sprites", spriteId: "hero", layerId: "hero-base", frame: 0, action: { kind: "shift", dx: 1, dy: -1, wrap: true } },
    { doc: "sprites", spriteId: "hero", layerId: "hero-base", frame: 0, action: { kind: "shift", dx: 2, dy: 0, wrap: false }, region: { x: 0, y: 0, w: 4, h: 4 } },
    { doc: "sprites", spriteId: "hero", layerId: "hero-base", frame: 0, action: { kind: "outline", color: [2], connectivity: 4 } },
    { doc: "sprites", spriteId: "hero", layerId: "hero-base", frame: 0, action: { kind: "outline", color: [2], connectivity: 8, inside: true } },
    { doc: "sprites", spriteId: "hero", layerId: "hero-base", frame: 0, action: { kind: "recolor", map: [{ from: [1], to: [2] }, { from: [2], to: [1] }] } },
  ].map((c) => {
    const res = transformSpritePixels(docs[c.doc], c.spriteId, c.layerId, c.frame, c.action, c.region ? { region: c.region } : {});
    return { ...c, result: { changed: res.changed, box: res.box, runs: res.runs } };
  });
  const tokenDoc = applyOps(base(), [
    { op: "set_tokens", tokens: { "brand.900": "#1e1b4b", "brand.500": "#4f46e5", "brand.100": "#e0e7ff", "space.md": 16 } },
  ]).doc;
  const ramp = paletteRampFromTokens(tokenDoc, { prefix: "brand" });
  const tileExtract = extractTilesetFromLayer(docs.sprites, "hero", "hero-base", 0, 2, 2);
  const tiledDoc = applyOps(docs.sprites, tileExtract.ops).doc;
  const tiledRaster = spriteRaster(tiledDoc, "hero", 0);
  const groupedDoc = applyOps(docs.sprites, [
    { op: "update", id: "hero", props: { layerGroups: [{ id: "g1", name: "InkGroup", parentId: null, visible: false }] } },
    { op: "update", id: "hero-ink", props: { groupId: "g1" } },
  ]).doc;
  const groupedHiddenRaster = spriteRaster(groupedDoc, "hero", 0);
  return {
    blends,
    transforms,
    ramp,
    tileExtract: { uniqueTiles: tileExtract.uniqueTiles, tileset: tileExtract.tileset, tilemap: tileExtract.tilemap, raster: [...tiledRaster.data] },
    groupedHiddenRaster: [...groupedHiddenRaster.data],
  };
})();

const out = { spriteCodec, spriteRasters, spriteFrames, riggedFrames, spriteRigCases, spriteAnimCases, spriteTransformCases, strokeCases, shapeCases, randomRuns, structure, opResults, diagrams, outlines, zodResults, history, views, paths, colors, contrast, badDocs, imports, svgExports, layouts, displayLists, textMetrics, pathNorm, pathEdits, created: createDocument("Untitled", "abc"), tailwindMapCases };
const dest = join(here, "../internal/core/testdata/golden.json");
mkdirSync(dirname(dest), { recursive: true });
writeFileSync(dest, JSON.stringify(out, null, 1) + "\n");
console.log(`golden: ${opResults.length} op cases, ${views.length} documents, ${paths.length} paths, ${layouts.length} layouts → ${dest}`);
void Document;
