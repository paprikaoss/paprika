import { createElement, memo, useCallback, useLayoutEffect, useMemo, useRef, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toneDot } from "@/components/ui/agent-tone";
import { LayerRow } from "@/components/ui/layer-row";
import { cn } from "@/lib/utils";
import { layerIcons } from "./layer-icons";
import { LayersPanelRegion } from "./store";
import type { LayerKind, LayerRowData } from "./types";

/** A layer row is 28 px tall with a 2 px gap under it, as in the design: rows sit every `LAYER_ROW_PITCH`. */
export const LAYER_ROW_HEIGHT = 28;
export const LAYER_ROW_GAP = 2;
export const LAYER_ROW_PITCH = LAYER_ROW_HEIGHT + LAYER_ROW_GAP;

/** Reused element per layer kind so `LayerLabel`'s memo stays valid across renders. */
const layerIconNodes: Record<LayerKind, ReactNode> = {
  frame: createElement(layerIcons.frame),
  rect: createElement(layerIcons.rect),
  ellipse: createElement(layerIcons.ellipse),
  text: createElement(layerIcons.text),
  image: createElement(layerIcons.image),
  embed: createElement(layerIcons.embed),
  path: createElement(layerIcons.path),
  group: createElement(layerIcons.group),
  component: createElement(layerIcons.component),
  instance: createElement(layerIcons.instance),
  shape: createElement(layerIcons.shape),
  connector: createElement(layerIcons.connector),
};

export type LayerItemProps = {
  row: LayerRowData;
  index: number;
  onToggleVisible: (ids: readonly string[], visible: boolean) => void;
  onToggleLocked: (ids: readonly string[], locked: boolean) => void;
  onRename: (id: string, name: string) => void;
};

function LayerItemView({ row, index, onToggleVisible, onToggleLocked, onRename }: LayerItemProps) {
  const { t } = useTranslation();
  const actions = LayersPanelRegion.useRegionActions();
  const renaming = LayersPanelRegion.useRegion((s) => s.renamingId === row.id);
  const dragging = LayersPanelRegion.useRegion((s) => s.dragging?.includes(row.id) ?? false);
  const item = useRef<HTMLDivElement | null>(null);
  const settled = useRef(false);
  const returnFocus = useRef(false);
  const canRename = row.renamable !== false;

  useLayoutEffect(() => {
    if (renaming) settled.current = false;
    else if (returnFocus.current) {
      returnFocus.current = false;
      item.current?.focus();
    }
  }, [renaming]);

  const finishRename = useCallback(
    (value: string | null) => {
      if (settled.current) return;
      settled.current = true;
      returnFocus.current = item.current?.contains(document.activeElement) ?? false;
      actions.stopRename();
      const name = value?.trim();
      if (name && name !== row.name) onRename(row.id, name);
    },
    [actions, onRename, row.id, row.name],
  );

  const cancelRename = useCallback(() => finishRename(null), [finishRename]);

  const handleDoubleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (!canRename || (event.target as Element).closest("button")) return;
      actions.startRename(row.id);
    },
    [actions, canRename, row.id],
  );

  const handleVisibleChange = useCallback((visible: boolean) => onToggleVisible([row.id], visible), [onToggleVisible, row.id]);
  const handleLockedChange = useCallback((locked: boolean) => onToggleLocked([row.id], locked), [onToggleLocked, row.id]);

  const itemProps = useMemo(() => {
    const style: CSSProperties = { position: "absolute", insetInline: 0, top: index * LAYER_ROW_PITCH, height: LAYER_ROW_HEIGHT };
    return { ref: item, style, "data-layer-id": row.id, "data-dragging": dragging ? "" : undefined, "data-dimmed": row.dimmed ? "" : undefined };
  }, [index, row.id, dragging, row.dimmed]);

  const trailing = useMemo(
    () =>
      row.agent ? (
        <span
          role="img"
          aria-label={t("frontends.layersPanel.touchedBy", { name: row.agent.name })}
          className={cn("me-1 size-2 shrink-0 rounded-full", toneDot[row.agent.tone])}
        />
      ) : null,
    [row.agent, t],
  );

  return (
    <LayerRow
      value={row.id}
      name={row.name}
      icon={layerIconNodes[row.kind]}
      branch={row.hasChildren}
      visible={row.visible}
      locked={row.locked}
      renaming={renaming}
      renameLabel={t("frontends.layersPanel.renameLayer")}
      hideLabel={t("frontends.layersPanel.hideLayer", { name: row.name })}
      lockLabel={t("frontends.layersPanel.lockLayer", { name: row.name })}
      itemProps={itemProps}
      className={cn("[[data-dragging]>&]:opacity-45", row.dimmed && "opacity-60")}
      onDoubleClick={handleDoubleClick}
      onVisibleChange={handleVisibleChange}
      onLockedChange={row.lockable === false ? undefined : handleLockedChange}
      onRename={finishRename}
      onRenameCancel={cancelRename}
      trailing={trailing}
    />
  );
}

export const LayerItem = memo(LayerItemView);
