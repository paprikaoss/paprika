import type { Document, Op } from "@paprika/core";
import { createStore, type Store } from "@tanstack/react-store";
import { fetchTeamStatus } from "../api";
import { indexedDocCache, type DocCache } from "./doc-cache";
import { applyDelta, touchedNodes } from "./doc-delta";
import {
  isFullDocFrame,
  type AckMessage,
  type ClientMessage,
  type CursorMessage,
  type DeltaMessage,
  type DocMessage,
  type NodesMessage,
  type PresenceMessage,
  type RawTeamStatus,
  type RendererMode,
  type ServerMessage,
  type StepResult,
  type WorkspaceNotice,
  type WorkspaceOp,
} from "./protocol";
import { isOfflineError, LiveOfflineError, LiveSocket, type SocketFactory } from "./socket";

export type Activity = {
  /** Version of the document that this entry produced. */
  id: number;
  actor: string;
  label: string;
  /** The server's kind of step (`ops`, `undo`, `redo`, `reload`...), as the message brought it. */
  kind: string;
  at: number;
  /** The nodes a delta created, kept per entry so a batch of steps from several actors can still be told apart; absent for a full snapshot. */
  created?: string[];
  /** The nodes the step is about (`touchedNodes`), to take the camera there from the activity list; absent for a full snapshot. */
  nodes?: string[];
};

export type { WorkspaceNotice };

/** Last presence of one agent, in order of arrival (the adapters give it a name and a tone). `at` is when it was last active. */
export type AgentPresence = {
  agent: string;
  actor: string;
  tool: string;
  nodes: string[];
  /** Pages of `nodes`, as the server reported them (absent from older servers). */
  pages?: string[];
  at: number;
};

/** Last cursor position of a remote team member (ephemeral). */
export type PeerCursor = {
  peer: string;
  name: string;
  workspaceId: string;
  pageId: string | null;
  x: number;
  y: number;
  at: number;
};

export type LiveState = {
  doc: Document | null;
  version: number;
  connected: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** An `error` frame with no `reqId` (a request that has a `reqId` rejects its own promise instead). */
  error: string | null;
  activity: Activity[];
  agents: AgentPresence[];
  cursors: PeerCursor[];
  /** `undefined` until known, `null` without team mode, otherwise the raw sidecar status. */
  team: RawTeamStatus | null | undefined;
  workspaceNotice: WorkspaceNotice | null;
  /** Last `pins` revision announced by the server (only a notice: pins themselves come from `/api/pins`). */
  pinsRev: number;
  /** Last `chat` revision announced by the server (only a notice: messages come from `/api/chat`). */
  chatRev: number;
  /** Last `verify` revision announced by the server (only a notice: reports come from `/api/verify/report`). */
  verifyRev: number;
  /** Pages whose content the document holds (ADR 0008); `null`: the whole document is here. The other pages are stubs until asked for. */
  loadedPages: readonly string[] | null;
  /** Pages asked for with `page` that have not arrived yet. */
  loadingPages: readonly string[];
};

export type LiveEvent =
  | { type: "workspaceOp"; op: WorkspaceOp }
  | { type: "pins"; rev: number }
  | { type: "chat"; workspaceId: string; rev: number }
  | { type: "chat_activity"; workspaceId: string; actor: string; state: "typing" | "idle" }
  | { type: "verify"; workspaceId: string; rev: number };

export type LiveActions = {
  /** Resolves with the version when the server acks the ops, rejects with the server's message or `LiveOfflineError`. */
  apply: (ops: Op[], label?: string) => Promise<number>;
  undo: () => Promise<number>;
  redo: () => Promise<number>;
  undoOwn: () => Promise<StepResult | undefined>;
  redoOwn: () => Promise<StepResult | undefined>;
  undoStep: (step: number) => Promise<StepResult | undefined>;
  redoStep: (step: number) => Promise<StepResult | undefined>;
  /** Reports which renderer the page uses (`hello`); sent again after every reconnection. */
  setRenderer: (renderer: RendererMode) => void;
  /** Broadcasts ephemeral typing state to other viewers of the workspace chat. */
  sendChatTyping: (typing: boolean, workspaceId?: string) => void;
  /** Broadcasts this person's pointer position in world coordinates to connected team members. */
  sendCursor: (cursor: { workspaceId?: string; pageId?: string | null; x?: number; y?: number; left?: boolean }) => void;
  dismissWorkspaceNotice: () => void;
  clearError: () => void;
  showError: (message: string) => void;
};

