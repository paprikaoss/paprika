import type { UpdateChannel, UpdateInstall, UpdateLock, VersionInfo } from "@/components/frontends/update-notice";
import type { ServerVersion } from "@/data/queries/version";

const installs = new Set<UpdateInstall>(["desktop", "compose", "image", "source"]);
const locks = new Set<UpdateLock>(["", "dev"]);

export function toVersionInfo(status: ServerVersion | undefined): VersionInfo | undefined {
  if (!status || typeof status.version !== "string" || !status.version) return undefined;
  const install = installs.has(status.install as UpdateInstall) ? (status.install as UpdateInstall) : "source";
  const channel: UpdateChannel = status.channel === "beta" ? "beta" : "stable";
  const locked = locks.has(status.check?.locked as UpdateLock) ? (status.check.locked as UpdateLock) : "dev";
  const checkedAt = status.checkedAt ? Date.parse(status.checkedAt) : Number.NaN;
  const latest = status.latest && typeof status.latest.version === "string" && /^https:\/\/github\.com\//.test(status.latest.url) ? { version: status.latest.version, url: status.latest.url } : undefined;
  const sidecars =
    status.sidecars && typeof status.sidecars.render === "boolean" && typeof status.sidecars.sync === "boolean"
      ? { render: status.sidecars.render, sync: status.sidecars.sync }
      : undefined;
  const rollback =
    status.rollback && typeof status.rollback.failedVersion === "string" && typeof status.rollback.restoredVersion === "string"
      ? {
          failedVersion: status.rollback.failedVersion,
          restoredVersion: status.rollback.restoredVersion,
          reason: typeof status.rollback.reason === "string" ? status.rollback.reason : "",
          at: typeof status.rollback.at === "string" ? status.rollback.at : "",
          ...(typeof status.rollback.backupFile === "string" && status.rollback.backupFile ? { backupFile: status.rollback.backupFile } : {}),
        }
      : undefined;
  const mcpPath = typeof status.mcpPath === "string" && status.mcpPath.startsWith("/") ? status.mcpPath : undefined;
  return {
    version: status.version,
    install,
    channel,
    ...(mcpPath ? { mcpPath } : {}),
    ...(sidecars ? { sidecars } : {}),
    ...(rollback ? { rollback } : {}),
    enabled: status.check?.enabled === true,
    locked,
    ...(latest ? { latest } : {}),
    ...(Number.isFinite(checkedAt) ? { checkedAt } : {}),
    ...(status.error ? { error: status.error } : {}),
    updateAvailable: status.updateAvailable === true && latest !== undefined,
  };
}
