import { describe, expect, it } from "vitest";
import {
  applyOps,
  buildLiveDataOps,
  createDocument,
  inspectLiveDataBindings,
  normalizeLiveDataUrl,
  parseLiveDataText,
} from "../src/index.js";

describe("normalizeLiveDataUrl", () => {
  it("converts Google Sheets edit and hash-gid URLs into CSV export URLs", () => {
    expect(normalizeLiveDataUrl("https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=42")).toBe(
      "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/export?format=csv&gid=42",
    );
    expect(normalizeLiveDataUrl("https://docs.google.com/spreadsheets/d/abc_123-XYZ/edit?usp=sharing")).toBe(
      "https://docs.google.com/spreadsheets/d/abc_123-XYZ/export?format=csv",
    );
    expect(normalizeLiveDataUrl("https://api.example.com/v1/products.json")).toBe("https://api.example.com/v1/products.json");
  });
});

describe("parseLiveDataText", () => {
  it("parses JSON arrays and wrapped API responses with nested objects", () => {
    const raw = JSON.stringify({
      meta: { total: 2 },
      items: [
        { title: "Espresso", price: 18, author: { name: "Ada" } },
        { title: "Matcha", price: 24, author: { name: "Grace" } },
      ],
    });
    const ds = parseLiveDataText(raw);
    expect(ds.format).toBe("json");
    expect(ds.detectedPath).toBe("items");
    expect(ds.columns).toEqual(["title", "price", "author.name"]);
    expect(ds.rows).toHaveLength(2);
    expect(ds.rows[0]).toEqual({ title: "Espresso", price: "18", "author.name": "Ada" });
  });

  it("extracts explicit JSON paths and blocks prototype pollution segments", () => {
    const raw = JSON.stringify({ data: { list: [{ name: "Alpha" }] } });
    expect(parseLiveDataText(raw, { jsonPath: "data.list" }).rows[0].name).toBe("Alpha");
    expect(() => parseLiveDataText(raw, { jsonPath: "__proto__.polluted" })).toThrow(/invalid JSON path/);
  });

  it("parses RFC-4180 CSV with quoted commas, escaped quotes, and embedded newlines", () => {
    const csv = '\uFEFFtitle,price,notes\n"Espresso, Dark","$18.00","Line 1\n""Quoted"""\nMatcha,$24.00,Fresh\n';
    const ds = parseLiveDataText(csv);
    expect(ds.format).toBe("csv");
    expect(ds.columns).toEqual(["title", "price", "notes"]);
    expect(ds.rows).toEqual([
      { title: "Espresso, Dark", price: "$18.00", notes: 'Line 1\n"Quoted"' },
      { title: "Matcha", price: "$24.00", notes: "Fresh" },
    ]);
  });

  it("auto-detects TSV sheets pasted from spreadsheets", () => {
    const tsv = "name\trole\nAda\tEngineer\nGrace\tAdmiral";
    const ds = parseLiveDataText(tsv);
    expect(ds.format).toBe("tsv");
    expect(ds.rows).toEqual([
      { name: "Ada", role: "Engineer" },
      { name: "Grace", role: "Admiral" },
    ]);
  });
});

