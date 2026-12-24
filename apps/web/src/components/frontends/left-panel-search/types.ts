import type { RefObject } from "react";

export type CrossPageMatchKind =
  | "frame"
  | "rect"
  | "ellipse"
  | "text"
  | "image"
  | "embed"
  | "path"
  | "group"
  | "component"
  | "instance"
  | "shape"
  | "connector";

export type CrossPageMatchItem = {
  id: string;
  name: string;
  kind: CrossPageMatchKind;
  pageId: string;
  pageName: string;
};

export type LeftPanelSearchBarProps = {
  value: string;
  onValueChange: (value: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** Called on Enter when the query is non-empty (jump to first matching page or layer). */
  onSubmitFirstMatch?: () => void;
  /** Called on Escape after clearing the query (returns focus to the canvas or previous surface). */
  onEscape?: () => void;
  className?: string;
};

export type CrossPageMatchesProps = {
  items: readonly CrossPageMatchItem[];
  total: number;
  onSelect: (item: CrossPageMatchItem) => void;
  headingId?: string;
  className?: string;
};
