import { describe, expect, it } from "vitest";
import { applyOps, createDocument, PAPRIKA_SCRIPT_PRESETS, runPaprikaScript } from "../src/index.js";

function sampleDoc() {
  return applyOps(createDocument("Scripts"), [
    { op: "set_tokens", tokens: { "brand.primary": "#c23b1b", "surface.bg": "#fbf4e6" } },
    {
      op: "create",
      parentId: null,
      node: {
        type: "frame",
        id: "f1",
        name: "Alpha",
        x: 13,
        y: 21,
        width: 200,
        height: 100,
        radius: 11,
        children: [{ type: "text", id: "t1", name: "Headline", text: "Lorem ipsum" }],
      },
    },
    {
      op: "create",
      parentId: null,
      node: { type: "frame", id: "f2", name: "Beta", x: 37, y: 15, width: 200, height: 100, radius: 5 },
    },
  ]).doc;
}

describe("runPaprikaScript", () => {
  it("runs all built-in presets cleanly and emits valid applyOps batches", () => {
    const doc = sampleDoc();
    for (const preset of PAPRIKA_SCRIPT_PRESETS) {
      const res = runPaprikaScript(doc, preset.source, { selection: ["f1", "f2"] });
      expect(res.ok, `${preset.id}: ${res.error ?? ""}`).toBe(true);
      expect(res.logs.length).toBeGreaterThan(0);
    }

    const renamed = runPaprikaScript(doc, PAPRIKA_SCRIPT_PRESETS[0]!.source, { selection: ["f1", "f2"] });
    const afterRename = applyOps(doc, renamed.ops).doc;
    expect(afterRename.nodes["f1"]?.name).toBe("Card 01");
    expect(afterRename.nodes["f2"]?.name).toBe("Card 02");

    const snapped = runPaprikaScript(doc, PAPRIKA_SCRIPT_PRESETS[1]!.source, { selection: ["f1"] });
    const afterSnap = applyOps(doc, snapped.ops).doc;
    expect(afterSnap.nodes["f1"]?.x).toBe(16);
    expect(afterSnap.nodes["f1"]?.y).toBe(24);
    expect((afterSnap.nodes["f1"] as { radius: number }).radius).toBe(8);
  });

  it("halts infinite loops cleanly within the step budget", () => {
    const doc = sampleDoc();
    const res = runPaprikaScript(doc, "let x = 0; while (true) { x = x + 1; }", { maxSteps: 500 });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/execution limit/i);
    expect(res.ops).toEqual([]);
  });

  it("blocks prototype pollution and rejects invalid emitted ops on dry-run", () => {
    const doc = sampleDoc();
    const protoAttempt = runPaprikaScript(doc, 'const o = {}; o["__proto__"] = 1;');
    expect(protoAttempt.ok).toBe(false);
    expect(protoAttempt.error).toMatch(/blocked/i);

    const invalidOp = runPaprikaScript(doc, 'paprika.update("f1", { unknownMagicField: 123 });');
    expect(invalidOp.ok).toBe(false);
    expect(invalidOp.error).toMatch(/unknown/i);
  });

  it("supports arrow functions, array map/filter, conditionals, and create ops", () => {
    const doc = sampleDoc();
    const res = runPaprikaScript(
      doc,
      `const names = paprika.nodes("frame").map((n) => n.name).filter((s) => s !== "Beta");
       paprika.create({ type: "text", name: "Summary", text: names.join(", ") });
       paprika.log(names.length);`,
    );
    expect(res.ok).toBe(true);
    expect(res.summary.created).toBe(1);
    expect(res.logs).toEqual([{ level: "log", message: "1" }]);
  });
});
