import type { InheritedDesignSystem } from "@paprika/core";
import { useFormatForDisplay } from "@tanstack/react-hotkeys";
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { designSystemFontItems } from "@/adapters/design-system";
import { documentFonts, workspaceFontFamilies } from "@/adapters/doc-fonts";
import { rebasePanelOps, rememberWrites, toPatchKeys, type OwnWrites } from "@/adapters/panel-rebase";
import { panelInput, type PanelInput } from "@/adapters/properties";
import { FontPicker } from "@/components/frontends/font-picker";
import { PropertiesPanel, type FontPickerSlot, type PropertiesPanelLibrary, type PropertiesPanelProps, type PropertiesPanelShortcuts } from "@/components/frontends/properties-panel";
import { useDocLint } from "@/data/lint";
import { useLibrary, useWorkspaceLibraries } from "@/data/queries/libraries";
import { shallow, useLive, useLiveActions, useLiveClient } from "@/data/live";
import { showStatusToast } from "@/lib/notify";
import { readPersisted, writePersisted } from "@/lib/persist";
import { useEditor, useEditorActions, useEditorStore } from "../editor-store";
import { writeRatioLockPreference } from "../ratio-lock-preference";
import { createRelativeClock, RelativeClockProvider } from "../relative-time";
import { useFailureText, useReadOnlyNotice } from "../use-apply";
import { useOpenInLibrary } from "../use-open-library";
import { usePanelActivity } from "./activity";

const MemoPanel = memo(PropertiesPanel);

const STORAGE_KEY = "properties.sections";
const LEGACY_STORAGE_KEY = "paprika.properties.sections";
const ERROR_TOAST_ID = "properties:error";
const STALE_TOAST_ID = "properties:stale";

/** Moves the collapsed sections from the key that was stored under a doubled prefix to the current one, once. */
export function migrateSectionsKey() {
  const legacy = readPersisted(LEGACY_STORAGE_KEY);
  if (legacy === null) return;
  if (readPersisted(STORAGE_KEY) === null) writePersisted(STORAGE_KEY, legacy);
  writePersisted(LEGACY_STORAGE_KEY, null);
}

/** Shortest gap between two renders of the panel caused by document deltas (a burst of edits to what it shows). */
export const PANEL_REFRESH_MS = 100;

/**
 * The interval in use: `PANEL_REFRESH_MS`, or `window.__paprikaPanelRefreshMs` when an E2E test set it. The stale-panel
 * tests widen the window so a busy runner still lands an agent write inside it; the logic they check is the same.
 */
function panelRefreshMs(): number {
  const override = (globalThis as { __paprikaPanelRefreshMs?: unknown }).__paprikaPanelRefreshMs;
  return typeof override === "number" && override > 0 ? override : PANEL_REFRESH_MS;
}

export type PanelView = {
  input: PanelInput;
  /** Shows the latest document now when a refresh is waiting for the rest of its interval (nothing otherwise). */
  flush: () => void;
};

/**
 * The editor's selection and the live document, as one input that keeps its identity while the panel's view of them
 * does not change. A new selection is applied at once; a change to the document is applied at once when the panel has
 * been still for `refreshMs`, otherwise it waits for the rest of the interval and then shows the latest document (a
 * burst of 200 edits to the selected node renders the whole panel about ten times a second, not on every frame).
 * `flush` cuts the wait short: the panel calls it before the person acts on it, so a click never lands on a value the
 * document no longer has.
 */
export function usePanelInput(refreshMs = panelRefreshMs()): PanelView {
  const live = useLiveClient().store;
  const editor = useEditorStore();
  const [input, setInput] = useState(() => panelInput(null, live.state.doc, editor.state.selection));
  const held = useRef(input);
  const shownAt = useRef(0);
  const pending = useRef<(() => void) | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A new selection is shown in a transition: the layer's highlight (and the canvas) paint first and the panel's fields mount in slices after.
    const show = (next: PanelInput, selectionChanged = false) => {
      held.current = next;
      shownAt.current = Date.now();
      if (selectionChanged) startTransition(() => setInput(next));
      else setInput(next);
    };
    const refresh = () => {
      clearTimeout(timer);
      timer = undefined;
      pending.current = null;
      const next = panelInput(held.current, live.state.doc, editor.state.selection);
      if (next !== held.current) show(next);
    };
    const onChange = () => {
      const next = panelInput(held.current, live.state.doc, editor.state.selection);
      if (next === held.current) return;
      const wait = shownAt.current + refreshMs - Date.now();
      const selectionChanged = next.selected !== held.current.selected;
      if (selectionChanged || next.doc?.id !== held.current.doc?.id || wait <= 0) {
        clearTimeout(timer);
        timer = undefined;
        pending.current = null;
        show(next, selectionChanged && next.doc?.id === held.current.doc?.id);
      } else if (timer === undefined) {
        timer = setTimeout(refresh, wait);
        pending.current = refresh;
      }
    };
    onChange();
    const a = live.subscribe(onChange);
    const b = editor.subscribe(onChange);
    return () => {
      clearTimeout(timer);
      pending.current = null;
      a.unsubscribe();
      b.unsubscribe();
    };
  }, [live, editor, refreshMs]);
  const flush = useCallback(() => pending.current?.(), []);
  return { input, flush };
}

