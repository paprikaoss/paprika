import { applyOps, createDocument, type Document, type Node, type Op } from "@paprika/core";
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLayout, testDefaults } from "@/test/canvas-fixtures";
import { Canvas, createCanvasFeed } from "./index";

let restore: () => void;
beforeEach(() => {
  restore = stubLayout();
});
afterEach(() => {
  restore();
});

function buildDoc(): { doc: Document; pageId: string } {
  let doc = createDocument("snap-doc", "Snap doc");
  const pageId = "page";
  doc = applyOps(doc, [
    { op: "create", parentId: null, node: { id: pageId, type: "page", name: "Page 1" } as Node },
    { op: "create", parentId: pageId, node: { id: "a", type: "rect", name: "A", x: 100, y: 100, width: 100, height: 100 } as Node },
    { op: "create", parentId: pageId, node: { id: "b", type: "rect", name: "B", x: 260, y: 260, width: 100, height: 100 } as Node },
    { op: "create", parentId: pageId, node: { id: "c", type: "rect", name: "C", x: 348, y: 100, width: 100, height: 100 } as Node },
  ]).doc;
  return { doc, pageId };
}

function mountSnap(extra: Partial<Parameters<typeof createCanvasFeed>[0]> = {}) {
  const { doc, pageId } = buildDoc();
  const feed = createCanvasFeed({ doc, pageId, ...extra });
  const onSelect = vi.fn((ids: readonly string[]) => feed.update({ selection: ids }));
  const onApply = vi.fn(async (_ops: Op[]) => true);
  const view = render(<Canvas feed={feed} defaults={testDefaults} onSelect={onSelect} onApply={onApply} />);
  const viewport = view.getByTestId("viewport");
  const world = view.getByTestId("canvas-world");
  const overlays = view.getByTestId("canvas-overlays");
  const guides = view.getByTestId("smart-guides");
  // Stub world transform at 100% (x=0, y=0, zoom=1) by matching client coords to world coords via capture=null fit.
  return { ...view, doc, pageId, feed, onSelect, onApply, viewport, world, overlays, guides };
}

function nodeCenter(root: HTMLElement, id: string) {
  const el = root.querySelector<HTMLElement>(`[data-paprika-id="${id}"]`)!;
  const r = el.getBoundingClientRect();
  return { el, x: r.left + r.width / 2, y: r.top + r.height / 2, rect: r };
}

function zoomOf(world: HTMLElement): number {
  const m = /scale\(([-\d.e]+)\)/.exec(world.style.transform);
  return m ? Number(m[1]) : 1;
}

