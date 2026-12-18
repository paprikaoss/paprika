import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { api, jsonRequest } from "../api";
import type { InspectedFont } from "../fonts";
import type { FontGlyphsData, GlyphDetailData, UserFontEntry } from "@/components/frontends/settings";

export const userFontsKey = ["user-fonts"] as const;
export const fontSettingsKey = ["font-settings"] as const;

export type FontSettingsResponse = {
  webFonts: boolean;
  canChange: boolean;
};

export const fontSettingsQuery = () =>
  queryOptions({
    queryKey: fontSettingsKey,
    queryFn: () => api<FontSettingsResponse>("/api/settings/fonts"),
    staleTime: 30_000,
  });

export const userFontsQuery = () =>
  queryOptions({
    queryKey: userFontsKey,
    queryFn: async () => {
      const response = await api<{ fonts: UserFontEntry[] }>("/api/user-fonts");
      return response.fonts ?? [];
    },
    staleTime: 10_000,
  });

export async function fetchUserFontGlyphs(id: string): Promise<FontGlyphsData> {
  return api<FontGlyphsData>(`/api/user-fonts/${encodeURIComponent(id)}/glyphs`);
}

export async function fetchUserFontGlyph(fontId: string, gid: number): Promise<GlyphDetailData> {
  const response = await api<{ glyph: GlyphDetailData }>(`/api/user-fonts/${encodeURIComponent(fontId)}/glyphs/${gid}`);
  return response.glyph;
}

export function userFontDownloadUrl(id: string): string {
  return `/api/user-fonts/${encodeURIComponent(id)}/file`;
}

export async function fetchUserFontAsset(id: string): Promise<InspectedFont> {
  return api<InspectedFont>(`/api/user-fonts/${encodeURIComponent(id)}/asset`);
}

export function useUserFontActions() {
  const client = useQueryClient();

  const importFont = useCallback(
    async (file: File): Promise<UserFontEntry> => {
      const response = await api<{ font: UserFontEntry }>(`/api/user-fonts?name=${encodeURIComponent(file.name)}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: file,
      });
      await client.invalidateQueries({ queryKey: userFontsKey });
      return response.font;
    },
    [client],
  );

  const deleteFont = useCallback(
    async (id: string): Promise<void> => {
      await api<{ deleted: string }>(`/api/user-fonts/${encodeURIComponent(id)}`, { method: "DELETE" });
      await client.invalidateQueries({ queryKey: userFontsKey });
    },
    [client],
  );

  const setWebFonts = useCallback(
    async (webFonts: boolean): Promise<FontSettingsResponse> => {
      const next = await api<FontSettingsResponse>("/api/settings/fonts", jsonRequest("PATCH", { webFonts }));
      client.setQueryData(fontSettingsKey, next);
      return next;
    },
    [client],
  );

  return { importFont, deleteFont, setWebFonts };
}
