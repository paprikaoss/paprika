import { describe, expect, it } from "vitest";
import {
  applyOps,
  createDocument,
  FontAssetName,
  History,
  Op,
  parseDocument,
  renderHTML,
  wasmFallbackRule,
  workspaceFontStylesheet,
  type FontAsset,
} from "../src/index.js";

const SAMPLE_FONT: FontAsset = {
  family: "Acme Sans",
  weight: 400,
  italic: false,
  format: "ttf",
  src: "data:font/ttf;base64,AAEAAA==",
  fsType: 0,
  embedding: "installable",
  noSubsetting: false,
  fileName: "AcmeSans-Regular.ttf",
};

describe("workspace fonts (doc.fonts & set_fonts)", () => {
  it("applies, updates, deletes and undoes/redoes set_fonts", () => {
    const h = new History(createDocument("Fonts"));
    h.apply([{ op: "set_fonts", fonts: { "acme-sans-400": SAMPLE_FONT } }], "user", "import font");
    expect(h.doc.fonts?.["acme-sans-400"]).toEqual(SAMPLE_FONT);
    expect(parseDocument(h.doc).fonts?.["acme-sans-400"]?.family).toBe("Acme Sans");

    const bold: FontAsset = { ...SAMPLE_FONT, weight: 700, format: "woff2", src: "data:font/woff2;base64,d09GMg==" };
    h.apply([{ op: "set_fonts", fonts: { "acme-sans-700": bold } }], "user", "import bold");
    expect(Object.keys(h.doc.fonts ?? {})).toEqual(["acme-sans-400", "acme-sans-700"]);

    h.apply([{ op: "set_fonts", fonts: { "acme-sans-400": null, "acme-sans-700": null } }], "user", "clear fonts");
    expect(h.doc.fonts).toBeUndefined();

    expect(h.undo()).toBeDefined();
    expect(Object.keys(h.doc.fonts ?? {})).toEqual(["acme-sans-400", "acme-sans-700"]);
    expect(h.undo()).toBeDefined();
    expect(Object.keys(h.doc.fonts ?? {})).toEqual(["acme-sans-400"]);
    expect(h.undo()).toBeDefined();
    expect(h.doc.fonts).toBeUndefined();

    expect(h.redo()).toBeDefined();
    expect(h.doc.fonts?.["acme-sans-400"]).toEqual(SAMPLE_FONT);
  });

  it("rejects invalid font src, format and unsafe asset keys", () => {
    expect(Op.safeParse({ op: "set_fonts", fonts: { ok: { ...SAMPLE_FONT, src: "https://example.com/a.ttf" } } }).success).toBe(false);
    expect(Op.safeParse({ op: "set_fonts", fonts: { ok: { ...SAMPLE_FONT, format: "eot" } } }).success).toBe(false);
    expect(Op.safeParse({ op: "set_fonts", fonts: { "bad key!": SAMPLE_FONT } }).success).toBe(false);
    expect(FontAssetName.safeParse("__proto__").success).toBe(false);
  });

  it("generates @font-face CSS and embeds it in renderHTML", () => {
    const empty = createDocument("Empty");
    expect(workspaceFontStylesheet(empty)).toBe("");
    expect(renderHTML(empty).html).not.toContain("@font-face");

    const { doc } = applyOps(empty, [
      {
        op: "set_fonts",
        fonts: {
          "brand-400": { ...SAMPLE_FONT, family: 'Brand "Quote" Sans', weight: 400, italic: false, format: "ttf" },
          "brand-700i": { ...SAMPLE_FONT, family: "Brand Italic", weight: 700, italic: true, format: "woff2", src: "data:font/woff2;base64,d09GMg==" },
        },
      },
    ]);
    const css = workspaceFontStylesheet(doc);
    expect(css).toContain('@font-face{font-family:"Brand \\"Quote\\" Sans";font-weight:400;font-style:normal;font-display:swap;src:url("data:font/ttf;base64,AAEAAA==") format("truetype");}');
    expect(css).toContain('@font-face{font-family:"Brand Italic";font-weight:700;font-style:italic;font-display:swap;src:url("data:font/woff2;base64,d09GMg==") format("woff2");}');
    expect(renderHTML(doc).html).toContain(css);
  });

  it("keeps text using a workspace-imported font (even named Inter) on the DOM layer", () => {
    const base = createDocument("WASM fallback");
    const { doc: withText } = applyOps(base, [
      {
        op: "create",
        parentId: null,
        node: { id: "t1", type: "text", name: "Title", text: "Hello", fontFamily: "Inter, sans-serif", fontSize: 16, x: 0, y: 0, width: 100, height: 24, color: "#111111" },
      },
    ]);
    expect(wasmFallbackRule(withText, withText.nodes.t1!)).toBeNull();

    const { doc: withCustomInter } = applyOps(withText, [
      { op: "set_fonts", fonts: { "inter-custom-400": { ...SAMPLE_FONT, family: "Inter" } } },
    ]);
    expect(wasmFallbackRule(withCustomInter, withCustomInter.nodes.t1!)?.id).toBe("text-font");
  });
});
