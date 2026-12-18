import { memo } from "react";
import { Cursor } from "@/components/ui/cursor";
import { useCollab, type CanvasPeerCursor } from "../collab";
import { useCanvasRuntime } from "../runtime";

/**
 * The layer above sets `--view-x` and `--view-y` on every pan frame. Nothing here reads them (only `--view-zoom`), so fixing
 * them here stops pan frames from restyling every teammate's cursor.
 */
const noPan = { "--view-x": "0px", "--view-y": "0px" } as React.CSSProperties;
const scaled = { transformOrigin: "0 0", scale: "calc(1 / var(--view-zoom))" } as const;

const PeerMark = memo(function PeerMark({ cursor }: { cursor: CanvasPeerCursor }) {
  return (
    <div
      aria-hidden="true"
      data-testid="peer-cursor"
      data-peer={cursor.id}
      data-idle={cursor.idle ? "" : undefined}
      className={`absolute top-0 left-0 transition-[translate,opacity] duration-100 ease-linear motion-reduce:transition-none ${cursor.idle ? "opacity-45" : ""}`}
      style={{ ...scaled, translate: `${cursor.x}px ${cursor.y}px` }}
    >
      <Cursor tone={cursor.tone} label={cursor.name} />
    </div>
  );
});

/** Live cursors of remote team members viewing the same workspace and page. */
export function PeerCursors() {
  const rt = useCanvasRuntime();
  const cursors = useCollab(rt.collab, (c) => c.cursors);
  if (cursors.length === 0) return null;
  return (
    <div data-testid="peer-cursor-layer" style={noPan}>
      {cursors.map((cursor) => (
        <PeerMark key={cursor.id} cursor={cursor} />
      ))}
    </div>
  );
}
