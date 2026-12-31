import { useHotkeys } from "@tanstack/react-hotkeys";
import { useMemo } from "react";
import type { PixelTool } from "@/components/frontends/canvas";
import { useEditorStore, type EditorTool } from "./editor-store";
import { stackStep } from "@/adapters/canvas-keys";
import { useHistoryActions } from "./use-history-actions";
import { usePixelEdit } from "./use-pixel-edit";
import { useCopyLink } from "./use-node-link";
import { useSelectionActions } from "./use-selection-actions";
import { singleKeyShortcutsOn } from "@/lib/single-key-shortcuts";

/**
 * Global editor keyboard shortcuts. They listen on the document
 * while the editor is mounted. Where each group is valid is stated positively (`KeyScope`), not as a list of exceptions:
 * - `app` keys (undo and redo, toggling history, import, export and pins, closing an open panel with Esc) act anywhere in
 *   the editor;
 * - `edit` keys act on the selection (Delete and Backspace, Ctrl+A/G/D, Alt+C, the selection part of Esc) and only with the
 *   focus on the page (nothing focused), on the stage, in the layers tree or on the stage toolbar. In the history, the pins,
 *   the properties, the pages, the header or any other panel they do nothing, so Delete there never deletes a node;
 * - `arrows` are `edit` keys that also leave a widget that moves the focus with them (tree, tab list, slider, ...) alone;
 * - `letters` (the tool keys) act from ANY focus in the editor: the layers tree, the header, the pages
 *   and the panels included. The tree has no typeahead for them (a letter picks the tool, it does not jump to a layer):
 *   they are taken in the capture phase, before the tree sees the key, and mark it handled.
 * Every group stands aside when the key already did something (`defaultPrevented`), while composing text, in a text
 * field (the hotkeys library skips inputs, textareas, selects and contenteditable) and inside a dialog, menu, list box,
 * tooltip or combo box, which own their Esc, arrows and Enter. The toolbar's own `shortcuts` are turned off: this table
 * is the single owner of every key.
 */
export type KeyScope = "app" | "edit" | "arrows" | "letters";

export const toolHotkeys: Record<string, EditorTool> = {
  V: "select",
  F: "frame",
  R: "rect",
  O: "ellipse",
  T: "text",
  P: "pen",
  S: "shape",
  D: "diamond",
  G: "triangle",
  C: "cylinder",
  B: "parallelogram",
  U: "cloud",
  A: "connector",
  N: "note",
  I: "pin",
};

export const pixelHotkeys: Record<string, PixelTool> = {
  B: "pencil",
  D: "dither",
  S: "shade",
  E: "eraser",
  G: "bucket",
  I: "eyedropper",
  L: "line",
  U: "rect",
  M: "marquee",
  W: "lasso",
};

/** The documentation of the table (the report prints it): key, what it does. */
export const shortcutTable = [
  ["Mod+Z", "undo own"],
  ["Mod+Shift+Z, Mod+Y", "redo own"],
  ["Mod+H", "toggle history"],
  ["Mod+Shift+D", "open live data"],
  ["Mod+Shift+C", "open code components"],
  ["Mod+Shift+J", "toggle scripts & plugins"],
  ["Mod+O", "open import"],
  ["Mod+E", "open export"],
  ["Mod+K, Mod+F", "search pages and layers"],
  ["Mod+\\", "toggle focus mode (hide UI)"],
  ["Mod+Shift+[, Mod+Shift+]", "switch to previous / next open file tab"],
  ["Alt+W", "close active file tab"],
  ["Mod+A", "select all (siblings of the selection, or the page)"],
  ["Mod+G", "group"],
  ["Mod+Alt+G", "wrap in frame"],
  ["Mod+Shift+G", "ungroup"],
  ["Mod+D", "duplicate"],
  ["Mod+B", "toggle bold on selected text"],
  ["Mod+I", "toggle italic on selected text"],
  ["Mod+Shift+., Mod+Shift+,", "increase / decrease font size"],
  ["Mod+Alt+ArrowUp, Mod+Alt+ArrowDown", "increase / decrease font weight"],
  ["Alt+C", "center content"],
  ["Alt+L", "copy a link to the selection, else to the page"],
  ["Delete, Backspace", "delete"],
  ["Escape", "close history, else close pins, else tool select and parent selected"],
  ["Arrows, Shift+Arrows", "move by configured nudge step (default 1 px, 10 px)"],
  ["Shift+I", "toggle pins"],
  ["Shift+C", "toggle chat"],
  ["Shift+P", "open interactive Present / Demo mode"],
  ["Shift+A", "toggle animation timeline"],
  ["Enter", "select the children of the selection (canvas focus)"],
  ["Tab, Shift+Tab", "select the next, previous sibling (canvas focus)"],
  ["PageUp, PageDown, Mod+PageUp, Mod+PageDown", "forward, backward, to front, to back"],
  ["V F R O T P S D G C B U A N I", "tools"],
  ["Enter, double click", "edit the pixels of the selected sprite"],
  ["B D S E G I L U M W", "pixel tools: pencil, dither, shade, eraser, bucket, eyedropper, line, rectangle, marquee, lasso (pixel edit mode)"],
  ["X", "swap the primary and secondary colors (pixel edit mode)"],
  ["Enter", "play or pause the animation (pixel edit mode)"],
  [", .", "previous, next frame (pixel edit mode)"],
  ["Escape", "leave the pixel edit mode"],
] as const;

