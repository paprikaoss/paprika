import type { ComponentEntry, ComponentGroup } from "@/components/frontends/libraries-panel";
import type { LibraryChange } from "@/components/frontends/library-publish";
import type { LoadableLibrary } from "@/components/frontends/library-load";
import type { LibraryUpdateDialogProps } from "@/components/frontends/library-update";
import type { LibraryEntry } from "@/components/frontends/overview";
import type { ServerComponentHit, ServerLibrary, ServerLibrarySummary, ServerLibraryUpdate } from "@/data/queries/libraries";

const entries = new WeakMap<ServerLibrary, LibraryEntry>();

/** Server row to overview entry; the same server object gives the same entry, so an unchanged row does not re-render its card. */
export function toLibraryEntry(library: ServerLibrary): LibraryEntry {
  let entry = entries.get(library);
  if (!entry) {
    entry = {
      id: library.id,
      name: library.name,
      description: library.description,
      components: library.components,
      version: library.version,
      unpublishedChanges: library.unpublishedChanges,
      loadedBy: library.loadedBy,
      updatedAt: library.updatedAt,
      archived: library.archived,
      favorited: library.favorited === true,
      projectId: library.folderId || null,
      cover: library.cover,
      ...(library.readOnly ? { fromOutside: true } : {}),
    };
    entries.set(library, entry);
  }
  return entry;
}

export const toLibraryEntries = (libraries: readonly ServerLibrary[]): LibraryEntry[] => libraries.map(toLibraryEntry);

const changeLists = new WeakMap<ServerLibrarySummary, LibraryChange[]>();

/** What changed since the last version, as the publish dialog lists it: components added, changed, removed, then tokens, then the rules. */
export function toLibraryChanges(summary: ServerLibrarySummary): LibraryChange[] {
  let list = changeLists.get(summary);
  if (!list) {
    list = [
      ...summary.added.map((c) => ({ kind: "added" as const, name: c.name || c.key })),
      ...summary.changed.map((c) => ({ kind: "changed" as const, name: c.name || c.key })),
      ...summary.removed.map((c) => ({ kind: "removed" as const, name: c.name || c.key })),
      ...summary.tokensChanged.map((name) => ({ kind: "token" as const, name })),
      ...(summary.rulesChanged ? [{ kind: "rules" as const }] : []),
    ];
    changeLists.set(summary, list);
  }
  return list;
}

/** How many changes the header counts. */
export const libraryChangeCount = (summary: ServerLibrarySummary) => toLibraryChanges(summary).length;

/** Libraries a workspace can load, published first, then favorited, then by name; a library never loads itself. */
export function toLoadableLibraries(
  libraries: readonly ServerLibrary[],
  workspaceId: string,
  projectNames?: ReadonlyMap<string, string>,
): LoadableLibrary[] {
  return libraries
    .filter((library) => library.id !== workspaceId && !library.archived)
    .map((library) => {
      const projectName = library.folderId ? (projectNames?.get(library.folderId) ?? null) : null;
      return {
        id: library.id,
        name: library.name,
        version: library.version,
        components: library.components,
        loaded: library.loaded,
        favorited: library.favorited === true,
        ...(projectName ? { projectName } : {}),
      };
    })
    .sort((a, b) => Number(b.version > 0) - Number(a.version > 0) || Number(b.favorited === true) - Number(a.favorited === true) || a.name.localeCompare(b.name));
}

const propsDetail = (hit: ServerComponentHit) => (hit.props ?? []).map((prop) => prop.name).join(", ");

/**
 * The panel's groups: one per library loaded here (titled with the version this workspace uses), in the order the
 * libraries come, then this workspace's own components under `localTitle`. Hits of libraries not loaded here are left out.
 */
/** `updates`: the newer version each library offers here (from `GET /api/workspaces/<id>/library-updates`, skipped ones left out). */
export function toComponentGroups(hits: readonly ServerComponentHit[], libraries: readonly ServerLibrary[], localTitle: string, updates?: ReadonlyMap<string, number>): ComponentGroup[] {
  const groups: ComponentGroup[] = [];
  const byLibrary = new Map<string, ComponentEntry[]>();
  for (const library of libraries) {
    if (!library.loaded) continue;
    const items: ComponentEntry[] = [];
    byLibrary.set(library.id, items);
    const update = updates?.get(library.id);
    groups.push({ id: library.id, title: `${library.name} · v${library.loadedVersion || library.version}`, items, ...(update !== undefined ? { update } : {}) });
  }
  const local: ComponentEntry[] = [];
  for (const hit of hits) {
    const entry: ComponentEntry = { key: hit.key, name: hit.name || hit.key, ...(propsDetail(hit) ? { detail: propsDetail(hit) } : {}) };
    if (hit.source === "local") local.push(entry);
    else if (hit.libraryId) byLibrary.get(hit.libraryId)?.push({ ...entry, libraryId: hit.libraryId });
  }
  groups.push({ id: "local", title: localTitle, items: local });
  return groups;
}

/** The newer version each loaded library offers here, skipped ones left out. */
export function toUpdateVersions(updates: readonly ServerLibraryUpdate[]): Map<string, number> {
  return new Map(updates.filter((update) => update.available).map((update) => [update.libraryId, update.latest]));
}

export type LibraryUpdateView = Pick<LibraryUpdateDialogProps, "libraryName" | "current" | "latest" | "components" | "instances" | "added" | "tokens" | "notes" | "lostOverrides">;

/** Server update row to the dialog's content: the components used here (removed ones marked), what else comes, the notes and the overrides lost. */
export function toLibraryUpdate(update: ServerLibraryUpdate): LibraryUpdateView {
  const removed = new Set(update.removedHere.map((c) => c.key));
  return {
    libraryName: update.libraryName,
    current: update.current,
    latest: update.latest,
    components: update.affected.map((c) => ({ name: c.name || c.key, instances: c.instances, ...(removed.has(c.key) ? { removed: true } : {}) })),
    instances: update.instances,
    added: update.summary.added.length,
    tokens: update.summary.tokensChanged,
    notes: update.notes,
    lostOverrides: update.lostOverrides.map((lost) => ({ path: lost.path, reason: lost.reason })),
  };
}
