---
name: design-workflow
description: Core Paprika document model, node types, auto-layout, design tokens, components, atomic editing, lint, and screenshot review workflow.
---

# Paprika Design Workflow

Use this skill whenever creating, editing, or reviewing designs in Paprika. For Brazilian Portuguese instructions, read `references/pt-BR.md`.

## Document Model

- A document is a flat map of nodes plus `rootIds` (top-level pages or frames in canvas coordinates).
- Node types: `frame` (styled container with optional layout), `group` (non-painting container), `page` (separate canvas), `rect`, `ellipse`, `text`, `image`, `path` (SVG bezier curves), `shape` (diagram shape with label), `connector` (line/arrow between nodes), `sprite`, and `sprite_layer`.
- Only `frame`, `group`, and `page` hold children. Giving children to a `rect`, `ellipse`, or `path` creates a `frame` with that `contour`.
- Sizing: `width` and `height` accept a px number, `"hug"`, or `"fill"`. Prefer auto-layout (`layout: {mode: "row"|"column"|"grid", gap, padding, align, justify, wrap}`) over absolute coordinates.
- Unknown node fields are rejected with an error; read the error and adjust rather than guessing.

## Read-Narrowest Ladder

Avoid dumping large trees into context. Escalate only when needed:

1. `get_document_outline` — workspace metadata, tokens, change hashes, active renderer, page bounds, and compact tree.
2. `find_nodes` — narrow search by `type`, `name`, `text`, or `within`.
3. `get_nodes` — full JSON for the specific node IDs you need to inspect or edit.
4. `get_bounds` — computed layout boxes, rotation corners, and optional `painted: true` ink bounds.

## Authoring & Review Loop

1. Check existing tokens, fonts, and rules with `get_design_system` before picking colors or type scales.
2. Define reusable tokens (`set_tokens`) and components (`component: true` + `componentProps` + slots) before repeating UI elements.
3. Create whole frames (frame + nested children) in one `create_nodes` or `apply_ops` call. Group multi-call edits into one undo step using `batch` and a descriptive `historyLabel`.
4. Run `lint_design` (scoped to `rootId` or `rootIds`) and resolve every `error` and `warning` (contrast, overflow, missing glyphs, layout clipping, design-system rules).
5. Visually verify with `render_screenshot` (use `region` + `grid` for zoomed inspection with frame coordinates).

## Review Criteria

Check all six criteria before concluding: spacing consistency, typography hierarchy, WCAG AA text & 3:1 non-text contrast, alignment, frame fit (no clipping or unintentional overflow), and visual repetition via tokens/components.
