---
name: reference-tracing
description: Reference-guided vector reconstruction workflow in Paprika using import_image, analyze_image, trace_image, compare_reference, and fit_to_reference.
---

# Paprika Reference Tracing & Fitting

Use this skill when recreating logos, illustrations, or layouts from a reference image.

## Choosing the Right Strategy

- Do not blindly vector-trace photographs or complex gradients (tracing posterizes photos and bands gradients). Use `import_image` for photographic assets and trace only clean graphics, flat illustrations, or silhouettes.
- Place a locked, semi-transparent backdrop inside your target frame with `import_image {asReference: true, frameId, src, opacity: 0.5}` so you can visually align vector nodes over it.

## Analysis & Vectorization

1. Run `analyze_image` to inspect dominant palette colors, regions, and blob contours before drawing.
2. Run `trace_image` (with `dryRun: true` first if tuning `maxColors`, `minArea`, `smoothness`, `tolerance`, `colors`, or `blobIds`) to convert clean blobs into editable Paprika `path` nodes.
3. Refine geometry with `combine_paths` (`union`, `subtract`, `intersect`, `exclude`) and `edit_path` (`action: "move_point" | "round_corners" | "outline_stroke" | "normalize" | "from_shape"`).

## Quantitative Verification & Fitting Loop

1. Score visual similarity against the reference with `compare_reference` (`rootId`, `reference`, optional `includeDiff: true` to inspect error hotspots).
2. Run `fit_to_reference` to iteratively optimize node `position`, `size`, `rotation`, `radius`, or `pathPoints` toward a target IoU (supports `dryRun: true` to preview deltas before committing).
3. Finish with `render_screenshot {compare: "<ref>"}` for side-by-side visual sign-off and remove or hide the temporary reference layer.
