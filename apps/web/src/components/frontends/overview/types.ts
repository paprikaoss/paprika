import type { ReactNode } from "react";

export type WorkspaceEntry = {
  id: string;
  name: string;
  nodes: number;
  updatedAt: number;
  /** Epoch ms when the workspace was last opened, 0 or omitted when never opened. */
  lastOpenedAt?: number;
  active?: boolean;
  archived?: boolean;
  favorited?: boolean;
  projectId?: string | null;
  cover?: string | null;
  canArchive?: boolean;
  canDelete?: boolean;
  /** Validation error from the server when the stored document cannot be opened. */
  error?: string;
};

export type LibraryEntry = {
  id: string;
  name: string;
  description?: string;
  components: number;
  /** Latest published version, 0 when never published. */
  version: number;
  /** Shared components changed since that version. */
  unpublishedChanges?: boolean;
  /** How many workspaces loaded it. */
  loadedBy: number;
  updatedAt: number;
  archived?: boolean;
  favorited?: boolean;
  projectId?: string | null;
  cover?: string | null;
  /** Came from outside (federation, Explore or a package file): read only. */
  fromOutside?: boolean;
};

export type ProjectEntry = {
  id: string;
  name: string;
};

export type OverviewProfile = {
  name: string;
  detail: string;
  initials: string;
};

export type OverviewTeam = {
  name: string;
  online: number;
};

export type OverviewTheme = "system" | "light" | "dark";

export type OverviewLanguage = {
  value: string;
  label: string;
  short?: string;
};

export type OverviewFilter = "all" | "favorites" | "archived";

export type LibraryFilter = "all" | "favorites";

export type OverviewView =
  | { kind: "workspaces" }
  | { kind: "recent" }
  | { kind: "favorites" }
  | { kind: "archived" }
  | { kind: "libraries" }
  | { kind: "federations" }
  | { kind: "explore" }
  | { kind: "project"; id: string };

/** The state of an opt-in community feature in the sidebar (ADR 0020 section 7): `soon` while the app has no screen for it. */
export type CommunityStatus = "soon" | "off" | "on";

export type ActionResult = void | Promise<unknown>;

export type OverviewImportInput =
  | { kind: "document"; document: unknown; name?: string; projectId?: string | null }
  | { kind: "svg"; svg: string; name?: string; projectId?: string | null }
  | { kind: "html"; html: string; name?: string; projectId?: string | null };

export type OverviewProps = {
  workspaces: readonly WorkspaceEntry[];
  projects?: readonly ProjectEntry[];
  /** Component libraries: with it the sidebar offers "Libraries" and the view lists them (ADR 0007). */
  libraries?: readonly LibraryEntry[];
  librariesLoading?: boolean;
  librariesError?: string | null;
  /** Creates a library; the owner usually opens it. */
  onCreateLibrary?: (name: string, projectId?: string | null) => ActionResult;
  renderLibraryPreview?: (library: LibraryEntry) => ReactNode;
  profile?: OverviewProfile;
  loading?: boolean;
  error?: string | null;
  view?: OverviewView;
  defaultView?: OverviewView;
  confirmDeleteByName?: boolean;
  now?: number;
  renderPreview?: (workspace: WorkspaceEntry) => ReactNode;
  onViewChange?: (view: OverviewView) => void;
  onRetry?: () => void;
  onOpen: (id: string) => void;
  onCreate: (name: string, projectId?: string | null) => ActionResult;
  onRename: (id: string, name: string) => ActionResult;
  onDelete: (id: string) => ActionResult;
  onArchive: (id: string) => ActionResult;
  onRestore: (id: string) => ActionResult;
  onToggleFavorite?: (id: string, favorited: boolean) => ActionResult;
  onChangeCover: (id: string, file: File | null) => ActionResult;
  onMoveToProject: (id: string, projectId: string | null) => ActionResult;
  onCreateProject?: () => void;
  /** Offers the name field of a new project in the sidebar (the "+" opens it); resolves when the project exists, rejects to keep the field open and show the failure. */
  onSubmitProject?: (name: string) => ActionResult;
  onOpenImport?: () => void;
  /** Creates a workspace from a `.paprika.json`, `.svg`, or `.html` file; when given, "Import…" opens the overview import dialog. */
  onImportWorkspace?: (input: OverviewImportInput) => ActionResult;
  /** Exports the raw stored JSON of a workspace (used to recover damaged workspaces). */
  onExportRaw?: (id: string, name: string) => ActionResult;
  onOpenConnectAgent?: () => void;
  onOpenProfile?: () => void;
  /** Theme and language controls in the overview top header (each pair appears only with its value and callback); the owner applies and persists them. */
  theme?: OverviewTheme;
  onThemeChange?: (theme: OverviewTheme) => void;
  language?: string;
  languages?: readonly OverviewLanguage[];
  onLanguageChange?: (language: string) => void;
  /** Show the Paprika brand mark on the leading edge of the overview header (default `true`; set `false` when the desktop window chrome already renders it). */
  showBrand?: boolean;
  /** Active team badge in the overview header (`null`/omitted when not in a team). */
  team?: OverviewTeam | null;
  /** Opens team settings when the team badge is clicked. */
  onOpenTeam?: () => void;
  /** HTTP path of the MCP endpoint shown next to the release version in the overview header (e.g. `"/mcp"`). */
  mcpPath?: string;
  version?: string;
  onOpenAbout?: () => void;
  newVersion?: string | null;
  onOpenNewVersion?: () => void;
  onOpenSuggestion?: () => void;
  /** Link to Paprika's official X account, shown under Community in the sidebar. */
  xUrl?: string;
  /** Link to Paprika's official YouTube channel, shown under Community in the sidebar. */
  youtubeUrl?: string;
  /** Explore and Federations in the sidebar: each item says its state; without it both read "soon". */
  community?: { explore: CommunityStatus; federation: CommunityStatus };
  /** A click on Explore or Federations while the feature is off (the owner opens the consent screen); on, Federations opens its view. */
  onOpenCommunity?: (feature: "explore" | "federation") => void;
  /** The main area of a community view (`{ kind: "federations" }` or `{ kind: "explore" }`). */
  renderCommunity?: (view: OverviewView) => ReactNode;
  /** Opens the settings page; only given with login on, to the signed-in owner. */
  onOpenSettings?: () => void;
  /** Signs out the current session and locks the encrypted database/vault. */
  onSignOut?: () => ActionResult;
  className?: string;
};
