import type { Document, Node, Op } from "@paprika/core";

/**
 * Wire format of `/ws`, checked against `server/internal/server/http.go` (`clientMessage`, `serveWS`),
 * `docdelta.go`, `presence.go`, `pins_http.go` and `server/internal/team/team.go`.
 */

export type MapPatch<T> = { set?: Record<string, T>; del?: string[] };
/** Keys of one node that changed: `field` or `field.key` (one level into an object field), with the new value or removed (PAP-A-123). */
export type NodeKeyPatch = { set?: Record<string, unknown>; del?: string[] };
export type NodesPatch = MapPatch<Node> & { patch?: Record<string, NodeKeyPatch> };

export type RendererMode = "dom" | "wasm";

/** What the server answers to a step undo/redo (`StepResult.Result` in `server/internal/server/store.go`). */
export type StepResultKind = "undone" | "redone" | "conflict" | "nothing" | "missing";

/** Answer of `undo`/`redo` with `mode: "own" | "step"` (`ack.step`). */
export type StepResult = {
  result: StepResultKind;
  ord: number;
  label: string;
  actor: string;
  newer: number;
  withActor: string;
  withLabel: string;
};

export type WorkspaceOpKind = "create" | "rename" | "open" | "delete" | (string & {});

export type WorkspaceOp = {
  at: number;
  actor: string;
  op: WorkspaceOpKind;
  workspaceId: string;
  workspaceName: string;
  detail: Record<string, unknown>;
};

/** What the live store keeps of the last workspace operation an agent did while you are in another workspace (the notice's source). */
export type WorkspaceNotice = {
  id: number;
  actor: string;
  op: WorkspaceOpKind;
  workspaceName: string;
  detail: Record<string, unknown>;
};

/** Raw status of the team sidecar (`paprika serve --team`); the adapter in `adapters/team` maps it to the frontend type. */
export type RawTeamStatus = Record<string, unknown>;

export type DocMessage = {
  type: "doc";
  doc: Document;
  version: number;
  actor: string;
  label: string;
  kind: string;
  canUndo: boolean;
  canRedo: boolean;
  /** Only for a tab that announced `pages` in `hello`: the pages whose subtree the document holds (the other pages are stubs). */
  partial?: { loaded: string[] };
};

/** Answer to `page`: the subtree of the page and what it references, merged into the document the tab holds (ADR 0008). */
export type NodesMessage = {
  type: "nodes";
  id: string;
  version: number;
  pageId: string;
  loaded: string[];
  nodes: Record<string, Node>;
  assets?: Record<string, string>;
};

export type DeltaMessage = {
  type: "delta";
  id: string;
  version: number;
  base: number;
  actor: string;
  label: string;
  kind: string;
  canUndo: boolean;
  canRedo: boolean;
  name?: string;
  /** The whole design system when it changed; `null` when it was removed. */
  designSystem?: Document["designSystem"] | null;
  rootIds?: string[];
  nodes?: NodesPatch;
  tokens?: MapPatch<unknown>;
  modes?: MapPatch<unknown>;
  tokenMeta?: MapPatch<unknown>;
  assets?: MapPatch<string>;
  fonts?: MapPatch<NonNullable<Document["fonts"]>[string]>;
  /** Sent to a partial tab when the set of loaded pages changed (a loaded page was deleted). */
  loaded?: string[];
};

/**
 * `workspaceId`, `epoch` and `resumed` come only on the ack of `view`: the workspace now in view, when it was created (the key of the
 * tab's cache, PAP-A-073) and whether the server answered a `since` with only what changed instead of a snapshot.
 */
export type AckMessage = { type: "ack"; reqId: string; version: number; step?: StepResult; pageId?: string; workspaceId?: string; epoch?: number; resumed?: boolean };
export type ErrorMessage = { type: "error"; reqId?: string; message: string };
/** `pages`: the page of each node the agent touched, so a tab that holds only some pages can still follow it (ADR 0008). */
export type PresenceMessage = { type: "presence"; agent: string; actor: string; tool: string; nodes: string[]; pages?: string[]; idle: number; released?: boolean };
export type CursorMessage = { type: "cursor"; peer: string; name?: string; workspaceId?: string; pageId?: string; x?: number; y?: number; left?: boolean };
export type TeamMessage = { type: "team"; status: RawTeamStatus };
export type PinsMessage = { type: "pins"; rev: number };
export type ChatEventMessage = { type: "chat"; workspaceId: string; rev: number };
export type ChatActivityMessage = { type: "chat_activity"; workspaceId: string; actor: string; state: "typing" | "idle" };
export type VerifyEventMessage = { type: "verify"; workspaceId: string; rev: number };
export type WorkspaceOpMessage = { type: "workspaceOp"; op: WorkspaceOp };
export type HelloMessage = { type: "hello"; renderer: RendererMode; pages?: boolean; reqId?: string };

export type ServerMessage =
  | DocMessage
  | NodesMessage
  | DeltaMessage
  | AckMessage
  | ErrorMessage
  | PresenceMessage
  | CursorMessage
  | TeamMessage
  | PinsMessage
  | ChatEventMessage
  | ChatActivityMessage
  | VerifyEventMessage
  | WorkspaceOpMessage
  | HelloMessage;

export type ClientMessage =
  | { type: "ops"; ops: Op[]; label?: string; reqId?: string }
  | { type: "undo" | "redo"; mode?: "own" | "step"; step?: number; reqId?: string }
  /** `since`, `epoch` and `cachedPages`: the version of this workspace the tab already holds, so the server sends only what changed since (PAP-A-073). */
  | { type: "view"; workspaceId?: string; pageId?: string; since?: number; epoch?: number; cachedPages?: string[]; reqId?: string }
  | { type: "page"; pageId?: string; nodeId?: string; reqId?: string }
  | { type: "hello"; renderer?: RendererMode; pages?: boolean; reqId?: string }
  | { type: "chat_typing"; typing: boolean; workspaceId?: string; reqId?: string }
  | { type: "cursor"; workspaceId?: string; pageId?: string; x?: number; y?: number; left?: boolean; reqId?: string };

/** A frame that carries (part of) the document: handled in the batched path, never parsed twice. */
export const isDocFrame = (raw: string) => raw.startsWith('{"type":"doc"') || raw.startsWith('{"type":"delta"') || raw.startsWith('{"type":"nodes"');
export const isFullDocFrame = (raw: string) => raw.startsWith('{"type":"doc"');
