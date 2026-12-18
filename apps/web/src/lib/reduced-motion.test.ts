import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { prefersReducedMotion, useReducedMotion } from "./reduced-motion";

describe("reduced-motion adapter", () => {
  const original = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(window, "matchMedia", { value: original, writable: true, configurable: true });
  });

  function mockMatchMedia(initial: boolean) {
    let matches = initial;
    const listeners = new Set<() => void>();
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: () => ({
        get matches() {
          return matches;
        },
        addEventListener: (_event: string, fn: () => void) => listeners.add(fn),
        removeEventListener: (_event: string, fn: () => void) => listeners.delete(fn),
      }),
    });
    return {
      set(next: boolean) {
        matches = next;
        for (const fn of listeners) fn();
      },
      count: () => listeners.size,
    };
  }

  it("reads prefersReducedMotion safely when matchMedia is missing or active", () => {
    Object.defineProperty(window, "matchMedia", { value: undefined, writable: true, configurable: true });
    expect(prefersReducedMotion()).toBe(false);

    mockMatchMedia(true);
    expect(prefersReducedMotion()).toBe(true);
  });

  it("subscribes and cleans up reactively via useReducedMotion", () => {
    const mq = mockMatchMedia(false);
    const { result, unmount } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(false);
    expect(mq.count()).toBe(1);

    act(() => mq.set(true));
    expect(result.current).toBe(true);

    unmount();
    expect(mq.count()).toBe(0);
  });
});
