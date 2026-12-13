import type { FontAsset, FontEmbedding, FontFormat } from "@paprika/core";

export const MAX_FONT_BYTES = 6 * 1024 * 1024;
export const FONT_ACCEPT = [".ttf", ".otf", ".woff", ".woff2"] as const;

export type WorkspaceFontItem = {
  key: string;
  family: string;
  weight: number;
  italic: boolean;
  format: FontFormat;
  bytes: number;
  fileName?: string;
  fsType?: number;
  embedding?: FontEmbedding;
  noSubsetting?: boolean;
};

export type InspectedFontResult = {
  name: string;
  family: string;
  weight: number;
  italic: boolean;
  format: FontFormat;
  bytes: number;
  fileName: string;
  src: string;
  fsType?: number;
  embedding?: FontEmbedding;
  noSubsetting?: boolean;
  warnings: string[];
};

export type FontImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fonts: readonly WorkspaceFontItem[];
  onInspectFile: (file: File) => Promise<InspectedFontResult>;
  onImportFonts: (fonts: Record<string, FontAsset>, families: readonly string[]) => Promise<void>;
  onRemoveFont: (key: string, family: string) => Promise<void>;
  maxFileSize?: number;
};
