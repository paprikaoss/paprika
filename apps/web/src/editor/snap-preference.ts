import { readPersisted, writePersisted } from "@/lib/persist";

const key = "snap";

/** Saved snap preference (`paprika.snap`). Defaults to `true` (on) when absent or invalid. */
export function readSnapPreference(): boolean {
  const saved = readPersisted(key);
  if (saved === "0" || saved === "false") return false;
  return true;
}

export function writeSnapPreference(on: boolean): void {
  writePersisted(key, on ? "1" : "0");
}