describe("inspectLiveDataBindings & buildLiveDataOps", () => {
  function makeCardDoc() {
    let doc = createDocument("Catalog");
    const res = applyOps(doc, [
      {
        op: "create",
        parentId: null,
        node: {
          type: "frame",
          id: "list",
          name: "Product List",
          width: 400,
          height: 600,
          layout: { mode: "column", gap: 16, padding: 16 },
          children: [
            {
              type: "frame",
              id: "card1",
              name: "Product Card",
              width: 368,
              height: 120,
              children: [
                { type: "text", id: "t1", name: "Title", text: "{{title}} — {{status}}" },
                { type: "text", id: "p1", name: "#price", text: "$0.00" },
                { type: "image", id: "img1", name: "avatar", width: 48, height: 48, src: "https://example.com/placeholder.png" },
                { type: "rect", id: "dot1", name: "fill:accent", width: 12, height: 12, fill: "#cccccc" },
              ],
            },
          ],
        },
      },
    ]);
    doc = res.doc;
    return doc;
  }

  const dataset = parseLiveDataText(
    JSON.stringify([
      { title: "Espresso", status: "In stock", price: "$18.00", avatar: "https://cdn.example.com/1.png", accent: "#16a34a" },
      { title: "Matcha", status: "Low stock", price: "$24.00", avatar: "https://cdn.example.com/2.png", accent: "#ca8a04" },
      { title: "Hojicha", status: "Sold out", price: "$21.00", avatar: "javascript:alert(1)", accent: "not-a-color" },
    ]),
  );

  it("inspects mustache templates, #field, implicit name matches, and fill:field bindings", () => {
    const doc = makeCardDoc();
    const info = inspectLiveDataBindings(doc, ["card1"], dataset);
    expect(info.canRepeat).toBe(true);
    expect(info.bindings.map((b) => [b.nodeId, b.property, b.kind, b.matched, b.sampleValue])).toEqual([
      ["t1", "text", "template", true, "Espresso — In stock"],
      ["p1", "text", "explicit", true, "$18.00"],
      ["img1", "src", "name-match", true, "https://cdn.example.com/1.png"],
      ["dot1", "fill", "explicit", true, "#16a34a"],
    ]);
  });

  it("fills a single card atomically through applyOps", () => {
    const doc = makeCardDoc();
    const built = buildLiveDataOps(doc, ["card1"], dataset, { mode: "fill", startRow: 1 });
    expect(built.updatedNodes).toBe(4);
    expect(built.createdNodes).toBe(0);
    expect(built.warnings).toEqual([]);
    const applied = applyOps(doc, built.ops);
    expect((applied.doc.nodes["t1"] as { text: string }).text).toBe("Matcha — Low stock");
    expect((applied.doc.nodes["p1"] as { text: string }).text).toBe("$24.00");
    expect((applied.doc.nodes["img1"] as { src: string }).src).toBe("https://cdn.example.com/2.png");
    expect((applied.doc.nodes["dot1"] as { fill: string }).fill).toBe("#ca8a04");
  });

  it("repeats a template card across rows and skips unsafe image/fill values with warnings", () => {
    const doc = makeCardDoc();
    const built = buildLiveDataOps(doc, ["card1"], dataset, { mode: "repeat", startRow: 0, maxRepeat: 10 });
    expect(built.rowsApplied).toBe(3);
    expect(built.updatedNodes).toBe(4);
    expect(built.createdNodes).toBe(10); // 2 cloned cards × 5 nodes each
    expect(built.warnings).toHaveLength(2);
    expect(built.warnings[0]).toMatch(/skipped image/);
    expect(built.warnings[1]).toMatch(/skipped fill/);

    const applied = applyOps(doc, built.ops);
    const list = applied.doc.nodes["list"] as { children: string[] };
    expect(list.children).toHaveLength(3);
    const secondCard = applied.doc.nodes[list.children[1]] as { children: string[] };
    expect((applied.doc.nodes[secondCard.children[0]] as { text: string }).text).toBe("Matcha — Low stock");
    const thirdCard = applied.doc.nodes[list.children[2]] as { children: string[] };
    // Unsafe image src was skipped so the placeholder remains intact.
    expect((applied.doc.nodes[thirdCard.children[2]] as { src: string }).src).toBe("https://example.com/placeholder.png");
  });

  it("detects a container with multiple child cards and populates each card with sequential rows", () => {
    const doc = makeCardDoc();
    const repeated = buildLiveDataOps(doc, ["card1"], dataset, { mode: "repeat", maxRepeat: 2 });
    const twoCardDoc = applyOps(doc, repeated.ops).doc;
    const reversed = parseLiveDataText(
      JSON.stringify([
        { title: "First", status: "OK", price: "$10", avatar: "https://cdn.example.com/a.png", accent: "#111111" },
        { title: "Second", status: "New", price: "$20", avatar: "https://cdn.example.com/b.png", accent: "#222222" },
      ]),
    );
    const inspection = inspectLiveDataBindings(twoCardDoc, ["list"], reversed);
    expect(inspection.containerMode).toBe("list");
    expect(inspection.itemCount).toBe(2);

    const filled = buildLiveDataOps(twoCardDoc, ["list"], reversed, { mode: "fill" });
    expect(filled.rowsApplied).toBe(2);
    const finalDoc = applyOps(twoCardDoc, filled.ops).doc;
    const list = finalDoc.nodes["list"] as { children: string[] };
    const c1 = finalDoc.nodes[list.children[0]] as { children: string[] };
    const c2 = finalDoc.nodes[list.children[1]] as { children: string[] };
    expect((finalDoc.nodes[c1.children[1]] as { text: string }).text).toBe("$10");
    expect((finalDoc.nodes[c2.children[1]] as { text: string }).text).toBe("$20");
  });

  it("handles adversarial mustache and explicit-prefix inputs in linear time without backtracking", () => {
    const doc = applyOps(createDocument("ReDoS"), [
      {
        op: "create",
        parentId: null,
        node: {
          type: "frame",
          id: "f1",
          name: "Root",
          width: 200,
          height: 100,
          children: [
            { type: "text", id: "adv1", name: "#" + " ".repeat(190), text: "{{{{".repeat(2000) + " ".repeat(5000) + "{{title}}" },
          ],
        },
      },
    ]).doc;
    const ds = parseLiveDataText(JSON.stringify([{ title: "Safe" }]));
    const t0 = performance.now();
    const info = inspectLiveDataBindings(doc, ["f1"], ds);
    const built = buildLiveDataOps(doc, ["f1"], ds);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(100);
    expect(info.bindings).toHaveLength(1);
    expect(info.bindings[0]?.matched).toBe(true);
    const applied = applyOps(doc, built.ops).doc;
    expect((applied.nodes["adv1"] as { text: string }).text.endsWith("Safe")).toBe(true);
  });
});
