import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@/i18n";
import { DesktopFrame, type DesktopChromeConfig } from "./-desktop-frame";

const navigateMock = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
}));

type TauriGlobal = {
  __PAPRIKA_DESKTOP_CHROME__?: DesktopChromeConfig;
  __TAURI_INTERNALS__?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
};

afterEach(() => {
  cleanup();
  navigateMock.mockReset();
  delete (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_CHROME__;
  delete (globalThis as TauriGlobal).__TAURI_INTERNALS__;
});

describe("DesktopFrame", () => {
  it("renders children directly with no titlebar outside desktop mode", () => {
    render(
      <DesktopFrame>
        <div data-testid="content">Hello</div>
      </DesktopFrame>,
    );
    expect(screen.getByTestId("content")).toBeTruthy();
    expect(screen.queryByTestId("desktop-titlebar")).toBeNull();
  });

  it("wires Linux/Windows frameless controls, resize grips, and Tauri IPC commands", async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === "plugin:window|is_maximized") return false;
      if (cmd === "plugin:window|is_fullscreen") return false;
      return undefined;
    });
    (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_CHROME__ = {
      platform: "linux",
      customTitlebar: true,
      controls: "custom",
      resizeEdges: true,
    };
    (globalThis as TauriGlobal).__TAURI_INTERNALS__ = { invoke };

    const { container } = render(
      <DesktopFrame>
        <div>Body</div>
      </DesktopFrame>,
    );

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("plugin:window|is_maximized", undefined));

    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    expect(invoke).toHaveBeenCalledWith("plugin:window|minimize", undefined);

    fireEvent.click(screen.getByRole("button", { name: "Maximize" }));
    expect(invoke).toHaveBeenCalledWith("plugin:window|toggle_maximize", undefined);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(invoke).toHaveBeenCalledWith("plugin:window|close", undefined);

    const northEdge = container.querySelector('[data-resize-edge="North"]');
    expect(northEdge).toBeTruthy();
    fireEvent.mouseDown(northEdge as Element, { button: 0 });
    expect(invoke).toHaveBeenCalledWith("plugin:window|start_resize_dragging", { value: "North" });

    fireEvent.click(screen.getByRole("button", { name: "File" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Open Data Folder/i }));
    expect(invoke).toHaveBeenCalledWith("desktop_open_data_folder", undefined);

    fireEvent.click(screen.getByRole("button", { name: "File" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Settings/i }));
    expect(navigateMock).toHaveBeenCalledWith({ to: "/settings" });

    fireEvent.click(screen.getByRole("button", { name: "File" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Quit Paprika/i }));
    expect(invoke).toHaveBeenCalledWith("desktop_quit", undefined);
  });

  it("hides custom resize grips and trailing controls on macOS native-left mode", async () => {
    const invoke = vi.fn(async () => false);
    (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_CHROME__ = {
      platform: "macos",
      customTitlebar: true,
      controls: "native-left",
      resizeEdges: false,
    };
    (globalThis as TauriGlobal).__TAURI_INTERNALS__ = { invoke };

    const { container } = render(
      <DesktopFrame>
        <div>Body</div>
      </DesktopFrame>,
    );

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("plugin:window|is_fullscreen", undefined));
    expect(screen.getByTestId("desktop-titlebar")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(container.querySelector("[data-resize-edge]")).toBeNull();
  });
});
