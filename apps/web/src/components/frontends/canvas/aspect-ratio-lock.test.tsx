import { applyOps, createDocument, type Document, type Node, type Op } from "@paprika/core";
import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLayout, testDefaults } from "@/test/canvas-fixtures";
import { Canvas, createCanvasFeed } from "./index";
import { draftBox } from "./labels";

let restore: () => void;
beforeEach(() => {
  restore = stubLayout();
});
afterEach(() => {
  restore();
});

describe("draftBox with Shift 1:1 lock (PAP-A-220)", () => {
  it("constrains creation box to 1:1 square anchored at start corner in all four quadrants", () => {
    expect(draftBox("rect", { x: 100, y: 100 }, { x: 220, y: 150 }, true)).toEqual({ x: 100, y: 100, width: 120, height: 120, clicked: false });
    expect(draftBox("ellipse", { x: 100, y: 100 }, { x: 140, y: 260 }, true)).toEqual({ x: 100, y: 100, width: 160, height: 160, clicked: false });
    expect(draftBox("rect", { x: 200, y: 200 }, { x: 120, y: 170 }, true)).toEqual({ x: 120, y: 120, width: 80, height: 80, clicked: false });
    expect(draftBox("frame", { x: 200, y: 100 }, { x: 110, y: 140 }, true)).toEqual({ x: 110, y: 100, width: 90, height: 90, clicked: false });
  });

  it("keeps default click size when pointer does not drag even if Shift is held", () => {
    expect(draftBox("ellipse", { x: 50, y: 60 }, { x: 51, y: 61 }, true)).toEqual({ x: 50, y: 60, width: 80, height: 80, clicked: true });
  });
});

function buildDoc(): { doc: Document; pageId: string } {
  let doc = createDocument("ratio-doc", "Ratio doc");
  const pageId = "page";
  doc = applyOps(doc, [
    { op: "create", parentId: null, node: { id: pageId, type: "page", name: "Page 1" } as Node },
    { op: "create", parentId: pageId, node: { id: "hero", type: "rect", name: "Hero", x: 100, y: 100, width: 200, height: 100 } as Node },
  ]).doc;
  return { doc, pageId };
}

function mountCanvas(extra: Partial<Parameters<typeof createCanvasFeed>[0]> = {}) {
  const { doc, pageId } = buildDoc();
  const feed = createCanvasFeed({ doc, pageId, ...extra });
  const onSelect = vi.fn((ids: readonly string[]) => feed.update({ selection: ids }));
  const onApply = vi.fn(async (_ops: Op[]) => true);
  const view = render(<Canvas feed={feed} defaults={testDefaults} onSelect={onSelect} onApply={onApply} />);
  const viewport = view.getByTestId("viewport");
  const world = view.getByTestId("canvas-world");
  const overlays = view.getByTestId("canvas-overlays");
  const m = /scale\(([-\d.e]+)\)/.exec(world.style.transform);
  const zoom = m ? Number(m[1]) : 1;
  return { ...view, feed, onSelect, onApply, viewport, world, overlays, zoom };
}