/** Font picker for the typography section: the document's families come from a memoized function of the live document. */
function FontSlot({ value, onValueChange }: { value: string; onValueChange: (family: string) => void }) {
  const fonts = useLive((state) => documentFonts(state.doc), shallow);
  const workspaceFonts = useLive((state) => workspaceFontFamilies(state.doc), shallow);
  const docId = useLive((state) => state.doc?.id ?? null);
  const docDs = useLive((state) => state.doc?.designSystem);
  const docFontsMap = useLive((state) => state.doc?.fonts);
  const { data: loaded } = useWorkspaceLibraries(docId);
  const inherited = useMemo<InheritedDesignSystem[]>(
    () =>
      (loaded ?? [])
        .filter((l) => l.loaded && l.designSystem)
        .map((l) => ({ libraryId: l.id, version: l.loadedVersion || l.version, designSystem: l.designSystem })),
    [loaded],
  );
  const designSystemFonts = useMemo(
    () =>
      docDs || docFontsMap || inherited.length > 0
        ? designSystemFontItems({ designSystem: docDs, fonts: docFontsMap } as never, inherited)
        : undefined,
    [docDs, docFontsMap, inherited],
  );
  const { openDialog } = useEditorActions();
  const handleManageFonts = useCallback(() => openDialog("fonts"), [openDialog]);
  return (
    <FontPicker
      value={value}
      onValueChange={onValueChange}
      designSystemFonts={designSystemFonts}
      documentFonts={fonts}
      workspaceFonts={workspaceFonts}
      onManageFonts={handleManageFonts}
    />
  );
}

const renderFontPicker: FontPickerSlot = (props) => <FontSlot {...props} />;

/** Hotkeys the panel hints at, as the platform spells them (`["Ctrl", "G"]`, `["⌘", "G"]`). */
function usePanelShortcuts(): PropertiesPanelShortcuts {
  const format = useFormatForDisplay();
  return useMemo(
    () => ({
      group: format("Mod+G", { parts: true }),
      ungroup: format("Mod+Shift+G", { parts: true }),
      wrap: format("Mod+Alt+G", { parts: true }),
      center: format("Alt+C", { parts: true }),
    }),
    [format],
  );
}

/** What the panel shows about libraries (ADR 0007): whether this document is one, the names of those it loaded, and "Open in library". Stable while they do not change. */
export function usePanelLibrary(): PropertiesPanelLibrary {
  const docId = useLive((s) => s.doc?.id ?? null);
  const { data: self } = useLibrary(docId);
  const { data: loaded } = useWorkspaceLibraries(docId);
  const { openNode } = useOpenInLibrary();
  const isLibrary = !!self;
  const names = useMemo(() => Object.fromEntries((loaded ?? []).map((library) => [library.id, library.name])), [loaded]);
  const onOpen = useCallback((id: string) => void openNode(id), [openNode]);
  return useMemo(() => ({ isLibrary, names, onOpen }), [isLibrary, names, onOpen]);
}

/**
 * Right panel of the editor: wires `PropertiesPanel` to the live document, the editor's selection and the server.
 * The panel gets the whole document by contract, so what keeps it still is the input: it changes only when a delta
 * touches something the panel shows (`adapters/properties`). Activity and lint feed the document panel only, and
 * are not even read while something is selected.
 */
