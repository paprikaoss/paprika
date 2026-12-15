import { applyOps, createDocument, type FrameNode, type Op } from "@paprika/core";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PropertiesPanelRegion, initialPropertiesPanelState } from "../store";
import { AnimationSection } from "./animation-section";

function makeDoc() {
  return applyOps(createDocument("Anim Section", "doc-sec"), [
    { op: "create", parentId: null, node: { id: "p1", type: "page", name: "Page 1" } },
    { op: "create", parentId: "p1", node: { id: "f1", type: "frame", name: "Screen", x: 0, y: 0, width: 390, height: 844 } },
    { op: "create", parentId: "f1", node: { id: "box", type: "rect", name: "Box", x: 20, y: 30, width: 120, height: 60 } },
  ]).doc;
}

describe("AnimationSection (PAP-A-222)", () => {
  it("enables animation on a frame, opens timeline, and captures keyframes", () => {
    const doc = makeDoc();
    const frame = doc.nodes.f1 as FrameNode;
    const onApply = vi.fn<(ops: Op[], label: string) => void>();
    const onOpenTimeline = vi.fn();

    const { rerender } = render(
      <PropertiesPanelRegion.Provider initial={() => ({ ...initialPropertiesPanelState(), open: { animation: true } })}>
        <AnimationSection doc={doc} node={frame} onApply={onApply} onOpenTimeline={onOpenTimeline} getAnimationTimeMs={() => 300} />
      </PropertiesPanelRegion.Provider>,
    );

    const toggle = document.querySelector("[data-animation-toggle]") as HTMLElement;
    expect(toggle).toBeTruthy();
    fireEvent.click(toggle);
    expect(onApply).toHaveBeenCalledWith(
      [{ op: "update", id: "f1", props: { animation: { durationMs: 1200, loop: false, tracks: [] } } }],
      expect.any(String),
    );

    const docWithAnim = applyOps(doc, onApply.mock.calls[0]![0]).doc;
    rerender(
      <PropertiesPanelRegion.Provider initial={() => ({ ...initialPropertiesPanelState(), open: { animation: true } })}>
        <AnimationSection doc={docWithAnim} node={docWithAnim.nodes.f1 as FrameNode} onApply={onApply} onOpenTimeline={onOpenTimeline} getAnimationTimeMs={() => 300} />
      </PropertiesPanelRegion.Provider>,
    );

    fireEvent.click(document.querySelector("[data-open-timeline]")!);
    expect(onOpenTimeline).toHaveBeenCalledWith("f1");

    fireEvent.click(document.querySelector("[data-capture-keyframe]")!);
    expect(onApply).toHaveBeenCalledTimes(2);
    const secondOp = onApply.mock.calls[1]![0][0] as { op: string; id: string; props: { animation: { tracks: { keyframes: { atMs: number }[] }[] } } };
    expect(secondOp.props.animation.tracks[0]!.keyframes[0]!.atMs).toBe(300);
  });
});