const OWNS_KEYS = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="menubar"],[role="listbox"],[role="tooltip"],[role="combobox"]';
const OWNS_ARROWS = '[role="tree"],[role="tablist"],[role="radiogroup"],[role="toolbar"],[role="slider"],[role="spinbutton"],[role="grid"],[role="listbox"],[role="menu"],[role="menubar"],[role="combobox"],[role="separator"]';
/** Where a plain letter is text: a field that takes typing, a spin box, or editable content. */
const TEXT_ENTRY =
  'input:not([type="button"],[type="checkbox"],[type="radio"],[type="submit"],[type="reset"],[type="range"],[type="file"],[type="image"],[type="color"]),textarea,select,[role="textbox"],[role="searchbox"],[role="spinbutton"],[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]';
/** Where the keys that edit the selection live: the stage (it carries `data-workspace`), the layers tree and the stage toolbar. */
const EDIT_SURFACE = '[role="region"][data-workspace],[role="tree"],[role="toolbar"]';

/** Where Enter and Tab are ours: nothing focused, or the canvas itself. On a button, a field or a tree they keep their own meaning. */
export function onCanvasSurface(target: Element | null): boolean {
  return target === null || target === document.body || target === document.documentElement || target.closest("[data-viewport]") !== null;
}

export function targetOf(event: KeyboardEvent): Element | null {
  return event.target instanceof Element ? event.target : null;
}

/** True when the focus is where the keys that edit the selection are valid (see `KeyScope`). */
export function onEditSurface(target: Element | null): boolean {
  return target === null || target === document.body || target === document.documentElement || target.closest(EDIT_SURFACE) !== null;
}

/** True when the editor must leave this key alone. */
export function standsAside(event: KeyboardEvent, scope: KeyScope = "app"): boolean {
  if (event.defaultPrevented || event.isComposing) return true;
  const target = targetOf(event);
  if (target?.closest(OWNS_KEYS)) return true;
  if (scope === "app") return false;
  if (scope === "letters") return target?.closest(TEXT_ENTRY) != null || (target instanceof HTMLElement && target.isContentEditable);
  if (!onEditSurface(target)) return true;
  if (!target) return false;
  return scope === "arrows" && target.closest(OWNS_ARROWS) !== null;
}

const act = (action: () => void, scope: KeyScope) => (event: KeyboardEvent) => {
  if (standsAside(event, scope)) return;
  event.preventDefault();
  action();
};

