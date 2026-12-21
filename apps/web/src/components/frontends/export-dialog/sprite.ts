export const spriteFormats = ["sheet", "ase", "gif", "webp", "frames", "filmstrip"] as const;
export type SpriteFormat = (typeof spriteFormats)[number];
export const spriteScales: readonly number[] = [1, 2, 4, 8];
export const spriteLayouts = ["rows", "columns", "packed"] as const;
export const spriteJsonFormats = ["paprika", "aseprite", "godot"] as const;
export const spriteMaxPadding = 64;

const filmstripHeaderH = 18;
const filmstripMargin = 8;
const filmstripMinW = 76;
const filmstripMaxCols = 8;

export type ExportSpriteTag = {
  name: string;
  from: number;
  to: number;
  direction: string;
};

export type ExportSprite = {
  gridWidth: number;
  gridHeight: number;
  durations: readonly number[];
  tags: readonly ExportSpriteTag[];
  hasRig?: boolean;
};

export type SpriteState = {
  tag: string | null;
  layout: string;
  padding: number;
  scale: number;
  json: string;
  loop: boolean;
  playOrder: boolean;
  onion: boolean;
  showRig: boolean;
};

export const initialSpriteState: SpriteState = {
  tag: null,
  layout: "rows",
  padding: 1,
  scale: 1,
  json: "paprika",
  loop: true,
  playOrder: true,
  onion: false,
  showRig: false,
};

export const spriteFormatValue = (format: SpriteFormat) => `sprite:${format}`;

export function spriteFormatOf(value: string): SpriteFormat | null {
  const format = value.startsWith("sprite:") ? value.slice(7) : "";
  return (spriteFormats as readonly string[]).includes(format)
    ? (format as SpriteFormat)
    : null;
}

export function spriteRun(
  sprite: ExportSprite,
  tag: string | null,
): { frames: number[]; direction: string } {
  const found =
    tag === null ? undefined : sprite.tags.find((t) => t.name === tag);
  if (!found)
    return { frames: sprite.durations.map((_, i) => i), direction: "forward" };
  const frames: number[] = [];
  for (let i = found.from; i <= found.to && i < sprite.durations.length; i += 1)
    frames.push(i);
  return { frames, direction: found.direction };
}

export function playOrder(
  frames: readonly number[],
  direction: string,
): number[] {
  const rev = [...frames].reverse();
  if (direction === "reverse") return rev;
  if (direction === "pingpong")
    return frames.length < 3 ? [...frames] : [...frames, ...rev.slice(1, -1)];
  if (direction === "pingpong_reverse")
    return frames.length < 3 ? rev : [...rev, ...frames.slice(1, -1)];
  return [...frames];
}

export function sheetGrid(
  n: number,
  layout: string,
): { cols: number; rows: number } {
  if (layout === "columns") return { cols: 1, rows: n };
  if (layout === "packed") {
    const cols = Math.ceil(Math.sqrt(n));
    return { cols, rows: Math.ceil(n / cols) };
  }
  return { cols: n, rows: 1 };
}

export function sheetSize(
  frameWidth: number,
  frameHeight: number,
  n: number,
  padding: number,
  layout: string,
) {
  const { cols, rows } = sheetGrid(n, layout);
  return {
    width: cols * frameWidth + (cols - 1) * padding,
    height: rows * frameHeight + (rows - 1) * padding,
  };
}

export function filmstripSize(
  frameWidth: number,
  frameHeight: number,
  n: number,
  padding: number,
  layout: string,
) {
  let cols: number;
  let rows: number;
  if (layout === "columns") {
    cols = 1;
    rows = n;
  } else if (layout === "packed") {
    cols = Math.ceil(Math.sqrt(n));
    rows = Math.ceil(n / cols);
  } else {
    cols = Math.min(n, filmstripMaxCols);
    rows = Math.ceil(n / cols);
  }
  const gap = Math.max(8, padding);
  const cellW = Math.max(frameWidth, filmstripMinW);
  const cellH = frameHeight + filmstripHeaderH;
  return {
    width: filmstripMargin * 2 + cols * cellW + (cols - 1) * gap,
    height: filmstripMargin * 2 + rows * cellH + (rows - 1) * gap,
  };
}

export function spriteFileNames(
  base: string,
  format: SpriteFormat,
  json = "paprika",
): string[] {
  if (format === "sheet")
    return [
      `${base}-sheet.png`,
      json === "godot" ? `${base}.tres` : `${base}-sheet.json`,
    ];
  if (format === "frames") return [`${base}-frames.zip`];
  if (format === "filmstrip") return [`${base}-filmstrip.png`];
  if (format === "ase") return [`${base}.aseprite`];
  return [`${base}.${format}`];
}

export type SpriteSummary =
  | { kind: "sheet"; count: number; width: number; height: number }
  | { kind: "ase"; count: number; width: number; height: number }
  | { kind: "filmstrip"; count: number; width: number; height: number }
  | {
      kind: "animation";
      count: number;
      width: number;
      height: number;
      ms: number;
    }
  | {
      kind: "frames";
      first: string;
      last: string;
      width: number;
      height: number;
    };

export function spriteSummary(
  sprite: ExportSprite,
  format: SpriteFormat,
  state: SpriteState,
  base: string,
): SpriteSummary {
  const run = spriteRun(sprite, state.tag);
  const width = sprite.gridWidth * state.scale;
  const height = sprite.gridHeight * state.scale;
  if (format === "sheet")
    return {
      kind: "sheet",
      count: run.frames.length,
      ...sheetSize(
        width,
        height,
        run.frames.length,
        state.padding,
        state.layout,
      ),
    };
  if (format === "filmstrip") {
    const seq = state.playOrder
      ? playOrder(run.frames, state.tag === null ? "forward" : run.direction)
      : run.frames;
    return {
      kind: "filmstrip",
      count: seq.length,
      ...filmstripSize(width, height, seq.length, state.padding, state.layout),
    };
  }
  if (format === "ase")
    return {
      kind: "ase",
      count: run.frames.length,
      width: sprite.gridWidth,
      height: sprite.gridHeight,
    };
  if (format === "frames")
    return {
      kind: "frames",
      first: `${base}-1.png`,
      last: `${base}-${run.frames.length}.png`,
      width,
      height,
    };
  const order = playOrder(
    run.frames,
    state.tag === null ? "forward" : run.direction,
  );
  return {
    kind: "animation",
    count: order.length,
    width,
    height,
    ms: order.reduce((sum, f) => sum + (sprite.durations[f] ?? 100), 0),
  };
}
