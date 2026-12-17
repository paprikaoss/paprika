import { describe, expect, it } from "vitest";
import { applyOps, createDocument } from "../src/index.js";

describe("page reordering via move op (PAP-A-225)", () => {
  it("reorders pages in doc.rootIds with numeric and relative indices and undoes in one step", () => {
    let doc = createDocument("Pages");
    doc = applyOps(doc, [
      { op: "add_page", id: "p1", name: "Cover" },
      { op: "add_page", id: "p2", name: "Editor" },
      { op: "add_page", id: "p3", name: "Archive" },
    ]).doc;
    expect(doc.rootIds).toEqual(["p1", "p2", "p3"]);

    // Numeric 0-based move + undo
    const step1 = applyOps(doc, [{ op: "move", id: "p1", parentId: null, index: 2 }]);
    expect(step1.doc.rootIds).toEqual(["p2", "p3", "p1"]);
    expect(applyOps(step1.doc, step1.inverse).doc.rootIds).toEqual(["p1", "p2", "p3"]);

    // Relative indices: back / forward / backward / front
    const step2 = applyOps(step1.doc, [{ op: "move", id: "p1", parentId: null, index: "back" }]);
    expect(step2.doc.rootIds).toEqual(["p1", "p2", "p3"]);

    const step3 = applyOps(step2.doc, [{ op: "move", id: "p1", parentId: null, index: "forward" }]);
    expect(step3.doc.rootIds).toEqual(["p2", "p1", "p3"]);

    const step4 = applyOps(step3.doc, [{ op: "move", id: "p3", parentId: null, index: "backward" }]);
    expect(step4.doc.rootIds).toEqual(["p2", "p3", "p1"]);

    const step5 = applyOps(step4.doc, [{ op: "move", id: "p2", parentId: null, index: "front" }]);
    expect(step5.doc.rootIds).toEqual(["p3", "p1", "p2"]);
  });

  it("refuses moving a page inside another page", () => {
    let doc = createDocument("Pages");
    doc = applyOps(doc, [
      { op: "add_page", id: "p1", name: "Cover" },
      { op: "add_page", id: "p2", name: "Editor" },
    ]).doc;
    expect(() => applyOps(doc, [{ op: "move", id: "p1", parentId: "p2", index: 0 }])).toThrow(/canvas level/);
  });
});
