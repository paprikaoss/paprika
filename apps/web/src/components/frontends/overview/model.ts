import { relativeParts } from "@/lib/relative-time";
import type { LibraryEntry, LibraryFilter, OverviewFilter, OverviewView, WorkspaceEntry } from "./types";

export const workspacesView: OverviewView = { kind: "workspaces" };

export function sameView(a: OverviewView, b: OverviewView): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind === "project" && b.kind === "project" ? a.id === b.id : true;
}

export function recentWorkspacesCount(workspaces: readonly WorkspaceEntry[]): number {
  return workspaces.filter((workspace) => workspace.archived !== true && (workspace.lastOpenedAt ?? 0) > 0).length;
}

export function favoriteWorkspacesCount(workspaces: readonly WorkspaceEntry[]): number {
  return workspaces.filter((workspace) => workspace.archived !== true && workspace.favorited === true).length;
}

export function favoriteLibrariesCount(libraries: readonly LibraryEntry[]): number {
  return libraries.filter((library) => library.archived !== true && library.favorited === true).length;
}

export function filterWorkspaces(
  workspaces: readonly WorkspaceEntry[],
  view: OverviewView,
  query: string,
  projectFilter: OverviewFilter = "all",
): WorkspaceEntry[] {
  const needle = query.trim().toLocaleLowerCase();
  const matches = workspaces.filter((workspace) => {
    const archived = workspace.archived === true;
    if (view.kind === "project") {
      if (workspace.projectId !== view.id) return false;
      if (projectFilter === "archived" ? !archived : archived) return false;
      if (projectFilter === "favorites" && workspace.favorited !== true) return false;
    } else if (view.kind === "archived") {
      if (!archived) return false;
    } else if (view.kind === "favorites") {
      if (archived || workspace.favorited !== true) return false;
    } else if (view.kind === "recent") {
      if (archived || (workspace.lastOpenedAt ?? 0) <= 0) return false;
    } else {
      if (archived) return false;
    }
    return needle === "" || workspace.name.toLocaleLowerCase().includes(needle);
  });
  if (view.kind === "recent") {
    return [...matches].sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || b.updatedAt - a.updatedAt);
  }
  return matches;
}

/** Whether `library` matches the search `query` (name or description, ignoring case). */
export function matchesLibrary(library: LibraryEntry, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  return needle === "" || library.name.toLocaleLowerCase().includes(needle) || (library.description ?? "").toLocaleLowerCase().includes(needle);
}

export function filterLibraries(libraries: readonly LibraryEntry[], query: string, filter: LibraryFilter = "all"): LibraryEntry[] {
  return libraries.filter((library) => library.archived !== true && (filter !== "favorites" || library.favorited === true) && matchesLibrary(library, query));
}

export function filterProjectLibraries(
  libraries: readonly LibraryEntry[],
  projectId: string,
  query: string,
  projectFilter: OverviewFilter = "all",
): LibraryEntry[] {
  return libraries.filter((library) => {
    if (library.projectId !== projectId) return false;
    const archived = library.archived === true;
    if (projectFilter === "archived" ? !archived : archived) return false;
    if (projectFilter === "favorites" && library.favorited !== true) return false;
    return matchesLibrary(library, query);
  });
}

const units = { seconds: "second", minutes: "minute", hours: "hour", days: "day" } as const;

export function relativeTime(at: number, locale: string, nowLabel: string, now: number): string {
  const { unit, count } = relativeParts(at, now, 45);
  if (unit === "now") return nowLabel;
  if (unit === "days" && count >= 30) return new Date(at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-count, units[unit]);
}
