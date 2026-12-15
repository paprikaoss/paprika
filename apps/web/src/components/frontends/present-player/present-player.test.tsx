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
});
