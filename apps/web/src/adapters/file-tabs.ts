import type { FileSwitcherEntry, FileTabEntry } from "@/components/frontends/file-tabs";
import type { ServerLibrary } from "@/data/queries/libraries";
import type { ServerWorkspace } from "@/data/queries/workspaces";

export type FileTabsInput = {
  openIds: readonly string[];
  activeId: string | null;
  activeName: string;
  activeIsLibrary: boolean;
  workspaces?: readonly ServerWorkspace[];
  libraries?: readonly ServerLibrary[];
};

/**
 * Resolves the ordered tab entries for the open-file strip.
 * The active workspace is always represented even before the server list loads, using the live document's name
 * so renames reflect immediately without waiting for a list refetch.
 */
export function toFileTabEntries(input: FileTabsInput): FileTabEntry[] {
  const { openIds, activeId, activeName, activeIsLibrary, workspaces, libraries } = input;
  const wsById = new Map<string, ServerWorkspace>();
  for (const w of workspaces ?? []) wsById.set(w.id, w);
  const libById = new Map<string, ServerLibrary>();
  for (const l of libraries ?? []) libById.set(l.id, l);
  const hasLists = workspaces !== undefined || libraries !== undefined;

  const ids = activeId && !openIds.includes(activeId) ? [...openIds, activeId] : openIds;
  const out: FileTabEntry[] = [];
  for (const id of ids) {
    if (id === activeId) {
      const lib = libById.get(id);
      const ws = wsById.get(id);
      const kind = activeIsLibrary || lib !== undefined ? "library" : "workspace";
      const name = activeName || lib?.name || ws?.name || "";
      out.push({ id, name, kind });
      continue;
    }
    const lib = libById.get(id);
    if (lib) {
      if (lib.archived) continue;
      out.push({ id, name: lib.name, kind: "library" });
      continue;
    }
    const ws = wsById.get(id);
    if (ws) {
      if (ws.archived || ws.error) continue;
      out.push({ id, name: ws.name, kind: "workspace" });
      continue;
    }
    if (!hasLists) out.push({ id, name: "", kind: "workspace" });
  }
  return out;
}

/**
 * Lists non-archived workspaces and libraries for the quick-switcher popover, marking already-open ones.
 * Libraries are excluded from the workspaces list when the server includes them in both.
 */
export type SwitcherLists = { workspaces: FileSwitcherEntry[]; libraries: FileSwitcherEntry[] };

export function toSwitcherEntries(
  openIds: readonly string[],
  workspaces?: readonly ServerWorkspace[],
  libraries?: readonly ServerLibrary[],
): SwitcherLists {
  const openSet = new Set(openIds);
  const libIds = new Set<string>();
  const libraryRows: FileSwitcherEntry[] = [];
  for (const l of libraries ?? []) {
    libIds.add(l.id);
    if (l.archived) continue;
    libraryRows.push({ id: l.id, name: l.name, kind: "library", open: openSet.has(l.id) });
  }
  const workspaceRows: FileSwitcherEntry[] = [];
  for (const w of workspaces ?? []) {
    if (w.archived || w.error || libIds.has(w.id)) continue;
    workspaceRows.push({ id: w.id, name: w.name, kind: "workspace", open: openSet.has(w.id) });
  }
  return { workspaces: workspaceRows, libraries: libraryRows };
}
