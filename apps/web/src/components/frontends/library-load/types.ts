export type LoadableLibrary = {
  id: string;
  name: string;
  /** Last published version; 0 before the first (such a library cannot be loaded yet). */
  version: number;
  components: number;
  /** Already loaded in this workspace (shown checked and fixed). */
  loaded: boolean;
  /** Project name when the library is scoped to a project (omitted for global libraries). */
  projectName?: string | null;
  /** Bookmarked by the user locally; sorted ahead of non-favorites. */
  favorited?: boolean;
};

/** A token the chosen libraries have with another value than this workspace's. */
export type LoadConflict = { token: string; library: string };

export type ConflictPolicy = "prefix" | "keep-local";

export type LibraryLoadDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  libraries: readonly LoadableLibrary[];
  loading?: boolean;
  loadError?: string;
  /** The libraries ticked (controlled), so the owner can ask for their conflicts. */
  selected: readonly string[];
  onSelectedChange: (ids: string[]) => void;
  conflicts: readonly LoadConflict[];
  conflictsLoading?: boolean;
  /** Loading failed; the dialog stays open. */
  error?: string;
  pending?: boolean;
  onLoad: (ids: string[], policy: ConflictPolicy | undefined) => void;
};
