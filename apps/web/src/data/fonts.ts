import type { FontEmbedding, FontFormat } from "@paprika/core";
import { api } from "./api";

const INTER_FACES = [
  [400, "Inter-Regular.ttf"],
  [600, "Inter-SemiBold.ttf"],
  [700, "Inter-Bold.ttf"],
] as const;

let pending: Promise<[number, Uint8Array][]> | null = null;

export function loadInterFaces(): Promise<[number, Uint8Array][]> {
  pending ??= Promise.all(
    INTER_FACES.map(async ([weight, file]) => {
      const res = await fetch(`/fonts/${file}`);
      if (!res.ok) throw new Error(`${file}: ${res.status}`);
      return [weight, new Uint8Array(await res.arrayBuffer())] as [
        number,
        Uint8Array,
      ];
    }),
  ).catch((e: unknown) => {
    pending = null;
    throw e;
  });
  return pending;
}

export type InspectedFont = {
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

export function inspectFontFile(file: Blob, name: string): Promise<InspectedFont> {
  return api<InspectedFont>(`/api/fonts/inspect?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: file,
  });
}
