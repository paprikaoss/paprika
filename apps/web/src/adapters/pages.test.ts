import { describe, expect, it } from "vitest";
import { applyOps, type Document } from "@paprika/core";
import { makeDocument } from "@/test/live-harness";
import { addPageOp, pageBases, reorderPageOp, resolvePageId, samePages, toMovablePages, toPageEntries } from "./pages";

const doc = makeDocument(120, { pageCount: 3 });

describe("pages adapter", () => {
  it("resolves the chosen page while it exists, else the first one, else null", () => {
    expect(resolvePageId(doc, "page-1")).toBe("page-1");
    expect(resolvePageId(doc, "gone")).toBe("page-0");
    expect(resolvePageId(doc, "n3")).toBe("page-0");
    expect(resolvePageId(null, "page-1")).toBeNull();
    expect(resolvePageId({ ...doc, rootIds: ["n3"] } as Document, null)).toBeNull();
  });

  it("leaves the system page that holds library copies out of the list, the numbering and the page in view", () => {
    const page0 = doc.nodes["page-0"] as Extract<Document["nodes"][string], { type: "page" }>;
    const withSystem = { ...doc, nodes: { ...doc.nodes, "page-0": { ...page0, name: "Libraries", system: "libraries" } } } as Document;
    expect(pageBases(withSystem).map((p) => p.id)).toEqual(["page-1", "page-2"]);
    expect(resolvePageId(withSystem, "page-0")).toBe("page-1");
    expect(resolvePageId(withSystem, null)).toBe("page-1");
    expect(addPageOp(withSystem, "x", "en")).toEqual({ op: "add_page", id: "x", name: "Page 3" });
    const onlySystem = { ...withSystem, rootIds: ["page-0"] } as Document;
    expect(resolvePageId(onlySystem, null)).toBeNull();
  });

  it("lists the pages with their names and whether they hold anything", () => {
    const bases = pageBases(doc);
    expect(bases.map((p) => [p.id, p.name, p.hasContent])).toEqual([["page-0", "Page 1", true], ["page-1", "Page 2", true], ["page-2", "Page 3", true]]);
    expect(samePages(bases, pageBases(doc))).toBe(true);
    expect(samePages(bases, bases.slice(1))).toBe(false);
  });

  it("gives the same entry object for the same page and agent count, and a new one when the count changes", () => {
    const bases = pageBases(doc);
    const a = toPageEntries(bases, new Map());
    const b = toPageEntries(bases, new Map());
    expect(b[0]).toBe(a[0]);
    const c = toPageEntries(bases, new Map([["page-0", 2]]));
    expect(c[0]).toMatchObject({ id: "page-0", agents: 2 });
    expect(c[1]).toBe(a[1]);
    expect(a[0]).not.toHaveProperty("agents");
  });

  it("the add_page op names the new page after the count, and a document without pages adopts its layers as Page 1", () => {
    expect(addPageOp(doc, "x", "en")).toEqual({ op: "add_page", id: "x", name: "Page 4" });
    expect(addPageOp(doc, "x", "pt-BR")).toEqual({ op: "add_page", id: "x", name: "Página 4" });
    const flat = { ...doc, rootIds: ["n3"] } as Document;
    expect(addPageOp(flat, "x", "en")).toEqual({ op: "add_page", id: "x", name: "Page 2", firstName: "Page 1" });
  });

  it("counts the components each page would share in a new library: no derived copy, linked copy or hidden one", () => {
    const small = makeDocument(20, { pageCount: 2, perFrame: 2 });
    const mark = (id: string, extra: Record<string, unknown>) => ({ ...small.nodes[id], component: true, ...extra });
    const marked = {
      ...small,
      nodes: {
        ...small.nodes,
        "frame-0-0": mark("frame-0-0", {}),
        "frame-0-1": mark("frame-0-1", { libraryHidden: true }),
        "frame-1-0": mark("frame-1-0", { sourceId: "frame-0-0" }),
        "frame-1-1": mark("frame-1-1", { libraryRef: { libraryId: "l", version: 1, key: "k" } }),
      },
    } as unknown as Document;
    expect(toMovablePages(marked)).toEqual([
      { id: "page-0", name: "Page 1", components: 1 },
      { id: "page-1", name: "Page 2", components: 0 },
    ]);
    expect(toMovablePages(null)).toEqual([]);
  });

  it("reorders openable pages in doc.rootIds via a single move op and preserves system pages", () => {
    const base = structuredClone(doc);
    const down = reorderPageOp(base, { id: "page-0", targetId: "page-2", position: "after" });
    expect(down).toEqual({ op: "move", id: "page-0", parentId: null, index: 2 });
    const afterDown = applyOps(base, [down!]);
    expect(afterDown.doc.rootIds).toEqual(["page-1", "page-2", "page-0"]);
    expect(applyOps(afterDown.doc, afterDown.inverse).doc.rootIds).toEqual(["page-0", "page-1", "page-2"]);

    const up = reorderPageOp(afterDown.doc, { id: "page-0", targetId: "page-1", position: "before" });
    expect(up).toEqual({ op: "move", id: "page-0", parentId: null, index: 0 });
    expect(applyOps(afterDown.doc, [up!]).doc.rootIds).toEqual(["page-0", "page-1", "page-2"]);

    // No-op moves return null so no spurious undo entry is emitted.
    expect(reorderPageOp(base, { id: "page-0", targetId: "page-0", position: "before" })).toBeNull();
    expect(reorderPageOp(base, { id: "page-0", targetId: "page-1", position: "before" })).toBeNull();
    expect(reorderPageOp(base, { id: "page-1", targetId: "page-0", position: "after" })).toBeNull();
    expect(reorderPageOp(base, { id: "missing", targetId: "page-1", position: "after" })).toBeNull();
    expect(reorderPageOp(null, { id: "page-0", targetId: "page-1", position: "after" })).toBeNull();

    // Hidden system page (e.g. Libraries) stays out of visible ordering and does not break indices.
    const sysDoc = applyOps(structuredClone(doc), [{ op: "add_page", id: "page-3", name: "Page 4" }]).doc;
    const page1 = sysDoc.nodes["page-1"] as Extract<Document["nodes"][string], { type: "page" }>;
    const withSys = { ...sysDoc, nodes: { ...sysDoc.nodes, "page-1": { ...page1, name: "Libraries", system: "libraries" } } } as Document;
    expect(pageBases(withSys).map((p) => p.id)).toEqual(["page-0", "page-2", "page-3"]);
    // Visually adjacent across the hidden system page is still a no-op.
    expect(reorderPageOp(withSys, { id: "page-0", targetId: "page-2", position: "before" })).toBeNull();
    expect(reorderPageOp(withSys, { id: "page-2", targetId: "page-0", position: "after" })).toBeNull();
    expect(reorderPageOp(withSys, { id: "page-1", targetId: "page-2", position: "after" })).toBeNull();
    // Moving page-3 before page-2 places it ahead of page-2 without disturbing page-1.
    const op = reorderPageOp(withSys, { id: "page-3", targetId: "page-2", position: "before" });
    expect(op).toEqual({ op: "move", id: "page-3", parentId: null, index: 2 });
    const moved = applyOps(withSys, [op!]).doc;
    expect(moved.rootIds).toEqual(["page-0", "page-1", "page-3", "page-2"]);
    expect(pageBases(moved).map((p) => p.id)).toEqual(["page-0", "page-3", "page-2"]);
  });
});
