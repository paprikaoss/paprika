import { connectorCurveHandle, connectorEndPoints, type ConnectorNode, type Document } from "@paprika/core";
import { useTranslation } from "react-i18next";
import { editableConnector } from "../gestures/connector-edit";
import { linkedPatches, patchedDocument, sameLinked, withPatch } from "../preview-node";
import { useOverlayValue } from "../overlay-bus";
import { useCanvasState } from "../region";
import { useCanvasRuntime } from "../runtime";
import type { LinkUi } from "../vector/ui";
import { UI_LINK } from "../vector/ui";
import { HintLabel, useHandleHint, type HintBinding } from "./handle-hint";
import { screenBoxStyle } from "./place";
import { screenRing } from "./stroke";
import { useDocVersion } from "./use-doc-version";

const HANDLE_SIZE = "10px";
const EDGE = screenRing(2, "var(--color-select-brand)");
const stroke = (n: number) => ({ strokeWidth: `calc(${n}px / var(--view-zoom, 1))` });

type HandleKind = "from" | "to" | "curve";
type HandleProps = { kind: HandleKind; x: number; y: number; label: string; hot: boolean; events: HintBinding };

function Handle({ kind, x, y, label, hot, events }: HandleProps) {
  return (
    <div
      role="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      data-connector-handle={kind}
      data-testid={`connector-${kind}-handle`}
      data-hot={hot || undefined}
      {...events}
      className="pointer-events-auto absolute cursor-move rounded-full bg-panel data-hot:bg-select-brand"
      style={{ left: x, top: y, width: HANDLE_SIZE, height: HANDLE_SIZE, ...EDGE, transform: "translate(-50%, -50%) scale(calc(1 / var(--view-zoom, 1)))" }}
    />
  );
}

/**
 * The handles of the selected arrow: one on each end (drag to attach it to another node or leave it at a point) and, on a
 * curve, one that bends it. They follow the arrow while it is previewed, so an end that moves shows where it will land.
 */
export function ConnectorHandles() {
  // The handles are the select tool's: with another tool armed a press on them would make something, so they are not drawn.
  const select = useCanvasState((s) => s.tool === "select");
  return select ? <ConnectorHandlesShown /> : null;
}

function ConnectorHandlesShown() {
  const rt = useCanvasRuntime();
  const { t } = useTranslation();
  const id = useCanvasState((s) => (s.selection.length === 1 ? s.selection[0]! : null));
  const { hint, bind } = useHandleHint();
  const linked = useCanvasState((s) => (id === null ? [] : linkedPatches(s.preview, rt.doc(), rt.doc().nodes[id])), sameLinked);
  useDocVersion();
  const conn = id ? editableConnector(rt) : null;
  if (!conn) return null;
  const doc: Document = linked.length > 0 ? patchedDocument(rt.doc(), linked) : rt.doc();
  const shown = (doc.nodes[conn.id] ?? conn) as ConnectorNode;
  const own = rt.store.state.preview[conn.id];
  const view = own ? withPatch(shown, own) : shown;
  const ends = connectorEndPoints(doc, view);
  const bend = view.route === "curve" ? connectorCurveHandle(doc, view) : null;
  if (!ends) return null;
  const hot = hint === "from" || hint === "to" || (hint === "curve" && bend) ? (hint as HandleKind) : null;
  const point = hot === "from" ? ends.from : hot === "to" ? ends.to : hot === "curve" ? bend : null;
  const target = hot === "from" || hot === "to" ? view[hot].nodeId : undefined;
  const targetBox = target ? rt.measure(target) : null;
  const targetName = target ? doc.nodes[target]?.name || target : "";
  const hintText =
    hot === "curve"
      ? t("frontends.canvas.vector.hint.curve")
      : hot === "from"
        ? target
          ? t("frontends.canvas.vector.hint.from", { name: targetName })
          : t("frontends.canvas.vector.hint.fromFree")
        : target
          ? t("frontends.canvas.vector.hint.to", { name: targetName })
          : t("frontends.canvas.vector.hint.toFree");
  return (
    <div data-testid="connector-handles">
      {targetBox ? (
        <div
          data-testid="connector-target"
          className="pointer-events-none absolute"
          style={{
            ...screenBoxStyle(targetBox),
            ...screenRing(2, "var(--color-select-brand)"),
          }}
        />
      ) : null}
      <Handle kind="from" x={ends.from.x} y={ends.from.y} label={t("frontends.canvas.vector.connectorFrom")} hot={hot === "from"} events={bind("from")} />
      <Handle kind="to" x={ends.to.x} y={ends.to.y} label={t("frontends.canvas.vector.connectorTo")} hot={hot === "to"} events={bind("to")} />
      {bend && <Handle kind="curve" x={bend.x} y={bend.y} label={t("frontends.canvas.vector.connectorCurve")} hot={hot === "curve"} events={bind("curve")} />}
      {point ? (
        <HintLabel x={point.x} y={point.y} testId="connector-hint">
          {hintText}
        </HintLabel>
      ) : null}
    </div>
  );
}

/** The dashed line of the arrow being drawn with the connector tool. */
export function LinkDraft() {
  const link: LinkUi | null = useOverlayValue<LinkUi>(UI_LINK);
  if (!link) return null;
  return (
    <svg data-testid="link-draft" aria-hidden="true" className="pointer-events-none absolute top-0 left-0 size-px overflow-visible">
      <line
        x1={link.from.x}
        y1={link.from.y}
        x2={link.to.x}
        y2={link.to.y}
        className="stroke-select-brand"
        style={{ ...stroke(2), strokeDasharray: "calc(5px / var(--view-zoom, 1)) calc(4px / var(--view-zoom, 1))" }}
      />
      <circle r={4} className="fill-select-brand" style={{ transform: `translate(${link.to.x}px, ${link.to.y}px) scale(calc(1 / var(--view-zoom, 1)))` }} />
    </svg>
  );
}
