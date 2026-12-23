---
name: diagrams-and-import
description: Flowchart/architecture diagram generation, SVG/HTML import, and production code/image export in Paprika.
---

# Paprika Diagrams, Markup Import & Export

Use this skill when building diagrams, importing existing SVG/HTML into editable nodes, or exporting code and images.

## Diagrams

- Use `draw_diagram` to lay out connected `shape` nodes and routed `connector` edges automatically (`direction`, `gap`, `relayout`).
- Shapes hold styled labels directly (`shape` node type); connectors attach to node IDs and re-route when nodes move.

## Importing Markup & Media

- `import_markup`: converts SVG (`format: "svg"`, paths, shapes, text, `<use>`/`<symbol>` sprites) or HTML + CSS (`format: "html"`, optional `computed: true` to resolve `<style>` rules inline) into editable Paprika nodes.
- `import_image` / `import_font`: embeds local (under `PAPRIKA_IMPORT_DIRS`), data-URI, or supported assets into the workspace (`import_image` also resizes existing image nodes with `nodeId` + `resize`).
- Always pass `place` (or explicit `parentId` + coordinates) to avoid overlapping existing artwork on the page.

## Exporting Code & Images

- `export_code`: generates `react`, `html`, `tailwind`, `tailwind-html`, `css-modules`, `angular`, `svelte`, or `svg` from any `rootId`, with optional `cssVariables: true` and `fonts` (`link`, `embed`, `none`).
- `render_screenshot`: visual inspection and deliverable export (`png`, `jpeg`, `webp`, `avif`, `pdf`, or `svg` at `scale` 0.1–4; supports `rootIds` contact sheets, `mode`, `region`, `grid`, `compare`, and `path`).
