import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_NUDGE_STEP, normalizeNudgeStep, readNudgePreference, writeNudgePreference } from "./nudge-preference";

describe("nudge preference", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("defaults to 1 / 10 px when absent or invalid", () => {
    expect(readNudgePreference()).toEqual(DEFAULT_NUDGE_STEP);
    window.localStorage.setItem("paprika.nudge", "not-json");
    expect(readNudgePreference()).toEqual(DEFAULT_NUDGE_STEP);
    window.localStorage.setItem("paprika.nudge", JSON.stringify({ small: "bad", big: 10 }));
    expect(readNudgePreference()).toEqual(DEFAULT_NUDGE_STEP);
  });

  it("persists and clamps small (1..100) and big (1..200) integer steps", () => {
    writeNudgePreference({ small: 2, big: 8 });
    expect(readNudgePreference()).toEqual({ small: 2, big: 8 });
    expect(normalizeNudgeStep({ small: 0, big: 999 })).toEqual({ small: 1, big: 200 });
    expect(normalizeNudgeStep({ small: 3.6, big: 16.2 })).toEqual({ small: 4, big: 16 });
  });
});