export function useEditorShortcuts() {
  const editor = useEditorStore();
  const selection = useSelectionActions();
  const history = useHistoryActions();
  const pixels = usePixelEdit();
  const link = useCopyLink();

  const definitions = useMemo(() => {
    const { actions } = editor;
    const design =
      (callback: (event: KeyboardEvent) => void) =>
      (event: KeyboardEvent): void => {
        if (editor.state.pixel === null) callback(event);
      };
    const pixelKey = (action: () => void) => (event: KeyboardEvent) => {
      if (editor.state.pixel === null || !singleKeyShortcutsOn() || standsAside(event, "letters")) return;
      event.preventDefault();
      action();
    };
    const enter = (event: KeyboardEvent) => {
      if (standsAside(event, "edit") || !onCanvasSurface(targetOf(event)) || event.repeat) return;
      const ids = editor.state.selection;
      if (editor.state.pixel === null && ids.length === 1 && pixels.enter(ids[0]!)) {
        event.preventDefault();
        return;
      }
      if (editor.state.pixel !== null) {
        event.preventDefault();
        actions.setPixelPlaying(!editor.state.pixelPlaying);
        return;
      }
      if (editor.state.pixel === null && selection.selectChildren()) event.preventDefault();
    };
    const list: { hotkey: string; callback: (event: KeyboardEvent) => void }[] = [
      { hotkey: "Mod+Z", callback: act(() => void history.undoOwn(), "app") },
      { hotkey: "Mod+Shift+Z", callback: act(() => void history.redoOwn(), "app") },
      { hotkey: "Mod+Y", callback: act(() => void history.redoOwn(), "app") },
      { hotkey: "Mod+H", callback: act(() => actions.toggleDialog("history"), "app") },
      { hotkey: "Mod+Shift+D", callback: act(() => actions.openDialog("liveData"), "app") },
      { hotkey: "Mod+Shift+C", callback: act(() => actions.openDialog("codeComponents"), "app") },
      { hotkey: "Mod+Shift+J", callback: act(() => actions.toggleDialog("scripts"), "app") },
      { hotkey: "Mod+O", callback: act(() => actions.openDialog("import"), "app") },
      { hotkey: "Mod+E", callback: act(() => actions.openDialog("export"), "app") },
      { hotkey: "Mod+K", callback: act(() => actions.focusLeftSearch(), "app") },
      { hotkey: "Mod+F", callback: act(() => actions.focusLeftSearch(), "app") },
      { hotkey: "Mod+\\", callback: act(() => actions.toggleFocusMode(), "app") },
      { hotkey: "Mod+A", callback: act(selection.selectAll, "edit") },
      { hotkey: "Mod+G", callback: act(() => void selection.group(), "edit") },
      { hotkey: "Mod+Alt+G", callback: act(() => void selection.wrap(), "edit") },
      { hotkey: "Mod+Shift+G", callback: act(() => void selection.ungroup(), "edit") },
      { hotkey: "Mod+D", callback: act(() => void selection.duplicate(), "edit") },
      { hotkey: "Mod+B", callback: act(() => void selection.toggleBold(), "edit") },
      { hotkey: "Mod+I", callback: act(() => void selection.toggleItalic(), "edit") },
      { hotkey: "Mod+Shift+.", callback: act(() => void selection.stepFontSize(2), "edit") },
      { hotkey: "Mod+Shift+,", callback: act(() => void selection.stepFontSize(-2), "edit") },
      { hotkey: "Mod+Alt+ArrowUp", callback: act(() => void selection.stepFontWeight(100), "edit") },
      { hotkey: "Mod+Alt+ArrowDown", callback: act(() => void selection.stepFontWeight(-100), "edit") },
      { hotkey: "Alt+C", callback: act(() => void selection.center(), "edit") },
      { hotkey: "Alt+L", callback: act(() => void link.selectionOrPage(), "edit") },
      {
        hotkey: "Delete",
        callback: (event) => {
          if (editor.state.pixel?.selection) {
            if (standsAside(event, "edit")) return;
            event.preventDefault();
            pixels.clearSelectionPixels();
            return;
          }
          if (editor.state.pixel !== null) return;
          act(() => void selection.remove(), "edit")(event);
        },
      },
      {
        hotkey: "Backspace",
        callback: (event) => {
          if (editor.state.pixel?.selection) {
            if (standsAside(event, "edit")) return;
            event.preventDefault();
            pixels.clearSelectionPixels();
            return;
          }
          if (editor.state.pixel !== null) return;
          act(() => void selection.remove(), "edit")(event);
        },
      },
      {
        hotkey: "Escape",
        callback: (event) => {
          // Closing an open panel is an `app` key; stepping the selection up is an `edit` key.
          if (standsAside(event, "app")) return;
          const { dialogs } = editor.state;
          if (dialogs.history) actions.closeDialog("history");
          else if (dialogs.pins) actions.closeDialog("pins");
          else if (dialogs.chat) actions.closeDialog("chat");
          else if (dialogs.scripts) actions.closeDialog("scripts");
          else if (dialogs.timeline) actions.closeTimeline();
          else if (dialogs.verify) actions.closeDialog("verify");
          else if (editor.state.buildCodeFrameId !== null) actions.setBuildCodeFrame(null);
          else if (editor.state.pixel !== null) {
            event.preventDefault();
            if (editor.state.pixel.selection) actions.setPixel({ selection: null });
            else pixels.exit();
          }
          else if (!standsAside(event, "edit")) selection.escape();
        },
      },
      { hotkey: "ArrowLeft", callback: act(() => void selection.nudge(-editor.state.nudge.small, 0), "arrows") },
      { hotkey: "ArrowRight", callback: act(() => void selection.nudge(editor.state.nudge.small, 0), "arrows") },
      { hotkey: "ArrowUp", callback: act(() => void selection.nudge(0, -editor.state.nudge.small), "arrows") },
      { hotkey: "ArrowDown", callback: act(() => void selection.nudge(0, editor.state.nudge.small), "arrows") },
      { hotkey: "Shift+ArrowLeft", callback: act(() => void selection.nudge(-editor.state.nudge.big, 0), "arrows") },
      { hotkey: "Shift+ArrowRight", callback: act(() => void selection.nudge(editor.state.nudge.big, 0), "arrows") },
      { hotkey: "Shift+ArrowUp", callback: act(() => void selection.nudge(0, -editor.state.nudge.big), "arrows") },
      { hotkey: "Shift+ArrowDown", callback: act(() => void selection.nudge(0, editor.state.nudge.big), "arrows") },
      { hotkey: "Shift+I", callback: (event) => void (singleKeyShortcutsOn() && act(() => actions.toggleDialog("pins"), "app")(event)) },
      { hotkey: "Shift+C", callback: (event) => void (singleKeyShortcutsOn() && act(() => actions.toggleDialog("chat"), "app")(event)) },
      { hotkey: "Shift+P", callback: (event) => void (singleKeyShortcutsOn() && act(() => actions.openPresent(), "app")(event)) },
      { hotkey: "Shift+A", callback: (event) => void (singleKeyShortcutsOn() && act(() => actions.toggleTimeline(), "app")(event)) },
      // Enter and Tab take the key only when they have something to do: otherwise the focus moves as it always does.
      { hotkey: "Enter", callback: enter },
      { hotkey: "X", callback: pixelKey(() => actions.swapPixelColors()) },
      { hotkey: ",", callback: pixelKey(() => pixels.step(-1)) },
      { hotkey: ".", callback: pixelKey(() => pixels.step(1)) },
      { hotkey: "Tab", callback: (event) => void (!standsAside(event, "edit") && onCanvasSurface(targetOf(event)) && selection.selectSibling(1) && event.preventDefault()) },
      { hotkey: "Shift+Tab", callback: (event) => void (!standsAside(event, "edit") && onCanvasSurface(targetOf(event)) && selection.selectSibling(-1) && event.preventDefault()) },
      { hotkey: "PageUp", callback: act(() => void selection.stack(stackStep("PageUp", false)), "arrows") },
      { hotkey: "PageDown", callback: act(() => void selection.stack(stackStep("PageDown", false)), "arrows") },
      { hotkey: "Mod+PageUp", callback: act(() => void selection.stack(stackStep("PageUp", true)), "arrows") },
      { hotkey: "Mod+PageDown", callback: act(() => void selection.stack(stackStep("PageDown", true)), "arrows") },
    ];
    const always = new Set(["Mod+Z", "Mod+Shift+Z", "Mod+Y", "Mod+H", "Mod+O", "Mod+E", "Mod+K", "Mod+F", "Mod+\\", "Delete", "Backspace", "Escape", "Shift+I", "Shift+C", "Shift+P", "Shift+A", "Enter", "X", ",", "."]);
    return list.map((item) => (always.has(item.hotkey) ? item : { ...item, callback: design(item.callback) }));
  }, [editor, selection, history, pixels, link]);

  const tools = useMemo(
    () =>
      [...new Set([...Object.keys(toolHotkeys), ...Object.keys(pixelHotkeys)])].map((key) => ({
        hotkey: key,
        callback: (event: KeyboardEvent) => {
          if (!singleKeyShortcutsOn()) return;
          const pixel = editor.state.pixel !== null;
          const pixelTool = pixelHotkeys[key];
          const tool = toolHotkeys[key];
          if (pixel ? !pixelTool : !tool) return;
          act(() => (pixel ? editor.actions.setPixel({ tool: pixelTool }) : editor.actions.setTool(tool!)), "letters")(event);
        },
      })),
    [editor],
  );

  const target = typeof document === "undefined" ? undefined : document;
  useHotkeys(
    definitions.map(({ hotkey, callback }) => ({ hotkey: hotkey as never, callback: (event: KeyboardEvent) => callback(event) })),
    { target, ignoreInputs: true, preventDefault: false, stopPropagation: false },
  );
  // Capture phase: a tree or any other widget that would use the plain letter itself sees the key already handled (`defaultPrevented`) and leaves it.
  // `ignoreInputs` is off on purpose: the library would also skip every widget that "owns" letters (the tree's typeahead); `standsAside` skips text only.
  useHotkeys(
    tools.map(({ hotkey, callback }) => ({ hotkey: hotkey as never, callback: (event: KeyboardEvent) => callback(event) })),
    { target, ignoreInputs: false, preventDefault: false, stopPropagation: false, capture: true },
  );
}

