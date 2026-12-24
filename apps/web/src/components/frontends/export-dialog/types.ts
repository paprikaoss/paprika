import type { ExportSprite, SpriteFormat } from "./sprite";

export type ExportMode = "image" | "video" | "code";

export type ExportVideoFormat = "mp4" | "webm" | "gif" | "animated-webp";

export type ExportVideoFrame = {
  readonly id: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
  readonly loop: boolean;
  readonly trackCount: number;
};

export type ExportOption = {
  value: string;
  label: string;
};

export type ExportImageFormat = ExportOption & {
  vector?: boolean;
  transparent?: boolean;
};

export type ExportCodeFormat = ExportOption & {
  extension?: string;
};

/** One file of a code export that writes several (CSS Modules, Angular), or the one file whose name the exporter chose. */
export type ExportCodeFile = {
  name: string;
  text: string;
};

export type ExportSize = {
  width: number;
  height: number;
};

export type ExportRequest =
  | {
      kind: "image";
      format: string;
      scale: number;
      scope: string | null;
      width: number | null;
      height: number | null;
      transparent: boolean;
      frame: number;
    }
  | {
      kind: "video";
      frameId: string;
      format: ExportVideoFormat;
      fps: number;
      scale: number;
      loop: boolean;
      name: string;
    }
  | { kind: "code"; format: string; tokens: boolean }
  | {
      kind: "sprite";
      format: SpriteFormat;
      part: "image" | "json";
      name: string;
      tag: string | null;
      layout: string;
      padding: number;
      scale: number;
      json: string;
      once: boolean;
      playOrder?: boolean;
      onion?: boolean;
      showRig?: boolean;
    };

export type ExportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Image/Video: the file. Code: the text (named after `fileName` and the format's extension), or the files it writes. */
  onRequestExport: (request: ExportRequest) => Promise<Blob | string | readonly ExportCodeFile[]>;
  fileName: string;
  mode?: ExportMode;
  defaultMode?: ExportMode;
  onModeChange?: (mode: ExportMode) => void;
  modes?: readonly ExportMode[];
  imageFormats?: readonly ExportImageFormat[];
  defaultImageFormat?: string;
  scales?: readonly number[];
  scopes?: readonly ExportOption[];
  frames?: readonly ExportOption[];
  videoFrames?: readonly ExportVideoFrame[];
  defaultVideoFrameId?: string;
  sprite?: ExportSprite;
  size?: ExportSize;
  codeFormats?: readonly ExportCodeFormat[];
  defaultCodeFormat?: string;
};
