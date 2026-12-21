import {
  extractTilesetFromLayer,
  paletteRGBA,
  transformSpritePixels,
  type BlendMode,
  type Op,
  type SpriteSliceKind,
} from "@paprika/core";
import { memo, useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { defaultLayer } from "@/components/frontends/canvas";
import {
  PixelBar,
  PixelMeta,
  PixelPalette,
  PixelPreview,
  PixelRig,
  PixelTimeline,
  PixelUnlinkDialog,
  type PixelRigBonePatch,
  type PixelRigPosePatch,
  type PixelSliceItem,
  type PixelTimelineTag,
} from "@/components/frontends/pixel-editor";
import {
  pixelMeta,
  pixelRig,
  pixelSprite,
  pixelTimeline,
  samePixelMeta,
  samePixelRig,
  samePixelSprite,
  samePixelTimeline,
} from "@/adapters/pixel";
import { useLive, useLiveClient } from "@/data/live";
import { useSingleKeyShortcuts } from "@/lib/single-key-shortcuts";
import { useEditor, useEditorActions, useEditorStore } from "../editor-store";
import { paletteAddOps, paletteColorOps, paletteTokenRampOps } from "../pixel-palette";
import {
  addBoneOps,
  bakeRigAllOps,
  bakeRigFrameOps,
  bindLayerOps,
  deleteBoneOps,
  poseBoneOps,
  resetFramePoseOps,
  updateBoneOps,
} from "../pixel-rig";
import {
  nextPlaybackStep,
  playbackSequence,
  playbackTag,
} from "../pixel-playback";
import { useApplyOps } from "../use-apply";

function usePixelSprite() {
  const spriteId = useEditor((s) => s.pixel?.spriteId ?? null);
  return useLive((s) => pixelSprite(s.doc, spriteId), samePixelSprite);
}

export const PixelBarRegion = memo(function PixelBarRegion() {
  const { t } = useTranslation();
  const pixel = useEditor((s) => s.pixel);
  const sprite = usePixelSprite();
  const actions = useEditorActions();
  const editor = useEditorStore();
  const live = useLiveClient().store;
  const apply = useApplyOps();

  const onTransformShift = useCallback(
    (dx: number, dy: number, wrap: boolean) => {
      const p = editor.state.pixel;
      const doc = live.state.doc;
      if (!p || !doc) return;
      const res = transformSpritePixels(
        doc,
        p.spriteId,
        p.layerId,
        p.frame,
        { kind: "shift", dx, dy, wrap },
        p.selection ? { mask: p.selection.mask } : {},
      );
      if (res.op) void apply([res.op], t("app.shell.labels.pixelShift"));
    },
    [apply, editor, live, t],
  );

  const onTransformOutline = useCallback(
    (connectivity: 4 | 8, inside: boolean) => {
      const p = editor.state.pixel;
      const doc = live.state.doc;
      const node = p && doc ? doc.nodes[p.spriteId] : undefined;
      if (!p || !doc || node?.type !== "sprite") return;
      const color =
        node.colorMode === "indexed"
          ? [p.primary ?? node.transparentIndex ?? 0]
          : p.primary === null
            ? [0, 0, 0, 0]
            : [...(paletteRGBA(doc, node)[p.primary] ?? [0, 0, 0, 255])];
      const res = transformSpritePixels(
        doc,
        p.spriteId,
        p.layerId,
        p.frame,
        { kind: "outline", color, connectivity, inside },
        p.selection ? { mask: p.selection.mask } : {},
      );
      if (res.op) void apply([res.op], t("app.shell.labels.pixelOutline"));
    },
    [apply, editor, live, t],
  );

  const onTransformRecolor = useCallback(() => {
    const p = editor.state.pixel;
    const doc = live.state.doc;
    const node = p && doc ? doc.nodes[p.spriteId] : undefined;
    if (!p || !doc || node?.type !== "sprite") return;
    const resolve = (idx: number | null) =>
      node.colorMode === "indexed"
        ? [idx ?? node.transparentIndex ?? 0]
        : idx === null
          ? [0, 0, 0, 0]
          : [...(paletteRGBA(doc, node)[idx] ?? [0, 0, 0, 255])];
    const from = resolve(p.secondary);
    const to = resolve(p.primary);
    const res = transformSpritePixels(
      doc,
      p.spriteId,
      p.layerId,
      p.frame,
      { kind: "recolor", map: [{ from, to }] },
      p.selection ? { mask: p.selection.mask } : {},
    );
    if (res.op) void apply([res.op], t("app.shell.labels.pixelRecolor"));
  }, [apply, editor, live, t]);

  if (!pixel || !sprite) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-16 z-10 flex justify-center px-4">
      <PixelBar
        className="pointer-events-auto max-w-full flex-wrap justify-center"
        name={sprite.name}
        width={sprite.width}
        height={sprite.height}
        mode={sprite.mode}
        colors={sprite.colors}
        brush={pixel.brush}
        grid={pixel.grid}
        onion={pixel.onion}
        rig={pixel.rig ?? true}
        symmetryX={pixel.symmetryX ?? false}
        symmetryY={pixel.symmetryY ?? false}
        showDitherPattern={pixel.tool === "dither"}
        ditherPattern={pixel.ditherPattern ?? "checker"}
        hasSelection={Boolean(pixel.selection)}
        onBrushChange={(brush) => actions.setPixel({ brush })}
        onGridChange={(grid) => actions.setPixel({ grid })}
        onOnionChange={(onion) => actions.setPixel({ onion })}
        onRigChange={(rig) => actions.setPixel({ rig })}
        onSymmetryXChange={(symmetryX) => actions.setPixel({ symmetryX })}
        onSymmetryYChange={(symmetryY) => actions.setPixel({ symmetryY })}
        onDitherPatternChange={(ditherPattern) =>
          actions.setPixel({ ditherPattern })
        }
        onTransformShift={onTransformShift}
        onTransformOutline={onTransformOutline}
        onTransformRecolor={onTransformRecolor}
        onClearSelection={() => actions.setPixel({ selection: null })}
        onDone={actions.exitPixels}
      />
    </div>
  );
});

