import type { ReactNode } from "react";
import type { AgentColor } from "@/components/ui/agent-tone";

export type LayerKind = "frame" | "rect" | "ellipse" | "text" | "image" | "embed" | "path" | "group" | "component" | "instance" | "shape" | "connector";

export type LayerAgent = {
  name: string;
  tone: AgentColor;
};

export type LayerRowData = {
  id: string;
  name: string;
  kind: LayerKind;
  level: number;
  hasChildren: boolean;
  visible: boolean;
  locked: boolean;
  selected: boolean;
  agent?: LayerAgent;
  draggable?: boolean;
  renamable?: boolean;
  lockable?: boolean;
  container?: boolean;
  dropTarget?: boolean;
  /** Shown in a quieter tone while filtering (an ancestor kept for hierarchy context). */
  dimmed?: boolean;
};

export type LayerSelectMode = "replace" | "toggle" | "extend";

export type LayerDropPosition = "before" | "after" | "inside";

export type LayerMove = {
  ids: readonly string[];
  targetId: string;
  position: LayerDropPosition;
};

export type LayerContextItem = {
  id: string;
  label: string;
  checked?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  separatorBefore?: boolean;
  icon?: ReactNode;
  /** Why the item is disabled, or what it will do, shown after the label in a quieter tone. */
  hint?: string;
  shortcut?: string;
};

export type LayersPanelProps = {
  rows: readonly LayerRowData[];
  /** What the panel says when there are no rows (default: the empty-page hint). */
  emptyLabel?: string;
  /**
   * The ids the person asked for. The tree is controlled by `rows`: answer `false` when the selection stays as it is (a click on
   * the only selected layer, say) so the panel tells the tree the change did not happen; anything else (nothing, `true`) means it was taken.
   */
  onSelect: (ids: string[], mode: LayerSelectMode) => void | boolean;
  onRename: (id: string, name: string) => void;
  /**
   * Emitted by the pointer drag and by the keyboard with the same shape. Keyboard, with the focus on a layer
   * (acts on the selection when the layer is in it): Alt+ArrowUp and Alt+ArrowDown swap with the neighbouring sibling,
   * Alt+ArrowRight goes inside the sibling above and Alt+ArrowLeft lands after the parent (mirrored in right-to-left).
   */
  onMove: (move: LayerMove) => void;
  /** Also from Ctrl/Cmd+Shift+H on a focused layer: the whole selection when the layer is in it, else the layer alone. */
  onToggleVisible: (ids: readonly string[], visible: boolean) => void;
  /** Also from Ctrl/Cmd+Shift+L, with the same scope as `onToggleVisible`. */
  onToggleLocked: (ids: readonly string[], locked: boolean) => void;
  onContextAction?: (action: string, ids: readonly string[]) => void;
  contextActions?: (ids: readonly string[]) => readonly LayerContextItem[];
  onRevealAll?: (kind: "hidden" | "locked") => void;
  collapsedIds?: readonly string[];
  defaultCollapsedIds?: readonly string[];
  onCollapsedChange?: (ids: string[]) => void;
  /**
   * Branch ids to force-expand temporarily (e.g. while filtering) without mutating saved collapse state.
   * Passing an array enables temporary filter-expansion mode so toggling branches does not overwrite `collapsedIds`.
   */
  forceExpandedIds?: readonly string[];
  /** Optional count badge shown next to the section title (e.g. match count while filtering). */
  badge?: string;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  storageKey?: string;
  virtualizeAfter?: number;
  className?: string;
  headingId?: string;
};
