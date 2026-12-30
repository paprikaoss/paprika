import { describe, expect, it } from "vitest";
import {
  applyOps,
  createDocument,
  exportReact,
  exportSVG,
  exportTailwind,
  renderHTML,
  wasmPaintable,
} from "../src/index.js";

const SAMPLE_POSTER = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const SAMPLE_LOTTIE = "data:application/json;base64," + Buffer.from(JSON.stringify({ v: "5.7.4", fr: 30, ip: 0, op: 60, w: 100, h: 100, layers: [] })).toString("base64");
const SAMPLE_RIVE = "data:application/octet-stream;base64," + Buffer.from([0x52, 0x49, 0x56, 0x45, 7, 0]).toString("base64");

describe("EmbedNode (video, lottie, rive)", () => {
  it("validates video, lottie, and rive embeds, resolves $assets, exports HTML/React/Tailwind/SVG, and falls back to DOM in WASM", () => {
    const base = createDocument("Embeds", "emb-1");
    const { doc } = applyOps(base, [
      {
        op: "set_assets",
        assets: {
          poster1: SAMPLE_POSTER,
          lottie1: SAMPLE_LOTTIE,
        },
      },
      {
        op: "create",
        parentId: null,
        node: {
          id: "board",
          type: "frame",
          name: "Board",
          x: 0,
          y: 0,
          width: 400,
          height: 300,
          fill: "#ffffff",
        },
      },
      {
        op: "create",
        parentId: "board",
        node: {
          id: "vid",
          type: "embed",
          kind: "video",
          name: "Demo Video",
          x: 10,
          y: 10,
          width: 180,
          height: 100,
          radius: 8,
          src: "https://cdn.example.com/demo.mp4",
          poster: "$poster1",
          autoplay: true,
          loop: true,
          muted: true,
          controls: true,
          speed: 1.5,
          title: "Product demo",
        },
      },
      {
        op: "create",
        parentId: "board",
        node: {
          id: "lot",
          type: "embed",
          kind: "lottie",
          name: "Confetti",
          x: 200,
          y: 10,
          width: 120,
          height: 120,
          src: "$lottie1",
          title: "Celebration",
        },
      },
      {
        op: "create",
        parentId: "board",
        node: {
          id: "riv",
          type: "embed",
          kind: "rive",
          name: "Mascot",
          x: 10,
          y: 130,
          width: 140,
          height: 140,
          src: SAMPLE_RIVE,
          artboard: "Hero",
          stateMachine: "Hover",
          title: "Interactive mascot",
        },
      },
    ]);

    expect(wasmPaintable(doc, doc.nodes.vid!)).toBe(false);
    expect(wasmPaintable(doc, doc.nodes.lot!)).toBe(false);
    expect(wasmPaintable(doc, doc.nodes.riv!)).toBe(false);

    const html = renderHTML(doc, { rootId: "board" }).html;
    expect(html).toContain("<video ");
    expect(html).toContain('data-paprika-embed="video"');
    expect(html).toContain(`poster="${SAMPLE_POSTER}"`);
    expect(html).toContain('data-speed="1.5"');
    expect(html).toContain('data-paprika-embed="lottie"');
    expect(html).toContain('data-paprika-embed="rive"');
    expect(html).toContain('data-artboard="Hero"');
    expect(html).toContain('data-state-machine="Hover"');

    const jsx = exportReact(doc, "board");
    expect(jsx).toContain("<video");
    expect(jsx).toContain("autoPlay");
    expect(jsx).toContain("playsInline");
    expect(jsx).toContain('data-paprika-embed="lottie"');
    expect(jsx).toContain('data-paprika-embed="rive"');

    const tw = exportTailwind(doc, "board");
    expect(tw).toContain("<video");
    expect(tw).toContain('data-paprika-embed="rive"');

    const svg = exportSVG(doc, { rootId: "board" }).svg;
    expect(svg).toContain(SAMPLE_POSTER);
    expect(svg).toContain("LOTTIE · Celebration");
    expect(svg).toContain("RIVE · Interactive mascot");
  });

  it("rejects unsafe schemes and missing $asset references", () => {
    const doc = createDocument("Unsafe", "emb-bad");
    for (const badSrc of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<script>alert(1)</script>",
      "data:image/svg+xml,<svg/>",
    ]) {
      expect(() =>
        applyOps(doc, [
          {
            op: "create",
            parentId: null,
            node: { id: "e1", type: "embed", kind: "video", src: badSrc, width: 100, height: 100 },
          },
        ]),
      ).toThrow();
    }

    expect(() =>
      applyOps(doc, [
        {
          op: "create",
          parentId: null,
          node: { id: "e2", type: "embed", kind: "lottie", src: "$missing_asset", width: 100, height: 100 },
        },
      ]),
    ).toThrow(/does not match an asset/);
  });

  it("supports kind: code components with props, HTML iframe, React JSX export, and SVG badge", () => {
    let doc = createDocument("CodeComp", "emb-code");
    doc = applyOps(doc, [
      {
        op: "create",
        parentId: null,
        node: {
          id: "c1",
          type: "embed",
          kind: "code",
          name: "Button",
          src: "/api/code-components/preview?module=src%2FButton.tsx&component=Button",
          component: "Button",
          modulePath: "src/Button.tsx",
          props: { label: "Buy now", disabled: false, size: 2 },
          width: 240,
          height: 64,
        },
      },
    ]).doc;

    const html = renderHTML(doc, { rootId: "c1" }).html;
    expect(html).toContain('data-paprika-embed="code"');
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).toContain('data-component="Button"');
    expect(html).toContain('data-module-path="src/Button.tsx"');

    const react = exportReact(doc, "c1");
    expect(react).toContain("{/* src/Button.tsx */}");
    expect(react).toContain('<Button disabled={false} label="Buy now" size={2}');

    const svg = exportSVG(doc, { rootId: "c1" }).svg;
    expect(svg).toContain("CODE · &lt;Button /&gt;");

    // Reject path traversal in modulePath or preview src.
    expect(() =>
      applyOps(doc, [
        {
          op: "create",
          parentId: null,
          node: {
            id: "cbad",
            type: "embed",
            kind: "code",
            src: "/api/code-components/preview?module=../../etc/passwd",
            modulePath: "../secret.tsx",
            width: 100,
            height: 40,
          },
        },
      ]),
    ).toThrow();
  });
});
