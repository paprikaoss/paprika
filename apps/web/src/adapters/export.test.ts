import type { Document } from "@paprika/core";
import { describe, expect, it } from "vitest";
import { makeDocument } from "@/test/live-harness";
import { activePageId, codeRootId, exportCode, exportCodeFormats, exportFileName, exportImageFormats, exportRootId, exportSize, exportSprite, exportSpriteFrames, exportSvgText, hasExportSelection, selectedExportId, serverImageFormats } from "./export";

const doc = {
  id: "d",
  name: "Demo / doc",
  rootIds: ["p1", "p2"],
  tokens: {},
  nodes: {
    p1: { id: "p1", type: "page", name: "Cover", parentId: null, children: ["f1", "t1"] },
    p2: { id: "p2", type: "page", name: "Other", parentId: null, children: [] },
    f1: { id: "f1", type: "frame", name: "Card: Pro", parentId: "p1", x: 10, y: 20, width: 300, height: 200, children: [], rotation: 0, opacity: 1, visible: true, locked: false },
    t1: { id: "t1", type: "text", name: "Title", parentId: "p1", x: 0, y: 0, width: 80, height: 20, text: "Hi", rotation: 0, opacity: 1, visible: true, locked: false },
  },
} as unknown as Document;

const flat = { id: "d", name: "Flat", rootIds: ["f"], tokens: {}, nodes: { f: { id: "f", type: "frame", name: "F", parentId: null, x: 0, y: 0, width: 100, height: 50, children: [], rotation: 0, opacity: 1, visible: true, locked: false } } } as unknown as Document;

describe("which node and page", () => {
  it("takes the last selected node that is still there, and the page in view or the first page", () => {
    expect(selectedExportId(doc, ["gone", "t1", "f1"])).toBe("f1");
    expect(selectedExportId(doc, ["gone", "t1", "nope"])).toBe("t1");
    expect(selectedExportId(doc, [])).toBeNull();
    expect(hasExportSelection(doc, ["f1"])).toBe(true);
    expect(activePageId(doc, "p2")).toBe("p2");
    expect(activePageId(doc, "ghost")).toBe("p1");
    expect(activePageId(doc, null)).toBe("p1");
    expect(activePageId(flat, null)).toBeNull();
  });

  it("asks the server for the selection by default and for the page when the scope says page", () => {
    expect(exportRootId(doc, "selection", ["f1"], null)).toBe("f1");
    expect(exportRootId(doc, null, ["f1"], null)).toBe("f1");
    expect(exportRootId(doc, "page", ["f1"], "p2")).toBe("p2");
    expect(exportRootId(doc, "selection", [], null)).toBe("p1");
    expect(exportRootId(flat, "page", [], null)).toBeNull();
  });
});

describe("size and file name", () => {
  it("measures the node, the page, or the whole canvas, and never returns zero", () => {
    expect(exportSize(doc, "f1", null)).toEqual({ width: 300, height: 200 });
    expect(exportSize(doc, "p1", null).width).toBeGreaterThan(0);
    expect(exportSize(flat, null, null)).toEqual({ width: 100, height: 50 });
    expect(exportSize(doc, "ghost", null)).toEqual({ width: 1, height: 1 });
  });

  it("names the file after the node, else the document, without characters a file system refuses", () => {
    expect(exportFileName(doc, "f1")).toBe("Card- Pro");
    expect(exportFileName(doc, null)).toBe("Demo - doc");
    expect(exportFileName({ ...doc, name: "" } as Document, null)).toBe("paprika");
  });
});

describe("code", () => {
  it("takes the selected node, else the first frame of the page, never a page", () => {
    expect(codeRootId(doc, ["t1"], null)).toBe("t1");
    expect(codeRootId(doc, ["p1"], null)).toBe("f1");
    expect(codeRootId(doc, [], "p1")).toBe("f1");
    expect(codeRootId(doc, [], "p2")).toBeNull();
    expect(codeRootId(flat, [], null)).toBe("f");
  });

  it("is the React component of @paprika/core by default", () => {
    const code = exportCode(doc, "f1", "react", false);
    expect(code).toContain("export function CardPro()");
    expect(exportCode(doc, "f1", "react", true)).toContain("tokensCss");
  });

  it("offers every format of export_code, each made by the same @paprika/core exporter", () => {
    expect(exportCodeFormats.map((f) => f.value)).toEqual(["react", "html", "svg", "tailwind", "tailwind-html", "css-modules", "angular", "svelte"]);
    expect(exportCode(doc, "f1", "html", false)).toContain('data-paprika-id="f1"');
    expect(exportCode(doc, "f1", "svg", false)).toMatch(/^<svg /);
    expect(exportCode(doc, "f1", "tailwind", false)).toContain("export function CardPro()");
    expect(exportCode(doc, "f1", "tailwind-html", false)).toContain("tailwindcss");
  });

  it("forwards fonts: link | embed | none and appends copied workspace font files in link mode", () => {
    const withFonts = {
      ...doc,
      fonts: {
        "acme-400": {
          family: "Acme Brand",
          weight: 400,
          italic: false,
          format: "woff2" as const,
          src: "data:font/woff2;base64,d09GMg==",
          fileName: "Acme.woff2",
        },
      },
      nodes: {
        ...doc.nodes,
        f1: { ...doc.nodes.f1, children: ["t1"] },
        t1: { ...doc.nodes.t1, parentId: "f1", fontFamily: "Acme Brand, sans-serif" },
      },
    } as unknown as Document;

    const linked = exportCode(withFonts, "f1", "css-modules", false, undefined, "link");
    expect(Array.isArray(linked)).toBe(true);
    if (Array.isArray(linked)) {
      expect(linked.map((f) => f.name)).toEqual(["CardPro.tsx", "CardPro.module.css", "fonts/Acme.woff2"]);
      expect(linked[1]?.text).toContain('url("./fonts/Acme.woff2")');
    }

    const embedded = exportCode(withFonts, "f1", "html", false, undefined, "embed");
    expect(typeof embedded).toBe("string");
    expect(embedded).toContain("data:font/woff2;base64,d09GMg==");

    const none = exportCode(withFonts, "f1", "html", false, undefined, "none");
    expect(typeof none).toBe("string");
    expect(none).not.toContain("@font-face");
  });

  it("names every file of the formats that write several, and Svelte's one, as @paprika/core names them", () => {
    const names = (out: ReturnType<typeof exportCode>) => (Array.isArray(out) ? out.map((f) => f.name) : out);
    expect(names(exportCode(doc, "f1", "css-modules", false))).toEqual(["CardPro.tsx", "CardPro.module.css"]);
    expect(names(exportCode(doc, "f1", "angular", false))).toEqual(["CardPro.component.ts", "CardPro.component.html", "CardPro.component.css"]);
    expect(names(exportCode(doc, "f1", "svelte", false))).toEqual(["CardPro.svelte"]);
    const [tsx, css] = exportCode(doc, "f1", "css-modules", false) as { name: string; text: string }[];
    expect(tsx!.text).toContain('import styles from "./CardPro.module.css"');
    expect(css!.text).toContain(".cardPro{");
  });
});