describe("Canvas aspect-ratio lock creation and resize (PAP-A-220)", () => {
  it("locks creation to 1:1 while Shift is held, shows live 1:1 badge, and updates live when Shift toggles", () => {
    const { viewport, overlays, onApply, zoom } = mountCanvas({ tool: "ellipse" });
    const vp = viewport.getBoundingClientRect();
    const x0 = vp.left + 200;
    const y0 = vp.top + 200;

    fireEvent.pointerDown(viewport, { button: 0, pointerId: 1, clientX: x0, clientY: y0 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: x0 + 120 * zoom, clientY: y0 + 50 * zoom });
    expect(overlays.querySelector('[data-testid="create-size"]')?.textContent).toBe("120 × 50");
    expect(overlays.querySelector('[data-testid="create-size"]')).not.toHaveAttribute("data-locked");

    // Pressing Shift mid-drag updates ghost immediately without moving pointer.
    fireEvent.keyDown(window, { key: "Shift", shiftKey: true });
    expect(overlays.querySelector('[data-testid="create-size"]')?.textContent).toBe("120 × 120 · 1:1");
    expect(overlays.querySelector('[data-testid="create-size"]')).toHaveAttribute("data-locked", "true");

    fireEvent.pointerUp(window, { pointerId: 1, clientX: x0 + 120 * zoom, clientY: y0 + 50 * zoom, shiftKey: true });
    expect(onApply).toHaveBeenCalledTimes(1);
    const created = (onApply.mock.calls[0]![0][0] as { op: "create"; node: { width: number; height: number } }).node;
    expect(created.width).toBe(120);
    expect(created.height).toBe(120);
  });

  it("preserves aspect ratio automatically on corner resize when feed.ratioLocked is true", () => {
    const { overlays, onApply, zoom } = mountCanvas({ selection: ["hero"], ratioLocked: true });
    const se = overlays.querySelector<HTMLElement>('[data-handle="se"]')!;
    const r = se.getBoundingClientRect();

    // Drag SE +100px horizontally, +10px vertically without holding Shift -> 2:1 ratio preserved (300 × 150).
    fireEvent.pointerDown(se, { button: 0, pointerId: 2, clientX: r.left, clientY: r.top });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: r.left + 100 * zoom, clientY: r.top + 10 * zoom });

    const hint = overlays.querySelector('[data-testid="resize-lock-hint"]');
    expect(hint).toHaveAttribute("data-lock", "ratio");
    expect(hint?.textContent).toContain("Shift unlocks");

    fireEvent.pointerUp(window, { pointerId: 2, clientX: r.left + 100 * zoom, clientY: r.top + 10 * zoom });
    expect(onApply.mock.calls[0]![0]).toEqual([{ op: "update", id: "hero", props: { x: 100, y: 100, width: 300, height: 150 } }]);
  });

  it("temporarily unlocks with Shift and forces 1:1 with Shift+Alt when feed.ratioLocked is true", () => {
    const { overlays, onApply, zoom } = mountCanvas({ selection: ["hero"], ratioLocked: true });
    const se = overlays.querySelector<HTMLElement>('[data-handle="se"]')!;
    const r = se.getBoundingClientRect();

    // Drag with Shift held while ratioLocked is true -> unlocks freely (300 × 110).
    fireEvent.pointerDown(se, { button: 0, pointerId: 3, clientX: r.left, clientY: r.top, shiftKey: true });
    fireEvent.pointerMove(window, { pointerId: 3, clientX: r.left + 100 * zoom, clientY: r.top + 10 * zoom, shiftKey: true });
    expect(overlays.querySelector('[data-testid="resize-lock-hint"]')).toBeNull();
    fireEvent.pointerUp(window, { pointerId: 3, clientX: r.left + 100 * zoom, clientY: r.top + 10 * zoom, shiftKey: true });
    expect(onApply.mock.calls[0]![0]).toEqual([{ op: "update", id: "hero", props: { x: 100, y: 100, width: 300, height: 110 } }]);

    // Shift+Alt still forces 1:1 square from the previewed 300×110 + (+100,+10) -> 400 × 400.
    fireEvent.pointerDown(se, { button: 0, pointerId: 4, clientX: r.left, clientY: r.top, shiftKey: true, altKey: true });
    fireEvent.pointerMove(window, { pointerId: 4, clientX: r.left + 100 * zoom, clientY: r.top + 10 * zoom, shiftKey: true, altKey: true });
    expect(overlays.querySelector('[data-testid="resize-lock-hint"]')).toHaveAttribute("data-lock", "square");
    fireEvent.pointerUp(window, { pointerId: 4, clientX: r.left + 100 * zoom, clientY: r.top + 10 * zoom, shiftKey: true, altKey: true });
    expect(onApply.mock.calls[1]![0]).toEqual([{ op: "update", id: "hero", props: { x: 100, y: 100, width: 400, height: 400 } }]);
  });
});
