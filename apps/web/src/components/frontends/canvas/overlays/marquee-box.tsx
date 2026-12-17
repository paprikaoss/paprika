import { useOverlayValue } from "../overlay-bus";
import type { Box } from "../types";
import { screenBoxStyle } from "./place";
import { screenRing } from "./stroke";

const EDGE = screenRing(1, "var(--color-select-brand)");

/** The box being dragged on the empty page (the marquee gesture writes it in world units). */
export function MarqueeBox() {
  const box = useOverlayValue<Box>("marquee");
  if (!box) return null;
  return (
    <div
      data-testid="marquee"
      className="pointer-events-none absolute bg-select-brand/10"
      style={{ ...screenBoxStyle(box), ...EDGE }}
    />
  );
}
