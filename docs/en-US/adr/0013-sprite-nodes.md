🇺🇸 English | [🇧🇷 Português](../../pt-BR/adr/0013-nos-de-sprite.md)

# ADR 0013: Sprite nodes for pixel art

| Field | Value |
|---|---|
| Status | Accepted (maintainer's choice, 2026-12-02: option D) |
| Date | 2026-12-02 |
| Code | `packages/core` (`schema.ts`, `ops.ts`, a new `sprite.ts`, `displayList.ts`, `style.ts`, `render.ts`), Go port in `server/internal/core`, `server/internal/server` (screenshot and export through `paprika-render`), `server/contract/mcp.json`, `apps/web` (canvas, layers, and later the pixel edit mode) |
| Backlog | AB, PAP-A-110 (this ADR), then PAP-A-111..116 |
| Research | [Pixel art spike](../research/pixel-art-2d.md), [Aseprite reference](../research/aseprite-reference.md) (PR #361) |

## Context

The maintainer draws 2D game art in a dedicated pixel art editor and wants to do the same work in Paprika, with agents drawing over MCP. Right now nothing in a Paprika document holds editable pixels: an `image` is an imported file, and a grid of `rect` nodes would cost one node per pixel.

PAP-A-109 (#360) made `image` nodes scale with hard pixel edges (`rendering: "pixelated"`) in every renderer, which is the drawing half of this ADR.

What changed since the spike (2026-11-28):

- Chrome left the server in ADR 0012 (step 4). `paprika-render` now draws screenshots and raster exports from the core display list instead of Chromium rendering the DOM. The spike's plan (DOM `<canvas>` only, `wasmPaintable` set to false, and Chromium for screenshots) no longer works on the server, so sprites have to reach the display list.
- The display list already draws images (kind 8, ADR 0012 step 3e) and samples with nearest-neighbour filtering when `pixelated` is set (#360). Because a composed sprite frame is an RGBA buffer, it can reuse the same item kind.
- Aseprite is the interoperability reference (maintainer's choice, 2026-12-02, PR #361). Paprika follows its vocabulary and public file format without adopting its code, look, or keymap.

## Options

| | D. `sprite` node + `sprite_layer` children + `paint` op (recommended) | E. Cels as nodes | B. Editable `image` |
|---|---|---|---|
| Shape | The sprite holds grid, palette, frames, and tags; each layer is a child node that holds its cels | One `sprite_cel` node per layer × frame | `image` gains `pixels`, `palette`, `frames` |
| Layers | Reuses the tree: `visible`, `locked`, `opacity`, rename, reorder, and the layers panel | Same, plus one node per cel | A blob on a leaf; no layer machinery |
| A stroke writes | One layer row (its cel) | One cel row | The whole image row |
| Inserting a frame | One `sprite_frames` op re-keys the cels of each layer | Moves or renames many nodes | Rewrites the blob |
| Verdict | Small writes, reuses the node machinery, one new op | Fallback if layer rows grow too large | Rejected: mixes an imported file with an editable document |

## Decision (option D)

### Model

```text
sprite                        a scene node, on a page or inside a frame, like an image
  x, y, width, height         on-page box; a new sprite gets gridWidth*scale × gridHeight*scale
  gridWidth, gridHeight       1..1024 pixels each
  colorMode                   "indexed" | "rgba"
  palette                     up to 256 [{color: "#rrggbbaa" | "$token", name?}]
  transparentIndex            number | null (indexed; 0 by default, as in Aseprite)
  frames                      1..512 [{duration: ms}]
  tags                        [{name, from, to, direction: forward | reverse | pingpong | pingpong_reverse, repeat?}]
  children                    sprite_layer ids, bottom to top

sprite_layer                  a child of a sprite only
  name, visible, locked, opacity
  reference?                  true: shown while editing, left out of spriteRaster, exports and sheets
  cels                        {"<frame>": {x, y, w, h, data} | {link: <frame>}}
```

#### Color modes and cel encoding

Grayscale files import as `rgba` with gray values. There is no third color mode.

`data` stores the cel's pixels in row-major order, at 1 byte per pixel (`indexed`) or 4 bytes per pixel (`rgba`), compressed with run-length encoding (RLE) and encoded in base64. RLE keeps both cores identical byte for byte with a few dozen lines and no codec, so the goldens stay stable. Each cel stores only its bounding box, and `{link: n}` reuses frame `n`'s pixels.

#### Palette and tokens

A palette entry can be `"$token"`, so a theme mode can swap a palette (such as night palettes or team colors) without touching pixels. Indexed pixels resolve through the palette when a frame is composed.

#### Limits

- Grid size: up to 1024 × 1024 pixels
- Frames: up to 512
- Layers: up to 64
- Palette entries: up to 256
- Layer row size: capped on the encoded size of one layer row; writes above the cap are refused with the actual size and the cap

Page snapshots (ADR 0008) keep a large set of sprites out of the initial load of other pages.

### Ops

#### `paint`

`{op: "paint", id: <layer>, frame, runs: [{x, y, values}] | rect: {x, y, w, h, data}}`

`paint` writes pixels into the cel, grows its bounding box when needed, and returns an inverse `paint` op with the previous values of those exact pixels. History stays proportional to the stroke. Painting a linked cel requires `unlink: true` so edits do not modify another frame by surprise.

#### `sprite_frames`

`{op: "sprite_frames", id: <sprite>, action: insert | delete | move | duplicate, at, count?, to?}`

`sprite_frames` re-keys the cels of every layer and updates tag ranges, with an exact inverse.

#### Existing ops and core parity

Everything else uses ordinary ops. Grid dimensions, palette, frame durations, and tags use `update` on the sprite (with PAP-A-117 keys where they fit). Layers use `create`, `delete`, and `move` on `sprite_layer` nodes.

Both cores implement all ops with golden tests for every case, following AGENTS rule 4.

### Rendering

#### Raster composition

`spriteRaster(doc, spriteId, frame)` composes visible, non-reference layers from bottom to top using normal blending, layer opacity, and integer math. It outputs an RGBA buffer at grid size. Both cores implement `spriteRaster` and cover it with goldens.

#### Display list and WASM

A sprite emits the image display list item (kind 8) with `pixelated` set, using a picture from `spriteRaster` instead of a decoded file. The WASM canvas and `paprika-render` already draw kind 8 with nearest-neighbour sampling and clipping by corners and parents, so sprites need no new item kind and no new fallback rule. The host passes the composed buffer the same way it passes decoded images.

#### DOM canvas

The DOM renderer draws onto a `<canvas>` at grid size, fills it from `spriteRaster`, and scales it with `image-rendering: pixelated`. Results are cached per `(sprite, frame, version)`.

#### Exports and frame selection

HTML and React write the current frame as a PNG data URL with `image-rendering: pixelated`, and SVG writes the same `<image>`. Game deliverables (spritesheet PNG + JSON, GIF, WebP, and per-frame PNG) come from `spriteRaster` in Go (PAP-A-112).

The canvas shows the frame being edited or played. Screenshots and exports accept a `frame` parameter (default `0`).

### Team mode and agents

A layer row uses last-writer-wins conflict resolution in team sync, like any other field. Per-tile merging (for example, 16 × 16 tiles as keys) is post-MVP and needs its own note in the sync ADR.

#### MCP surface (PAP-A-113)

- `create_sprite`, `edit_frames`, `export_sprite`, and `import_sprite`
- `paint_pixels`: accepts `rows` + `legend` for indexed art, `points`, and primitives
- `get_pixels`: returns rows or PNG with a region cap, plus optional frame diff and sprite lint
- `set_palette`: supports `remap`
- `render_screenshot`: adds `frame` and `onion`

## Consequences

- Both cores add seven node fields and two ops. A `sprite` accepts `sprite_layer` children only, and a layer cannot leave its sprite.
- `paprika-render` and its protocol stay unchanged because a sprite is passed as another image picture.
- `.ase` import (PAP-A-115) maps layers, linked cels, palette, frames, and tags one to one, including `pingpong_reverse`. Tilemaps, blend modes, groups, and user data go to `warnings`.
- The first core PR adds a performance scenario (rule 7) for a 256 × 256 sprite with 8 layers × 24 frames that covers opening the sprite, scrubbing frames, and a 200-pixel stroke.
- If layer rows grow past the size cap in real use, option E (cels as nodes) is the fallback behind the same ops.

### As-built notes

In PAP-A-111, `isContainer` stayed as it was. Renderers and layout treat a sprite as a leaf, while structural walks (delete, duplicate, nesting, and team sync) go through `treeChildren`. Later (2026-12-20), sprites gained full group and component support: sprites can be grouped, sit inside frame components/instances (and slots), and be marked directly as reusable components (`component: true` / `instanceOf` on `sprite`). Instance pixels and layers stay read-only and sync from the master sprite; scene overrides (`fill`, `opacity`, `visible`) and `detach` unlock independent painting.

In PAP-A-123 (decided 2026-12-02), WebSocket deltas were updated so they do not resend a large layer for a stroke. When a node row over 16 KB keeps its type and changes only some keys, it goes out as `nodes.patch: {id: {set: {path: value}, del: [path]}}`, where a path is a field (`"opacity"`) or one key of an object field (`"cels.3"`). The document model does not change, though SQLite still rewrites the whole layer row (PAP-A-124).

## Not decided here

- The pixel edit mode's look and keymap (PAP-A-114, design-first board).
- The export JSON layout: Paprika's own format by default, plus the Aseprite sheet layout as an option (PAP-A-112/113, as PR #361 proposes).
- Blend modes, layer groups, tilemaps, slices, symmetry, and the other post-MVP items in PAP-A-116.
