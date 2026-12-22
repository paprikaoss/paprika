import { applyOps, createDocument, parsePath, pathToSubpaths } from "@paprika/core";
import { describe, expect, it, vi } from "vitest";
import { createOverlayBus } from "../overlay-bus";
import type { CanvasRuntime } from "../types";
import { UI_PATH_EDIT, writeUi } from "../vector/ui";
import { commitPath } from "./path-edit";

describe("commitPath in auto-layout frames (fb#44)", () => {
  const makeRuntime = (doc: ReturnType<typeof createDocument>, boxes: Record<string, { x: number; y: number; width: number; height: number }>) => {
    const overlay = createOverlayBus();
    const apply = vi.fn<(ops: unknown[], label: string) => Promise<boolean>>(async () => true);
    const preview = { set: vi.fn(), commit: vi.fn(), clear: vi.fn() };
    const rt = {
      doc: () => doc,
      overlay,
      preview,
      apply,
      select: vi.fn(),
      text: (k: string) => k,
      measure: (id: string) => (boxes[id] ? { ...boxes[id], rotation: 0 } : null),
    } as unknown as CanvasRuntime;
    return { rt, apply, preview };
  };

  it("promotes a flow path to layoutPositioning: 'absolute' with shifted x/y when an edit moves top-left", () => {
    const doc = applyOps(createDocument("T", "d"), [
      {
        op: "create",
        node: {
          type: "frame",
          id: "stack",
          x: 100,
          y: 200,
          width: 300,
          height: 200,
          layout: { mode: "row", padding: 16, gap: 8 },
          children: [{ type: "path", id: "p1", d: "M0 0 L40 0 L40 20", width: 40, height: 20 }],
        },
      },
    ]).doc;
    const { rt, apply } = makeRuntime(doc, {
      stack: { x: 100, y: 200, width: 300, height: 200 },
      p1: { x: 116, y: 216, width: 40, height: 20 },
    });
    writeUi(rt, UI_PATH_EDIT, { id: "p1", sel: null, draft: null });

    // Move top-left anchor from (0,0) to (-10, -5).
    const subs = pathToSubpaths(parsePath("M-10 -5 L40 0 L40 20"));
    commitPath(rt, subs, "history.movePoint");

    expect(apply).toHaveBeenCalledTimes(1);
    const [ops] = apply.mock.calls[0]!;
    expect(ops).toEqual([
      {
        op: "update",
        id: "p1",
        props: {
          d: "M0 0 L50 5 L50 25",
          width: 50,
          height: 25,
          layoutPositioning: "absolute",
          x: 6,
          y: 11,
        },
      },
    ]);
  });

  it("keeps a flow path in auto-layout when an edit does not shift top-left", () => {
    const doc = applyOps(createDocument("T", "d"), [
      {
        op: "create",
        node: {
          type: "frame",
          id: "stack",
          x: 100,
          y: 200,
          width: 300,
          height: 200,
          layout: { mode: "row", padding: 16, gap: 8 },
          children: [{ type: "path", id: "p1", d: "M0 0 L40 0 L40 20", width: 40, height: 20 }],
        },
      },
    ]).doc;
    const { rt, apply } = makeRuntime(doc, {
      stack: { x: 100, y: 200, width: 300, height: 200 },
      p1: { x: 116, y: 216, width: 40, height: 20 },
    });
    writeUi(rt, UI_PATH_EDIT, { id: "p1", sel: null, draft: null });

    // Only extend bottom-right anchor to (60, 30); dx=0, dy=0.
    const subs = pathToSubpaths(parsePath("M0 0 L60 0 L60 30"));
    commitPath(rt, subs, "history.movePoint");

    expect(apply).toHaveBeenCalledTimes(1);
    const [ops] = apply.mock.calls[0]!;
    expect(ops).toEqual([
      {
        op: "update",
        id: "p1",
        props: {
          d: "M0 0 L60 0 L60 30",
          width: 60,
          height: 30,
        },
      },
    ]);
  });
});
