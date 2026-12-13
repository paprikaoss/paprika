import type { Node } from "@paprika/core";
import { describe, expect, it } from "vitest";
import { makeDocument } from "@/test/live-harness";
import { documentFonts, workspaceFontFamilies, workspaceFontItems } from "./doc-fonts";

const withFonts = (fonts: Record<string, string>) => {
  const doc = makeDocument(20);
  for (const [id, fontFamily] of Object.entries(fonts)) doc.nodes[id] = { ...(doc.nodes[id] as Node), fontFamily } as unknown as Node;
  return doc;
};

describe("documentFonts", () => {
  it("is empty without a document or without fonts", () => {
    expect(documentFonts(null)).toEqual([]);
    expect(documentFonts(makeDocument(10))).toEqual([]);
  });

  it("lists the distinct trimmed families, sorted", () => {
    expect(documentFonts(withFonts({ n2: "Inter", n3: "  Georgia ", n4: "Inter", n5: "  " }))).toEqual(["Georgia", "Inter"]);
  });

  it("keeps the same list while a delta changes nothing about the fonts, and follows one that does", () => {
    const doc = withFonts({ n2: "Inter" });
    const first = documentFonts(doc);
    const touch = (from: typeof doc, id: string, props: Record<string, unknown>) => ({ ...from, nodes: { ...from.nodes, [id]: { ...from.nodes[id], ...props } as Node } });
    const moved = touch(doc, "n5", { x: 5 });
    expect(documentFonts(moved, first)).toBe(first);
    const changed = touch(moved, "n6", { fontFamily: "Mono" });
    expect(documentFonts(changed, first)).toEqual(["Inter", "Mono"]);
  });

  it("is pure: what an earlier call returned, for any document, changes nothing about this one", () => {
    const a = withFonts({ n2: "Inter" });
    const b = withFonts({ n3: "Mono" });
    const alone = documentFonts(withFonts({ n3: "Mono" }));
    documentFonts(a);
    const after = documentFonts(b);
    expect(after).toEqual(alone);
    // The identity of a result never leaks to another document or to a call without `previous`.
    const empty = makeDocument(10);
    expect(documentFonts(empty)).not.toBe(documentFonts(a));
    expect(documentFonts(a)).toBe(documentFonts(a));
    expect(documentFonts(a, ["Other"])).toEqual(["Inter"]);
  });

  it("includes families imported in doc.fonts and reacts when doc.fonts changes", () => {
    const base = withFonts({ n2: "Inter" });
    const withImported = {
      ...base,
      fonts: {
        "acme-400": {
          family: "Acme Brand",
          weight: 400,
          italic: false,
          format: "ttf" as const,
          src: "data:font/ttf;base64,AAEAAA==",
        },
      },
    };
    const first = documentFonts(withImported);
    expect(first).toEqual(["Acme Brand", "Inter"]);
    expect(documentFonts(withImported, first)).toBe(first);
    expect(workspaceFontFamilies(withImported)).toEqual(["Acme Brand"]);
    const items = workspaceFontItems(withImported);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: "acme-400", family: "Acme Brand", weight: 400, italic: false, format: "ttf", bytes: 4 });
  });
});
