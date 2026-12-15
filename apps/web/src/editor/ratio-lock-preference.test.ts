import { afterEach, describe, expect, it } from "vitest";
import { readRatioLockPreference, writeRatioLockPreference } from "./ratio-lock-preference";

describe("ratio-lock-preference", () => {
  afterEach(() => {
    window.localStorage.removeItem("paprika.ratioLock");
  });

  it("defaults to false when unset", () => {
    expect(readRatioLockPreference()).toBe(false);
  });

  it("persists true and false values", () => {
    writeRatioLockPreference(true);
    expect(readRatioLockPreference()).toBe(true);
    writeRatioLockPreference(false);
    expect(readRatioLockPreference()).toBe(false);
  });
});
