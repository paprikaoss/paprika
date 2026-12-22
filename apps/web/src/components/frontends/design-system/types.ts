import type { DesignCheck, DesignFontProvider, DesignRule, FontAsset, TokenBundle } from "@paprika/core";

export type DsTokenKind = "color" | "scale" | "type" | "other";

export type DsToken = {
  name: string;
  /** The resolved value in the default mode, as text. */
  value: string;
  /** Original computed expression (`calc(...)` or `color-mix(...)`), when present. */
  expression?: string;
  type?: string;
  /** Color tokens: the resolved value in each mode, in the order of `modes`. */
  modes?: string[];
  /** Scale tokens: the number, for the bar. */
  length?: number;
};

export type DsWorkspaceOption = { id: string; name: string };

export type DsTokenGroup = { title: string; kind: DsTokenKind; tokens: DsToken[] };

export type DsComponent = {
  id: string;
  name: string;
  size?: string;
  props: string[];
  slots: string[];
  /** The component drawn from its HTML export, in a sandboxed frame. */
  preview?: { html: string; width: number; height: number };
};

export type DsComponentGroup = { title: string; components: DsComponent[] };

export type DsRule = { id: string; text: string; check?: DesignCheck; editable: boolean };

export type DsFont = {
  id: string;
  family: string;
  role?: string;
  token?: string;
  fontKeys?: string[];
  fallback?: string;
  provider?: DesignFontProvider;
  embedded: boolean;
  editable: boolean;
};

export type DsUserFontOption = {
  id: string;
  family: string;
  weight: number;
  italic: boolean;
  format: string;
  fileName: string;
  bytes: number;
  warnings?: readonly string[];
};

export type DsFontAssetDraft = {
  key: string;
  asset: FontAsset;
  warnings?: readonly string[];
};

export type DsFontAddInput = {
  family: string;
  role?: string;
  provider: DesignFontProvider;
  createToken?: boolean;
  asset?: { key: string; asset: FontAsset };
};

export type DsLibrary = { id: string; name: string; version: number };

/** One part of the page: what came from a library (with `library`), or what is only this workspace's (`key` "local"). */
export type DsSection = {
  key: string;
  library?: DsLibrary;
  tokenGroups: DsTokenGroup[];
  componentGroups: DsComponentGroup[];
  rules: DsRule[];
  fonts?: DsFont[];
};

export type DsRuleOptions = { collections: string[]; fontTokens: string[]; tokens: string[]; components: { id: string; name: string }[] };

export type DesignSystemPageProps = {
  sections: readonly DsSection[];
  modes: readonly string[];
  counts: { tokens: number; components: number; rules: number; localRules: number; fonts?: number };
  ruleOptions: DsRuleOptions;
  /** Lint findings per rule id right now; absent means not counted. */
  lintCounts?: Readonly<Record<string, number>>;
  readOnly?: boolean;
  /** Id for a new rule. */
  newRuleId: string;
  onSaveRule: (rule: DesignRule, previousId: string | null) => Promise<void>;
  onDeleteRule: (id: string) => Promise<void>;
  /** Personal library fonts from Settings › Fonts, for the Add font dialog. */
  userFonts?: readonly DsUserFontOption[];
  onAddFont?: (input: DsFontAddInput) => Promise<void>;
  onDeleteFont?: (id: string) => Promise<void>;
  onInspectFontFile?: (file: File) => Promise<DsFontAssetDraft>;
  onLoadUserFontAsset?: (id: string) => Promise<DsFontAssetDraft>;
  onOpenComponent?: (id: string) => void;
  onOpenLibrary?: (libraryId: string) => void;
  /** Other workspaces on this server available as token copy sources. */
  otherWorkspaces?: readonly DsWorkspaceOption[];
  /** Token names already defined in this workspace (for conflict preview in the import dialog). */
  existingTokenNames?: readonly string[];
  onCopyTokens?: () => Promise<boolean> | boolean;
  onLoadWorkspaceTokens?: (workspaceId: string) => Promise<TokenBundle>;
  onImportTokens?: (bundle: TokenBundle, overwrite: boolean) => Promise<{ copied: number; skipped: number }>;
  className?: string;
};