describe("image formats", () => {
  it("lists the six formats of export_image; the server makes all but SVG, and PDF and SVG are vector", () => {
    expect(exportImageFormats.map((f) => f.value)).toEqual(["png", "jpeg", "webp", "avif", "pdf", "svg"]);
    expect(exportImageFormats.filter((f) => f.vector).map((f) => f.value)).toEqual(["pdf", "svg"]);
    expect([...serverImageFormats]).toEqual(["png", "jpeg", "webp", "avif", "pdf"]);
  });
});

describe("exportSvgText", () => {
  const real = makeDocument(20);

  it("makes the SVG of a node or of the first page with the core, with no server", () => {
    const frameSvg = exportSvgText(real, "frame-0-0");
    expect(frameSvg).toMatch(/^<svg /);
    expect(frameSvg).toContain('data-paprika-id="frame-0-0"');
    expect(exportSvgText(real, "page-0")).toContain('data-paprika-id="frame-0-0"');
    expect(exportSvgText(real, null)).toContain('data-paprika-id="frame-0-0"');
  });

  it("throws the core's refusal for a node that is not there", () => {
    expect(() => exportSvgText(real, "ghost")).toThrow(/does not exist/);
  });
});

describe("exportSpriteFrames", () => {
  const sprite = (frames: number, tags: { name: string; from: number; to: number }[] = []) =>
    ({
      ...flat,
      rootIds: ["s", "f"],
      nodes: { ...flat.nodes, s: { id: "s", type: "sprite", name: "Hero", parentId: null, children: [], frames: Array.from({ length: frames }, () => ({ duration: 100 })), tags } },
    }) as unknown as Document;

  it("lists the frames of a selected sprite with the tags that hold each one", () => {
    const d = sprite(3, [{ name: "walk", from: 1, to: 2 }, { name: "hit", from: 2, to: 2 }]);
    expect(exportSpriteFrames(d, ["s"])).toEqual([{ index: 0, tags: [] }, { index: 1, tags: ["walk"] }, { index: 2, tags: ["walk", "hit"] }]);
  });

  it("is empty for one frame, for other nodes and without a selection", () => {
    expect(exportSpriteFrames(sprite(1), ["s"])).toEqual([]);
    expect(exportSpriteFrames(sprite(3), ["f"])).toEqual([]);
    expect(exportSpriteFrames(sprite(3), [])).toEqual([]);
  });
});

describe("exportSprite", () => {
  const d = {
    ...flat,
    rootIds: ["s", "f"],
    nodes: {
      ...flat.nodes,
      s: { id: "s", type: "sprite", name: "Hero", parentId: null, children: [], gridWidth: 32, gridHeight: 16, frames: [{ duration: 80 }, {}], tags: [{ name: "walk", from: 0, to: 1 }] },
    },
  } as unknown as Document;

  it("gives the grid, durations and tags of a selected sprite", () => {
    expect(exportSprite(d, ["s"])).toEqual({ id: "s", gridWidth: 32, gridHeight: 16, durations: [80, 100], tags: [{ name: "walk", from: 0, to: 1, direction: "forward" }], hasRig: false });
  });

  it("reports hasRig when the sprite has bones", () => {
    const rigged = {
      ...d,
      nodes: {
        ...d.nodes,
        s: { ...(d.nodes.s as Record<string, unknown>), rig: { bones: [{ id: "root", name: "root", pivot: [0, 0], length: 4 }] } },
      },
    } as unknown as Document;
    expect(exportSprite(rigged, ["s"])?.hasRig).toBe(true);
  });

  it("is undefined for other nodes", () => {
    expect(exportSprite(d, ["f"])).toBeUndefined();
    expect(exportSprite(d, [])).toBeUndefined();
  });
});
