import { bytesPerPixel, copyOwner, isInstance } from "@paprika/core";
import type {
  CanvasRuntime,
  DoubleClickHandler,
  Gesture,
  PixelTool,
} from "../types";
import { readDraft, writeDraft, writeSelectionPreview } from "../pixel/draft";
import {
  brushCells,
  cellAt,
  type Cell,
  ditherPick,
  floodCells,
  layerGrid,
  layerPixel,
  lineCells,
  linkedTo,
  mirrorCells,
  moveSelectedStroke,
  paintOp,
  paletteIndexOf,
  paletteLuminanceRamp,
  pixelTarget,
  pixelValue,
  rasterizeLassoSelection,
  rasterizeRectSelection,
  rectCells,
  selectionContains,
  shadePixelValue,
  snapLine,
  snapSquare,
  Stroke,
  translateSelection,
} from "../pixel/stroke";

export const PIXEL_LABELS: Record<Exclude<PixelTool, "eyedropper">, string> = {
  pencil: "history.pencil",
  dither: "history.dither",
  shade: "history.shade",
  eraser: "history.eraser",
  bucket: "history.bucket",
  line: "history.line",
  rect: "history.rect",
  marquee: "history.moveSelection",
  lasso: "history.moveSelection",
};

function refuse(
  rt: CanvasRuntime,
  layerName: string,
  frame: number,
  link: number | null,
) {
  if (link === null)
    rt.error(
      `${rt.text("pixel.locked", { name: layerName })}. ${rt.text("pixel.lockedHint")}`,
    );
  else
    rt.error(
      `${rt.text("pixel.linked", { frame: frame + 1, link: link + 1 })}. ${rt.text("pixel.linkedHint", { link: link + 1 })}`,
    );
}