export const PixelPaletteRegion = memo(function PixelPaletteRegion() {
  const { t } = useTranslation();
  const primary = useEditor((s) => s.pixel?.primary ?? null);
  const secondary = useEditor((s) => s.pixel?.secondary ?? null);
  const sprite = usePixelSprite();
  const actions = useEditorActions();
  const editor = useEditorStore();
  const live = useLiveClient().store;
  const apply = useApplyOps();
  const onColorCommit = useCallback(
    (index: number, color: string) => {
      const spriteId = editor.state.pixel?.spriteId;
      const ops =
        spriteId && paletteColorOps(live.state.doc, spriteId, index, color);
      if (ops) void apply(ops, t("app.shell.labels.paletteColor"));
    },
    [apply, editor, live, t],
  );
  const onAdd = useCallback(() => {
    const pixel = editor.state.pixel;
    const added =
      pixel && paletteAddOps(live.state.doc, pixel.spriteId, pixel.primary);
    if (!added) return;
    void apply(added.ops, t("app.shell.labels.paletteAdd")).then((ok) => {
      if (ok) actions.setPixel({ primary: added.index });
    });
  }, [actions, apply, editor, live, t]);
  const onApplyTokenRamp = useCallback(
    (prefix: string, replace: boolean) => {
      const pixel = editor.state.pixel;
      const built =
        pixel &&
        paletteTokenRampOps(live.state.doc, pixel.spriteId, prefix, replace);
      if (!built) return;
      void apply(built.ops, t("app.shell.labels.paletteTokenRamp")).then(
        (ok) => {
          if (ok) actions.setPixel({ primary: built.firstIndex });
        },
      );
    },
    [actions, apply, editor, live, t],
  );
  if (!sprite) return null;
  return (
    <div className="h-full min-h-0 overflow-y-auto bg-panel">
      <PixelPalette
        swatches={sprite.swatches}
        primary={primary}
        secondary={secondary}
        tokenRamps={sprite.tokenRamps}
        onPrimaryChange={(index) => actions.setPixel({ primary: index })}
        onSecondaryChange={(index) => actions.setPixel({ secondary: index })}
        onSwap={actions.swapPixelColors}
        onColorCommit={onColorCommit}
        onAdd={sprite.full ? undefined : onAdd}
        onApplyTokenRamp={onApplyTokenRamp}
      />
    </div>
  );
});

