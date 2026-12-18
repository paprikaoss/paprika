import { readPersistedJson, writePersistedJson } from "@/lib/persist";

export type NudgeStep = {
  small: number;
  big: number;
};

export const DEFAULT_NUDGE_STEP: NudgeStep = { small: 1, big: 10 };
export const MAX_NUDGE_SMALL = 100;
export const MAX_NUDGE_BIG = 200;

const key = "nudge";

const clamp = (value: number, max: number, fallback: number): number =>
  Number.isFinite(value) ? Math.min(max, Math.max(1, Math.round(value))) : fallback;

export function normalizeNudgeStep(value: Partial<NudgeStep>): NudgeStep {
  return {
    small: clamp(value.small ?? DEFAULT_NUDGE_STEP.small, MAX_NUDGE_SMALL, DEFAULT_NUDGE_STEP.small),
    big: clamp(value.big ?? DEFAULT_NUDGE_STEP.big, MAX_NUDGE_BIG, DEFAULT_NUDGE_STEP.big),
  };
}

const isNudgeStep = (value: unknown): value is NudgeStep =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Record<string, unknown>).small === "number" &&
  typeof (value as Record<string, unknown>).big === "number" &&
  Number.isFinite((value as Record<string, unknown>).small) &&
  Number.isFinite((value as Record<string, unknown>).big);

/** Saved keyboard arrow nudge distances (`paprika.nudge`). Defaults to `{ small: 1, big: 10 }`. */
export function readNudgePreference(): NudgeStep {
  const saved = readPersistedJson(key, isNudgeStep);
  return saved ? normalizeNudgeStep(saved) : { ...DEFAULT_NUDGE_STEP };
}

export function writeNudgePreference(next: NudgeStep): void {
  writePersistedJson(key, normalizeNudgeStep(next));
}
