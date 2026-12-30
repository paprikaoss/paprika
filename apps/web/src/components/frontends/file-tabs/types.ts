export type FileTabKind = "workspace" | "library";

export type FileTabEntry = {
  id: string;
  name: string;
  kind: FileTabKind;
};

export type FileSwitcherEntry = {
  id: string;
  name: string;
  kind: FileTabKind;
  open: boolean;
};

export type FileTabsProps = {
  tabs: readonly FileTabEntry[];
  activeId: string | null;
  workspaces: readonly FileSwitcherEntry[];
  libraries: readonly FileSwitcherEntry[];
  loadingSwitcher?: boolean;
  switcherOpen?: boolean;
  onSwitcherOpenChange?: (open: boolean) => void;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onOpen: (id: string) => void;
  onHome: () => void;
  className?: string;
};