export const PixelRigRegion = memo(function PixelRigRegion() {
  const { t } = useTranslation();
  const spriteId = useEditor((s) => s.pixel?.spriteId ?? null);
  const frame = useEditor((s) => s.pixel?.frame ?? 0);
  const selectedBoneId = useEditor((s) => s.pixel?.boneId ?? null);
  const data = useLive(
    (s) => pixelRig(s.doc, spriteId, frame),
    samePixelRig,
  );
  const actions = useEditorActions();
  const editor = useEditorStore();
  const live = useLiveClient().store;
  const apply = useApplyOps();
  const rigQueue = useRef<Promise<unknown>>(Promise.resolve());
  const enqueueRig = useCallback((run: () => Promise<unknown>) => {
    const next = rigQueue.current.then(run, run);
    rigQueue.current = next;
    return next;
  }, []);

  const onSelectBone = useCallback(
    (boneId: string | null) => actions.setPixel({ boneId }),
    [actions],
  );
  const onAddBone = useCallback(
    (parentId: string | null) => {
      void enqueueRig(async () => {
        const sid = editor.state.pixel?.spriteId;
        const added = sid ? addBoneOps(live.state.doc, sid, parentId) : null;
        if (!added) return;
        const ok = await apply(added.ops, t("app.shell.labels.rigAddBone"));
        if (ok) actions.setPixel({ boneId: added.boneId, rig: true });
      });
    },
    [actions, apply, editor, enqueueRig, live, t],
  );
  const onDeleteBone = useCallback(
    (boneId: string) => {
      void enqueueRig(async () => {
        const sid = editor.state.pixel?.spriteId;
        const ops = sid ? deleteBoneOps(live.state.doc, sid, boneId) : null;
        if (ops) await apply(ops, t("app.shell.labels.rigDeleteBone"));
      });
    },
    [apply, editor, enqueueRig, live, t],
  );
  const onUpdateBone = useCallback(
    (boneId: string, patch: PixelRigBonePatch) => {
      void enqueueRig(async () => {
        const sid = editor.state.pixel?.spriteId;
        const ops = sid ? updateBoneOps(live.state.doc, sid, boneId, patch) : null;
        if (ops) await apply(ops, t("app.shell.labels.rigUpdateBone"));
      });
    },
    [apply, editor, enqueueRig, live, t],
  );
  const onPoseBone = useCallback(
    (boneId: string, patch: PixelRigPosePatch | null) => {
      const frameSnap = editor.state.pixel?.frame;
      void enqueueRig(async () => {
        const sid = editor.state.pixel?.spriteId;
        if (!sid || frameSnap === undefined) return;
        const ops = poseBoneOps(live.state.doc, sid, frameSnap, boneId, patch);
        if (ops) await apply(ops, t("app.shell.labels.rigPose"));
      });
    },
    [apply, editor, enqueueRig, live, t],
  );
  const onResetFramePose = useCallback(() => {
    const frameSnap = editor.state.pixel?.frame;
    void enqueueRig(async () => {
      const sid = editor.state.pixel?.spriteId;
      if (!sid || frameSnap === undefined) return;
      const ops = resetFramePoseOps(live.state.doc, sid, frameSnap);
      if (ops) await apply(ops, t("app.shell.labels.rigPose"));
    });
  }, [apply, editor, enqueueRig, live, t]);
  const onBindLayer = useCallback(
    (layerId: string, boneId: string | null) => {
      void enqueueRig(() =>
        apply(bindLayerOps(layerId, boneId), t("app.shell.labels.rigBindLayer")),
      );
    },
    [apply, enqueueRig, t],
  );
  const onBakeFrame = useCallback(() => {
    const frameSnap = editor.state.pixel?.frame;
    void enqueueRig(async () => {
      const sid = editor.state.pixel?.spriteId;
      if (!sid || frameSnap === undefined) return;
      const ops = bakeRigFrameOps(live.state.doc, sid, frameSnap);
      if (ops) await apply(ops, t("app.shell.labels.rigBake"));
    });
  }, [apply, editor, enqueueRig, live, t]);
  const onBakeAll = useCallback(() => {
    void enqueueRig(async () => {
      const sid = editor.state.pixel?.spriteId;
      const ops = sid ? bakeRigAllOps(live.state.doc, sid) : null;
      if (!ops) return;
      const ok = await apply(ops, t("app.shell.labels.rigBake"));
      if (ok) actions.setPixel({ boneId: null });
    });
  }, [actions, apply, editor, enqueueRig, live, t]);

  if (!data) return null;
  return (
    <div className="h-full min-h-0 overflow-y-auto bg-panel">
      <PixelRig
        bones={data.bones}
        layers={data.layers}
        selectedBoneId={selectedBoneId}
        frame={frame}
        hasFramePose={data.hasFramePose}
        canAddBone={data.canAddBone}
        onSelectBone={onSelectBone}
        onAddBone={onAddBone}
        onDeleteBone={onDeleteBone}
        onUpdateBone={onUpdateBone}
        onPoseBone={onPoseBone}
        onResetFramePose={onResetFramePose}
        onBindLayer={onBindLayer}
        onBakeFrame={onBakeFrame}
        onBakeAll={onBakeAll}
      />
    </div>
  );
});

