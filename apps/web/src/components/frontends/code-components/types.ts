import type { CodePropValue } from "@paprika/core";

export type CodeComponentPropDescriptor = {
  name: string;
  type: "string" | "number" | "boolean";
  defaultValue?: CodePropValue;
};

export type CodeComponentEntry = {
  name: string;
  modulePath: string;
  framework: "react" | "html" | "storybook";
  exportKind: "named" | "default";
  props: readonly CodeComponentPropDescriptor[];
  previewUrl: string;
};

export type CodeComponentScanResult = {
  root: string;
  allowedRoots: readonly string[];
  components: readonly CodeComponentEntry[];
};

export type CodeComponentInsertPayload = {
  src: string;
  component?: string;
  modulePath?: string;
  props?: Record<string, CodePropValue>;
  width: number;
  height: number;
  title?: string;
};

export type CodeComponentsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onScanRepo: (dir: string) => Promise<CodeComponentScanResult>;
  onInsert: (payload: CodeComponentInsertPayload) => Promise<void>;
};
