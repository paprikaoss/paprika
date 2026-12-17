import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@/i18n";
import { DesktopTitlebar, type DesktopTitlebarProps } from "./index";

afterEach(cleanup);

function makeProps(overrides: Partial<DesktopTitlebarProps> = {}): DesktopTitlebarProps {
  return {
    controls: "custom",
    maximized: false,
    fullscreen: false,
    onMinimize: vi.fn(),
    onToggleMaximize: vi.fn(),
    onClose: vi.fn(),
    onConnectAgent: vi.fn(),
    onOpenDataFolder: vi.fn(),
    onOpenSettings: vi.fn(),
    onQuit: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onCut: vi.fn(),
    onCopy: vi.fn(),
    onPaste: vi.fn(),
    onSelectAll: vi.fn(),
    onReload: vi.fn(),
    onToggleFullscreen: vi.fn(),
    onCheckUpdates: vi.fn(),
    onAbout: vi.fn(),
    ...overrides,
  };
}

describe("DesktopTitlebar", () => {
  it("renders all four application menus and custom window controls on Linux/Windows", () => {
    const props = makeProps();
    render(<DesktopTitlebar {...props} />);

    expect(screen.getByRole("button", { name: "File" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "View" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Help" })).toBeTruthy();

    const minimize = screen.getByRole("button", { name: "Minimize" });
    const maximize = screen.getByRole("button", { name: "Maximize" });
    const close = screen.getByRole("button", { name: "Close" });
    expect(minimize.className).toContain("cursor-pointer");
    expect(maximize.className).toContain("cursor-pointer");
    expect(close.className).toContain("cursor-pointer");

    fireEvent.click(minimize);
    fireEvent.click(maximize);
    fireEvent.click(close);

    expect(props.onMinimize).toHaveBeenCalledTimes(1);
    expect(props.onToggleMaximize).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("switches maximize label to Restore when maximized", () => {
    render(<DesktopTitlebar {...makeProps({ maximized: true })} />);
    expect(screen.getByRole("button", { name: "Restore" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Maximize" })).toBeNull();
  });

  it("omits custom trailing controls and reserves leading padding on macOS native-left mode", () => {
    const { rerender } = render(<DesktopTitlebar {...makeProps({ controls: "native-left", fullscreen: false })} />);
    const bar = screen.getByTestId("desktop-titlebar");

    expect(bar.className).toContain("ps-19.5");
    expect(screen.queryByRole("button", { name: "Minimize" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();

    rerender(<DesktopTitlebar {...makeProps({ controls: "native-left", fullscreen: true })} />);
    expect(bar.className).toContain("ps-3");
    expect(bar.className).not.toContain("ps-19.5");
  });

  it("opens File, View, and Help menus and invokes item callbacks", () => {
    const props = makeProps();
    render(<DesktopTitlebar {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "File" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Connect Agent/i }));
    expect(props.onConnectAgent).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "File" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Quit Paprika/i }));
    expect(props.onQuit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "View" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Reload Window/i }));
    expect(props.onReload).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /About Paprika/i }));
    expect(props.onAbout).toHaveBeenCalledTimes(1);
  });

  it("stacks above the canvas stage and below the desktop resize edges", () => {
    render(<DesktopTitlebar {...makeProps()} />);
    expect(screen.getByTestId("desktop-titlebar")).toHaveClass("relative", "z-2");
  });
});
