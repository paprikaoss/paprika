🇺🇸 English | [🇧🇷 Português](../../pt-BR/adr/0029-transformacoes-3d-perspectiva.md)

# ADR 0029: 3D transforms and perspective for spatial UI (`PAP-A-104`)

- Status: Accepted (2026-12-20)
- Date: 2026-12-20
- Builds on: [ADR 0001](0001-go-server-sqlite.md), [ADR 0002](0002-canvas-renderer-rust-wasm.md), [ADR 0012](0012-screenshot-renderer-rust.md)
- Design boards: `docs/en-US/assets/boards/pap-a-104/` (`docs/en-US/design/draw-3d-transforms.mjs`)

## Context

Paprika nodes previously supported only 2D rotation around the Z axis (`rotation`). Designing spatial UI mockups, tilted product cards, floating glass panels, isometric layers, and flip cards requires:

- Out-of-plane rotation (`rotateX`, `rotateY`) and Z-axis depth offset (`translateZ`) per node.
- Shared vanishing-point perspective (`perspective`) and 3D depth-preserving containers (`transformStyle: "preserve-3d"`) on frames.
- Backface visibility control (`backfaceVisible: false`) for double-sided cards and angled planes.
- Accurate projected bounding boxes for `get_bounds`, canvas selection outlines, resize handles, and pointer hit testing.
- Consistent behavior across both cores (`packages/core` and `server/internal/core`), code exports (HTML, React, Tailwind, SVG), WASM rendering, MCP schemas, and the Inspector UI.

## Decision

### 1. Document schema (`paprika/1`, backward-compatible)

Add optional fields without bumping the document format version:

- **Visual nodes with `rotation`** (`frame`, `rect`, `ellipse`, `text`, `image`, `path`, `shape`, `sprite`):
  - `rotateX?: number` (`-3600..3600` degrees; omitted or `0` = flat).
  - `rotateY?: number` (`-3600..3600` degrees; omitted or `0` = flat).
  - `translateZ?: number` (`-10000..10000` px; omitted or `0` = `0`).
  - `backfaceVisible?: boolean` (omitted or `true` = visible; `false` emits `backface-visibility: hidden`).
- **`frame` nodes:**
  - `perspective?: number` (`1..100000` px; omitted = none; emits CSS `perspective: <n>px` for children).
  - `transformStyle?: "flat" | "preserve-3d"` (omitted or `"flat"` = flattened; `"preserve-3d"` emits `transform-style: preserve-3d` so nested children share 3D depth order).
    - Note: per the CSS Transforms Level 2 specification, `overflow: hidden` (`clip: true`) flattens `preserve-3d`. Spatial 3D stage frames that need depth-sorted children should set `clip: false`.

All fields accept `null` on `update` to clear back to their omitted default.

### 2. CSS rendering (`nodeStyle`)

`nodeStyle` remains the single rendering source for canvas, HTML, React, and Tailwind exports:

- `transform` composes non-zero components in canonical order: `translateZ(<z>px) rotateX(<rx>deg) rotateY(<ry>deg) rotate(<rz>deg)`. When only `rotation` is non-zero, the output is byte-identical to `rotate(<rz>deg)`.
- `perspective` on a frame emits `perspective: <n>px`.
- `transformStyle: "preserve-3d"` on a frame emits `transformStyle: "preserve-3d"`.
- `backfaceVisible: false` emits `backfaceVisibility: "hidden"`.

### 3. Projected bounds and depth math (`layout` / `get_bounds`)

- When `rotateX`, `rotateY`, and `translateZ` are all `0`/omitted, `cornersOf` runs the existing 2D rotation fast path with zero extra allocations or math.
- When any 3D component is active, `cornersOf3D` transforms the four local corners around the node center by `rotateZ → rotateY → rotateX → translateZ` (matching right-to-left CSS transform application) and projects through the nearest ancestor frame with `perspective: d` using `s = d / max(1e-3, d - z)` around that frame's center `(pcx, pcy)`.
- `LayoutBox.corners` carries the four projected 2D corners, keeping `get_bounds` consistent in both TypeScript and Go cores (verified by golden fixtures).

### 4. Canvas hit testing, outlines, and handles (`apps/web`)

- Nodes with CSS 3D transforms are hit-tested natively by the browser against their projected 3D quad (`nodeAt(event.target)`).
- In `CanvasRuntime.measure(id)`, whenever a node or any of its ancestors has a 3D transform (`rotateX`, `rotateY`, `translateZ`, or `perspective`), `measureElement` uses the browser-projected `getBoundingClientRect()` directly (`rotation = 0` on the overlay box) instead of un-rotating via `offsetWidth`/`offsetHeight`.
- Consequently, `SelectionOutline`, `HoverOutline`, `SelectionHandlesOverlay`, marquee intersection, and smart guides automatically track the projected bounding box.
- Preview patches during drag/rotate preserve existing `rotateX`/`rotateY`/`translateZ` transforms.

### 5. WASM renderer and exports

- **WASM canvas (`wasmPaintable`):** add the `transform-3d` fallback rule in both TS (`displayList.ts`) and Go (`displaylist.go`). Any node with non-zero `rotateX`/`rotateY`/`translateZ`, `perspective`, `transformStyle: "preserve-3d"`, `backfaceVisible === false`, or under an ancestor with any of those delegates painting to the browser DOM so CSS 3D perspective, Z-buffer depth order, and projected hit testing remain exact. Future GPU 3D quad projection in `crates/render` can relax this rule selectively without changing the document schema.
- **HTML / React / Tailwind:** `nodeStyle` emits full CSS 3D properties natively; in Tailwind, multi-part 3D `transform`, `perspective`, `transformStyle`, and `backfaceVisibility` stay in inline `style` for universal Tailwind v3/v4 compatibility, while plain 2D `rotate(Ndeg)` continues mapping to `rotate-[Ndeg]`.
- **SVG export:** SVG 1.1 transforms are 2D affine only. Nodes with 3D transforms emit the 2D linear projection `matrix(a b c d e f)` (foreshortened by `rotateX`/`rotateY` and scaled by ancestor perspective at `translateZ`) around the node center, accompanied by an actionable export warning.

### 6. Inspector UI and MCP

- `PositionSection` exposes **3D & Perspective** controls: `Rotate X` (`RX`, `°`), `Rotate Y` (`RY`, `°`), `Depth Z` (`Z`, `px`), `Hide backface` switch, and (on frames) `Perspective` (`px`) and `Preserve 3D` switch.
- `server/contract/mcp.json`, `server/contract/guide.pt-BR.md`, `docs/en-US/mcp.md`, and `docs/pt-BR/mcp.md` document every new field.

## Consequences

- Zero breaking changes for existing 2D documents, goldens, or WASM fast paths.
- True browser CSS 3D perspective, depth ordering (`preserve-3d`), backface culling, and projected hit testing/handles work out of the box in the editor and HTML/React/Tailwind exports.
- SVG export degrades gracefully to an affine 2D projection with an explicit warning; full projective 3D rasterization in `paprika-render` (for headless screenshots without DOM) remains an additive follow-up once `crates/render` gains projective mesh/quad shaders.
