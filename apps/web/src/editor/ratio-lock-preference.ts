import { readPersisted, writePersisted } from "@/lib/persist";

const key = "ratioLock";

/** Saved aspect-ratio lock preference (`paprika.ratioLock`). Defaults to `false` (unlocked). */
export function readRatioLockPreference(): boolean {
  const saved = readPersisted(key);
  return saved === "1" || saved === "true";
}

export function writeRatioLockPreference(locked: boolean): void {
  writePersisted(key, locked ? "1" : "0");
}
