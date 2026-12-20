import {
  hexColor,
  modeOf,
  paletteRampFromTokens,
  parseColor,
  SPRITE_MAX_PALETTE,
  type Document,
  type Op,
} from "@paprika/core";

export function paletteHex(input: string): string | null {
  const c = parseColor(input);
  if (!c) return null;
  const a = Math.round(Math.max(0, Math.min(1, c.a)) * 255);
  return a === 255
    ? hexColor(c)
    : `${hexColor(c)}${a.toString(16).padStart(2, "0")}`;
}

export function paletteColorOps(
  doc: Document | null,
  spriteId: string,
  index: number,
  color: string,
): Op[] | null {
  const sprite = doc?.nodes[spriteId];
  const hex = paletteHex(color);
  if (sprite?.type !== "sprite" || !hex) return null;
  const entry = sprite.palette[index];
  if (!entry || entry.color.toLowerCase() === hex) return null;
  const palette = sprite.palette.map((e, i) =>
    i === index ? { ...e, color: hex } : e,
  );
  return [{ op: "update", id: spriteId, props: { palette } } as Op];
}

export function paletteAddOps(
  doc: Document | null,
  spriteId: string,
  from: number | null,
): { ops: Op[]; index: number } | null {
  const sprite = doc?.nodes[spriteId];
  if (sprite?.type !== "sprite" || sprite.palette.length >= SPRITE_MAX_PALETTE)
    return null;
  const source = from === null ? undefined : sprite.palette[from]?.color;
  const color = source?.startsWith("#") ? source : "#000000";
  const palette = [...sprite.palette, { color }];
  return {
    ops: [{ op: "update", id: spriteId, props: { palette } } as Op],
    index: palette.length - 1,
  };
}

export function paletteTokenRampOps(
  doc: Document | null,
  spriteId: string,
  prefix: string,
  replace: boolean,
): { ops: Op[]; firstIndex: number } | null {
  const sprite = doc?.nodes[spriteId];
  if (!doc || sprite?.type !== "sprite") return null;
  const ramp = paletteRampFromTokens(doc, {
    prefix,
    mode: modeOf(doc, sprite),
    sortByLuminance: true,
  });
  if (ramp.length === 0) return null;
  const entries = ramp.map((e) => ({ color: e.color, name: e.name }));
  let palette: { color: string; name?: string }[];
  let firstIndex: number;
  if (replace) {
    palette =
      sprite.colorMode === "indexed"
        ? [{ color: "#00000000", name: "transparent" }, ...entries]
        : [...entries];
    firstIndex = sprite.colorMode === "indexed" ? 1 : 0;
  } else {
    firstIndex = sprite.palette.length;
    palette = [...sprite.palette, ...entries];
  }
  if (palette.length > SPRITE_MAX_PALETTE) {
    palette = palette.slice(0, SPRITE_MAX_PALETTE);
  }
  if (firstIndex >= palette.length) return null;
  return {
    ops: [{ op: "update", id: spriteId, props: { palette } } as Op],
    firstIndex,
  };
}
