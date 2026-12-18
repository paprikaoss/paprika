import { useCallback, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { DesktopTitlebar, type DesktopWindowControlsMode } from "@/components/frontends/desktop-chrome";
import { cn } from "@/lib/utils";

export type DesktopChromeConfig = {
  platform: "linux" | "windows" | "macos";
  customTitlebar: boolean;
  controls: DesktopWindowControlsMode;
  resizeEdges: boolean;
  softwareRendering?: boolean;
};

type ResizeDirection = "North" | "South" | "East" | "West" | "NorthWest" | "NorthEast" | "SouthWest" | "SouthEast";

type TauriGlobal = {
  __PAPRIKA_DESKTOP_CHROME__?: DesktopChromeConfig;
  __TAURI_INTERNALS__?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
};

const RESIZE_HANDLES: ReadonlyArray<{ direction: ResizeDirection; className: string }> = [
  { direction: "North", className: "top-0 inset-x-1.5 h-1 cursor-ns-resize" },
  { direction: "South", className: "bottom-0 inset-x-1.5 h-1 cursor-ns-resize" },
  { direction: "East", className: "inset-y-1.5 end-0 w-1 cursor-ew-resize" },
  { direction: "West", className: "inset-y-1.5 start-0 w-1 cursor-ew-resize" },
  { direction: "NorthWest", className: "top-0 start-0 size-1.5 cursor-nwse-resize" },
  { direction: "NorthEast", className: "top-0 end-0 size-1.5 cursor-nesw-resize" },
  { direction: "SouthWest", className: "bottom-0 start-0 size-1.5 cursor-nesw-resize" },
  { direction: "SouthEast", className: "bottom-0 end-0 size-1.5 cursor-nwse-resize" },
];

export function readDesktopChrome(): DesktopChromeConfig | null {
  const chrome = (globalThis as TauriGlobal).__PAPRIKA_DESKTOP_CHROME__;
  return chrome?.customTitlebar ? chrome : null;
}

function invokeTauri<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T | undefined> {
  const invoke = (globalThis as TauriGlobal).__TAURI_INTERNALS__?.invoke;
  if (typeof invoke !== "function") return Promise.resolve(undefined);
  return invoke(cmd, args).then(
    (value) => value as T,
    () => undefined,
  );
}

function dispatchDesktopAction(action: "about" | "updates" | "connect-agent") {
  window.dispatchEvent(new CustomEvent("paprika:desktop-action", { detail: { action } }));
}

function runEditCommand(command: "undo" | "redo" | "cut" | "copy" | "paste" | "selectAll") {
  try {
    document.execCommand(command);
  } catch {
    // Ignore when no editable selection accepts execCommand.
  }
}

export function DesktopFrame({ children }: Readonly<{ children: ReactNode }>) {
  const chrome = readDesktopChrome();
  if (!chrome) return <>{children}</>;
  return <DesktopFrameShell chrome={chrome}>{children}</DesktopFrameShell>;
}

function DesktopFrameShell({ chrome, children }: Readonly<{ chrome: DesktopChromeConfig; children: ReactNode }>) {
  const navigate = useNavigate();
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  const syncWindowState = useCallback(() => {
    void invokeTauri<boolean>("plugin:window|is_maximized").then((value) => {
      if (typeof value === "boolean") setMaximized(value);
    });
    void invokeTauri<boolean>("plugin:window|is_fullscreen").then((value) => {
      if (typeof value === "boolean") setFullscreen(value);
    });
  }, []);

  useEffect(() => {
    syncWindowState();
    window.addEventListener("resize", syncWindowState);
    return () => window.removeEventListener("resize", syncWindowState);
  }, [syncWindowState]);

  const onMinimize = useCallback(() => {
    void invokeTauri("plugin:window|minimize");
  }, []);

  const onToggleMaximize = useCallback(() => {
    void invokeTauri("plugin:window|toggle_maximize").then(() => syncWindowState());
  }, [syncWindowState]);

  const onClose = useCallback(() => {
    void invokeTauri("plugin:window|close");
  }, []);

  const onConnectAgent = useCallback(() => {
    dispatchDesktopAction("connect-agent");
  }, []);

  const onOpenDataFolder = useCallback(() => {
    void invokeTauri("desktop_open_data_folder");
  }, []);

  const onOpenSettings = useCallback(() => {
    void navigate({ to: "/settings" });
  }, [navigate]);

  const onQuit = useCallback(() => {
    void invokeTauri("desktop_quit");
  }, []);

  const onReload = useCallback(() => {
    window.location.reload();
  }, []);

  const onToggleFullscreen = useCallback(() => {
    void invokeTauri<boolean>("plugin:window|is_fullscreen").then((current) => {
      const next = !(current ?? fullscreen);
      setFullscreen(next);
      return invokeTauri("plugin:window|set_fullscreen", { value: next });
    });
  }, [fullscreen]);

  const onCheckUpdates = useCallback(() => {
    dispatchDesktopAction("updates");
  }, []);

  const onAbout = useCallback(() => {
    dispatchDesktopAction("about");
  }, []);

  const onUndo = useCallback(() => runEditCommand("undo"), []);
  const onRedo = useCallback(() => runEditCommand("redo"), []);
  const onCut = useCallback(() => runEditCommand("cut"), []);
  const onCopy = useCallback(() => runEditCommand("copy"), []);
  const onPaste = useCallback(() => runEditCommand("paste"), []);
  const onSelectAll = useCallback(() => runEditCommand("selectAll"), []);

  useEffect(() => {
    if (chrome.controls !== "custom") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "F11") {
        event.preventDefault();
        onToggleFullscreen();
        return;
      }
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key === "q" && !event.shiftKey) {
        event.preventDefault();
        onQuit();
      } else if (key === "m" && event.shiftKey) {
        event.preventDefault();
        onConnectAgent();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [chrome.controls, onConnectAgent, onQuit, onToggleFullscreen]);

  const onStartResize = useCallback((direction: ResizeDirection) => (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    void invokeTauri("plugin:window|start_resize_dragging", { value: direction });
  }, []);

  const showResizeEdges = chrome.resizeEdges && !maximized && !fullscreen;
  const showWindowRing = chrome.controls === "custom" && !maximized && !fullscreen;

  return (
    <div
      data-desktop-chrome={chrome.platform}
      style={{ ["--app-height" as string]: "calc(100dvh - 2.25rem)" }}
      className={cn("relative flex h-dvh flex-col overflow-hidden bg-bg text-fg", showWindowRing && "ring-1 ring-inset ring-line")}
    >
      <DesktopTitlebar
        controls={chrome.controls}
        maximized={maximized}
        fullscreen={fullscreen}
        onMinimize={onMinimize}
        onToggleMaximize={onToggleMaximize}
        onClose={onClose}
        onConnectAgent={onConnectAgent}
        onOpenDataFolder={onOpenDataFolder}
        onOpenSettings={onOpenSettings}
        onQuit={onQuit}
        onUndo={onUndo}
        onRedo={onRedo}
        onCut={onCut}
        onCopy={onCopy}
        onPaste={onPaste}
        onSelectAll={onSelectAll}
        onReload={onReload}
        onToggleFullscreen={onToggleFullscreen}
        onCheckUpdates={onCheckUpdates}
        onAbout={onAbout}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {showResizeEdges
        ? RESIZE_HANDLES.map(({ direction, className }) => (
            <div
              key={direction}
              aria-hidden="true"
              data-resize-edge={direction}
              onMouseDown={onStartResize(direction)}
              className={cn("fixed z-50", className)}
            />
          ))
        : null}
    </div>
  );
}