function usePixelPlayback() {
  const live = useLiveClient().store;
  const editor = useEditorStore();
  const playing = useEditor((s) => s.pixelPlaying);
  const activeTag = useEditor((s) => s.pixelTag);
  const index = useRef(0);
  useEffect(() => {
    if (!playing) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const data = () =>
      pixelTimeline(live.state.doc, editor.state.pixel?.spriteId ?? null);
    const first = data();
    const start = editor.state.pixel;
    if (!first || !start) return;
    const chosenTag =
      activeTag !== null
        ? (first.tags.find((tg) => tg.name === activeTag) ?? null)
        : playbackTag(first.tags, start.frame);
    const sequence = playbackSequence(first.durations.length, chosenTag);
    const maxRepeats = chosenTag?.repeat ?? 0;
    let cycles = 0;
    const initialIdx = sequence.indexOf(start.frame);
    if (initialIdx >= 0) {
      index.current = initialIdx;
    } else if (sequence.length > 0) {
      index.current = 0;
      editor.actions.setPixel({ frame: sequence[0]! });
    } else {
      index.current = 0;
    }
    const tick = () => {
      const pixel = editor.state.pixel;
      const now = data();
      if (!pixel || !now) return;
      const validSeq = sequence.filter((f) => f < now.durations.length);
      const willWrap =
        validSeq.length > 0 &&
        (validSeq[index.current] === pixel.frame
          ? index.current
          : validSeq.indexOf(pixel.frame)) +
          1 >=
          validSeq.length;
      if (willWrap && maxRepeats > 0) {
        cycles += 1;
        if (cycles >= maxRepeats) {
          editor.actions.setPixelPlaying(false);
          return;
        }
      }
      const allowLoop = maxRepeats > 0 ? cycles < maxRepeats : editor.state.pixelLoop;
      const step = nextPlaybackStep(
        validSeq,
        index.current,
        pixel.frame,
        allowLoop,
      );
      if (!step) {
        editor.actions.setPixelPlaying(false);
        return;
      }
      index.current = step.index;
      editor.actions.setPixel({ frame: step.frame });
      const delay = Math.max(
        10,
        Math.round((now.durations[step.frame] ?? 100) / Math.max(0.1, editor.state.pixelSpeed)),
      );
      timer = setTimeout(tick, delay);
    };
    const startFrame = sequence[index.current] ?? start.frame;
    const firstDelay = Math.max(
      10,
      Math.round((first.durations[startFrame] ?? 100) / Math.max(0.1, editor.state.pixelSpeed)),
    );
    timer = setTimeout(tick, firstDelay);
    return () => clearTimeout(timer);
  }, [playing, activeTag, live, editor]);
}

