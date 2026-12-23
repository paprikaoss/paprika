import { describe, expect, it } from "vitest";
import {
  applyOps,
  createDocument,
  dataUriDimensions,
  exportReact,
  exportSVG,
  exportTailwind,
  halftoneDataURI,
  meshDataURI,
  nodeStyle,
  renderHTML,
  shaderFilterDefs,
  svgShaderFilterId,
  warpDataURI,
  wasmFallbackRule,
  wasmPaintable,
} from "../src/index.js";

describe("Procedural effect layers (mesh, halftone, warp) and image filters (texture, glass, distortion)", () => {
  it("generates deterministic 64x64 PNG data URIs for mesh, halftone, and warp", () => {
    const m1 = meshDataURI(
      [
        { x: 0.1, y: 0.2, color: { r: 238, g: 74, b: 53, a: 1 } },
        { x: 0.9, y: 0.8, color: { r: 31, g: 163, b: 181, a: 1 } },
      ],
      2,
      1,
    );
    const m2 = meshDataURI(
      [
        { x: 0.1, y: 0.2, color: { r: 238, g: 74, b: 53, a: 1 } },
        { x: 0.9, y: 0.8, color: { r: 31, g: 163, b: 181, a: 1 } },
      ],
      2,
      1,
    );
    expect(m1).toBe(m2);
    expect(m1).toMatch(/^data:image\/png;base64,/);
    expect(dataUriDimensions(m1)).toEqual([64, 64]);
    expect(meshDataURI([], 2, 1)).toBe("");

    const hDot = halftoneDataURI({ r: 20, g: 24, b: 38, a: 1 }, null, "dot", 0.45, 45, 1);
    const hLine = halftoneDataURI({ r: 20, g: 24, b: 38, a: 1 }, null, "line", 0.45, 45, 1);
    const hDia = halftoneDataURI({ r: 20, g: 24, b: 38, a: 1 }, { r: 255, g: 255, b: 255, a: 1 }, "diamond", 0.45, 0, 1);
    expect(dataUriDimensions(hDot)).toEqual([64, 64]);
    expect(hLine).not.toBe(hDot);
    expect(hDia).not.toBe(hDot);

    const cols = [
      { r: 238, g: 74, b: 53, a: 1 },
      { r: 255, g: 194, b: 51, a: 1 },
      { r: 31, g: 163, b: 181, a: 1 },
    ];
    const wFluid = warpDataURI(cols, "fluid", 0.5, 2, 1, 1);
    const wWave = warpDataURI(cols, "wave", 0.5, 2, 1, 1);
    const wSwirl = warpDataURI(cols, "swirl", 0.5, 2, 1, 1);
    expect(dataUriDimensions(wFluid)).toEqual([64, 64]);
    expect(wWave).not.toBe(wFluid);
    expect(wSwirl).not.toBe(wFluid);
  });

  it("renders procedural fills and SVG surface filters across CSS, HTML, React, Tailwind, SVG, and WASM fallback", () => {
    let doc = createDocument("Shaders", "sh1");
    doc = applyOps(doc, [
      { op: "set_tokens", type: "color", tokens: { warm: "#ee4a35", cool: "#1fa3b5" } },
      {
        op: "create",
        node: {
          type: "frame",
          id: "board",
          name: "Board",
          x: 0,
          y: 0,
          width: 400,
          height: 240,
          fill: "#141827",
          children: [
            {
              type: "rect",
              id: "meshNode",
              x: 16,
              y: 16,
              width: 120,
              height: 100,
              fills: [
                {
                  kind: "mesh",
                  smoothness: 2,
                  points: [
                    { x: 0.2, y: 0.2, color: "$warm" },
                    { x: 0.8, y: 0.8, color: "$cool" },
                  ],
                },
                {
                  kind: "halftone",
                  color: "#ffffff",
                  size: 10,
                  density: 0.4,
                  angle: 45,
                  shape: "dot",
                  opacity: 0.4,
                  blendMode: "overlay",
                },
              ],
            },
            {
              type: "rect",
              id: "warpNode",
              x: 152,
              y: 16,
              width: 120,
              height: 100,
              fills: [{ kind: "warp", colors: ["$warm", "$cool"], style: "swirl", amplitude: 0.6, frequency: 2.5, seed: 3 }],
              filter: { texture: 0.5, glass: 0.4, distortion: 0.25 },
              backdropFilter: { blur: 6, glass: 0.3 },
            },
          ],
        },
      },
    ]).doc;

    const meshCss = nodeStyle(doc, doc.nodes.meshNode!);
    expect(String(meshCss.backgroundImage)).toContain("data:image/png;base64,");
    expect(meshCss.backgroundRepeat).toBe("repeat, no-repeat");
    expect(meshCss.backgroundBlendMode).toBe("overlay, normal");

    const warpNode = doc.nodes.warpNode!;
    const warpCss = nodeStyle(doc, warpNode);
    const fxId = svgShaderFilterId({ texture: 0.5, glass: 0.4, distortion: 0.25 });
    expect(fxId).toBe("paprika-fx-t50-g40-d25");
    expect(String(warpCss.filter)).toContain(`url(#${fxId})`);
    expect(String(warpCss.backdropFilter)).toContain("blur(6px)");
    expect(String(warpCss.backdropFilter)).toContain("url(#paprika-fx-t0-g30-d0)");

    expect(wasmPaintable(doc, warpNode)).toBe(false);
    expect(wasmFallbackRule(doc, { ...warpNode, fills: undefined, fill: "#fff" } as typeof warpNode)?.id).toBe("shader-filter");

    const defs = shaderFilterDefs(doc, "board");
    expect(defs).toContain(`id="${fxId}"`);
    expect(defs).toContain("feDisplacementMap");
    expect(defs).toContain("feDiffuseLighting");

    const { html } = renderHTML(doc, { rootId: "board" });
    expect(html).toContain(`<defs>${defs}</defs>`);
    expect(exportReact(doc, "board")).toContain("export const svgFilterDefs");
    expect(exportTailwind(doc, "board")).toContain("export const svgFilterDefs");

    const { svg } = exportSVG(doc, { rootId: "board" });
    expect(svg).toContain('patternUnits="userSpaceOnUse"');
    expect(svg).toContain("feDisplacementMap");
    expect(svg).toContain("feDiffuseLighting");

    // Detach tokens resolves $warm/$cool inside mesh and warp fills.
    const detached = applyOps(doc, [{ op: "detach_tokens", ids: ["meshNode", "warpNode"] }]).doc;
    const dMesh = detached.nodes.meshNode as { fills: Array<{ kind: string; points?: Array<{ color: string }> }> };
    expect(dMesh.fills[0]!.points![0]!.color).toBe("#ee4a35");
    const dWarp = detached.nodes.warpNode as { fills: Array<{ kind: string; colors?: string[] }> };
    expect(dWarp.fills[0]!.colors).toEqual(["#ee4a35", "#1fa3b5"]);
  });

  it("rejects out-of-range shader filter values and invalid procedural fill tokens", () => {
    const base = createDocument("Bad", "b1");
    expect(() =>
      applyOps(base, [{ op: "create", node: { type: "rect", id: "r", width: 40, height: 40, filter: { glass: 2 } } }]),
    ).toThrow();
    expect(() =>
      applyOps(base, [
        {
          op: "create",
          node: {
            type: "rect",
            id: "r",
            width: 40,
            height: 40,
            fills: [{ kind: "mesh", points: [{ x: 0, y: 0, color: "#fff" }] }],
          },
        },
      ]),
    ).toThrow();
  });
});
