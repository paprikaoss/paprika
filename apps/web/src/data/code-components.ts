import { api, jsonRequest } from "./api";

export type ScannedCodeProp = {
  name: string;
  type: "string" | "number" | "boolean";
  defaultValue?: string | number | boolean | null;
};

export type ScannedCodeComponent = {
  name: string;
  modulePath: string;
  framework: "react" | "html" | "storybook";
  exportKind: "named" | "default";
  props: ScannedCodeProp[];
  previewUrl: string;
};

export type ScanCodeComponentsResponse = {
  root: string;
  allowedRoots: string[];
  components: ScannedCodeComponent[];
};

export function scanCodeComponents(dir = "", signal?: AbortSignal): Promise<ScanCodeComponentsResponse> {
  return api<ScanCodeComponentsResponse>("/api/code-components/scan", {
    ...jsonRequest("POST", dir.trim() ? { dir: dir.trim() } : {}),
    signal,
  });
}
