---
name: sprites-and-rigging
description: Pixel-art sprite creation, indexed palettes, frame/cel editing, skeletal bone rigging, keyframe interpolation, baking, and spritesheet/GIF/APNG export in Paprika.
---

# Paprika Sprites & Skeletal Rigging

Use this skill for pixel-art sprites, animation timelines, skeletal rigs, and spritesheet exports.

## Creating & Painting Sprites

1. Start a sprite with `create_sprite` (indexed or RGBA `colorMode`, `gridWidth` × `gridHeight`, `palette`, `frames`, `duration`, `layers`, `tags`, `pixelScale`), or import an existing sheet with `import_sprite` (optional `slice`, `paletteMatch`, `pixelate`).
2. Paint pixels with `paint_pixels` using ASCII `rows` + `legend`, geometric `shapes`, or explicit `points`. Inspect pixels with `get_pixels` (`format: "ascii"` or image).
3. Manage colors with `set_palette` (set, add, or remap indices) and timeline frames/tags with `edit_frames`. Resize/crop canvas bounds with `reframe_sprite`.

## Skeletal Rigging & Animation

1. Define bone hierarchy and layer/pixel bindings with `set_rig` (including `rotationFilter`).
2. Pose frames with `pose_rig`, inspect with `get_rig`, and generate in-betweens with `interpolate_rig` (supports `easing`, `loop`, `lockBones`, and `linkCelsFrom`).
3. Bake rig transforms into editable pixel cels using `bake_rig` (supports `cleanupOrphans`, `postOutline`, and `smear`).

## Visual Audit & Export

- Review motion frames side-by-side using `render_screenshot` with `frame` and `onion` skinning, or `export_sprite` with `format: "filmstrip"` and `audit: true`.
- Export production assets via `export_sprite` (`png`, `sheet`, `gif`, `apng`, `webp`, optional JSON metadata and animation `tag` filtering).
