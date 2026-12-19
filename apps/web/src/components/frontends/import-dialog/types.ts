/** `origin` holds only the federation line: follow a library from another team by handle. */
export type ImportTab = "files" | "libraries" | "workspaces" | "projects" | "origin";
export type ImportSourceTab = Exclude<ImportTab, "files" | "origin">;

export type ImportSourceItem = {
  id: string;
  name: string;
  detail?: string;
};

export type ImportSource = {
  items: readonly ImportSourceItem[];
  loading?: boolean;
  error?: string | null;
};

export type ImportedFilePayload = {
  file: File;
  text?: string;
};

export type ImportRequest =
  | { source: "files"; files: ImportedFilePayload[] }
  | { source: ImportSourceTab; ids: string[] };

export type ImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  destination: string;
  tab?: ImportTab;
  defaultTab?: ImportTab;
  onTabChange?: (tab: ImportTab) => void;
  tabs?: readonly ImportTab[];
  accept?: readonly string[];
  maxFileSize?: number;
  sources?: Partial<Record<ImportSourceTab, ImportSource>>;
  onImport: (request: ImportRequest) => void | Promise<unknown>;
  onRetrySource?: (tab: ImportSourceTab) => void;
  /** "From another team through federation (F2P)" on the source tabs: without it the line reads "soon". */
  federation?: ImportFederation;
};

/** Follow a library by handle from the Import dialog; off, the line leads to the consent screen. */
export type ImportFederation = { on: boolean; canChange: boolean; onFollow: (acct: string) => void | Promise<unknown>; onTurnOn: () => void };
