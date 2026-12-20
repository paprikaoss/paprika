export const rrect = (x, y, w, h, r) =>
  `M${x + r} ${y} H${x + w - r} Q${x + w} ${y} ${x + w} ${y + r} V${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} H${x + r} Q${x} ${y + h} ${x} ${y + h - r} V${y + r} Q${x} ${y} ${x + r} ${y} Z`;
export const circle = (cx, cy, r) =>
  `M${cx - r} ${cy} A${r} ${r} 0 1 0 ${cx + r} ${cy} A${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;

export const THEMES = {
  light: {
    bg: "#FBF4E6", tile: "#FFFFFF", tileStroke: "#EADFC9", ink: "#2A1A14", muted: "#7A5F52",
    vermelho: "#E23B2E", amarelo: "#F4B41A", verde: "#2E8B4A", verdeEscuro: "#1F5E33", brilho: "#FF9A7C",
    selecao: "#1FA3B5", alca: "#FFFFFF",
  },
  dark: {
    bg: "#141827", tile: "#1E2336", tileStroke: "#2C3350", ink: "#EEF0F7", muted: "#9AA3BF",
    vermelho: "#EE4A35", amarelo: "#FFC233", verde: "#3FA75B", verdeEscuro: "#4F9A5A", brilho: "#FF9A7C",
    selecao: "#4CC7D8", alca: "#1E2336",
  },
};

export const LOCKUP_GAP = 13;

const GRID = { cell: 13, gap: 2.5, ox: (100 - (5 * 13 + 4 * 2.5)) / 2, oy: 9 };

export function gridSymbol({ map, fills, radius, selection, selectionColor, handleFill = "#FFFFFF", oy = GRID.oy }) {
  const { cell, gap, ox } = GRID;
  const byFill = new Map();
  map.forEach((row, ry) =>
    [...row].forEach((ch, rx) => {
      if (ch === ".") return;
      const x = ox + rx * (cell + gap), y = oy + ry * (cell + gap);
      const d = rrect(x, y, cell, cell, radius(rx, ry));
      byFill.set(fills[ch], [...(byFill.get(fills[ch]) ?? []), d]);
    }),
  );
  const out = [...byFill].map(([fill, ds]) => ({ d: ds.join(" "), fill }));
  if (!selection) return out;
  const fx = ox - 4, fy = oy + cell + gap - 4, fw = 5 * cell + 4 * gap + 8, fh = 5 * cell + 4 * gap + 8;
  out.push({ d: rrect(fx, fy, fw, fh, 0), stroke: selectionColor, sw: 1.6 });
  const handles = [[fx, fy], [fx + fw, fy], [fx, fy + fh], [fx + fw, fy + fh]].map(([hx, hy]) => rrect(hx - 3, hy - 3, 6, 6, 1));
  out.push({ d: handles.join(" "), fill: handleFill, stroke: selectionColor, sw: 1.4 });
  return out;
}

export function symbolOffsetY(rows, { selection = true } = {}) {
  const { cell, gap } = GRID;
  const bottom = selection ? cell + gap - 4 + 5 * cell + 4 * gap + 8 + 3 + 0.7 : rows * cell + (rows - 1) * gap;
  return (100 - bottom) / 2;
}

export function symbolLayers(c, { selection = true } = {}) {
  const map = ["..g..", "yrrrv", "yhrrv", "yrrrv", "yrrrv", "y.r.v"];
  return gridSymbol({
    oy: symbolOffsetY(map.length, { selection }),
    map,
    fills: { g: c.verdeEscuro, y: c.amarelo, r: c.vermelho, h: c.brilho, v: c.verde },
    radius: (rx, ry) => ((ry === 1 && (rx === 0 || rx === 4)) || ry === 5 ? 6.5 : 3.5),
    selection,
    selectionColor: c.selecao,
    handleFill: c.alca ?? "#FFFFFF",
  });
}

export function wordmarkPath({ sw = 28, tracking = 26 } = {}) {
  const r = 50, gap = tracking + sw;
  let x = 0;
  const p = [];
  p.push(`M${x} 0 L${x} 150`, circle(x + r, r, r)); x += 2 * r + gap;
  p.push(circle(x + r, r, r), `M${x + 2 * r} 0 L${x + 2 * r} 100`); x += 2 * r + gap;
  p.push(`M${x} 0 L${x} 150`, circle(x + r, r, r)); x += 2 * r + gap;
  p.push(`M${x} 100 L${x} 0 M${x} 55 Q${x} 0 ${x + 55} 0`); x += 55 + gap * 0.8;
  p.push(`M${x} 0 L${x} 100`); const dot = [x, -38]; x += gap;
  p.push(`M${x} -50 L${x} 100 M${x + 70} 0 L${x} 62 M${x + 22} 42 L${x + 72} 100`); x += 72 + gap;
  p.push(circle(x + r, r, r), `M${x + 2 * r} 0 L${x + 2 * r} 100`); x += 2 * r;
  return { d: p.join(" "), dot, w: x };
}

export function wordmark({ sw = 24, tracking = 30, dotLift = 8 } = {}) {
  const { d, dot: [dx, dy0], w } = wordmarkPath({ sw, tracking });
  const dy = dy0 - dotLift;
  const ds = sw * 1.25 * 1.2;
  const dot = rrect(dx - ds / 2, dy - ds / 2, ds, ds, ds / 3);
  const pad = sw / 2 + 4;
  return { stroke: d, dot, viewBox: [-pad, -50 - pad, w + 2 * pad, 200 + 2 * pad], sw };
}

export const WORDMARK_COMPONENT_IDS = {
  dark: "brand-wordmark-dark",
  light: "brand-wordmark-light",
};

/** Canonical dimensions and path geometry derived solely from `wordmark()`. */
export function wordmarkMetrics(height = 96, opts = {}) {
  const wm = wordmark(opts);
  const width = Math.round(((wm.viewBox[2] / wm.viewBox[3]) * height) * 100) / 100;
  return { ...wm, width, height };
}

/** Master frame specification for the Paprika wordmark component (PAP-A-038). */
export function wordmarkComponentSpec({
  id,
  name,
  theme = "dark",
  height = 96,
  x = 0,
  y = 0,
  visible = true,
  strokeColor,
  dotColor,
  opts = {},
} = {}) {
  const palette = THEMES[theme] ?? THEMES.dark;
  const wm = wordmarkMetrics(height, opts);
  const compId = id ?? WORDMARK_COMPONENT_IDS[theme] ?? WORDMARK_COMPONENT_IDS.dark;
  const label = name ?? `Marca · letreiro (${theme === "light" ? "claro" : "escuro"})`;
  const constraints = { horizontal: "scale", vertical: "scale" };
  return {
    type: "frame",
    id: compId,
    name: label,
    x,
    y,
    width: wm.width,
    height: wm.height,
    fill: "transparent",
    clip: false,
    visible,
    children: [
      {
        type: "path",
        id: `${compId}-stroke`,
        name: "Letreiro · traço",
        x: 0,
        y: 0,
        width: wm.width,
        height: wm.height,
        viewBox: wm.viewBox,
        d: wm.stroke,
        stroke: { color: strokeColor ?? palette.ink, width: wm.sw },
        strokeCap: "round",
        strokeJoin: "round",
        constraints,
      },
      {
        type: "path",
        id: `${compId}-dot`,
        name: "Letreiro · pingo",
        x: 0,
        y: 0,
        width: wm.width,
        height: wm.height,
        viewBox: wm.viewBox,
        d: wm.dot,
        fill: dotColor ?? palette.amarelo,
        constraints,
      },
    ],
  };
}

/** Ensures the canonical wordmark master component exists in the target workspace/page via MCP. */
export async function ensureWordmarkComponent(
  call,
  { id, name, theme = "dark", workspaceId, pageId, height = 96, x = 0, y = 0, visible = false, strokeColor, dotColor, opts = {}, batch } = {},
) {
  const spec = wordmarkComponentSpec({ id, name, theme, height, x, y, visible, strokeColor, dotColor, opts });
  const wsArg = workspaceId ? { workspaceId } : {};
  let cur = null;
  try {
    const existing = await call("get_nodes", { ...wsArg, ids: [spec.id] });
    cur = existing?.nodes?.[0] ?? null;
  } catch {
    cur = null;
  }
  await call("create_nodes", {
    ...wsArg,
    ...(pageId ? { parentId: pageId } : {}),
    nodes: [spec],
    upsert: true,
    place: "none",
    historyLabel: `componente ${spec.name}`,
    ...(batch ? { batch } : {}),
  });
  if (!cur?.component) {
    await call("create_component", {
      ...wsArg,
      id: spec.id,
      ...(batch ? { batch } : {}),
    });
  }
  return { id: spec.id, width: spec.width, height: spec.height, viewBox: wordmark(opts).viewBox };
}

/** Instance node referencing a canonical wordmark component created by `ensureWordmarkComponent`. */
export function wordmarkInstance(componentId, { name = "Paprika · letreiro", x = 0, y = 0, height = 96, masterHeight = 96, scale, ...extra } = {}) {
  const s = scale ?? (height !== masterHeight ? Math.round((height / masterHeight) * 10000) / 10000 : undefined);
  return {
    type: "frame",
    name,
    instanceOf: componentId,
    x,
    y,
    ...(s != null && s !== 1 ? { scale: s } : {}),
    ...extra,
  };
}