export type FlushScheduler = (flush: () => void) => () => void;

export type LiveClientOptions = {
  url?: string | (() => string);
  socketFactory?: SocketFactory;
  /** Reconnection delays, see `reconnectDelays`. */
  delays?: readonly number[];
  /** Groups the frames that arrive together into one state update. Default: next animation frame, at most 50 ms. */
  schedule?: FlushScheduler;
  /** How long a version announced by an ack may stay unseen before the client asks for a snapshot (default 1500 ms). */
  staleResyncMs?: number;
  fetchTeam?: () => Promise<RawTeamStatus | null | undefined>;
  now?: () => number;
  /** Announces `pages` in `hello`, so the server sends the page in view and the others on demand (ADR 0008). Default true. */
  pages?: boolean;
  /**
   * Where the tab keeps the last version of each workspace it showed, to open it again with only what changed since (PAP-A-073).
   * Default: IndexedDB when the browser has it; `null` turns it off.
   */
  cache?: DocCache | null;
  /** How long the document must stay still before the tab saves it to `cache` (default 2000 ms; it is also saved when the tab is hidden). */
  cacheDelayMs?: number;
};

export type LiveClient = {
  readonly store: Store<LiveState>;
  readonly actions: LiveActions;
  /** Idempotent and StrictMode safe: the socket is created in a microtask, only if `stop` did not come first. */
  start: () => void;
  stop: () => void;
  /** Asks the server to send this workspace (`null`: the active one). Resolves on the ack, rejects with the server's message. */
  view: (workspaceId: string | null) => Promise<void>;
  /** The page in view (`null`: the first one). A page the document holds only as a stub is asked for (`page`), once. */
  showPage: (pageId: string | null) => void;
  /** Loads the page that holds `nodeId` when that node is not in the document yet; resolves with the page id (`null` when the server does not know the node). */
  loadPageOf: (nodeId: string) => Promise<string | null>;
  subscribe: (listener: (event: LiveEvent) => void) => () => void;
};

export const STALE_RESYNC_MS = 1500;
export const CACHE_DELAY_MS = 2000;
export const FLUSH_FALLBACK_MS = 50;
/** How long `untilShown` waits for the echo of an ack: past the resync of a version left unseen (`STALE_RESYNC_MS`), so a lost delta still comes in first. */
export const ECHO_WAIT_MS = 2 * STALE_RESYNC_MS;

/**
 * Resolves once the store shows `version` of the document it shows now: the server's ack can arrive before the delta it
 * announces, and code that reads the document right after its own write must not see the state from before it. It also
 * resolves when the workspace changes, the socket goes down or `timeoutMs` passes, so a caller never waits forever.
 */
export function untilShown(store: Store<LiveState>, version: number, timeoutMs = ECHO_WAIT_MS): Promise<void> {
  const docId = store.state.doc?.id ?? null;
  const done = () => store.state.version >= version || (store.state.doc?.id ?? null) !== docId || !store.state.connected;
  if (done()) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      sub.unsubscribe();
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const sub = store.subscribe(() => {
      if (done()) finish();
    });
  });
}
export const AGENT_TTL_MS = 120_000;
export const CURSOR_TTL_MS = 15_000;
export const MAX_ACTIVITY = 30;
/** The workspace operations of an agent that become a notice (the adapter in `adapters/notice` has a sentence for exactly these). */
const NOTICE_OPS: ReadonlySet<string> = new Set(["delete", "open", "rename"]);

export function frameScheduler(): FlushScheduler {
  return (flush) => {
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      cancel();
      flush();
    };
    const cancel = () => {
      if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
      raf = 0;
      clearTimeout(timer);
      timer = undefined;
    };
    if (typeof requestAnimationFrame === "function") raf = requestAnimationFrame(run);
    timer = setTimeout(run, FLUSH_FALLBACK_MS);
    return cancel;
  };
}

