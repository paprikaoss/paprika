import type { LiveDataApplyMode, LiveDataDataset, LiveDataInspection } from "@paprika/core";

export type LiveDataSourceTab = "url" | "paste" | "file";

export type LiveDataUrlLoadParams = {
  url: string;
  allowLocal: boolean;
  authorization?: string;
};

export type LiveDataUrlLoadResult = {
  body: string;
  resolvedUrl?: string;
  contentType?: string;
};

export type LiveDataApplyPayload = {
  dataset: LiveDataDataset;
  mode: LiveDataApplyMode;
  startRow: number;
  maxRepeat: number;
};

export type LiveDataDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Human-readable name of the selected target(s), or null if no target exists. */
  targetLabel: string | null;
  hasTarget: boolean;
  /** Inspects the current canvas selection against the parsed dataset and starting row. */
  inspectBindings: (dataset: LiveDataDataset, startRow: number) => LiveDataInspection;
  /** Proxies a URL load through the owner's data layer. */
  onLoadUrl: (params: LiveDataUrlLoadParams) => Promise<LiveDataUrlLoadResult>;
  /** Applies the dataset to the document via applyOps. */
  onApply: (payload: LiveDataApplyPayload) => Promise<void>;
};
