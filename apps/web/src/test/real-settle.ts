import { act } from "@testing-library/react";
import { SETTLE_MS } from "@/components/frontends/canvas/view-store";

/**
 * Lets the timers that the canvas armed while it mounted run on the REAL clock before a test switches to fake timers.
 * Mounting the canvas schedules a `requestAnimationFrame` (`viewStore.set`, backed by a 16 ms timer in jsdom) whose
 * `flush` arms the camera's settle timer (`SETTLE_MS`, 140 ms). Fake timers do not cancel real timers that already
 * exist, so on a loaded runner a late `rAF` would arm `SETTLE_MS` after a single `setTimeout(SETTLE_MS + 60)` and fire
 * `onSettled` in the middle of a case (one extra `stage` commit after `log.reset()`). Waiting a 40 ms turn first lets
 * every pending mount `rAF` run and arm `SETTLE_MS` before the longer `SETTLE_MS + 60` delay starts.
 * Call it after the last `findBy*` of the opening and before `vi.useFakeTimers`.
 */
export async function letRealTimersRun(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 40));
    await new Promise<void>((resolve) => setTimeout(resolve, SETTLE_MS + 60));
  });
}