export function initialLiveState(): LiveState {
  return {
    doc: null,
    version: 0,
    connected: false,
    canUndo: false,
    canRedo: false,
    error: null,
    activity: [],
    agents: [],
    cursors: [],
    team: undefined,
    workspaceNotice: null,
    pinsRev: 0,
    chatRev: 0,
    verifyRev: 0,
    loadedPages: null,
    loadingPages: [],
  };
}

const sameList = (a: readonly string[] | null, b: readonly string[] | null) => a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));

/** Whether the document holds the content of this page (always true for a whole document). */
export const isPageLoaded = (state: Pick<LiveState, "loadedPages">, pageId: string | null) => state.loadedPages === null || pageId === null || state.loadedPages.includes(pageId);

const withPages = (pages: string[] | undefined) => (pages && pages.length > 0 ? { pages } : {});

/** Merges a presence frame into the roster: updates the agent in place, appends a new one, drops the ones past the TTL. */
export function applyPresence(list: AgentPresence[], message: PresenceMessage, now: number): AgentPresence[] {
  const at = now - Math.max(0, message.idle || 0);
  const live = list.filter((a) => now - a.at < AGENT_TTL_MS || a.agent === message.agent);
  if (message.released) return live.filter((a) => a.agent !== message.agent);
  const previous = live.find((a) => a.agent === message.agent);
  if (previous) {
    return live.map((a) =>
      a === previous
        ? { ...a, actor: message.actor || a.actor, tool: message.tool, nodes: message.nodes.length ? message.nodes : a.nodes, ...(message.nodes.length ? withPages(message.pages) : a.pages ? { pages: a.pages } : {}), at: Math.max(a.at, at) }
        : a,
    );
  }
  return [...live, { agent: message.agent, actor: message.actor, tool: message.tool, nodes: message.nodes, ...withPages(message.pages), at }];
}

/** Merges a remote team member cursor frame into the cursor list, dropping stale entries and cleared peers. */
export function applyCursor(list: PeerCursor[], message: CursorMessage, now: number): PeerCursor[] {
  const live = list.filter((c) => now - c.at < CURSOR_TTL_MS || c.peer === message.peer);
  if (message.left) {
    const ws = message.workspaceId ?? "";
    const next = live.filter((c) => c.peer !== message.peer || (ws !== "" && c.workspaceId !== ws));
    return next.length === list.length && next.every((c, i) => c === list[i]) ? list : next;
  }
  if (typeof message.x !== "number" || typeof message.y !== "number" || !Number.isFinite(message.x) || !Number.isFinite(message.y)) {
    return live.length === list.length ? list : live;
  }
  const workspaceId = message.workspaceId ?? "";
  const pageId = message.pageId || null;
  const previous = live.find((c) => c.peer === message.peer);
  const name = message.name || previous?.name || message.peer.slice(0, 8);
  const entry: PeerCursor = { peer: message.peer, name, workspaceId, pageId, x: message.x, y: message.y, at: now };
  if (previous) return live.map((c) => (c === previous ? entry : c));
  return [...live, entry];
}

type Deferred = { resolve: () => void; reject: (error: Error) => void };

