import type { UpdateInstall, VersionInfo } from "./types";

export const IMAGE = "ghcr.io/paprikaoss/paprika";

export const manualTabs = ["compose", "image", "source"] as const satisfies readonly UpdateInstall[];

export function updateCommands(install: UpdateInstall, latest: string): string[] {
  switch (install) {
    case "desktop":
      return [];
    case "compose":
      return ["cd paprika", "git pull", "docker compose up -d --build"];
    case "image":
      return [`docker pull ${IMAGE}:${latest}`, "docker rm -f paprika", `docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ${IMAGE}:${latest}`];
    case "source":
      return ["git pull", "pnpm install --frozen-lockfile", "pnpm build", "server/bin/paprika serve"];
  }
}

export const shownUpdate = (info: VersionInfo | undefined, skipped: string | null): string | null => {
  const latest = info?.latest?.version;
  if (!info?.enabled || !info.updateAvailable || !latest || latest === skipped) return null;
  return latest;
};
