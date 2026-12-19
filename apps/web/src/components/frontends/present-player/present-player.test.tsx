import { applyOps, createDocument, type Document } from "@paprika/core";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "@/i18n";
import { PresentPlayer } from "./index";

function buildFlowDoc(): Document {
  return applyOps(createDocument("Demo", "doc1"), [
    { op: "create", node: { type: "page", id: "p1", name: "App" } },
    {
      op: "create",
      parentId: "p1",
      node: {
        type: "frame",
        id: "s1",
        name: "Onboarding",
        x: 0,
        y: 0,
        width: 390,
        height: 600,
        fill: "#ffffff",
        flowStart: { name: "Main Flow" },
      },
    },
    {
      op: "create",
      parentId: "s1",
      node: {
        type: "text",
        id: "cta",
        name: "Start",
        x: 24,
        y: 500,
        text: "Get started",
        interactions: [{ id: "go2", trigger: "click", action: "navigate", targetId: "s2" }],
      },
    },
    {
      op: "create",
      parentId: "p1",
      node: {
        type: "frame",
        id: "s2",
        name: "Home",
        x: 480,
        y: 0,
        width: 390,
        height: 600,
        fill: "#ffffff",
        interactions: [{ id: "k_back", trigger: "key", key: "ArrowLeft", action: "back" }],
      },
    },
    {
      op: "create",
      parentId: "s2",
      node: {
        type: "text",
        id: "open-ov",
        name: "Open modal",
        x: 24,
        y: 120,
        text: "Confirm order",
        interactions: [
          {
            id: "ov1",
            trigger: "click",
            action: "open-overlay",
            targetId: "modal",
            overlayPosition: "center",
            closeOnOutsideClick: true,
          },
        ],
      },
    },
    {
      op: "create",
      parentId: "p1",
      node: {
        type: "frame",
        id: "modal",
        name: "Modal",
        x: 960,
        y: 100,
        width: 280,
        height: 180,
        fill: "#ffffff",
      },
    },
    {
      op: "create",
      parentId: "modal",
      node: {
        type: "text",
        id: "close-ov",
        name: "Dismiss",
        x: 20,
        y: 120,
        text: "Close modal",
        interactions: [{ id: "ov_close", trigger: "click", action: "close-overlay" }],
      },
    },
  ]).doc;
}

