import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FloatingPanel, FloatingPanelHandle, type FloatingPosition } from "./floating-panel";

const setViewport = (width: number, height: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
};

const mockBox = (el: HTMLElement, box: { left: number; top: number; width: number; height: number }) => {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    x: box.left,
    y: box.top,
    left: box.left,
    top: box.top,
    width: box.width,
    height: box.height,
    right: box.left + box.width,
    bottom: box.top + box.height,
    toJSON: () => ({}),
  });
};

async function dragBy(handle: HTMLElement, dx: number, dy: number, end: "up" | "escape" = "up") {
  await act(async () => {
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 200, clientY: 150 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 210, clientY: 160, buttons: 1 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 200 + dx, clientY: 150 + dy, buttons: 1 });
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
  await act(async () => {
    if (end === "escape") fireEvent.keyDown(handle.ownerDocument, { key: "Escape" });
    else fireEvent.pointerUp(handle, { pointerId: 1, clientX: 200 + dx, clientY: 150 + dy });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

afterEach(() => {
  setViewport(1024, 768);
  vi.restoreAllMocks();
});

function Harness({
  position = null,
  onPositionCommit,
  onPositionReset,
  onClose,
}: {
  position?: FloatingPosition | null;
  onPositionCommit?: (pos: FloatingPosition) => void;
  onPositionReset?: () => void;
  onClose?: () => void;
}) {
  return (
    <FloatingPanel position={position} onPositionCommit={onPositionCommit} onPositionReset={onPositionReset} data-testid="panel">
      <FloatingPanelHandle label="Move panel" hint="Drag to move">
        <span>Title</span>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </FloatingPanelHandle>
    </FloatingPanel>
  );
}

describe("FloatingPanel", () => {
  it("writes CSS variables during drag, clamps inside the viewport, and commits once on release", async () => {
    setViewport(1000, 700);
    const onPositionCommit = vi.fn();
    render(<Harness onPositionCommit={onPositionCommit} />);
    const panel = screen.getByTestId("panel");
    const handle = screen.getByRole("group", { name: "Move panel" });
    mockBox(panel, { left: 200, top: 100, width: 320, height: 240 });

    await dragBy(handle, 180, 90);
    expect(onPositionCommit).toHaveBeenCalledTimes(1);
    expect(onPositionCommit).toHaveBeenCalledWith({ x: 380, y: 190 });
    expect(panel.style.getPropertyValue("--floating-x")).toBe("380px");
    expect(panel.style.getPropertyValue("--floating-y")).toBe("190px");
    expect(panel).toHaveAttribute("data-positioned");
    expect(panel).not.toHaveAttribute("data-dragging");

    // Dragging past viewport edges clamps with the 12 px margin.
    mockBox(panel, { left: 380, top: 190, width: 320, height: 240 });
    await dragBy(handle, 900, 900);
    expect(onPositionCommit).toHaveBeenLastCalledWith({ x: 668, y: 448 });
  });

  it("cancels and restores the original position when Escape is pressed mid-drag", async () => {
    setViewport(1000, 700);
    const onPositionCommit = vi.fn();
    render(<Harness onPositionCommit={onPositionCommit} />);
    const panel = screen.getByTestId("panel");
    const handle = screen.getByRole("group", { name: "Move panel" });
    mockBox(panel, { left: 200, top: 100, width: 320, height: 240 });

    await dragBy(handle, 140, 80, "escape");
    expect(onPositionCommit).not.toHaveBeenCalled();
    expect(panel.style.getPropertyValue("--floating-x")).toBe("");
    expect(panel.style.getPropertyValue("--floating-y")).toBe("");
    expect(panel).not.toHaveAttribute("data-positioned");
    expect(panel).not.toHaveAttribute("data-dragging");
  });

  it("ignores drag and reset gestures originating on interactive buttons inside the handle", async () => {
    const user = userEvent.setup();
    const onPositionCommit = vi.fn();
    const onPositionReset = vi.fn();
    const onClose = vi.fn();
    render(<Harness onPositionCommit={onPositionCommit} onPositionReset={onPositionReset} onClose={onClose} />);
    const closeBtn = screen.getByRole("button", { name: "Close" });

    await dragBy(closeBtn, 120, 80);
    expect(onPositionCommit).not.toHaveBeenCalled();

    await user.dblClick(closeBtn);
    expect(onPositionReset).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();

    closeBtn.focus();
    await user.keyboard("{Enter}");
    expect(onPositionReset).not.toHaveBeenCalled();
  });

  it("resets on double-click, Enter, or Home, and moves with arrow keys and Shift", async () => {
    setViewport(1000, 700);
    const user = userEvent.setup();
    const onPositionCommit = vi.fn();
    const onPositionReset = vi.fn();
    render(<Harness onPositionCommit={onPositionCommit} onPositionReset={onPositionReset} />);
    const panel = screen.getByTestId("panel");
    const handle = screen.getByRole("group", { name: "Move panel" });
    mockBox(panel, { left: 200, top: 100, width: 320, height: 240 });

    act(() => handle.focus());
    await user.keyboard("{ArrowRight}{Shift>}{ArrowDown}{/Shift}");
    expect(onPositionCommit).toHaveBeenNthCalledWith(1, { x: 216, y: 100 });
    expect(onPositionCommit).toHaveBeenNthCalledWith(2, { x: 200, y: 148 });

    await user.keyboard("{Home}{Enter}");
    expect(onPositionReset).toHaveBeenCalledTimes(2);
    expect(panel).not.toHaveAttribute("data-positioned");

    await user.dblClick(handle);
    expect(onPositionReset).toHaveBeenCalledTimes(3);
  });

  it("clamps a persisted position when the viewport shrinks", () => {
    setViewport(1000, 700);
    render(<Harness position={{ x: 640, y: 420 }} />);
    const panel = screen.getByTestId("panel");
    mockBox(panel, { left: 640, top: 420, width: 320, height: 240 });

    setViewport(600, 500);
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(panel.style.getPropertyValue("--floating-x")).toBe("268px");
    expect(panel.style.getPropertyValue("--floating-y")).toBe("248px");
  });

  it("renders FloatingPanelHandle as a plain container when used outside FloatingPanel", () => {
    render(
      <FloatingPanelHandle label="Standalone" data-testid="plain-handle">
        <span>Header</span>
      </FloatingPanelHandle>,
    );
    const handle = screen.getByTestId("plain-handle");
    expect(handle).not.toHaveAttribute("role", "group");
    expect(handle).not.toHaveAttribute("tabindex");
  });
});
