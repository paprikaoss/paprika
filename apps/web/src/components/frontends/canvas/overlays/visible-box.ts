import { useEffect, useRef } from "react";
import { coveredBox, intersectBox } from "../geometry";
import type { CanvasRuntime } from "../runtime";
import type { Box } from "../types";

/**
 * The visible bounding box of a node in world units: its covered box intersected with every clipping ancestor frame
 * (`clip: true`). Nodes whose geometry overflows a clipping frame (such as blurred glows or cropped elements) are marked
 * where they actually appear on canvas instead of floating outside the frame. When a node lies completely outside a clipping
 * ancestor, its unclipped covered box is returned so its mark remains discoverable.
 */
export function visibleBox(rt: CanvasRuntime, id: string, cache?: Map<string, Box | null>): Box | null {
  const read = (nodeId: string): Box | null => {
    if (cache?.has(nodeId)) return cache.get(nodeId) ?? null;
    const measured = rt.measure(nodeId);
    const box = measured ? coveredBox(measured) : null;
    cache?.set(nodeId, box);
    return box;
  };
  const own = read(id);
  if (!own) return null;
  const doc = rt.doc();
  let clipped: Box = own;
  const seen = new Set<string>([id]);
  for (let parentId = doc.nodes[id]?.parentId; parentId && !seen.has(parentId); parentId = doc.nodes[parentId]?.parentId ?? null) {
    seen.add(parentId);
    const ancestor = doc.nodes[parentId];
    if (!ancestor || ancestor.type !== "frame" || !ancestor.clip) continue;
    const clipBox = read(parentId);
    if (!clipBox) continue;
    const next = intersectBox(clipped, clipBox);
    if (!next) return own;
    clipped = next;
  }
  return clipped;
}

/**
 * Runs an imperative re-measure callback whenever web fonts finish loading (`document.fonts` `"loadingdone"`), while
 * `active` is true. Avoids extra React commits and keeps overlays aligned with text/auto-layout reflows after font loads.
 */
export function useFontsLoaded(onLoaded: () => void, active: boolean) {
  const latest = useRef(onLoaded);
  latest.current = onLoaded;
  useEffect(() => {
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (!active || !fonts?.addEventListener) return;
    const handle = () => latest.current();
    fonts.addEventListener("loadingdone", handle);
    return () => fonts.removeEventListener?.("loadingdone", handle);
  }, [active]);
}
