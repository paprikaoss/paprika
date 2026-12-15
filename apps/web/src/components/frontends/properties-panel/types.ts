import type { Document, LintIssue, Node, Op } from "@paprika/core";
import type { ReactNode } from "react";
import type { AgentTone } from "@/components/ui/agent-tone";
import type { PickNode } from "./pick-context";
import type { PropertiesPanelStore } from "./store";
import type { FontPickerSlot } from "./sections/typography-section";

export type ActivityEntry = {
  id: string;
  author: string;
  tone?: AgentTone;
  label: string;
  /** Text, or an element with its own clock so a ticking time never re-renders the panel. */
  time: ReactNode;
  undone?: boolean;
  batch?: boolean;
  /** The step has nodes to go to: the row is a button that calls `onSelectActivity` with its id. */
  goes?: boolean;
  /** How many nodes the step goes to, for the row's tooltip. */
  nodeCount?: number;
};

/** Key labels the owner has bound, e.g. `["Ctrl", "G"]`. Without one, the panel shows no hint for that action. */
export type PropertiesPanelShortcuts = {
  group?: readonly string[];
  ungroup?: readonly string[];
  wrap?: readonly string[];
  center?: readonly string[];
};

/** `onApply` may return a promise: the panel waits for it before it selects what the operation created. */
export type ApplyResult = void | PromiseLike<unknown>;

/** What the panel shows about libraries (ADR 0007). Absent, nothing. */
export type PropertiesPanelLibrary = {
  /** The document in view is a library: its panel is titled "Library". */
  isLibrary?: boolean;
  /** Names of the libraries this workspace has loaded, by id. */
  names?: Readonly<Record<string, string>>;
  /** "Open in library" for this node: an instance of a library component, or a node of its linked copy. */
  onOpen?: (nodeId: string) => void;
};

export type PropertiesPanelProps = {
  doc: Document | null;
  node: Node | null;
  selected: readonly string[];
  lint?: readonly LintIssue[];
  activity?: readonly ActivityEntry[];
  activityMarker?: number;
  header?: ReactNode;
  renderFontPicker?: FontPickerSlot;
  onApply: (ops: Op[], label: string) => ApplyResult;
  onSelect: (ids: string[]) => void;
  /** Goes to the nodes of an activity entry (`ActivityEntry.goes`). */
  onSelectActivity?: (id: string) => void;
  /** Opens the Design system page, from a design-rule finding in Review. */
  onOpenDesignSystem?: () => void;
  onError?: (message: string) => void;
  /** Lets a colour picker read a colour from the canvas when the browser has no eyedropper of its own (the picker closes and the next click on the canvas is the colour). */
  onSampleColor?: (onColor: (color: string) => void) => void;
  /** Lets a field take a layer from the canvas (the contour's "replace with a path"): see `PickNode`. Absent, no such button. */
  pickNode?: PickNode;
  /** Controlled persistent aspect-ratio lock shared with canvas corner resizes (PAP-A-220). */
  ratioLocked?: boolean;
  onRatioLockedChange?: (locked: boolean) => void;
  /** Opens the canvas Animation Timeline dock focused on the given root frame (PAP-A-222). */
  onOpenTimeline?: (frameId: string) => void;
  /** Non-reactive playhead reader so capturing a keyframe lands on the current timeline cursor without re-rendering the panel. */
  getAnimationTimeMs?: () => number;
  storageKey?: string;
  shortcuts?: PropertiesPanelShortcuts;
  library?: PropertiesPanelLibrary;
  store?: PropertiesPanelStore;
  className?: string;
};

type AllKeys<T> = T extends unknown ? keyof T : never;

/**
 * Names of the properties a node can have, for an `update` (a value of `null` clears one). Values stay `unknown`
 * because the fields hand over picked strings and the owner validates them in `applyOps`; a misspelled name no longer compiles.
 */
export type NodeProps = { [K in AllKeys<Node>]?: unknown };

export type SetProps = (props: NodeProps, label?: string) => void;
