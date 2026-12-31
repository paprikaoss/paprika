import type { ScriptRunResult } from "@paprika/core";

export type LocalPluginEntry = {
  name: string;
  description: string;
  author?: string;
  path: string;
  size: number;
};

export type ListPluginsResult = {
  root: string;
  plugins: readonly LocalPluginEntry[];
};

export type ReadPluginResult = {
  name: string;
  description: string;
  author?: string;
  path: string;
  source: string;
};

export type ScriptExecutionOutcome = {
  mode: "dry-run" | "apply";
  applied: boolean;
  result: ScriptRunResult;
};

export type ScriptPaneProps = {
  selectionCount: number;
  shortcut?: readonly string[];
  onRunScript: (source: string, mode: "dry-run" | "apply") => Promise<ScriptExecutionOutcome>;
  onListPlugins: (dir: string) => Promise<ListPluginsResult>;
  onReadPlugin: (path: string, dir: string) => Promise<ReadPluginResult>;
  onClose: () => void;
  className?: string;
};
