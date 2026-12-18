import { centerContentOps, contentTarget, copyOwner, instanceOwner, isScene, type BooleanOp, type Document, type Node } from "@paprika/core";
import { createMenuController } from "@ui-sdk/react/menu";
import { Circle, Component, Diamond, Frame, Group, Image, MoveUpRight, PenTool, RectangleHorizontal, Square, Type, type LucideIcon } from "lucide-react";
import { useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Kbd } from "@/components/ui/kbd";
import { libraryComponentOf } from "../_shared";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, shortcutKeys } from "@/components/ui/menu";
import type { CanvasProps, CanvasRuntime } from "./types";

/** The key the editor binds to "centre content" (`editor/shortcuts.ts`): the menu shows it, the key itself is the editor's. */
const CENTER_KEY = "Alt+C";
const LINK_KEY = "alt+l";

const COMBINE_TYPES = new Set<Node["type"]>(["rect", "ellipse", "path", "shape"]);

const BOOLEAN_ACTIONS: readonly { op: BooleanOp; key: "combineUnion" | "combineSubtract" | "combineIntersect" | "combineExclude"; d: string }[] = [
  { op: "union", key: "combineUnion", d: "M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4h4a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-4H5a2 2 0 0 1-2-2Z" },
  { op: "subtract", key: "combineSubtract", d: "M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4H9v6H5a2 2 0 0 1-2-2Z M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z" },
  { op: "intersect", key: "combineIntersect", d: "M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M9 11a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2Z" },
  { op: "exclude", key: "combineExclude", d: "M4 4h10v10H4Z M10 10h10v10H10Z" },
];

