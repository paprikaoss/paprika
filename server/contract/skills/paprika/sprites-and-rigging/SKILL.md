---
name: sprites-and-rigging
description: Pixel-art sprite creation, indexed palettes, frame/cel editing, skeletal bone rigging, keyframe interpolation, baking, and spritesheet/GIF/APNG export in Paprika.
---

# Paprika Sprites & Skeletal Rigging

Use this skill for pixel-art sprites, animation timelines, skeletal rigs, and spritesheet exports.

## Creating & Painting Sprites

1. Start a sprite with `create_sprite` (indexed or RGBA `colorMode`, `gridWidth` × `gridHeight`, `palette`, `frames`, `duration`, `layers`, `tags`, `pixelScale`), or import an existing sheet with `import_sprite` (optional `slice`, `paletteMatch`, `pixelate`).
2. Paint pixels with `paint_pixels` using ASCII `rows` + `legend`, geometric `shapes`, explicit `points`, `transform` (`shift`, `outline`, `recolor`), or batched `edits`. Inspect pixels with `get_pixels` (`format: "ascii"` or image).
3. Manage colors with `set_palette` (set, add, or remap indices), timeline frames/tags with `edit_frames`, and layer groups/slices/tiles with `edit_sprite_meta`. Resize/crop canvas bounds with `reframe_sprite`.

## Skeletal Rigging & Animation

1. Define bone hierarchy and layer/pixel bindings with `edit_rig` (`action: "set"`, including `rotationFilter`).
2. Pose frames with `edit_rig` (`action: "pose"`), inspect with `get_rig`, and generate in-betweens with `edit_rig` (`action: "interpolate"`, supporting `easing`, `loop`, `lockBones`, and `linkCelsFrom`).
3. Bake rig transforms into editable pixel cels using `edit_rig` (`action: "bake"`, supporting `cleanupOrphans`, `postOutline`, and `smear`).

## Visual Audit & Export

- Review motion frames side-by-side using `render_screenshot` with `frame` and `onion` skinning, or `export_sprite` with `format: "filmstrip"` and `audit: true`.
- Export production assets via `export_sprite` (`png`, `sheet`, `gif`, `apng`, `webp`, optional JSON metadata and animation `tag` filtering).