describe("SmartGuidesOverlay and smart snap gestures (PAP-A-219)", () => {
  it("snaps alignment on drag, renders guide lines and anchors, and commits snapped coordinates", () => {
    const { world, guides, onApply } = mountSnap();
    const z = zoomOf(world);
    const { el, x, y } = nodeCenter(world, "b");

    // Drag B from x=260 toward x=103 (within 6px of A's left edge x=100), keeping y=260.
    const dxWorld = 103 - 260; // -157
    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: x, clientY: y });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: x + dxWorld * z, clientY: y });

    expect(guides.style.display).toBe("block");
    expect(Number(guides.dataset.guides)).toBeGreaterThanOrEqual(1);
    const visibleLines = [...guides.querySelectorAll<HTMLElement>("[data-snap-guide]")].filter((n) => n.style.display === "block");
    expect(visibleLines.length).toBeGreaterThanOrEqual(1);
    expect(visibleLines[0]!.dataset.axis).toBe("x");

    fireEvent.pointerUp(window, { pointerId: 1, clientX: x + dxWorld * z, clientY: y });
    expect(guides.style.display).toBe("none");
    expect(onApply).toHaveBeenCalledTimes(1);
    const ops = onApply.mock.calls[0]![0];
    expect(ops).toEqual([{ op: "update", id: "b", props: { x: 100, y: 260 } }]);
  });

  it("snaps to equal horizontal spacing between A and C and shows distance pills", () => {
    const { world, guides, onApply } = mountSnap();
    const z = zoomOf(world);
    const { el, x, y } = nodeCenter(world, "b");

    // A: 100..200, C: 348..448 -> equal gap for B (width 100) is 24px -> B.x = 224, B.y = 100.
    // Drag B to proposed (226, 102) -> snaps to (224, 100).
    const dxWorld = 226 - 260;
    const dyWorld = 102 - 260;
    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: x, clientY: y });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: x + dxWorld * z, clientY: y + dyWorld * z });

    expect(guides.style.display).toBe("block");
    expect(Number(guides.dataset.gaps)).toBe(2);
    const visiblePills = [...guides.querySelectorAll<HTMLElement>("[data-snap-gap-value]")].filter((n) => n.style.display === "block");
    expect(visiblePills.map((p) => p.textContent)).toEqual(["24", "24"]);

    fireEvent.pointerUp(window, { pointerId: 1, clientX: x + dxWorld * z, clientY: y + dyWorld * z });
    expect(onApply.mock.calls[0]![0]).toEqual([{ op: "update", id: "b", props: { x: 224, y: 100 } }]);
  });

  it("temporarily bypasses snap while Ctrl/Cmd is held and hides guides immediately", () => {
    const { world, guides, onApply } = mountSnap();
    const z = zoomOf(world);
    const { el, x, y } = nodeCenter(world, "b");
    const dxWorld = 103 - 260;

    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: x, clientY: y });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: x + dxWorld * z, clientY: y });
    expect(guides.style.display).toBe("block");

    // Holding Ctrl immediately hides guides without needing another pointermove.
    fireEvent.keyDown(window, { key: "Control", ctrlKey: true });
    expect(guides.style.display).toBe("none");

    fireEvent.pointerUp(window, { pointerId: 1, clientX: x + dxWorld * z, clientY: y, ctrlKey: true });
    expect(onApply.mock.calls[0]![0]).toEqual([{ op: "update", id: "b", props: { x: 103, y: 260 } }]);
  });

  it("disables snapping when feed.snap is false", () => {
    const { world, guides, onApply } = mountSnap({ snap: false });
    const z = zoomOf(world);
    const { el, x, y } = nodeCenter(world, "b");
    const dxWorld = 103 - 260;

    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: x, clientY: y });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: x + dxWorld * z, clientY: y });
    expect(guides.style.display).toBe("none");

    fireEvent.pointerUp(window, { pointerId: 1, clientX: x + dxWorld * z, clientY: y });
    expect(onApply.mock.calls[0]![0]).toEqual([{ op: "update", id: "b", props: { x: 103, y: 260 } }]);
  });

  it("snaps corner resize edges to sibling edges and shows guide lines", () => {
    const { world, overlays, guides, onApply } = mountSnap({ selection: ["b"] });
    const z = zoomOf(world);
    const se = overlays.querySelector<HTMLElement>('[data-handle="se"]')!;
    expect(se).not.toBeNull();
    const r = se.getBoundingClientRect();

    // B is x=260..360; C is x=348..448 -> dragging SE handle right by +85 moves right edge to 445 (within 6px of C's right=448).
    fireEvent.pointerDown(se, { button: 0, pointerId: 2, clientX: r.left, clientY: r.top });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: r.left + 85 * z, clientY: r.top });

    expect(guides.style.display).toBe("block");
    expect(Number(guides.dataset.guides)).toBeGreaterThanOrEqual(1);

    fireEvent.pointerUp(window, { pointerId: 2, clientX: r.left + 85 * z, clientY: r.top });
    expect(guides.style.display).toBe("none");
    expect(onApply.mock.calls[0]![0]).toEqual([{ op: "update", id: "b", props: { x: 260, y: 260, width: 188, height: 100 } }]);
  });

  it("causes zero extra node renders on non-dragged nodes across repeated snap-guide updates", () => {
    const { world, guides } = mountSnap({ selection: ["b"] });
    const z = zoomOf(world);
    const { el, x, y } = nodeCenter(world, "b");
    const renders = () => (world as unknown as { __paprikaNodeRenders: number }).__paprikaNodeRenders;

    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: x, clientY: y });
    // First move past threshold establishes drag preview on B (1 node).
    fireEvent.pointerMove(window, { pointerId: 1, clientX: x - 157 * z, clientY: y });
    expect(guides.style.display).toBe("block");
    const before = renders();

    // 10 more moves alternating snapped / unsnapped: only dragged node B may render (never A or C; 0 extra when snapped value stays steady).
    for (let i = 0; i < 10; i++) {
      act(() => {
        fireEvent.pointerMove(window, { pointerId: 1, clientX: x - (157 + (i % 3) - 1) * z, clientY: y });
      });
    }
    // Because all three positions (-158, -157, -156) snap to x=100, preview patch on B does not even change -> 0 node renders!
    expect(renders() - before).toBe(0);
    fireEvent.pointerUp(window, { pointerId: 1, clientX: x - 157 * z, clientY: y });
  });
});