function BooleanIcon({ d }: { d: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

function combinableFor(doc: Document, selection: readonly string[]): readonly string[] | null {
  const unique = [...new Set(selection)];
  if (unique.length < 2) return null;
  let parentId: string | null | undefined;
  for (const id of unique) {
    const node = doc.nodes[id];
    if (!node || !COMBINE_TYPES.has(node.type)) return null;
    if (copyOwner(doc, node) || instanceOwner(doc, node.parentId)) return null;
    if (parentId === undefined) parentId = node.parentId;
    else if (node.parentId !== parentId) return null;
  }
  return unique;
}

type Payload = {
  /** The layers under the pointer, topmost first. */
  ids: readonly string[];
  /** The rectangle or ellipse that can become a path. */
  convert: string | null;
  /** The 2+ selected shapes with the same parent that can be boolean-combined. */
  combine: readonly string[] | null;
  /** The layers whose content can be centred, and whether it already is. */
  center: { ids: readonly string[]; centered: boolean } | null;
  link: readonly string[];
  /** The instance of a library component (or node of its linked copy) to open in its library. */
  library: string | null;
};

const icons: Record<string, LucideIcon> = { frame: Frame, rect: RectangleHorizontal, ellipse: Circle, text: Type, image: Image, path: PenTool, group: Group, shape: Square, connector: MoveUpRight };

/** The layers under a screen point, topmost first (what the browser says is stacked there; a node the document has). */
export function layersUnderPoint(rt: CanvasRuntime, clientX: number, clientY: number): string[] {
  const vp = rt.viewport();
  if (!vp || typeof document.elementsFromPoint !== "function") return [];
  const doc = rt.doc();
  const ids: string[] = [];
  for (const el of document.elementsFromPoint(clientX, clientY)) {
    const host = el.closest<HTMLElement | SVGElement>("[data-paprika-id]");
    const id = host?.dataset.paprikaId;
    if (!host || !id || !vp.contains(host) || ids.includes(id) || !isScene(doc.nodes[id])) continue;
    ids.push(id);
  }
  return ids;
}

function payloadFor(doc: Document, ids: readonly string[], selection: readonly string[]): Payload {
  const convert = ids.find((id) => {
    const node = doc.nodes[id];
    return !!node && (node.type === "rect" || node.type === "ellipse") && !copyOwner(doc, node);
  });
  const centerable = (id: string) => {
    const kind = contentTarget(doc, doc.nodes[id])?.kind;
    return kind === "frame" || kind === "shape";
  };
  const picked = selection.filter(centerable);
  const targets = picked.length ? picked : ids.filter(centerable).slice(0, 1);
  const selected = selection.filter((id) => isScene(doc.nodes[id]));
  return {
    ids,
    convert: convert ?? null,
    combine: combinableFor(doc, selection),
    center: targets.length ? { ids: targets, centered: centerContentOps(doc, targets).centered } : null,
    link: selected.length ? selected : ids.slice(0, 1),
    library: ids.find((id) => libraryComponentOf(doc, id)) ?? null,
  };
}

/**
 * The menu of the right button: the layers under the pointer (pick one to select it), centre content and convert to path.
 * The menu is the one of `ui/menu`; what it does with the layers goes out through `onCenterContent` and `onConvertToPath`.
 */
export function useLayerMenu(rt: CanvasRuntime, props: RefObject<CanvasProps>): { onContextMenu: (event: MouseEvent) => void; element: ReactNode } {
  const { t } = useTranslation();
  const [controller] = useState(() => createMenuController<Payload>());
  const onContextMenu = (event: MouseEvent) => {
    if (rt.pixel()) {
      event.preventDefault();
      return;
    }
    if (rt.tool() !== "select") return;
    const ids = layersUnderPoint(rt, event.clientX, event.clientY);
    if (ids.length === 0) return;
    event.preventDefault();
    void controller.open({ payload: payloadFor(rt.doc(), ids, rt.selection()), anchor: { x: event.clientX, y: event.clientY } });
  };
  const onAction = (value: unknown) => {
    const payload = controller.getPayload();
    const key = String(value);
    if (!payload) return;
    if (key.startsWith("layer:")) rt.select([key.slice(6)]);
    else if (key === "convert" && payload.convert) {
      props.current?.onConvertToPath?.([payload.convert]);
      rt.select([payload.convert]);
    } else if (key.startsWith("combine:") && payload.combine) {
      props.current?.onCombinePaths?.(payload.combine, key.slice(8) as BooleanOp);
    } else if (key === "link" && payload.link.length) props.current?.onCopyLink?.(payload.link);
    else if (key === "library" && payload.library) props.current?.onOpenLibrary?.(payload.library);
  };
  // A checkbox item reports through `onCheckedChange`, not through the menu's `onAction`.
  const onCenter = () => {
    const payload = controller.getPayload();
    if (payload?.center) props.current?.onCenterContent?.(payload.center.ids);
  };
  const element = (
    <Menu controller={controller} pendingAnnouncement={t("common.working")} onAction={onAction}>
      <MenuContent aria-label={t("frontends.canvas.select.menu.label")}>
        {(state: { payload?: unknown }) => {
          const payload = state.payload as Payload | undefined;
          if (!payload) return null;
          const doc = rt.doc();
          const link = payload.link.length > 0 && !!props.current?.onCopyLink;
          const library = payload.library !== null && !!props.current?.onOpenLibrary;
          const combine = payload.combine !== null && !!props.current?.onCombinePaths;
          return (
            <>
              {payload.ids.map((id) => {
                const node = doc.nodes[id];
                const Icon = (node?.type === "frame" && node.component ? Component : node?.type === "frame" && node.instanceOf ? Diamond : node ? icons[node.type] : undefined) ?? Square;
                return (
                  <MenuItem key={id} value={`layer:${id}`} icon={<Icon aria-hidden="true" />} data-layer-id={id}>
                    {node && "name" in node && node.name ? node.name : id}
                  </MenuItem>
                );
              })}
              {payload.center || payload.convert || combine || link || library ? <MenuSeparator /> : null}
              {payload.center ? (
                <MenuCheckboxItem value="center" checked={!payload.center.centered} onCheckedChange={onCenter} closeOnSelect aria-keyshortcuts={CENTER_KEY} data-testid="center-content">
                  <span className="flex items-center justify-between gap-3">
                    <span className="min-w-0 truncate">{t("frontends.canvas.select.menu.center")}</span>
                    <span aria-hidden="true" className="flex shrink-0 gap-1">
                      {shortcutKeys(CENTER_KEY).map((key, index) => (
                        <Kbd key={`${index}-${key}`}>{key}</Kbd>
                      ))}
                    </span>
                  </span>
                </MenuCheckboxItem>
              ) : null}
              {payload.convert ? (
                <MenuItem value="convert" data-testid="convert-to-path">
                  {t("frontends.canvas.select.menu.convert")}
                </MenuItem>
              ) : null}
              {combine ? (
                <MenuSub>
                  <MenuSubTrigger data-testid="combine-paths-trigger">{t("frontends.canvas.select.menu.combine")}</MenuSubTrigger>
                  <MenuSubContent>
                    {BOOLEAN_ACTIONS.map(({ op, key, d }) => (
                      <MenuItem key={op} value={`combine:${op}`} icon={<BooleanIcon d={d} />} data-testid={`combine-paths-${op}`}>
                        {t(`frontends.canvas.select.menu.${key}`)}
                      </MenuItem>
                    ))}
                  </MenuSubContent>
                </MenuSub>
              ) : null}
              {library ? (
                <MenuItem value="library" data-testid="open-library">
                  {t("frontends.canvas.select.menu.openLibrary")}
                </MenuItem>
              ) : null}
              {link ? (
                <MenuItem value="link" shortcut={LINK_KEY} data-testid="copy-link">
                  {t("frontends.canvas.select.menu.copyLink")}
                </MenuItem>
              ) : null}
            </>
          );
        }}
      </MenuContent>
    </Menu>
  );
  return { onContextMenu, element };
}
