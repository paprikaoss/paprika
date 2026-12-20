import {
  modeOf,
  paletteRGBA,
  SPRITE_MAX_BONES,
  SPRITE_MAX_PALETTE,
  tokenColorGroups,
  type BlendMode,
  type Document,
  type SpriteBone,
} from "@paprika/core";
import type {
  PixelCel,
  PixelRigBone,
  PixelRigLayer,
  PixelSliceItem,
  PixelSwatch,
  PixelTilesetSummary,
  PixelTimelineGroup,
  PixelTimelineLayer,
  PixelTimelineTag,
  PixelTokenRamp,
} from "@/components/frontends/pixel-editor";

export type PixelSprite = {
  name: string;
  width: number;
  height: number;
  mode: "indexed" | "rgba";
  colors: number;
  frames: number;
  full: boolean;
  swatches: readonly PixelSwatch[];
  tokenRamps: readonly PixelTokenRamp[];
};

const css = (c: readonly number[] | null) =>
  c
    ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${Math.round((c[3]! / 255) * 1000) / 1000})`
    : null;

export function pixelSprite(
  doc: Document | null,
  spriteId: string | null,
): PixelSprite | null {
  const sprite = doc && spriteId ? doc.nodes[spriteId] : undefined;
  if (!doc || sprite?.type !== "sprite") return null;
  const rgba = paletteRGBA(doc, sprite);
  const transparent =
    sprite.colorMode === "indexed" ? (sprite.transparentIndex ?? null) : null;
  const swatches: PixelSwatch[] =
    sprite.colorMode === "rgba" ? [{ index: null, color: null }] : [];
  sprite.palette.forEach((entry, index) =>
    swatches.push({
      index,
      color: index === transparent ? null : css(rgba[index] ?? null),
      value: entry.color,
      ...(entry.name ? { name: entry.name } : {}),
    }),
  );
  const tokenRamps: PixelTokenRamp[] = tokenColorGroups(
    doc,
    modeOf(doc, sprite),
  ).map((g) => ({
    prefix: g.prefix,
    count: g.entries.length,
    colors: g.entries.map((e) => e.hex),
  }));
  return {
    name: sprite.name || sprite.id,
    width: sprite.gridWidth,
    height: sprite.gridHeight,
    mode: sprite.colorMode,
    colors: sprite.palette.length,
    frames: sprite.frames.length,
    full: sprite.palette.length >= SPRITE_MAX_PALETTE,
    swatches,
    tokenRamps,
  };
}

export function samePixelSprite(
  a: PixelSprite | null,
  b: PixelSprite | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.name === b.name &&
    a.width === b.width &&
    a.height === b.height &&
    a.mode === b.mode &&
    a.colors === b.colors &&
    a.frames === b.frames &&
    a.full === b.full &&
    a.swatches.length === b.swatches.length &&
    a.swatches.every(
      (s, i) =>
        s.index === b.swatches[i]!.index &&
        s.color === b.swatches[i]!.color &&
        s.value === b.swatches[i]!.value &&
        s.name === b.swatches[i]!.name,
    ) &&
    a.tokenRamps.length === b.tokenRamps.length &&
    a.tokenRamps.every(
      (r, i) =>
        r.prefix === b.tokenRamps[i]!.prefix &&
        r.count === b.tokenRamps[i]!.count &&
        sameList(r.colors, b.tokenRamps[i]!.colors),
    )
  );
}

export type PixelTimelineData = {
  layers: readonly PixelTimelineLayer[];
  groups: readonly PixelTimelineGroup[];
  durations: readonly number[];
  tags: readonly PixelTimelineTag[];
  posedFrames: readonly boolean[];
};

export function pixelTimeline(
  doc: Document | null,
  spriteId: string | null,
): PixelTimelineData | null {
  const sprite = doc && spriteId ? doc.nodes[spriteId] : undefined;
  if (!doc || sprite?.type !== "sprite") return null;
  const count = sprite.frames.length;
  const layers: PixelTimelineLayer[] = [];
  for (let i = sprite.children.length - 1; i >= 0; i--) {
    const layer = doc.nodes[sprite.children[i]!];
    if (layer?.type !== "sprite_layer") continue;
    const cels: PixelCel[] = [];
    const links: (number | null)[] = [];
    for (let f = 0; f < count; f++) {
      const cel = layer.cels[String(f)];
      cels.push(!cel ? null : cel.link !== undefined ? "link" : "cel");
      links.push(cel?.link ?? null);
    }
    layers.push({
      id: layer.id,
      name: layer.name || layer.id,
      visible: layer.visible !== false,
      locked: layer.locked === true,
      blendMode: (layer.blendMode ?? "normal") as BlendMode,
      groupId: layer.groupId ?? null,
      isTilemap: Boolean(layer.tilemap),
      cels,
      links,
    });
  }
  const groups: PixelTimelineGroup[] = (sprite.layerGroups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    parentId: g.parentId ?? null,
    visible: g.visible !== false,
    ...(g.collapsed !== undefined ? { collapsed: g.collapsed } : {}),
  }));
  const poses = sprite.rig?.poses;
  const posedFrames = Array.from({ length: count }, (_, f) => {
    const fp = poses?.[String(f)];
    return fp !== undefined && Object.keys(fp).length > 0;
  });
  return {
    layers,
    groups,
    durations: sprite.frames.map((f) => f.duration ?? 100),
    tags: sprite.tags.map((t) => ({
      name: t.name,
      from: t.from,
      to: t.to,
      direction: t.direction ?? "forward",
      ...(t.repeat !== undefined ? { repeat: t.repeat } : {}),
    })),
    posedFrames,
  };
}

const sameList = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export function samePixelTimeline(
  a: PixelTimelineData | null,
  b: PixelTimelineData | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    sameList(a.durations, b.durations) &&
    sameList(a.posedFrames, b.posedFrames) &&
    a.tags.length === b.tags.length &&
    a.tags.every(
      (t, i) =>
        t.name === b.tags[i]!.name &&
        t.from === b.tags[i]!.from &&
        t.to === b.tags[i]!.to &&
        t.direction === b.tags[i]!.direction &&
        t.repeat === b.tags[i]!.repeat,
    ) &&
    a.groups.length === b.groups.length &&
    a.groups.every((g, i) => {
      const o = b.groups[i]!;
      return (
        g.id === o.id &&
        g.name === o.name &&
        g.parentId === o.parentId &&
        g.visible === o.visible &&
        g.collapsed === o.collapsed
      );
    }) &&
    a.layers.length === b.layers.length &&
    a.layers.every((l, i) => {
      const o = b.layers[i]!;
      return (
        l.id === o.id &&
        l.name === o.name &&
        l.visible === o.visible &&
        l.locked === o.locked &&
        l.blendMode === o.blendMode &&
        l.groupId === o.groupId &&
        l.isTilemap === o.isTilemap &&
        sameList(l.cels, o.cels) &&
        sameList(l.links, o.links)
      );
    })
  );
}

export type PixelRigData = {
  bones: readonly PixelRigBone[];
  layers: readonly PixelRigLayer[];
  hasFramePose: boolean;
  canAddBone: boolean;
};

function orderBones(raw: readonly SpriteBone[]): { bone: SpriteBone; depth: number }[] {
  const idSet: Record<string, true> = {};
  for (const b of raw) idSet[b.id] = true;
  const roots: SpriteBone[] = [];
  const childrenOf: Record<string, SpriteBone[]> = {};
  for (const b of raw) {
    if (b.parentId && idSet[b.parentId]) {
      (childrenOf[b.parentId] ??= []).push(b);
    } else {
      roots.push(b);
    }
  }
  const out: { bone: SpriteBone; depth: number }[] = [];
  const visited: Record<string, true> = {};
  const walk = (list: readonly SpriteBone[], depth: number) => {
    for (const b of list) {
      if (visited[b.id]) continue;
      visited[b.id] = true;
      out.push({ bone: b, depth });
      const kids = childrenOf[b.id];
      if (kids) walk(kids, depth + 1);
    }
  };
  walk(roots, 0);
  for (const b of raw) {
    if (!visited[b.id]) out.push({ bone: b, depth: 0 });
  }
  return out;
}

function descendantsOf(raw: readonly SpriteBone[], id: string): Record<string, true> {
  const kids: Record<string, string[]> = {};
  for (const b of raw) {
    if (b.parentId) (kids[b.parentId] ??= []).push(b.id);
  }
  const desc: Record<string, true> = { [id]: true };
  const queue = [id];
  while (queue.length > 0) {
    const cur = queue.pop()!;
    for (const child of kids[cur] ?? []) {
      if (!desc[child]) {
        desc[child] = true;
        queue.push(child);
      }
    }
  }
  return desc;
}

export function pixelRig(
  doc: Document | null,
  spriteId: string | null,
  frame: number,
): PixelRigData | null {
  const sprite = doc && spriteId ? doc.nodes[spriteId] : undefined;
  if (!doc || sprite?.type !== "sprite") return null;
  const rawBones = sprite.rig?.bones ?? [];
  const framePose = sprite.rig?.poses[String(frame)];
  const layers: PixelRigLayer[] = [];
  const boundCounts: Record<string, number> = {};
  for (let i = sprite.children.length - 1; i >= 0; i--) {
    const layer = doc.nodes[sprite.children[i]!];
    if (layer?.type !== "sprite_layer") continue;
    const boneId = layer.boneId ?? null;
    if (boneId) boundCounts[boneId] = (boundCounts[boneId] ?? 0) + 1;
    layers.push({ id: layer.id, name: layer.name || layer.id, boneId });
  }
  const ordered = orderBones(rawBones);
  const bones: PixelRigBone[] = ordered.map(({ bone, depth }) => {
    const p = framePose?.[bone.id];
    const blocked = descendantsOf(rawBones, bone.id);
    const parentChoices = ordered
      .filter((entry) => !blocked[entry.bone.id])
      .map((entry) => ({ id: entry.bone.id, name: entry.bone.name }));
    return {
      id: bone.id,
      name: bone.name,
      parentId: bone.parentId,
      depth,
      x: bone.x,
      y: bone.y,
      rotation: bone.rotation,
      length: bone.length,
      boundCount: boundCounts[bone.id] ?? 0,
      poseDx: p?.dx ?? 0,
      poseDy: p?.dy ?? 0,
      poseRotation: p?.rotation ?? 0,
      hasPose: p !== undefined && ((p.dx ?? 0) !== 0 || (p.dy ?? 0) !== 0 || (p.rotation ?? 0) !== 0),
      parentChoices,
    };
  });
  return {
    bones,
    layers,
    hasFramePose: framePose !== undefined && Object.keys(framePose).length > 0,
    canAddBone: rawBones.length < SPRITE_MAX_BONES,
  };
}

export function samePixelRig(
  a: PixelRigData | null,
  b: PixelRigData | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.hasFramePose === b.hasFramePose &&
    a.canAddBone === b.canAddBone &&
    a.layers.length === b.layers.length &&
    a.layers.every(
      (l, i) =>
        l.id === b.layers[i]!.id &&
        l.name === b.layers[i]!.name &&
        l.boneId === b.layers[i]!.boneId,
    ) &&
    a.bones.length === b.bones.length &&
    a.bones.every((x, i) => {
      const y = b.bones[i]!;
      return (
        x.id === y.id &&
        x.name === y.name &&
        x.parentId === y.parentId &&
        x.depth === y.depth &&
        x.x === y.x &&
        x.y === y.y &&
        x.rotation === y.rotation &&
        x.length === y.length &&
        x.boundCount === y.boundCount &&
        x.poseDx === y.poseDx &&
        x.poseDy === y.poseDy &&
        x.poseRotation === y.poseRotation &&
        x.hasPose === y.hasPose &&
        x.parentChoices.length === y.parentChoices.length
      );
    })
  );
}

export type PixelMetaData = {
  gridWidth: number;
  gridHeight: number;
  layerName: string;
  isTilemapLayer: boolean;
  slices: readonly PixelSliceItem[];
  tilesets: readonly PixelTilesetSummary[];
};

export function pixelMeta(
  doc: Document | null,
  spriteId: string | null,
  layerId: string | null,
): PixelMetaData | null {
  const sprite = doc && spriteId ? doc.nodes[spriteId] : undefined;
  if (!doc || sprite?.type !== "sprite") return null;
  const layer = layerId ? doc.nodes[layerId] : undefined;
  const activeLayer = layer?.type === "sprite_layer" ? layer : null;
  const slices: PixelSliceItem[] = (sprite.slices ?? []).map((sl) => ({
    id: sl.id,
    name: sl.name,
    x: sl.x,
    y: sl.y,
    w: sl.w,
    h: sl.h,
    kind: sl.kind ?? "slice",
    ...(sl.pivot ? { pivot: { x: sl.pivot.x, y: sl.pivot.y } } : {}),
  }));
  const tilesets: PixelTilesetSummary[] = (sprite.tilesets ?? []).map((ts) => ({
    id: ts.id,
    name: ts.name,
    tileWidth: ts.tileWidth,
    tileHeight: ts.tileHeight,
    tileCount: Math.max(0, ts.tiles.length - 1),
  }));
  return {
    gridWidth: sprite.gridWidth,
    gridHeight: sprite.gridHeight,
    layerName: activeLayer?.name || activeLayer?.id || "",
    isTilemapLayer: Boolean(activeLayer?.tilemap),
    slices,
    tilesets,
  };
}

export function samePixelMeta(
  a: PixelMetaData | null,
  b: PixelMetaData | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.gridWidth === b.gridWidth &&
    a.gridHeight === b.gridHeight &&
    a.layerName === b.layerName &&
    a.isTilemapLayer === b.isTilemapLayer &&
    a.slices.length === b.slices.length &&
    a.slices.every((x, i) => {
      const y = b.slices[i]!;
      return (
        x.id === y.id &&
        x.name === y.name &&
        x.x === y.x &&
        x.y === y.y &&
        x.w === y.w &&
        x.h === y.h &&
        x.kind === y.kind &&
        x.pivot?.x === y.pivot?.x &&
        x.pivot?.y === y.pivot?.y
      );
    }) &&
    a.tilesets.length === b.tilesets.length &&
    a.tilesets.every((x, i) => {
      const y = b.tilesets[i]!;
      return (
        x.id === y.id &&
        x.name === y.name &&
        x.tileWidth === y.tileWidth &&
        x.tileHeight === y.tileHeight &&
        x.tileCount === y.tileCount
      );
    })
  );
}
