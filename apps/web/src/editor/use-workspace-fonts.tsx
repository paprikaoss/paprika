import { workspaceFontStylesheet } from "@paprika/core";
import { useEffect, useRef } from "react";
import { useLive } from "@/data/live";

/**
 * Keeps a `<style data-paprika-workspace-fonts>` element in `document.head` with `@font-face` rules for the
 * active document's imported workspace fonts (`doc.fonts`). Subscribes to `doc.fonts` by reference only, so
 * node edits never trigger a re-render or rewrite the stylesheet.
 */
export function WorkspaceFonts() {
  const fonts = useLive((state) => state.doc?.fonts);
  const styleRef = useRef<HTMLStyleElement | null>(null);

  useEffect(() => {
    const css = workspaceFontStylesheet(fonts ? { fonts } : null);
    if (!css) {
      styleRef.current?.remove();
      styleRef.current = null;
      return;
    }
    let el = styleRef.current;
    if (!el || !el.isConnected) {
      el = document.createElement("style");
      el.dataset.paprikaWorkspaceFonts = "";
      document.head.appendChild(el);
      styleRef.current = el;
    }
    if (el.textContent !== css) el.textContent = css;
  }, [fonts]);

  useEffect(
    () => () => {
      styleRef.current?.remove();
      styleRef.current = null;
    },
    [],
  );

  return null;
}