export const pixelPaint: Gesture = {
  id: "pixel-paint",
  accepts: (rt, event) =>
    rt.pixel() !== null && (event.button === 0 || event.button === 2),
  start: (rt, event) => {
    const pixel = rt.pixel();
    const doc = rt.doc();
    const target = pixel && pixelTarget(doc, pixel.spriteId, pixel.layerId);
    const box = pixel && rt.measure(pixel.spriteId);
    if (!pixel || !target || !box) return undefined;
    event.preventDefault();
    const { sprite, layer } = target;
    const W = sprite.gridWidth;
    const H = sprite.gridHeight;
    const bpp = bytesPerPixel(sprite);
    const at = (e: PointerEvent): Cell =>
      cellAt(box, W, H, rt.toWorld(e.clientX, e.clientY));
    const secondary = event.button === 2;
    const tool: PixelTool =
      event.altKey && pixel.tool !== "eraser" ? "eyedropper" : pixel.tool;

    if (tool === "eyedropper") {
      const value = layerPixel(doc, sprite, layer, pixel.frame, at(event));
      if (value) rt.pixelSample(paletteIndexOf(doc, sprite, value), secondary);
      return undefined;
    }

    const start = at(event);
    const activeSelection =
      pixel.selection &&
      pixel.selection.width === W &&
      pixel.selection.height === H
        ? pixel.selection
        : null;

    // Selection tools: marquee & lasso (with drag-to-move when pressing inside active selection).
    if (tool === "marquee" || tool === "lasso") {
      if (
        !secondary &&
        activeSelection &&
        selectionContains(activeSelection, start)
      ) {
        if (layer.locked) {
          if (!rt.pixelLocked(layer.id, layer.name))
            refuse(rt, layer.name, pixel.frame, null);
          return undefined;
        }
        const link = linkedTo(layer, pixel.frame);
        const before = layerGrid(doc, sprite, layer, pixel.frame);
        const clear = pixelValue(doc, sprite, null);
        const transparentIdx =
          sprite.colorMode === "indexed" ? sprite.transparentIndex : null;
        let dx = 0;
        let dy = 0;
        const draft = {
          layerId: layer.id,
          frame: pixel.frame,
          stroke: new Stroke(W, H),
        };
        return {
          move: (e) => {
            const cur = at(e);
            const ndx = cur.x - start.x;
            const ndy = cur.y - start.y;
            if (ndx === dx && ndy === dy) return;
            dx = ndx;
            dy = ndy;
            draft.stroke = moveSelectedStroke(
              before,
              activeSelection,
              dx,
              dy,
              bpp,
              clear,
              transparentIdx,
            );
            writeDraft(rt, { ...draft });
            writeSelectionPreview(rt, {
              kind: "move",
              selection: activeSelection,
              dx,
              dy,
            });
          },
          up: () => {
            writeSelectionPreview(rt, null);
            const runs = draft.stroke.runs();
            if (runs.length === 0 || (dx === 0 && dy === 0)) {
              writeDraft(rt, null);
              return;
            }
            const nextSel = translateSelection(activeSelection, dx, dy);
            if (link !== null) {
              writeDraft(rt, null);
              const asking = rt.confirmUnlink(pixel.frame, link);
              if (!asking) {
                refuse(rt, layer.name, pixel.frame, link);
                return;
              }
              void asking.then((ok) => {
                if (ok) {
                  void rt
                    .apply(
                      [paintOp(layer.id, pixel.frame, runs, true)],
                      rt.text(PIXEL_LABELS[tool]),
                    )
                    .then((applied) => {
                      if (applied) rt.setPixelSelection(nextSel);
                    });
                }
              });
              return;
            }
            const mine = draft.stroke;
            void rt
              .apply(
                [paintOp(layer.id, pixel.frame, runs)],
                rt.text(PIXEL_LABELS[tool]),
              )
              .then((applied) => {
                if (readDraft(rt)?.stroke === mine) writeDraft(rt, null);
                if (applied) rt.setPixelSelection(nextSel);
              });
          },
          cancel: () => {
            writeDraft(rt, null);
            writeSelectionPreview(rt, null);
          },
        };
      }

      if (secondary) {
        rt.setPixelSelection(null);
        return undefined;
      }

      if (tool === "marquee") {
        let cur = start;
        let moved = false;
        writeSelectionPreview(rt, { kind: "rect", a: start, b: start });
        return {
          move: (e) => {
            const next = at(e);
            if (next.x === cur.x && next.y === cur.y) return;
            moved = true;
            cur = e.shiftKey ? snapSquare(start, next) : next;
            writeSelectionPreview(rt, { kind: "rect", a: start, b: cur });
          },
          up: () => {
            writeSelectionPreview(rt, null);
            if (!moved && activeSelection) {
              rt.setPixelSelection(null);
              return;
            }
            rt.setPixelSelection(rasterizeRectSelection(start, cur, W, H));
          },
          cancel: () => writeSelectionPreview(rt, null),
        };
      }

      // Freehand lasso selection
      const points: Cell[] = [start];
      writeSelectionPreview(rt, { kind: "lasso", points: [...points] });
      return {
        move: (e) => {
          const next = at(e);
          const prev = points[points.length - 1]!;
          if (next.x === prev.x && next.y === prev.y) return;
          points.push(next);
          writeSelectionPreview(rt, { kind: "lasso", points: [...points] });
        },
        up: () => {
          writeSelectionPreview(rt, null);
          if (points.length < 2 && activeSelection) {
            rt.setPixelSelection(null);
            return;
          }
          rt.setPixelSelection(rasterizeLassoSelection(points, W, H));
        },
        cancel: () => writeSelectionPreview(rt, null),
      };
    }

    if (layer.locked) {
      if (!rt.pixelLocked(layer.id, layer.name))
        refuse(rt, layer.name, pixel.frame, null);
      return undefined;
    }
    const link = linkedTo(layer, pixel.frame);
    const primaryVal = pixelValue(doc, sprite, pixel.primary);
    const secondaryVal = pixelValue(doc, sprite, pixel.secondary);
    const value =
      tool === "eraser"
        ? pixelValue(doc, sprite, null)
        : secondary
          ? secondaryVal
          : primaryVal;
    const ditherA = secondary ? secondaryVal : primaryVal;
    const ditherB = secondary ? primaryVal : secondaryVal;
    const ditherPattern = pixel.ditherPattern ?? "checker";
    const symX = pixel.symmetryX === true;
    const symY = pixel.symmetryY === true;
    const beforeGrid =
      tool === "bucket" || tool === "shade"
        ? layerGrid(doc, sprite, layer, pixel.frame)
        : null;
    const shadeRamp =
      tool === "shade" ? paletteLuminanceRamp(doc, sprite) : [];
    const shadeLighten = !secondary && !event.shiftKey;

    const expand = (cells: Cell[]): Cell[] => {
      const sized =
        pixel.brush > 1
          ? cells.flatMap((c) => brushCells(c, pixel.brush))
          : cells;
      const mirrored =
        symX || symY ? mirrorCells(sized, W, H, symX, symY) : sized;
      return activeSelection
        ? mirrored.filter((c) => selectionContains(activeSelection, c))
        : mirrored;
    };

    const draft = {
      layerId: layer.id,
      frame: pixel.frame,
      stroke: new Stroke(W, H),
    };
    const show = () => writeDraft(rt, { ...draft });

    const paintCells = (cells: Cell[]): boolean => {
      const targets = expand(cells);
      if (tool === "dither") {
        let changed = false;
        for (const c of targets) {
          const picked = ditherPick(c.x, c.y, ditherPattern)
            ? ditherA
            : ditherB;
          if (draft.stroke.add([c], picked)) changed = true;
        }
        return changed;
      }
      if (tool === "shade" && beforeGrid) {
        let changed = false;
        for (const c of targets) {
          if (c.x < 0 || c.y < 0 || c.x >= W || c.y >= H) continue;
          const o = (c.y * W + c.x) * bpp;
          const next = shadePixelValue(
            sprite,
            shadeRamp,
            beforeGrid.subarray(o, o + bpp),
            shadeLighten,
          );
          if (next && draft.stroke.add([c], next)) changed = true;
        }
        return changed;
      }
      return draft.stroke.add(targets, value);
    };

    let last = start;
    if (tool === "bucket" && beforeGrid) {
      const flooded = floodCells(beforeGrid, W, H, bpp, start);
      const scoped = activeSelection
        ? flooded.filter((c) => selectionContains(activeSelection, c))
        : flooded;
      draft.stroke.add(scoped, value);
    } else {
      paintCells([start]);
    }

    if (link !== null) {
      const asking = rt.confirmUnlink(pixel.frame, link);
      if (!asking) {
        refuse(rt, layer.name, pixel.frame, link);
        return undefined;
      }
      const runs = draft.stroke.runs();
      void asking.then((ok) => {
        if (ok)
          void rt.apply(
            [paintOp(layer.id, pixel.frame, runs, true)],
            rt.text(PIXEL_LABELS[tool]),
          );
      });
      return undefined;
    }
    show();
    const commit = () => {
      const runs = draft.stroke.runs();
      if (runs.length === 0) {
        writeDraft(rt, null);
        return;
      }
      const mine = draft.stroke;
      void rt
        .apply(
          [paintOp(layer.id, pixel.frame, runs)],
          rt.text(PIXEL_LABELS[tool]),
        )
        .then(() => {
          if (readDraft(rt)?.stroke === mine) writeDraft(rt, null);
        });
    };
    if (tool === "bucket") {
      commit();
      return undefined;
    }
    return {
      move: (e) => {
        const c = at(e);
        if (tool === "line" || tool === "rect") {
          const end = e.shiftKey
            ? tool === "line"
              ? snapLine(start, c)
              : snapSquare(start, c)
            : c;
          draft.stroke = new Stroke(W, H);
          paintCells(
            tool === "line" ? lineCells(start, end) : rectCells(start, end),
          );
          show();
          return;
        }
        if (c.x === last.x && c.y === last.y) return;
        if (paintCells(lineCells(last, c))) show();
        last = c;
      },
      up: commit,
      cancel: () => writeDraft(rt, null),
    };
  },
};

export const editSprite: DoubleClickHandler = (rt, event) => {
  if (rt.pixel()) return true;
  const doc = rt.doc();
  const id = rt.nodeAt(event.target);
  const node = id ? doc.nodes[id] : undefined;
  if (node?.type === "sprite") {
    if (isInstance(node) || copyOwner(doc, node)) return false;
    rt.editSprite(node.id, null);
    return true;
  }
  if (node?.type === "sprite_layer" && node.parentId) {
    const parent = doc.nodes[node.parentId];
    if (parent && (isInstance(parent) || copyOwner(doc, parent))) return false;
    rt.editSprite(node.parentId, node.id);
    return true;
  }
  return false;
};
