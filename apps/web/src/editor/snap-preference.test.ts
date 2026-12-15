import { afterEach, describe, expect, it } from "vitest";
import { readSnapPreference, writeSnapPreference } from "./snap-preference";

describe("snap-preference", () => {
  afterEach(() => {
    window.localStorage.removeItem("paprika.snap");
  });

  it("defaults to true when unset", () => {
    expect(readSnapPreference()).toBe(true);
  });

  it("persists false and true values", () => {
    writeSnapPreference(false);
    expect(readSnapPreference()).toBe(false);
    writeSnapPreference(true);
    expect(readSnapPreference()).toBe(true);
  });
});