export const PixelTimelineRegion = memo(function PixelTimelineRegion() {
  const { t } = useTranslation();
  const pixel = useEditor((s) => s.pixel);
  const playing = useEditor((s) => s.pixelPlaying);
  const loop = useEditor((s) => s.pixelLoop);
  const onionSettings = useEditor((s) => s.pixelOnion);
  const speed = useEditor((s) => s.pixelSpeed);
  const activeTag = useEditor((s) => s.pixelTag);
  const previewOpen = useEditor((s) => s.pixelPreviewOpen);
  const [keys] = useSingleKeyShortcuts();
  const data = useLive(
    (s) => pixelTimeline(s.doc, pixel?.spriteId ?? null),
    samePixelTimeline,
  );
  const editor = useEditorStore();
  const live = useLiveClient().store;
  const apply = useApplyOps();
  usePixelPlayback();
  const onTagsChange = useCallback(
    (tags: readonly PixelTimelineTag[]) => {
      const spriteId = editor.state.pixel?.spriteId;
      const sprite = spriteId ? live.state.doc?.nodes[spriteId] : undefined;
      if (sprite?.type !== "sprite") return;
      const next = tags.map((tag) => ({
        name: tag.name,
        from: tag.from,
        to: tag.to,
        direction: tag.direction,
        ...(tag.repeat !== undefined && tag.repeat > 0
          ? { repeat: tag.repeat }
          : {}),
      }));
      void apply(
        [{ op: "update", id: sprite.id, props: { tags: next } }],
        t("app.shell.labels.spriteTags"),
      );
      const currentTag = editor.state.pixelTag;
      if (currentTag && !next.some((tg) => tg.name === currentTag)) {
        editor.actions.setPixelTag(null);
      }
    },
    [apply, editor, live, t],
  );
  const onActiveTagChange = useCallback(
    (tag: string | null) => {
      editor.actions.setPixelTag(tag);
      if (tag !== null) {
        const current = data?.tags.find((tg) => tg.name === tag);
        if (current) {
          editor.actions.setPixel({ frame: Math.min(current.from, current.to) });
        }
      }
    },
    [data, editor],
  );
  const onAddFrame = useCallback(() => {
    const p = editor.state.pixel;
    if (!p) return;
    const at = p.frame + 1;
    void apply(
      [{ op: "sprite_frames", id: p.spriteId, action: "insert", at, count: 1 }],
      t("app.shell.labels.addFrame"),
    ).then((ok) => {
      if (ok) editor.actions.setPixel({ frame: at });
    });
  }, [apply, editor, t]);
  const onDuplicateFrame = useCallback(() => {
    const p = editor.state.pixel;
    if (!p) return;
    const at = p.frame;
    void apply(
      [{ op: "sprite_frames", id: p.spriteId, action: "duplicate", at, count: 1 }],
      t("app.shell.labels.duplicateFrame"),
    ).then((ok) => {
      if (ok) editor.actions.setPixel({ frame: at + 1 });
    });
  }, [apply, editor, t]);
  const onDeleteFrame = useCallback(() => {
    const p = editor.state.pixel;
    const sprite = p ? live.state.doc?.nodes[p.spriteId] : undefined;
    if (!p || sprite?.type !== "sprite" || sprite.frames.length <= 1) return;
    const at = p.frame;
    const next = Math.min(at, sprite.frames.length - 2);
    void apply(
      [{ op: "sprite_frames", id: p.spriteId, action: "delete", at, count: 1 }],
      t("app.shell.labels.deleteFrame"),
    ).then((ok) => {
      if (ok) editor.actions.setPixel({ frame: next });
    });
  }, [apply, editor, live, t]);
  const onDurationCommit = useCallback(
    (frame: number, duration: number) => {
      const spriteId = editor.state.pixel?.spriteId;
      const sprite = spriteId ? live.state.doc?.nodes[spriteId] : undefined;
      if (sprite?.type !== "sprite" || !sprite.frames[frame]) return;
      const frames = sprite.frames.map((f, i) =>
        i === frame ? { ...f, duration } : f,
      );
      void apply(
        [{ op: "update", id: sprite.id, props: { frames } }],
        t("app.shell.labels.frameDuration"),
      );
    },
    [apply, editor, live, t],
  );
  const onVisibleChange = useCallback(
    (id: string, visible: boolean) =>
      void apply(
        [{ op: "update", id, props: { visible } }],
        t(visible ? "app.shell.labels.show" : "app.shell.labels.hide"),
      ),
    [apply, t],
  );
  const onLockedChange = useCallback(
    (id: string, locked: boolean) =>
      void apply(
        [{ op: "update", id, props: { locked } }],
        t(locked ? "app.shell.labels.lock" : "app.shell.labels.unlock"),
      ),
    [apply, t],
  );
  const onBlendModeChange = useCallback(
    (id: string, blendMode: BlendMode) =>
      void apply(
        [{ op: "update", id, props: { blendMode } }],
        t("app.shell.labels.layerBlendMode"),
      ),
    [apply, t],
  );
  const onAddGroup = useCallback(() => {
    const p = editor.state.pixel;
    const sprite = p ? live.state.doc?.nodes[p.spriteId] : undefined;
    if (!p || sprite?.type !== "sprite") return;
    const existing = sprite.layerGroups ?? [];
    const idx = existing.length + 1;
    let gid = `grp_${idx}`;
    const used = new Set(existing.map((g) => g.id));
    for (let n = idx; used.has(gid); n++) gid = `grp_${n + 1}`;
    const nextGroups = [
      ...existing,
      { id: gid, name: `Group ${idx}`, parentId: null, visible: true },
    ];
    void apply(
      [
        {
          op: "update",
          id: sprite.id,
          props: { layerGroups: nextGroups },
        } as Op,
        { op: "update", id: p.layerId, props: { groupId: gid } } as Op,
      ],
      t("app.shell.labels.layerGroup"),
    );
  }, [apply, editor, live, t]);
  const onGroupVisibleChange = useCallback(
    (groupId: string, visible: boolean) => {
      const p = editor.state.pixel;
      const sprite = p ? live.state.doc?.nodes[p.spriteId] : undefined;
      if (!p || sprite?.type !== "sprite" || !sprite.layerGroups) return;
      const nextGroups = sprite.layerGroups.map((g) =>
        g.id === groupId ? { ...g, visible } : g,
      );
      void apply(
        [
          {
            op: "update",
            id: sprite.id,
            props: { layerGroups: nextGroups },
          } as Op,
        ],
        t("app.shell.labels.layerGroup"),
      );
    },
    [apply, editor, live, t],
  );
  const onLayerGroupChange = useCallback(
    (id: string, groupId: string | null) =>
      void apply(
        [{ op: "update", id, props: { groupId: groupId ?? undefined } } as Op],
        t("app.shell.labels.layerGroup"),
      ),
    [apply, t],
  );
  if (!pixel || !data || data.durations.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-16 z-10 flex max-h-[40%] justify-center">
      <PixelTimeline
        className="pointer-events-auto max-w-full"
        frameShortcuts={keys}
        layers={data.layers}
        durations={data.durations}
        tags={data.tags}
        posedFrames={data.posedFrames}
        frame={pixel.frame}
        layerId={pixel.layerId}
        playing={playing}
        loop={loop}
        onion={pixel.onion}
        onionSettings={onionSettings}
        speed={speed}
        activeTag={activeTag}
        previewOpen={previewOpen}
        onSelect={(layerId, frame) =>
          editor.actions.setPixel({ layerId, frame })
        }
        onFrameChange={(frame) => editor.actions.setPixel({ frame })}
        onPlayingChange={editor.actions.setPixelPlaying}
        onLoopChange={editor.actions.setPixelLoop}
        onOnionChange={(onion) => editor.actions.setPixel({ onion })}
        onOnionSettingsChange={editor.actions.setPixelOnion}
        onSpeedChange={editor.actions.setPixelSpeed}
        onActiveTagChange={onActiveTagChange}
        onTagsChange={onTagsChange}
        onPreviewOpenChange={editor.actions.setPixelPreviewOpen}
        onAddFrame={onAddFrame}
        onDuplicateFrame={onDuplicateFrame}
        onDeleteFrame={onDeleteFrame}
        onDurationCommit={onDurationCommit}
        onVisibleChange={onVisibleChange}
        onLockedChange={onLockedChange}
        onBlendModeChange={onBlendModeChange}
        groups={data.groups}
        onAddGroup={onAddGroup}
        onGroupVisibleChange={onGroupVisibleChange}
        onLayerGroupChange={onLayerGroupChange}
      />
    </div>
  );
});

