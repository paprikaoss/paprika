import { createStore, type Store } from "@tanstack/react-store";
import { createContext, useCallback, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import type { View } from "@/components/frontends/canvas";
import { readPersistedJson, writePersisted, writePersistedJson } from "@/lib/persist";

const STORAGE_KEY = "openTabs";
export const MAX_OPEN_TABS = 24;

export type TabSessionSnapshot = {
  pageId: string | null;
  designSystemOpen: boolean;
  zoom: number;
  camera: View | null;
  selection: readonly string[];
};

export type OpenTabsState = {
  /** Ordered opaque workspace/library IDs currently open in the tab strip. Persisted locally (IDs only, never names). */
  openIds: readonly string[];
  /** Per-tab in-memory session state (page, zoom/camera, selection, design system view). Cleared on unmount/reload. */
  snapshots: Readonly<Record<string, TabSessionSnapshot>>;
};

export type OpenTabsActions = {
  ensureOpen: (id: string) => void;
  /** Removes `id` from the open tabs and returns the next workspace ID to activate (or `null` to return to Overview). */
  close: (id: string, activeId: string | null) => string | null;
  /** Removes any closed/deleted/archived IDs from the tab strip while keeping `keepId` untouched. */
  prune: (validIds: ReadonlySet<string>, keepId?: string | null) => void;
  saveSnapshot: (id: string, patch: Partial<TabSessionSnapshot>) => void;
  getSnapshot: (id: string) => TabSessionSnapshot | null;
  clear: () => void;
};

export type OpenTabsStore = {
  store: Store<OpenTabsState>;
  actions: OpenTabsActions;
};

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string" && entry.length > 0);
}

export function normalizeTabIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_OPEN_TABS) break;
  }
  return out;
}

export function readPersistedTabIds(): string[] {
  const saved = readPersistedJson(STORAGE_KEY, isStringArray);
  return saved ? normalizeTabIds(saved) : [];
}

function persistTabIds(ids: readonly string[]) {
  if (ids.length === 0) writePersisted(STORAGE_KEY, null);
  else writePersistedJson(STORAGE_KEY, ids);
}

export function createOpenTabsStore(initialIds?: readonly string[]): OpenTabsStore {
  const start = initialIds !== undefined ? normalizeTabIds(initialIds) : readPersistedTabIds();
  const store = createStore<OpenTabsState>({
    openIds: start,
    snapshots: {},
  });

  const actions: OpenTabsActions = {
    ensureOpen: (id) => {
      if (!id) return;
      const current = store.state.openIds;
      if (current.includes(id)) return;
      const next = normalizeTabIds([...current, id]);
      store.setState((s) => ({ ...s, openIds: next }));
      persistTabIds(next);
    },
    close: (id, activeId) => {
      const current = store.state.openIds;
      const index = current.indexOf(id);
      const nextIds = index === -1 ? current : current.filter((x) => x !== id);
      let nextActive: string | null = activeId;
      if (activeId === id) {
        if (nextIds.length === 0) nextActive = null;
        else if (index >= 0 && index < nextIds.length) nextActive = nextIds[index] ?? null;
        else nextActive = nextIds[nextIds.length - 1] ?? null;
      }
      store.setState((s) => {
        const snapshots = { ...s.snapshots };
        delete snapshots[id];
        return { ...s, openIds: nextIds, snapshots };
      });
      persistTabIds(nextIds);
      return nextActive;
    },
    prune: (validIds, keepId = null) => {
      const current = store.state.openIds;
      const nextIds = current.filter((id) => id === keepId || validIds.has(id));
      if (nextIds.length === current.length) return;
      store.setState((s) => {
        const snapshots: Record<string, TabSessionSnapshot> = {};
        for (const id of nextIds) {
          if (s.snapshots[id]) snapshots[id] = s.snapshots[id]!;
        }
        return { ...s, openIds: nextIds, snapshots };
      });
      persistTabIds(nextIds);
    },
    saveSnapshot: (id, patch) => {
      if (!id) return;
      store.setState((s) => {
        const prev = s.snapshots[id] ?? { pageId: null, designSystemOpen: false, zoom: 1, camera: null, selection: [] };
        const next: TabSessionSnapshot = {
          pageId: patch.pageId !== undefined ? patch.pageId : prev.pageId,
          designSystemOpen: patch.designSystemOpen !== undefined ? patch.designSystemOpen : prev.designSystemOpen,
          zoom: patch.zoom !== undefined ? patch.zoom : prev.zoom,
          camera: patch.camera !== undefined ? patch.camera : prev.camera,
          selection: patch.selection !== undefined ? [...patch.selection] : prev.selection,
        };
        if (
          s.snapshots[id] &&
          prev.pageId === next.pageId &&
          prev.designSystemOpen === next.designSystemOpen &&
          prev.zoom === next.zoom &&
          prev.camera === next.camera &&
          prev.selection.length === next.selection.length &&
          prev.selection.every((val, i) => val === next.selection[i])
        ) {
          return s;
        }
        return { ...s, snapshots: { ...s.snapshots, [id]: next } };
      });
    },
    getSnapshot: (id) => store.state.snapshots[id] ?? null,
    clear: () => {
      store.setState(() => ({ openIds: [], snapshots: {} }));
      persistTabIds([]);
    },
  };

  return { store, actions };
}

const OpenTabsContext = createContext<OpenTabsStore | null>(null);

export function OpenTabsProvider({ initialIds, children }: { initialIds?: readonly string[]; children: ReactNode }) {
  const [instance] = useState(() => createOpenTabsStore(initialIds));
  return <OpenTabsContext.Provider value={instance}>{children}</OpenTabsContext.Provider>;
}

const EMPTY_IDS: readonly string[] = [];

const fallbackActions: OpenTabsActions = {
  ensureOpen: () => {},
  close: () => null,
  prune: () => {},
  saveSnapshot: () => {},
  getSnapshot: () => null,
  clear: () => {},
};

const noopSubscribe = () => () => {};
const getEmptyIds = () => EMPTY_IDS;

export function useOpenTabsIds(): readonly string[] {
  const ctx = useContext(OpenTabsContext);
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!ctx) return noopSubscribe();
      const sub = ctx.store.subscribe(onStoreChange);
      return () => sub.unsubscribe();
    },
    [ctx],
  );
  const getSnapshot = useCallback(() => (ctx ? ctx.store.state.openIds : EMPTY_IDS), [ctx]);
  return useSyncExternalStore(subscribe, getSnapshot, getEmptyIds);
}

export function useOpenTabsActions(): OpenTabsActions {
  return useContext(OpenTabsContext)?.actions ?? fallbackActions;
}

export function useOpenTabsContext(): OpenTabsStore | null {
  return useContext(OpenTabsContext);
}
