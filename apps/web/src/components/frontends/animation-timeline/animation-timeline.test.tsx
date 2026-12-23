import { applyOps, createDocument, type FrameNode, type Op } from "@paprika/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AnimationTimeline } from "./animation-timeline";

function makeDoc() {
  return applyOps(createDocument("Timeline Test", "doc-anim"), [
    { op: "create", parentId: null, node: { id: "p1", type: "page", name: "Page 1" } },
    {
      op: "create",
      parentId: "p1",
      node: {
        id: "f1",
        type: "frame",
        name: "Hero Screen",
        x: 0,
        y: 0,
        width: 390,
        height: 844,
        animation: {
          durationMs: 1000,
          loop: false,
          tracks: [
            {
              id: "trk_1",
              nodeId: "card",
              keyframes: [
                { atMs: 0, y: 120, opacity: 0, easing: "ease-out" },
                { atMs: 500, y: 40, opacity: 1, easing: "spring" },
              ],
            },
          ],
        },
      },
    },
    {
      op: "create",
      parentId: "f1",
      node: { id: "card", type: "rect", name: "Hero Card", x: 24, y: 40, width: 342, height: 180, opacity: 1 },
    },
  ]).doc;
}

describe("AnimationTimeline (PAP-A-222)", () => {
  it("renders tracks, supports play/speed/scrubber keyboard, and captures a keyframe", () => {
    const doc = makeDoc();
    const frame = doc.nodes.f1 as FrameNode;
    const onTimeChange = vi.fn();
    const onPlayingChange = vi.fn();
    const onSpeedChange = vi.fn();
    const onSelectNode = vi.fn();
    const onApply = vi.fn<(ops: Op[], label: string) => void>();
    const onExportVideo = vi.fn();
    const onClose = vi.fn();

    render(
      <AnimationTimeline
        doc={doc}
        frame={frame}
        selectedNodeId="card"
        timeMs={250}
        playing={false}
        speed={1}
        onTimeChange={onTimeChange}
        onPlayingChange={onPlayingChange}
        onSpeedChange={onSpeedChange}
        onSelectNode={onSelectNode}
        onApply={onApply}
        onExportVideo={onExportVideo}
        onClose={onClose}
      />,
    );

    expect(screen.getByText("Hero Screen")).toBeTruthy();
    expect(screen.getByText("Hero Card")).toBeTruthy();
    expect(document.querySelector("[data-timeline-clock]")?.textContent).toContain("250 / 1000 ms");

    fireEvent.click(document.querySelector("[data-timeline-play]")!);
    expect(onPlayingChange).toHaveBeenCalledWith(true);

    fireEvent.click(document.querySelector("[data-timeline-speed]")!);
    expect(onSpeedChange).toHaveBeenCalledWith(2);

    const scrubber = document.querySelector("[data-timeline-scrubber]")!;
    fireEvent.keyDown(scrubber, { key: "ArrowRight" });
    expect(onTimeChange).toHaveBeenCalledWith(300);

    fireEvent.click(document.querySelector('[data-timeline-keyframe="card:500"]')!);
    expect(onTimeChange).toHaveBeenCalledWith(500);
    expect(onSelectNode).toHaveBeenCalledWith("card");

    fireEvent.click(document.querySelector("[data-timeline-capture]")!);
    expect(onApply).toHaveBeenCalledTimes(1);
    const ops = onApply.mock.calls[0]![0];
    expect(ops[0]).toMatchObject({ op: "update", id: "f1" });

    fireEvent.click(document.querySelector("[data-timeline-export-video]")!);
    expect(onExportVideo).toHaveBeenCalledTimes(1);

    fireEvent.click(document.querySelector("[data-timeline-close]")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
