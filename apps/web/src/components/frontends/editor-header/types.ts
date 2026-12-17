import type { ComponentProps, MouseEvent, ReactElement } from "react";

export type EditorHeaderCrumb = {
  label: string;
  href?: string;
  render?: ReactElement<ComponentProps<"a">>;
  onSelect?: (event: MouseEvent) => void;
};

export type EditorHeaderTheme = "system" | "light" | "dark";

export type EditorHeaderLanguage = {
  value: string;
  label: string;
  short?: string;
};

export type EditorHeaderTeam = {
  name: string;
  online: number;
  /** In a shared workspace where your role does not edit: the badge says comments only (commenter) or read only (viewer). */
  access?: "commenter" | "viewer";
};

/** A library open in the editor (ADR 0007): the badge, what changed since the last version and the button that publishes one. */
export type EditorHeaderLibrary = {
  /** Last published version, 0 before the first. */
  version: number;
  /** Changes since that version; `null` while they are being counted. */
  changes: number | null;
  onPublish?: () => void;
};

/** Visual verification report status pill in the header (PAP-A-153); omitted when no report is published. */
export type EditorHeaderVerify = {
  round: number;
  maxRounds: number;
  passed: number;
  total: number;
  ok: boolean;
  onClick?: () => void;
};

/** Interactive flow overlay toggle shown when the active page has flow links (PAP-A-221). */
export type EditorHeaderFlows = {
  count: number;
  visible: boolean;
  onToggle: () => void;
};

export type EditorHeaderProps = {
  path: readonly EditorHeaderCrumb[];
  pins?: number;
  /** Open comments for this person (named to them or to everyone): when there are any, the chip counts these instead of every open one. */
  pinsForYou?: number;
  onPinsClick?: () => void;
  verify?: EditorHeaderVerify | null;
  flows?: EditorHeaderFlows | null;
  onPresent?: () => void;
  agents?: number;
  agentsOpen?: boolean;
  onAgentsClick?: () => void;
  renderAgents?: (trigger: ReactElement) => ReactElement;
  /** Opens the "Connect your agent" panel when no agent is active yet. */
  onConnectAgent?: () => void;
  library?: EditorHeaderLibrary | null;
  team?: EditorHeaderTeam | null;
  onTeamClick?: () => void;
  connected: boolean;
  connectionLabel?: string;
  language: string;
  languages?: readonly EditorHeaderLanguage[];
  onLanguageChange: (language: string) => void;
  theme: EditorHeaderTheme;
  onThemeChange: (theme: EditorHeaderTheme) => void;
  /** WCAG 2.1.4: whether the one-key shortcuts are on. With `onSingleKeyShortcutsChange` the header shows the Keyboard button that turns them off. */
  singleKeyShortcuts?: boolean;
  onSingleKeyShortcutsChange?: (on: boolean) => void;
  /** Shows the Paprika lockup mark before the path (omitted in desktop mode where the window titlebar already carries the brand mark). */
  showBrand?: boolean;
  className?: string;
};
