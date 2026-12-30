import { api, jsonRequest } from "./api";

export type LiveDataFetchRequest = {
  url: string;
  allowLocal?: boolean;
  headers?: Record<string, string>;
};

export type LiveDataFetchResponse = {
  url: string;
  resolvedUrl: string;
  status: number;
  contentType: string;
  bytes: number;
  body: string;
};

/** Proxies a public API or Google Sheet URL through the local Paprika server (with SSRF guard & 2 MiB cap). */
export function loadLiveDataFromUrl(request: LiveDataFetchRequest, signal?: AbortSignal): Promise<LiveDataFetchResponse> {
  return api<LiveDataFetchResponse>("/api/live-data/fetch", {
    ...jsonRequest("POST", request),
    signal,
  });
}