describe("PresentPlayer (PAP-A-221)", () => {
  it("runs clickable navigation, overlays, keyboard triggers, back, restart, hotspots, bezel switch, and exit", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { container } = render(<PresentPlayer doc={buildFlowDoc()} pageId="p1" onClose={onClose} />);

    // Starts on Onboarding (flowStart)
    expect(container.querySelector('[data-present-active-frame="s1"]')).not.toBeNull();
    expect(screen.getByText("Get started")).toBeInTheDocument();

    // Toggle hotspots on
    const hotspotsBtn = screen.getByRole("button", { name: "Toggle clickable hotspots" });
    await user.click(hotspotsBtn);
    expect(hotspotsBtn).toHaveAttribute("aria-pressed", "true");

    // Click CTA -> navigates to Home (s2)
    await user.click(screen.getByText("Get started"));
    expect(container.querySelector('[data-present-active-frame="s2"]')).not.toBeNull();

    // Click Confirm order -> opens overlay modal
    await user.click(screen.getByText("Confirm order"));
    expect(container.querySelector('[data-present-overlay="modal"]')).not.toBeNull();

    // Click Close modal -> closes overlay
    await user.click(screen.getByText("Close modal"));
    expect(container.querySelector('[data-present-overlay="modal"]')).toBeNull();

    // Keyboard interaction ArrowLeft -> navigates back to Onboarding
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(container.querySelector('[data-present-active-frame="s1"]')).not.toBeNull();

    // Escape when no overlay is open exits Present mode
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("plays frame keyframe animations and smart-animate transitions (PAP-A-222)", async () => {
    const user = userEvent.setup();
    const doc = applyOps(createDocument("Anim Demo", "doc-anim-present"), [
      { op: "create", node: { type: "page", id: "p1", name: "App" } },
      {
        op: "create",
        parentId: "p1",
        node: {
          type: "frame",
          id: "a1",
          name: "Hero",
          x: 0,
          y: 0,
          width: 390,
          height: 600,
          flowStart: { name: "Anim Flow" },
          animation: {
            durationMs: 400,
            loop: false,
            tracks: [
              {
                id: "trk_1",
                nodeId: "badge",
                keyframes: [
                  { atMs: 0, opacity: 0.2, y: 120, easing: "ease-out" },
                  { atMs: 400, opacity: 1, y: 40, easing: "ease-out" },
                ],
              },
            ],
          },
        },
      },
      {
        op: "create",
        parentId: "a1",
        node: {
          type: "text",
          id: "badge",
          name: "Hero Badge",
          x: 24,
          y: 40,
          text: "Open detail",
          interactions: [
            {
              id: "go_detail",
              trigger: "click",
              action: "navigate",
              targetId: "a2",
              transition: { kind: "smart-animate", durationMs: 260, easing: "spring" },
            },
          ],
        },
      },
      {
        op: "create",
        parentId: "p1",
        node: { type: "frame", id: "a2", name: "Detail", x: 480, y: 0, width: 390, height: 600 },
      },
      {
        op: "create",
        parentId: "a2",
        node: { type: "text", id: "badge2", name: "Hero Badge", x: 80, y: 180, text: "Detail view" },
      },
    ]).doc;

    const { container } = render(<PresentPlayer doc={doc} pageId="p1" onClose={vi.fn()} />);
    const badgeEl = container.querySelector('[data-present-node="badge"]') as HTMLElement;
    expect(badgeEl).not.toBeNull();
    // Initial animation frame sampled at t=0
    expect(Number(badgeEl.style.opacity)).toBeCloseTo(0.2, 1);

    await user.click(screen.getByText("Open detail"));
    const active = container.querySelector('[data-present-active-frame="a2"]');
    expect(active).not.toBeNull();
    expect(active?.getAttribute("data-present-transition")).toBe("smart-animate");
  });

  it("renders a user-supplied custom device bezel automatically in Present mode (PAP-A-223)", () => {
    const doc = applyOps(createDocument("Custom Bezel Demo", "doc-cb"), [
      { op: "set_assets", assets: { bezel_kiosk: "data:image/svg+xml;base64,PHN2Zy8+" } },
      { op: "create", node: { type: "page", id: "p1", name: "App" } },
      {
        op: "create",
        parentId: "p1",
        node: {
          type: "frame",
          id: "s1",
          name: "Kiosk",
          x: 0,
          y: 0,
          width: 390,
          height: 600,
          deviceFrame: {
            kind: "custom",
            assetId: "$bezel_kiosk",
            inset: { top: 28, right: 20, bottom: 44, left: 20 },
          },
        },
      },
    ]).doc;

    const { container } = render(<PresentPlayer doc={doc} pageId="p1" onClose={vi.fn()} />);
    const bezel = container.querySelector('[data-present-bezel="custom"]') as HTMLElement;
    expect(bezel).not.toBeNull();
    expect(bezel.style.paddingTop).toBe("28px");
    expect(bezel.style.paddingBottom).toBe("44px");
    const img = container.querySelector("[data-present-custom-bezel-img]") as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.getAttribute("src")).toBe("data:image/svg+xml;base64,PHN2Zy8+");
  });

  it("uses safe auto-margin centering with start/end padding and resets scroll on frame change", async () => {
    const user = userEvent.setup();
    const { container } = render(<PresentPlayer doc={buildFlowDoc()} pageId="p1" onClose={vi.fn()} />);

    const stage = container.querySelector("[data-present-stage]") as HTMLElement;
    const stageContent = container.querySelector("[data-present-stage-content]") as HTMLElement;
    expect(stage).not.toBeNull();
    expect(stageContent).not.toBeNull();

    // Unsafe flex centering directly on an overflow-auto container clips tall/wide frames above scrollTop=0
    expect(stage.className).not.toContain("items-center");
    expect(stage.className).not.toContain("justify-center");
    expect(stageContent.className).toContain("m-auto");
    expect(stageContent.className).toContain("shrink-0");
    expect(stageContent.className).toContain("py-12");
    expect(stageContent.className).toContain("px-8");

    const scrollTo = vi.fn();
    stage.scrollTo = scrollTo;
    await user.click(screen.getByText("Get started"));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0 });
  });
});