export const PixelMetaRegion = memo(function PixelMetaRegion() {
  const { t } = useTranslation();
  const spriteId = useEditor((s) => s.pixel?.spriteId ?? null);
  const layerId = useEditor((s) => s.pixel?.layerId ?? null);
  const data = useLive(
    (s) => pixelMeta(s.doc, spriteId, layerId),
    samePixelMeta,
  );
  const editor = useEditorStore();
  const live = useLiveClient().store;
  const apply = useApplyOps();

  const onAddSlice = useCallback(
    (kind: SpriteSliceKind) => {
      const p = editor.state.pixel;
      const sprite = p ? live.state.doc?.nodes[p.spriteId] : undefined;
      if (!p || sprite?.type !== "sprite") return;
      const existing = sprite.slices ?? [];
      let n = existing.length + 1;
      const used = new Set(existing.map((s) => s.id));
      while (used.has(`sl_${n}`)) n++;
      const w = Math.max(1, Math.round(sprite.gridWidth / 2));
      const h = Math.max(1, Math.round(sprite.gridHeight / 2));
      const x = Math.max(0, Math.floor((sprite.gridWidth - w) / 2));
      const y = Math.max(0, Math.floor((sprite.gridHeight - h) / 2));
      const next = [
        ...existing,
        {
          id: `sl_${n}`,
          name: `${kind}_${n}`,
          x,
          y,
          w,
          h,
          kind,
          pivot: { x: Math.round(x + w / 2), y: y + h },
        },
      ];
      void apply(
        [{ op: "update", id: sprite.id, props: { slices: next } } as Op],
        t("app.shell.labels.pixelSlice"),
      );
    },
    [apply, editor, live, t],
  );

  const onUpdateSlice = useCallback(
    (id: string, patch: Partial<Omit<PixelSliceItem, "id">>) => {
      const p = editor.state.pixel;
      const sprite = p ? live.state.doc?.nodes[p.spriteId] : undefined;
      if (!p || sprite?.type !== "sprite" || !sprite.slices) return;
      const next = sprite.slices.map((s) =>
        s.id === id ? { ...s, ...patch } : s,
      );
      void apply(
        [{ op: "update", id: sprite.id, props: { slices: next } } as Op],
        t("app.shell.labels.pixelSlice"),
      );
    },
    [apply, editor, live, t],
  );

  const onDeleteSlice = useCallback(
    (id: string) => {
      const p = editor.state.pixel;
      const sprite = p ? live.state.doc?.nodes[p.spriteId] : undefined;
      if (!p || sprite?.type !== "sprite" || !sprite.slices) return;
      const next = sprite.slices.filter((s) => s.id !== id);
      void apply(
        [{ op: "update", id: sprite.id, props: { slices: next } } as Op],
        t("app.shell.labels.pixelSlice"),
      );
    },
    [apply, editor, live, t],
  );

  const onExtractTileset = useCallback(
    (tileWidth: number, tileHeight: number) => {
      const p = editor.state.pixel;
      const doc = live.state.doc;
      if (!p || !doc) return;
      const res = extractTilesetFromLayer(
        doc,
        p.spriteId,
        p.layerId,
        p.frame,
        tileWidth,
        tileHeight,
      );
      void apply(res.ops, t("app.shell.labels.extractTileset"));
    },
    [apply, editor, live, t],
  );

  if (!data) return null;
  return (
    <div className="h-full min-h-0 overflow-y-auto bg-panel">
      <PixelMeta
        gridWidth={data.gridWidth}
        gridHeight={data.gridHeight}
        layerName={data.layerName}
        isTilemapLayer={data.isTilemapLayer}
        slices={data.slices}
        tilesets={data.tilesets}
        onAddSlice={onAddSlice}
        onUpdateSlice={onUpdateSlice}
        onDeleteSlice={onDeleteSlice}
        onExtractTileset={onExtractTileset}
      />
    </div>
  );
});

