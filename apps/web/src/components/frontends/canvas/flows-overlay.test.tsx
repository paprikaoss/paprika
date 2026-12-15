import { applyOps, createDocument, type Document } from "@paprika/core";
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

function buildFlowDoc(withFlows: boolean): Document {
  return applyOps(createDocument("Flows", "doc1"), [
    { op: "create", node: { type: "page", id: "page", name: "App" } },
    {
      op: "create",
      parentId: "page",
      node: {
        type: "frame",
        id: "s1",
        name: "Onboarding",
        x: 0,
        y: 0,
        width: 390,
        height: 600,
        ...(withFlows ? { flowStart: { name: "Main Flow" } } : {}),
      } as never,
    },
    {
      op: "create",
      parentId: "s1",
      node: {
        type: "rect",
        id: "cta",
        name: "CTA",
        x: 24,
        y: 500,
        width: 342,
        height: 44,
        ...(withFlows ? { interactions: [{ id: "go2", trigger: "click", action: "navigate", targetId: "s2" }] } : {}),
      } as never,
    },
    {
      op: "create",
      parentId: "page",
      node: { type: "frame", id: "s2", name: "Home", x: 520, y: 0, width: 390, height: 600 },
    },
  ]).doc;
}

describe("FlowsOverlay (PAP-A-221)", () => {
  it("renders nothing when the page has no flows", () => {
    const feed = createCanvasFeed({ doc: buildFlowDoc(false), pageId: "page" });
    const view = render(<Canvas feed={feed} defaults={testDefaults} onSelect={vi.fn()} onHover={vi.fn()} onZoomChange={vi.fn()} />);
    expect(view.container.querySelector("[data-flows-overlay]")).toBeNull();
  });

  it("renders flow noodles and clickable Start pill, and hides when showFlows is false", () => {
    const feed = createCanvasFeed({ doc: buildFlowDoc(true), pageId: "page", showFlows: true });
    const onStartPresent = vi.fn();
    const view = render(
      <Canvas
        feed={feed}
        defaults={testDefaults}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onZoomChange={vi.fn()}
        onStartPresent={onStartPresent}
      />,
    );

    expect(view.container.querySelector('[data-flow-link="cta:go2"]')).not.toBeNull();
    const pill = view.container.querySelector<HTMLButtonElement>('[data-flow-start-pill="s1"]');
    expect(pill).not.toBeNull();
    fireEvent.click(pill!);
    expect(onStartPresent).toHaveBeenCalledWith("s1");

    // Toggling showFlows off hides the overlay cleanly
    act(() => feed.update({ showFlows: false }));
    expect(view.container.querySelector("[data-flows-overlay]")).toBeNull();
  });
});