export function Properties({ header, library }: { header?: ReactNode; library?: PropertiesPanelLibrary } = {}) {
  const { t } = useTranslation();
  const { apply } = useLiveActions();
  const { select, beginSampling, beginPicking, endPicking, openDesignSystem, setRatioLocked, openTimeline } = useEditorActions();
  const editorStore = useEditorStore();
  const getAnimationTimeMs = useCallback(() => editorStore.state.animationTimeMs, [editorStore]);
  const picking = useEditor((s) => s.picker !== null);
  const ratioLocked = useEditor((s) => s.ratioLocked);
  const onRatioLockedChange = useCallback(
    (locked: boolean) => {
      writeRatioLockPreference(locked);
      setRatioLocked(locked);
    },
    [setRatioLocked],
  );
  const pickNode = useMemo(() => ({ begin: beginPicking, cancel: endPicking, active: picking }), [beginPicking, endPicking, picking]);
  useState(migrateSectionsKey);
  const { input, flush } = usePanelInput();
  const liveStore = useLiveClient().store;
  // What the controls were rendered from: the base their ops were built on, even when a flush is already on its way.
  const rendered = useRef(input);
  const own = useRef<OwnWrites>(new Map());
  useLayoutEffect(() => {
    // The panel's own writes only matter for the selection they were made on.
    if (rendered.current.selected !== input.selected) own.current = new Map();
    rendered.current = input;
  }, [input]);

  // Any press, key or focus may be the start of an edit: the panel shows the latest document before the control handles it.
  useEffect(() => {
    const events = ["pointerdown", "keydown", "focusin"] as const;
    for (const type of events) window.addEventListener(type, flush, true);
    return () => {
      for (const type of events) window.removeEventListener(type, flush, true);
    };
  }, [flush]);
  const documentView = input.selected.length === 0;
  const { activity, marker, onSelectActivity } = usePanelActivity(documentView);
  const lint = useDocLint(documentView);
  const shortcuts = usePanelShortcuts();
  // One clock for the relative times of the activity rows: they tick together, in one commit.
  const [clock] = useState(() => createRelativeClock());

  // What the stable callbacks read at call time.
  const failure = useFailureText();
  const readOnly = useReadOnlyNotice();
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const texts = useRef({ title: "", failure, staleTitle: "", staleDescription: "", staleApply: "" });
  texts.current = { title: t("app.properties.applyFailed"), failure, staleTitle: t("app.properties.stale.title"), staleDescription: t("app.properties.stale.description"), staleApply: t("app.properties.stale.apply") };

  const report = useCallback((error: unknown) => {
    if (readOnlyRef.current(error)) return;
    // The panel hands its own `onError` only the message of the rejection: the text of `LiveOfflineError` and of `LiveInterruptedError` tell the two connection failures apart.
    const description = texts.current.failure(error);
    // One id: a rejected promise reported both here and by the panel's own `onError` shows one toast.
    showStatusToast({ status: "danger", id: ERROR_TOAST_ID, title: texts.current.title, description });
  }, []);

  const onApply = useCallback<PropertiesPanelProps["onApply"]>(
    (ops, label) => {
      // The control built its ops from what it showed: only what the person changed is sent, on top of the live document.
      const live = liveStore.state.doc;
      const { ops: whole, conflicts, forced } = rebasePanelOps(ops, rendered.current.doc, live, own.current);
      const rebased = whole
        .map((op) => (op.op === "update" && op.id !== undefined ? toPatchKeys(op, live?.nodes[op.id] as unknown as Record<string, unknown> | undefined) : op))
        .filter((op) => op.op !== "update" || Object.keys(op.props).length > 0);
      const send = (next: typeof ops) => {
        rememberWrites(own.current, next);
        const result = apply(next, label);
        // The panel only awaits what it must (select after a group); a plain field edit would otherwise drop the rejection.
        result.catch(report);
        return result;
      };
      if (conflicts.length > 0) {
        showStatusToast({
          status: "warning",
          id: STALE_TOAST_ID,
          title: texts.current.staleTitle,
          description: texts.current.staleDescription,
          action: { label: texts.current.staleApply, onAction: () => void send(forced) },
        });
      }
      if (rebased.length === 0) return Promise.resolve();
      return send(rebased);
    },
    [apply, report, liveStore],
  );
  const onError = useCallback((message: string) => report(message), [report]);

  return (
    <RelativeClockProvider clock={clock}>
      <MemoPanel
        doc={input.doc}
        node={input.node}
        selected={input.selected}
        lint={lint?.top}
        activity={activity}
        activityMarker={marker}
        onSelectActivity={onSelectActivity}
        onOpenDesignSystem={openDesignSystem}
        header={header}
        renderFontPicker={renderFontPicker}
        onApply={onApply}
        onSelect={select}
        onError={onError}
        onSampleColor={beginSampling}
        pickNode={pickNode}
        ratioLocked={ratioLocked}
        onRatioLockedChange={onRatioLockedChange}
        onOpenTimeline={openTimeline}
        getAnimationTimeMs={getAnimationTimeMs}
        storageKey={STORAGE_KEY}
        shortcuts={shortcuts}
        library={library}
      />
    </RelativeClockProvider>
  );
}