function PixelPreviewBody({ spriteId }: { spriteId: string }) {
  const doc = useLive((s) => s.doc);
  const tag = useEditor((s) => s.pixelTag);
  const speed = useEditor((s) => s.pixelSpeed);
  const scale = useEditor((s) => s.pixelPreviewScale);
  const actions = useEditorActions();
  if (!doc) return null;
  return (
    <div className="pointer-events-none absolute end-4 top-28 z-10">
      <PixelPreview
        className="pointer-events-auto"
        doc={doc}
        spriteId={spriteId}
        tag={tag}
        speed={speed}
        scale={scale}
        onScaleChange={actions.setPixelPreviewScale}
        onClose={() => actions.setPixelPreviewOpen(false)}
      />
    </div>
  );
}

export const PixelPreviewRegion = memo(function PixelPreviewRegion() {
  const spriteId = useEditor((s) =>
    s.pixel && s.pixelPreviewOpen ? s.pixel.spriteId : null,
  );
  return spriteId ? <PixelPreviewBody spriteId={spriteId} /> : null;
});

export const PixelUnlinkRegion = memo(function PixelUnlinkRegion() {
  const ask = useEditor((s) => s.pixelUnlink);
  const editor = useEditorStore();
  if (!ask) return null;
  const answer = (ok: boolean) => {
    if (editor.state.pixelUnlink !== ask) return;
    editor.actions.closeUnlink();
    ask.answer(ok);
  };
  return (
    <PixelUnlinkDialog
      frame={ask.frame}
      link={ask.link}
      onConfirm={() => answer(true)}
      onCancel={() => answer(false)}
    />
  );
});

