import { api, jsonRequest } from "./api";

export type LocalPluginInfo = {
  name: string;
  description: string;
  author?: string;
  path: string;
  size: number;
};

export type ListLocalPluginsResponse = {
  root: string;
  plugins: LocalPluginInfo[];
};

export type ReadLocalPluginResponse = {
  name: string;
  description: string;
  author?: string;
  path: string;
  source: string;
};

export function listLocalPlugins(dir = "", signal?: AbortSignal): Promise<ListLocalPluginsResponse> {
  return api<ListLocalPluginsResponse>("/api/plugins/list", {
    ...jsonRequest("POST", dir.trim() ? { dir: dir.trim() } : {}),
    signal,
  });
}

export function readLocalPlugin(path: string, dir = "", signal?: AbortSignal): Promise<ReadLocalPluginResponse> {
  return api<ReadLocalPluginResponse>("/api/plugins/read", {
    ...jsonRequest("POST", {
      path,
      ...(dir.trim() ? { dir: dir.trim() } : {}),
    }),
    signal,
  });
}