/** One per app (`LiveProvider` makes it): nothing here is created at import time. */
export function createLiveClient(options: LiveClientOptions = {}): LiveClient {
  const store = createStore<LiveState>(initialLiveState());
  const now = options.now ?? Date.now;
  const schedule = options.schedule ?? frameScheduler();
  const staleResyncMs = options.staleResyncMs ?? STALE_RESYNC_MS;
  const fetchTeam = options.fetchTeam ?? (() => fetchTeamStatus());
  const pagesEnabled = options.pages ?? true;
  const cache = options.cache === undefined ? indexedDocCache() : options.cache;
  const cacheDelayMs = options.cacheDelayMs ?? CACHE_DELAY_MS;
  /** Creation time of each workspace the server named in a `view` ack: with it, the version in hand can be resumed instead of downloaded again. */
  const epochs = new Map<string, number>();
  /** The workspace whose document came from the cache and that no frame of the server has confirmed yet: a snapshot of it always replaces it. */
  let fromCache: string | null = null;
  /** The page the editor shows (`null`: the first one): named in `view` and asked for with `page` when it is only a stub. */
  let wantedPage: string | null = null;
  const listeners = new Set<(event: LiveEvent) => void>();
  const emit = (event: LiveEvent) => {
    for (const listener of [...listeners]) listener(event);
  };

  let viewId: string | null = null;
  let renderer: RendererMode | null = null;
  let noticeSeq = 0;
  let pending: string[] = [];
  /** Presence frames of the frame in progress, each with the time it arrived (`idle` counts back from it). */
  let pendingPresence: { message: PresenceMessage; at: number }[] = [];
  let pendingCursors: { message: CursorMessage; at: number }[] = [];
  let cancelFlush: (() => void) | null = null;
  let resyncing = false;
  let staleTimer: ReturnType<typeof setTimeout> | undefined;
  let staleVersion = 0;
  const queuedViews: Deferred[] = [];

  const set = (update: (state: LiveState) => LiveState) => {
    const prev = store.state;
    const next = update(prev);
    if (next !== prev) store.setState(() => next);
  };

  /** The version of the workspace in view that the tab already holds (in memory or from the cache), for the server to send only what changed since. */
  const resumeFields = () => {
    const { doc, version, loadedPages } = store.state;
    const epoch = viewId ? epochs.get(viewId) : undefined;
    if (!doc || !viewId || doc.id !== viewId || !epoch) return {};
    return { since: version, epoch, ...(loadedPages !== null ? { cachedPages: [...loadedPages] } : {}) };
  };

  const viewMessage = (): ClientMessage => ({
    type: "view",
    ...(viewId ? { workspaceId: viewId } : {}),
    ...(pagesEnabled && wantedPage ? { pageId: wantedPage } : {}),
    ...resumeFields(),
  });

  const learnEpoch = (ack: AckMessage) => {
    if (!ack.workspaceId || !ack.epoch) return;
    epochs.set(ack.workspaceId, ack.epoch);
    scheduleSave();
  };

  /** The view request on its way: a second `view` for the same workspace joins it instead of asking for another snapshot. */
  let inflight: { id: string | null; waiters: Deferred[] } | null = null;
  /** Whether anyone has asked for a workspace (`view`) in this client's life: until then the server decides (the active one, after its short wait). */
  let asked = false;
  /** The workspace (`null`: the active one) the server confirmed on THIS connection: asking for it again would only download the same document again. */
  let ackedView: { id: string | null } | null = null;

  const sendView = (waiters: Deferred[]) => {
    const entry = { id: viewId, waiters };
    inflight = entry;
    ackedView = null;
    const settle = () => {
      if (inflight === entry) inflight = null;
    };
    socket.request(viewMessage()).then(
      (ack) => {
        learnEpoch(ack);
        // Only the latest request says what the server is showing now: the late ack of an earlier one (a quick a, then b) does not.
        if (inflight === entry) ackedView = { id: entry.id };
        settle();
        for (const waiter of entry.waiters) waiter.resolve();
      },
      (error: unknown) => {
        settle();
        ackedView = null;
        if (isOfflineError(error) && socket.isRunning) {
          queuedViews.push(...entry.waiters);
          return;
        }
        // A refused workspace is not the one to ask for on the next connection: go back to following the active one.
        if (!isOfflineError(error) && viewId === entry.id) viewId = null;
        for (const waiter of entry.waiters) waiter.reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  };

  const resync = () => {
    if (resyncing || !socket.isOpen) return;
    resyncing = true;
    socket.request(viewMessage()).then(learnEpoch, () => {
      resyncing = false;
    });
  };

  const armStale = (wait: number) => {
    clearTimeout(staleTimer);
    staleTimer = setTimeout(() => {
      staleTimer = undefined;
      const want = staleVersion;
      if (!socket.isOpen || store.state.version >= want) {
        staleVersion = 0;
        return;
      }
      // Frames are still waiting for the next batch: they may be the version, look again once they were applied.
      if (pending.length > 0) {
        armStale(staleResyncMs);
        return;
      }
      staleVersion = 0;
      socket.request(viewMessage()).then(learnEpoch, () => {});
    }, wait);
  };

  /** The ack of a request announces a version of the workspace that request left from; one for another workspace says nothing about this one. */
  const checkStale = (version: number, docId: string | null) => {
    if ((store.state.doc?.id ?? null) !== docId) return;
    if (version <= store.state.version || version <= staleVersion) return;
    staleVersion = version;
    armStale(staleResyncMs);
  };

  const record = (state: LiveState, doc: Document, message: DocMessage | DeltaMessage, created?: string[], nodes?: string[]): LiveState => {
    const quiet = message.kind === "reload" && message.actor === "server";
    const entry: Activity = { id: message.version, actor: message.actor, label: message.label, kind: message.kind, at: now(), ...(created ? { created } : {}), ...(nodes && nodes.length > 0 ? { nodes } : {}) };
    return {
      ...state,
      doc,
      version: message.version,
      canUndo: message.canUndo,
      canRedo: message.canRedo,
      activity: quiet ? state.activity : [entry, ...state.activity].slice(0, MAX_ACTIVITY),
    };
  };

  /**
   * A snapshot of another workspace while the tab asked for one by id. The server sends the active workspace to a connection that has
   * not named one yet (its short wait), so a reconnection whose `view` arrives late brings it first: taking it would close the editor
   * and open it again on the first page.
   */
  const foreignDoc = (message: DocMessage) => viewId !== null && message.doc.id !== viewId;

  const applyDoc = (state: LiveState, message: DocMessage): LiveState => {
    if (foreignDoc(message)) return state;
    resyncing = false;
    if (fromCache !== null) {
      fromCache = null;
      return { ...record(state, message.doc, message), activity: [], loadedPages: message.partial ? message.partial.loaded : null, loadingPages: [] };
    }
    const loadedPages = message.partial ? message.partial.loaded : null;
    const loadingPages = loadedPages === null ? [] : state.loadingPages.filter((id) => !loadedPages.includes(id));
    if (state.doc && state.doc.id !== message.doc.id) {
      return { ...state, doc: message.doc, version: message.version, canUndo: message.canUndo, canRedo: message.canRedo, activity: [], loadedPages, loadingPages };
    }
    // The same version again (the overview's `open` broadcast, then the answer to `view`): nothing changed, so the document, its nodes
    // and the activity stay as they are and only what the frame says about undo and redo is taken. A snapshot with other pages loaded is
    // another document in hand, so it is taken.
    if (state.doc && state.version === message.version && sameList(state.loadedPages, loadedPages)) {
      return state.canUndo === message.canUndo && state.canRedo === message.canRedo ? state : { ...state, canUndo: message.canUndo, canRedo: message.canRedo };
    }
    if (state.doc && state.version === message.version) return { ...state, doc: message.doc, canUndo: message.canUndo, canRedo: message.canRedo, loadedPages, loadingPages };
    return { ...record(state, message.doc, message), loadedPages, loadingPages };
  };

  /** A page that arrived: its nodes (and the assets they use) join the document; the version stays, the deltas after it bring the rest. */
  const applyNodes = (state: LiveState, message: NodesMessage): LiveState => {
    const loadingPages = state.loadingPages.filter((id) => id !== message.pageId);
    if (!state.doc || state.doc.id !== message.id || state.loadedPages === null) return loadingPages.length === state.loadingPages.length ? state : { ...state, loadingPages };
    const doc: Document = { ...state.doc, nodes: { ...state.doc.nodes, ...message.nodes } };
    if (message.assets) doc.assets = { ...state.doc.assets, ...message.assets };
    return { ...state, doc, loadedPages: message.loaded, loadingPages };
  };

  /** Asks for the page in view when the document holds it only as a stub, once per page and connection. */
  const ensurePage = () => {
    if (!pagesEnabled || !socket.isOpen) return;
    const state = store.state;
    if (!state.doc || state.loadedPages === null || wantedPage === null) return;
    const page = state.doc.nodes[wantedPage];
    if (page?.type !== "page" || state.loadedPages.includes(wantedPage) || state.loadingPages.includes(wantedPage)) return;
    const pageId = wantedPage;
    set((s) => ({ ...s, loadingPages: [...s.loadingPages, pageId] }));
    socket.request({ type: "page", pageId }).catch(() => {
      set((s) => (s.loadingPages.includes(pageId) ? { ...s, loadingPages: s.loadingPages.filter((id) => id !== pageId) } : s));
    });
  };

  const flush = () => {
    cancelFlush?.();
    cancelFlush = null;
    const raws = pending;
    pending = [];
    const presences = pendingPresence;
    pendingPresence = [];
    const cursorsIn = pendingCursors;
    pendingCursors = [];
    if (raws.length === 0 && presences.length === 0 && cursorsIn.length === 0) return;
    // A full snapshot supersedes everything queued before it, unless it is of another workspace than the one asked for.
    let from = 0;
    const parsed = new Map<number, DocMessage>();
    for (let i = raws.length - 1; i >= 0; i -= 1) {
      if (!isFullDocFrame(raws[i] as string)) continue;
      const message = JSON.parse(raws[i] as string) as DocMessage;
      parsed.set(i, message);
      if (foreignDoc(message)) continue;
      from = i;
      break;
    }
    const messages = raws.slice(from).map((raw, i) => parsed.get(from + i) ?? (JSON.parse(raw) as DocMessage | DeltaMessage | NodesMessage));
    const owned = new Set<object>();
    let mismatch = false;
    set((state) => {
      let current = state;
      for (const message of messages) {
        if (message.type === "doc") {
          current = applyDoc(current, message);
          owned.clear();
          continue;
        }
        if (message.type === "nodes") {
          current = applyNodes(current, message);
          owned.clear();
          continue;
        }
        // A delta of another workspace (late, after a `view` switched to this one) says nothing about this document: drop it, no snapshot needed.
        if (current.doc && current.doc.id !== message.id) continue;
        if (!current.doc || message.base !== current.version) {
          if (current.doc && message.version <= current.version) continue;
          mismatch = true;
          break;
        }
        if (fromCache === message.id) fromCache = null;
        const result = applyDelta(current.doc, message, owned);
        current = record(current, result.doc, message, result.created, touchedNodes(result.doc, result));
        // A delta only carries `loaded` when the server is tracking this connection in partial-page mode (including a resume from a
        // full-document cache whose `loadedPages` was `null`): adopt it whenever the tab opted into partial pages, so `ensurePage`
        // asks for pages created afterwards instead of assuming every page is loaded.
        if (message.loaded && pagesEnabled) {
          const loaded = message.loaded;
          const loadingPages = current.loadingPages.length === 0 ? current.loadingPages : current.loadingPages.filter((id) => !loaded.includes(id));
          current = { ...current, loadedPages: loaded, loadingPages };
        }
      }
      // Who is where: every presence of the frame, in order, in the same update as the document (one commit per region, not one per message).
      if (presences.length > 0) {
        let agents = current.agents;
        for (const { message, at } of presences) agents = applyPresence(agents, message, at);
        current = { ...current, agents };
      }
      if (cursorsIn.length > 0) {
        let cursors = current.cursors;
        for (const { message, at } of cursorsIn) cursors = applyCursor(cursors, message, at);
        current = { ...current, cursors };
      }
      return current;
    });
    if (mismatch) resync();
    else ensurePage();
  };

  const queueFlush = () => {
    if (!cancelFlush) cancelFlush = schedule(flush);
  };

  const queueDoc = (raw: string) => {
    pending.push(raw);
    queueFlush();
  };

  const onMessage = (message: ServerMessage) => {
    switch (message.type) {
      case "team":
        set((s) => ({ ...s, team: message.status }));
        break;
      case "workspaceOp": {
        const { op } = message;
        if (op.op === "delete" && cache) {
          epochs.delete(op.workspaceId);
          void cache.remove(op.workspaceId);
        }
        emit({ type: "workspaceOp", op });
        if (!NOTICE_OPS.has(op.op) || !op.actor.startsWith("agent")) break;
        set((s) =>
          op.op === "rename" && s.doc?.id !== op.workspaceId
            ? s
            : { ...s, workspaceNotice: { id: ++noticeSeq, actor: op.actor, op: op.op, workspaceName: op.workspaceName, detail: op.detail ?? {} } },
        );
        break;
      }
      case "pins":
        set((s) => ({ ...s, pinsRev: message.rev }));
        emit({ type: "pins", rev: message.rev });
        break;
      case "chat":
        set((s) => ({ ...s, chatRev: message.rev }));
        emit({ type: "chat", workspaceId: message.workspaceId, rev: message.rev });
        break;
      case "chat_activity":
        emit({ type: "chat_activity", workspaceId: message.workspaceId, actor: message.actor, state: message.state });
        break;
      case "verify":
        set((s) => ({ ...s, verifyRev: message.rev }));
        emit({ type: "verify", workspaceId: message.workspaceId, rev: message.rev });
        break;
      case "presence":
        // Not applied here: a hundred reports in one frame (an agent reading node after node) would be a hundred updates of the store.
        pendingPresence.push({ message, at: now() });
        queueFlush();
        break;
      case "cursor":
        pendingCursors.push({ message, at: now() });
        queueFlush();
        break;
      case "error":
        set((s) => ({ ...s, error: message.message }));
        break;
      default:
        break;
    }
  };

  const reportRenderer = () => {
    if (renderer || pagesEnabled) socket.send({ type: "hello", ...(renderer ? { renderer } : {}), ...(pagesEnabled ? { pages: true } : {}), reqId: socket.nextReqId() });
  };

  const socket: LiveSocket = new LiveSocket({
    url: options.url ?? (() => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`),
    factory: options.socketFactory,
    delays: options.delays,
    handlers: {
      onOpen: () => {
        set((s) => ({ ...s, connected: true }));
        reportRenderer();
        resyncing = false;
        ackedView = null;
        // Nobody has asked yet (the socket opens before the route mounts): the server sends the active workspace after a short wait
        // unless a `view` comes first, so sending one here with no id would only bring a document that the route's own `view` replaces.
        if (asked || queuedViews.length > 0) sendView(queuedViews.splice(0));
      },
      onClose: () => {
        resyncing = false;
        ackedView = null;
        set((s) => (s.connected || s.loadingPages.length > 0 ? { ...s, connected: false, loadingPages: [] } : s));
      },
      onDocFrame: queueDoc,
      onMessage,
    },
  });

  const request = async (message: ClientMessage): Promise<AckMessage> => {
    const docId = store.state.doc?.id ?? null;
    const ack = await socket.request(message);
    checkStale(ack.version, docId);
    return ack;
  };

  const actions: LiveActions = {
    apply: async (ops, label = "") => (await request({ type: "ops", ops, label })).version,
    undo: async () => (await request({ type: "undo" })).version,
    redo: async () => (await request({ type: "redo" })).version,
    undoOwn: async () => (await request({ type: "undo", mode: "own" })).step,
    redoOwn: async () => (await request({ type: "redo", mode: "own" })).step,
    undoStep: async (step) => (await request({ type: "undo", mode: "step", step })).step,
    redoStep: async (step) => (await request({ type: "redo", mode: "step", step })).step,
    setRenderer: (mode) => {
      // The same mode again (an editor that mounts again) says nothing new: reconnections already repeat it.
      if (renderer === mode) return;
      renderer = mode;
      reportRenderer();
    },
    sendChatTyping: (typing, workspaceId) => {
      if (!socket.isOpen) return;
      socket.send({ type: "chat_typing", typing, ...(workspaceId ? { workspaceId } : {}) });
    },
    sendCursor: (cursor) => {
      if (!socket.isOpen) return;
      socket.send({
        type: "cursor",
        ...(cursor.workspaceId ? { workspaceId: cursor.workspaceId } : {}),
        ...(cursor.pageId ? { pageId: cursor.pageId } : {}),
        ...(cursor.left ? { left: true } : { x: cursor.x, y: cursor.y }),
      });
    },
    dismissWorkspaceNotice: () => set((s) => (s.workspaceNotice === null ? s : { ...s, workspaceNotice: null })),
    clearError: () => set((s) => (s.error === null ? s : { ...s, error: null })),
    showError: (message) => set((s) => ({ ...s, error: message })),
  };

  /**
   * Shows the cached version of a workspace before the server answers, and remembers its epoch so the `view` asks only for what
   * changed since. `null` when there is nothing to read (no cache, the active workspace, or this workspace is already in hand).
   */
  const prime = (workspaceId: string | null): Promise<void> | null => {
    if (!cache || !workspaceId || store.state.doc?.id === workspaceId) return null;
    return cache.load(workspaceId).then((entry) => {
      if (!entry || viewId !== workspaceId || store.state.doc?.id === workspaceId) return;
      if (entry.loadedPages !== null && !pagesEnabled) return;
      epochs.set(workspaceId, entry.epoch);
      fromCache = workspaceId;
      set((s) => ({ ...s, doc: entry.doc, version: entry.version, canUndo: false, canRedo: false, activity: [], loadedPages: entry.loadedPages, loadingPages: [] }));
    });
  };

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** The version last written to the cache, per workspace, so a quiet tab does not write the same document again. */
  const saved = new Map<string, number>();
  const saveNow = () => {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    const { doc, version, loadedPages } = store.state;
    if (!cache || !doc || fromCache === doc.id) return;
    const epoch = epochs.get(doc.id);
    if (!epoch || saved.get(doc.id) === version) return;
    saved.set(doc.id, version);
    void cache.save({ id: doc.id, epoch, version, doc, loadedPages, savedAt: now() });
  };
  const scheduleSave = () => {
    if (!cache) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, cacheDelayMs);
  };
  const onHidden = () => {
    if (typeof document === "undefined" || document.visibilityState === "hidden") saveNow();
  };
  let unsubscribeSave: (() => void) | null = null;

  let wanted = false;
  let started = false;
  let teamAbort: AbortController | null = null;

  return {
    store,
    actions,
    start: () => {
      wanted = true;
      queueMicrotask(() => {
        if (!wanted || started) return;
        started = true;
        socket.start();
        if (cache && !unsubscribeSave) {
          let last = store.state.doc;
          const sub = store.subscribe(() => {
            if (store.state.doc === last) return;
            last = store.state.doc;
            scheduleSave();
          });
          if (typeof window !== "undefined") {
            window.addEventListener("pagehide", saveNow);
            document.addEventListener("visibilitychange", onHidden);
          }
          unsubscribeSave = () => {
            sub.unsubscribe();
            if (typeof window !== "undefined") {
              window.removeEventListener("pagehide", saveNow);
              document.removeEventListener("visibilitychange", onHidden);
            }
          };
        }
        const abort = new AbortController();
        teamAbort = abort;
        void fetchTeam().then((team) => {
          // `undefined`: the server did not say (an error, no answer): nothing is known, so the state stays as it is.
          if (abort.signal.aborted || team === undefined) return;
          set((s) => (s.team !== undefined ? s : { ...s, team }));
        });
      });
    },
    stop: () => {
      wanted = false;
      if (!started) return;
      started = false;
      teamAbort?.abort();
      teamAbort = null;
      saveNow();
      unsubscribeSave?.();
      unsubscribeSave = null;
      clearTimeout(staleTimer);
      staleTimer = undefined;
      staleVersion = 0;
      cancelFlush?.();
      cancelFlush = null;
      pending = [];
      pendingPresence = [];
      pendingCursors = [];
      for (const waiter of queuedViews.splice(0)) waiter.reject(new LiveOfflineError());
      socket.stop();
      set((s) => (s.connected ? { ...s, connected: false } : s));
    },
    view: (workspaceId) => {
      viewId = workspaceId;
      asked = true;
      const ask = () =>
        new Promise<void>((resolve, reject) => {
          const waiter: Deferred = { resolve, reject };
          if (!socket.isOpen) queuedViews.push(waiter);
          else if (inflight && inflight.id === workspaceId) inflight.waiters.push(waiter);
          else if (!inflight && ackedView && ackedView.id === workspaceId) resolve();
          else sendView([waiter]);
        });
      const priming = prime(workspaceId);
      if (!priming) return ask();
      // A newer view asked while the cache was read supersedes this one: its own request says what the server shows.
      return priming.then(() => (viewId === workspaceId ? ask() : undefined));
    },
    showPage: (pageId) => {
      if (wantedPage === pageId) return;
      wantedPage = pageId;
      ensurePage();
    },
    loadPageOf: async (nodeId) => {
      const state = store.state;
      if (!state.doc) return null;
      if (state.doc.nodes[nodeId] || state.loadedPages === null || !pagesEnabled) return null;
      try {
        const ack = await socket.request({ type: "page", nodeId });
        return ack.pageId ?? null;
      } catch {
        return null;
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