export function PixelGuard() {
  const live = useLiveClient().store;
  const editor = useEditorStore();
  useEffect(() => {
    const check = () => {
      const pixel = editor.state.pixel;
      if (!pixel) return;
      const doc = live.state.doc;
      const sprite = doc?.nodes[pixel.spriteId];
      if (!doc || sprite?.type !== "sprite") {
        editor.actions.exitPixels();
        return;
      }
      const layer = doc.nodes[pixel.layerId];
      if (layer?.type !== "sprite_layer" || layer.parentId !== sprite.id) {
        const next = defaultLayer(doc, sprite);
        if (next) editor.actions.setPixel({ layerId: next });
        else editor.actions.exitPixels();
        return;
      }
      if (pixel.frame >= sprite.frames.length)
        editor.actions.setPixel({ frame: sprite.frames.length - 1 });
      const activeTag = editor.state.pixelTag;
      if (activeTag && !sprite.tags.some((tg) => tg.name === activeTag))
        editor.actions.setPixelTag(null);
      const selected = editor.state.selection;
      const picked =
        selected.length === 1 ? doc.nodes[selected[0]!] : undefined;
      if (picked?.type === "sprite_layer" && picked.parentId === sprite.id) {
        if (picked.id !== pixel.layerId)
          editor.actions.setPixel({ layerId: picked.id });
      } else if (selected.some((id) => id !== sprite.id))
        editor.actions.exitPixels();
    };
    check();
    const a = live.subscribe(check);
    const b = editor.subscribe(check);
    return () => {
      a.unsubscribe();
      b.unsubscribe();
    };
  }, [live, editor]);
  return null;
}
