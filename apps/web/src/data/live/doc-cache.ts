import type { Document } from "@paprika/core";

/** What a tab keeps of a workspace it showed, to open it again with only what changed since (ADR 0008). */
export type CachedDoc = {
  id: string;
  /** The workspace's creation time on the server (`epoch` of the `view` ack): a workspace deleted and made again with the same id is another one. */
  epoch: number;
  version: number;
  doc: Document;
  /** Pages whose content `doc` holds; `null`: the whole document. */
  loadedPages: readonly string[] | null;
  savedAt: number;
};

export type DocCache = {
  load: (id: string) => Promise<CachedDoc | null>;
  save: (entry: CachedDoc) => Promise<void>;
  remove: (id: string) => Promise<void>;
};

/** How many workspaces one browser keeps: the ones saved least recently go first. */
export const DOC_CACHE_LIMIT = 5;

const DB_NAME = "paprika-doc-cache";
const STORE = "docs";

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });

const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });

/** The cache in IndexedDB; `null` where there is none (tests, private windows that refuse it). Every failure reads as an empty cache. */
export function indexedDocCache(factory: IDBFactory | undefined = globalThis.indexedDB): DocCache | null {
  if (!factory) return null;
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
    }).catch((error: unknown) => {
      opening = null;
      throw error;
    });
    return opening;
  };
  return {
    load: async (id) => {
      try {
        const db = await open();
        const entry = (await done(db.transaction(STORE, "readonly").objectStore(STORE).get(id))) as CachedDoc | undefined;
        return entry && entry.id === id && typeof entry.version === "number" && entry.doc ? entry : null;
      } catch {
        return null;
      }
    },
    save: async (entry) => {
      try {
        const db = await open();
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        store.put(entry);
        const all = (await done(store.getAll())) as CachedDoc[];
        const stale = all.filter((e) => e.id !== entry.id).sort((x, y) => y.savedAt - x.savedAt).slice(DOC_CACHE_LIMIT - 1);
        for (const e of stale) store.delete(e.id);
        await finished(tx);
      } catch {
        // A full disk or a refused write only costs the next open its shortcut.
      }
    },
    remove: async (id) => {
      try {
        const db = await open();
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(id);
        await finished(tx);
      } catch {
        // Nothing to undo: the epoch check refuses a stale entry anyway.
      }
    },
  };
}

/** A cache in memory, for tests and for a tab without IndexedDB that still wants reconnections to resume. */
export function memoryDocCache(): DocCache & { entries: Map<string, CachedDoc> } {
  const entries = new Map<string, CachedDoc>();
  return {
    entries,
    load: async (id) => entries.get(id) ?? null,
    save: async (entry) => {
      entries.set(entry.id, entry);
      const extra = [...entries.values()].sort((x, y) => y.savedAt - x.savedAt).slice(DOC_CACHE_LIMIT);
      for (const e of extra) entries.delete(e.id);
    },
    remove: async (id) => void entries.delete(id),
  };
}
