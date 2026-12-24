# Using the canvas

Everything you can do by hand in the browser: workspaces, tools, shortcuts, diagrams, and how agents appear on the canvas. Back to the [README](../../README.md).

Português: [pt-BR/canvas.md](../pt-BR/canvas.md).

## Workspaces and tools

### Workspaces

Opening `http://127.0.0.1:4777` loads the workspace overview. Each workspace is one document in the database, and the Paprika logo in the canvas header returns to this overview.

On the overview grid:

- Click a card (or focus it and press `Enter`) to open its canvas at `/w/<id>`. To select cards without opening them, use the card's **Select** button (it appears on hover or focus) or hold `Ctrl`/`Cmd`/`Shift` while clicking.
- Focus a card and press `F2` to rename it in place; `Enter` commits and `Escape` cancels.
- Click the picture button, or drop an image onto the card, to set its cover image. Cards without a cover show the first letter of the workspace name.
- Click the trash button (or press `Delete`) to delete a workspace after confirming.

The server keeps one active workspace shared by the overview and MCP agents. Selecting a card on the overview or calling `open_workspace` switches the active workspace for everyone.

Opening `/w/<id>` directly (via a link, a page reload, or a new tab) only views that workspace in that tab. The tab points its WebSocket at that workspace (`{"type":"view","workspaceId"}`), sends its edits and undo actions there, and leaves the server's active workspace unchanged. If an agent switches the active workspace, open canvas tabs stay where they are while the overview updates.

#### Opening transition

Opening a workspace from the overview (design `"App · nova interface"`, page `"2 · Editor"`, `"Transição da home para o canvas"`) uses the View Transitions API and requests the document before leaving the overview.

- If the document arrives within 300 ms, the card expands directly into the canvas in 250 ms and the brand pattern never appears.
- If loading takes longer, the brand pattern (guide, page 10: the symbol half in color and half monochrome, with the lockup on a solid plate) fades in over 300 ms. It swaps color and monochrome every 300 ms for at least one full cycle, then fades out over 250 ms as the canvas grows out of the card.
- With `prefers-reduced-motion`, the app uses a 150 ms fade with no brand pattern.
- Browsers without View Transitions open the canvas directly in the `"Opening workspace…"` state. If the document still has not arrived after 5 s, the canvas route takes over in that same state.

#### Workspace HTTP routes

| Route | Behavior |
| --- | --- |
| `GET /api/workspaces` | Lists workspaces (includes `error` when a stored document fails validation). |
| `POST /api/workspaces` | Creates a workspace (`{ "name", "folderId"? }`). |
| `POST /api/workspaces/import` | Creates a workspace atomically from a `.paprika.json` (`document`), `.svg` (`svg`), or `.html` (`html`) payload with optional `name` and `folderId` (validates before writing so failures never leave an orphan workspace). |
| `POST /api/workspaces/<id>/open` | Sets the active workspace. |
| `PATCH /api/workspaces/<id>` | Renames a workspace (`{ "name" }`). |
| `DELETE /api/workspaces/<id>` | Deletes a workspace (returns `409` if it is the only workspace). |
| `GET`/`PUT`/`DELETE /api/workspaces/<id>/cover` | Reads, sets, or removes the cover. `PUT` accepts raw PNG, JPEG, WebP, or GIF up to 2 MiB; SVG is rejected. |
| `GET /api/workspaces/<id>/raw` | Downloads the raw stored document JSON for recovery even when the workspace fails validation (`404` unknown id). |
| `GET /api/screenshot` | Renders a PNG of the active workspace (or `?workspaceId=<id>` without switching the active workspace; `404` unknown id, `422` invalid document). |
| `GET /api/svg` | Exports the SVG of the active workspace (or `?workspaceId=<id>` without switching the active workspace; `404` unknown id, `422` invalid document). |

### Component libraries

Component libraries ([ADR 0007](adr/0007-component-libraries.md)) have their own entry in the overview sidebar. Each card displays the published version, shared component count, and how many workspaces load it. Click **New library** to create one and open it on the canvas.

From a library card's menu you can open, rename (`F2`), favorite or remove favorite (also via the star button on the card), set or remove the cover, archive, or delete it. Favorited libraries appear in **Favorites** alongside favorited workspaces (counted in the sidebar badge), can be filtered directly in the **Libraries** view (`All` / `Favorites`), and sort ahead of non-favorited libraries with a star indicator in the **Load library** dialog. You cannot delete a library while any workspace loads it (**Delete (used in N)** is disabled and the server returns `409`), though you can archive it. Archived libraries appear under **Archived**, counted alongside archived workspaces, and **Restore** brings them back.

To turn existing pages into a library, open a page's menu in the **Pages** panel and choose **Move to a new library…**. The dialog defaults to the page name, lets you check additional pages (showing how many components each holds, since a selection with no components cannot move), and moves them. A toast confirms that the library is loaded in the current workspace, with an **Open library** action.

#### Editing and publishing a library

A library opens on the canvas like a workspace, with **Libraries** at the start of the breadcrumb path, a **Library** badge, a counter of changes since the last version, and a **Publish version** button. With nothing selected, the properties panel is titled **Library**, and each component frame is labeled **Shared** or **Hidden (draft)** (`libraryHidden`).

Clicking **Publish version** lists added, changed, and removed components along with changed tokens and rules. You can add release notes (up to 500 characters) and publish an immutable version.

#### Loading libraries and using instances

At the bottom of the left panel, the **Libraries** section lists components from loaded libraries (at the version the workspace uses) alongside local components, with a search box. Click a component to insert an instance on the current page and select it, or drag a row onto the canvas to drop it at the pointer (nesting inside the frame underneath, like a file drop). The system page that stores linked copies (**Libraries**) stays hidden from the pages list.

Click **+** (or **Load library…** when none is loaded) to browse published libraries. If incoming tokens clash with the workspace's own tokens, Paprika asks once whether to prefix them with the library name or keep the workspace's values, then reuses that choice for future copies and updates.

Selecting an instance of a library component shows **From: <library> vN** in the properties panel with an **Open in library** link. Right-clicking the instance (or a node inside its linked copy) on the canvas or in the Layers panel also shows **Open in library**. Opening it navigates to `/w/<library>?node=<component>&from=<workspace>&fromPage=…&fromNode=…`, where a **Back to <workspace>** bar under the header returns you to the page and selection you left (the browser's Back button does the same).

Linked copies are read-only. Their properties panel has no editable fields, and any write touching a linked copy is rejected with a warning (**You cannot edit "Button" here · It comes from Brand**) that includes a link to open the library.

#### Updating loaded libraries

When a loaded library publishes a newer version, its group in the **Libraries** section displays **vN available**. Opening the update dialog lists changes to components used in this workspace, their instance counts, newly added components, changed tokens, version notes, and any overrides that would be lost.

Click **Update** to apply the update in a single undo step, or **Skip this version** to stay on the current version until the next release. The **Design system** page also lists every loaded library with a link to open it.

#### Library HTTP routes

Renaming, cover images, archiving, opening, and deleting libraries use the `/api/workspaces/<id>` routes. Library-specific endpoints:

| Route | Behavior |
| --- | --- |
| `GET /api/libraries` | Lists libraries. `?workspaceId=` populates `loaded` and `loadedVersion` for that workspace; `?includeArchived=1` includes archived libraries. |
| `POST /api/libraries` | Creates a library (`{ "name", "description"?, "fromWorkspace"?, "pages"? }`). Passing `fromWorkspace` and `pages` moves those pages into the new library like `create_library`, returning `422` if a page cannot move. |
| `GET /api/libraries/<id>/publish` | Previews changes since the last published version. |
| `POST /api/libraries/<id>/publish` | Publishes a version (`{ "notes"? }`). Returns `409` if nothing changed or no component is shared. |
| `POST` / `DELETE /api/libraries/<id>/favorite` | Toggles the local per-user favorite bookmark (`POST` accepts optional `{ "favorited": boolean }`, defaulting to `true`; `DELETE` sets `false`) and returns `{ "library": LibraryInfo }`. Returns `400` for a workspace ID and `404` if missing. |
| `GET /api/libraries/<id>/load?workspaceId=` | Previews what loading the library would bring, including token conflicts. |
| `POST /api/libraries/<id>/load` | Loads a library (`{ "workspaceId", "onConflict"? }`). |
| `GET /api/components?workspaceId=&q=` | Searches local and loaded library components. |
| `POST /api/workspaces/<id>/instances` | Inserts an instance (`{ "componentId", "libraryId"?, "parentId"?, "x"?, "y"? }`), matching `create_instance`. |
| `GET /api/workspaces/<id>/library-updates` | Lists each loaded library with `current`, `latest`, `available`, `summary`, `affected`, `notes`, and `lostOverrides`. |
| `POST /api/workspaces/<id>/library-updates/<libraryId>` | Updates or skips a library version (`{ "version"?, "skip"? }`), matching `manage_library {action: "update"}`. Returns `409` if not loaded, never published, or already on that version. |

### Navigation, pages, and workspace UI

Scroll to pan and hold `Ctrl` while scrolling to zoom. You can also hold `Space` and drag to pan (the cursor turns into a hand). Holding `Enter` and dragging pans as well, unless the current selection has children, in which case `Enter` selects those children instead.

#### Pages, renaming, and language

Use the "Pages" / "Páginas" panel on the left to switch pages. Click `+` to add a page (the first `+` turns the existing canvas into "Page 1" / "Página 1" in the active UI language), double-click a page (or press `F2`) to rename it, drag a page row—or press `Alt+↑`/`Alt+↓` on a focused page, or use **Move up** / **Move down** from its context menu—to reorder pages in one undoable step (while keeping the **Design system** entry pinned above regular pages and pausing reordering while a search filter is active), and click `×` to delete it (undoable).

Double-click any layer in the "Camadas" panel or any frame title on the canvas to rename it in place. Press `Enter` or click away to confirm, or press `Esc` to cancel; each rename is one undo step. Instance copies inherit their name from the component.

The language switcher in the top bar chooses between English and Brazilian Portuguese (defaulting to the browser language on the first visit) and saves the choice in `localStorage` under `paprika.locale`.

#### Toolbar dock

Drag the grip on the floating toolbar to the left, top, right, or bottom edge of the canvas, or pick a side from the toolbar's `⋯` menu. Docking left or right lays out the tools vertically, and the browser remembers your dock position under `paprika.toolbar.dock`. When a side panel collapses into its floating button, that button shifts clear of the toolbar so they never overlap.

#### Panel sections and dividers

In both the left panel (Pages, Layers) and the right panel (workspace and selected node sections), collapsing a section moves it below the open sections while keeping the relative order of collapsed sections (PAP-A-119). Open sections expand into the freed space, and reopening a collapsed section returns it to its original position. Keyboard focus stays on the moved header; the transition slides in 200 ms, or jumps immediately when reduced motion is enabled.

The line between two open sections is a resizable divider (PAP-A-120). Drag it to resize the section above, from a minimum of its header plus two rows (92 px) down to the bottom of the panel. Sections below shrink to their own minimums before being pushed down, and any section taller than its allotted height scrolls internally. Collapsed sections have no divider underneath.

When a divider has keyboard focus:

- Up and Down arrows move it by 8 px (`Shift` moves by 40 px).
- `Home` and `End` jump to the minimum and maximum heights.
- `Enter` or double-clicking resets the section to its content height.

Section heights persist per section in the browser alongside open/collapsed state.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `V` | Select tool |
| `I` | Comment / point for the AI (pins) |
| `F` | Frame |
| `R` | Rectangle |
| `O` | Ellipse |
| `T` | Text |
| `P` | Pen: click for a corner point, click and drag for bezier handles, click the first point to close, `Enter`/`Esc`/double-click to finish an open path, `Backspace` to remove the last point |
| `Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z` | Undo / redo your own steps |
| `Ctrl+H` | Open History panel |
| `Ctrl+D` | Duplicate selection |
| `Delete` | Delete selection |
| Arrow keys (`Shift` = 10 px) | Nudge selection |
| `Esc` | Select parent |
| `Enter` | Select direct children (or arm pan if selection has no children) |
| `Ctrl/Cmd+K` or `Ctrl/Cmd+F` | Search pages and layers |
| `Shift+C` | Open or collapse canvas chat |
| `Shift+P` | Open Present / Demo mode for interactive flows |
| `Shift+A` | Open or collapse the animation timeline |
| `Tab` / `Shift+Tab` | Cycle through siblings |

Use the **Keyboard** button in the editor header to toggle **Single-key shortcuts** (on by default, WCAG 2.1.4). When turned off, single-letter shortcuts do nothing and leave tooltips and `aria-keyshortcuts`.

#### Searching pages and layers

The search bar at the top of the left panel (`Ctrl/Cmd+K` or `Ctrl/Cmd+F`, `Esc` to clear and return focus) filters **Pages** and **Layers** accent-insensitively by name, node type, or text content. Matching branches expand temporarily with dimmed ancestor rows without changing your saved collapse state, and matches on other loaded pages appear under **In other pages** so clicking one switches pages and centers the node.

### Selection, grouping, and layer order

#### Selecting and grouping

- `Shift`-click or `Cmd`-click (on the canvas or in Layers) adds or removes a node from the selection.
- `Ctrl`-click selects the node directly under the cursor, piercing groups and instances.
- Dragging on empty canvas draws a selection box.
- Clicking inside a group selects the group; double-clicking selects the node under the cursor.
- Right-clicking opens a menu of layers under the cursor from front to back; picking one selects it.
- `Ctrl+A` selects all siblings (or the whole page).
- `Ctrl+G` groups the selection, `Ctrl+Shift+G` ungroups, and `Ctrl+Alt+G` (`Cmd+Alt+G` on macOS) wraps the selection in a frame.

Dragging, arrow keys, `Delete`, and `Ctrl+D` act on the entire selection. With multiple nodes selected, the inspector provides alignment (`left`, `center`, `right`, `top`, `middle`, `bottom`) and distribution (horizontal or vertical for 3 or more nodes), each as one undo step.

Each row in the Layers panel can hide or lock its node. **Show all** and **Unlock all** apply to the current page in one undo step each. Navigation and selection shortcuts stay silent while typing or when a form control has keyboard focus.

#### Layer order (Z)

Change stacking order with `Page Up` (forward one step), `Page Down` (backward one step), `Ctrl+Page Up` or `Cmd+Page Up` (bring to front), and `Ctrl+Page Down` or `Cmd+Page Down` (send to back). These match the MCP `index` directives (`forward`, `backward`, `front`, `back`) and record one undo step each.

The inspector's **Ordem** section has all four buttons with their shortcuts in the button titles. None of these shortcuts fire while focus is inside an `input`, `textarea`, `select`, or `contenteditable` element.

### Moving, resizing, and canvas handles

#### Drag and drop reparenting

Dragging a node over a frame or group reparents it on drop (`move` via `applyOps`, one undo step). Inside an auto-layout frame, the pointer chooses the child index with a live insertion marker, and auto-layout children can be dragged directly. In the Layers panel, drag rows to reorder siblings or drop them onto a container to reparent.

#### Resizing and rotating

Selecting a node shows four corner handles; dragging one keeps the opposite corner fixed. Hold `Shift` to preserve the aspect ratio (the axis with the larger delta leads), or hold `Shift+Alt` to lock a 1:1 square. A hint under the size badge displays the active constraint (`Proporção · Shift` or `1:1 · Shift+Alt`). Each resize is one undo step.

On a rotated node, the selection outline, corner handles, and rotate handle align with the rotated box (matching the corners from `get_bounds`). Dragging a corner stays on the node's own axes so the opposite corner stays fixed. The rotate handle sits just outside the top edge, and holding `Shift` snaps rotation to 15° increments. A marquee selection picks up a rotated node only when the rectangle touches its rotated box.

#### Smart snap, alignment guides, and aspect-ratio lock

Dragging or corner-resizing on the canvas snaps magnetically to sibling, parent, and page edges, centers, and equal-spacing gaps (X and Y), showing crisp red guides, anchor `×` markers, equal-gap bands, and pixel-distance pills. Hold `Ctrl`/`Cmd` to temporarily bypass snap without leaving the gesture, or use the persistent **Magnet** toggle in the zoom bar (`paprika.snap`, on by default).

Holding `Shift` while drawing a new frame, rectangle, ellipse, text box, or diagram shape constrains it live to a `1:1` square/circle. Next to `W × H` in the inspector, the persistent **Lock aspect ratio** toggle (`paprika.ratioLock`) keeps proportions locked during canvas corner resizes and numeric edits (hold `Shift` to temporarily unlock, or `Shift+Alt` to force `1:1`).

#### Handle previews and labels

Every canvas handle identifies what it controls before you drag (PAP-A-121). Each type has a distinct shape and cursor:

- Square corners use a resize arrow that rotates with the node.
- Round rotate knobs have a curved arrow and a rotate cursor.
- Solid padding bars and hollow gap bars (with a tick) use a resize arrow along the edge or gap.
- Round arrow ends and diamond gradient handles use a move cursor.

Hovering over a handle for 150 ms, or reaching it with `Tab`, highlights what it affects (the two edges of a corner, the rotation arc, the padding or gap band, the node an arrow end attaches to, or the gradient line) and displays its property and current value, such as `Top padding · 16`, `Gap · 20`, `Width and height · 320 × 140`, `Rotation · 0°`, or `Arrow end · attached to Card`. While dragging, the label updates live.

Because handles and labels are DOM overlays, they render identically on the DOM and WASM·GPU renderers and stay the same size on screen at any zoom level. On touch devices, labels appear while pressing instead of on hover. Path points keep their existing shape and do not have labels yet.

#### Measuring distances

With one or more nodes selected, hold `Alt` and point at another node to see red distance guides in document pixels (up to two decimal places):

- Pointing at the parent or an ancestor shows all four insets to its edges. Pointing at the selection itself or at empty space inside the parent measures to the direct parent.
- A sibling sharing a horizontal or vertical band shows one line across the gap.
- A diagonal sibling shows one gap per axis with dashed guides extending to its nearest edges.
- An overlapping sibling shows distances between matching edges.

Holding `Alt` resolves the target under the pointer like a normal click (selecting groups as a whole); holding `Alt+Ctrl` measures to the deepest node. Multiple selected nodes measure from their combined bounding box, and rotated nodes measure from their bounding box. Measurement lines stay constant in screen size at any zoom and look the same on both DOM and WASM renderers. Measuring turns off during drags, resizes, and text edits, where `Alt` keeps its editing role.

### Layout: spacing, centering, and grids

#### Auto-layout spacing handles

A selected auto-layout frame (row or column) displays a handle bar on each padding edge and in every gap between flowing children, including gaps between wrapped lines.

- Drag a padding bar to adjust that side. When the four sides differ, `padding` is saved as top, right, bottom, left. Hold `Alt` while dragging to set all four sides to the same value.
- Drag a gap bar along the flow axis to edit `layout.gap` (which applies to both the main axis and wrapped lines).

The flex layout updates live while the pointer is down and commits as one undo step on release. Clicking without dragging writes nothing. Locked frames, instances, and component copies do not show spacing bars; on rotated frames, the bars follow the frame's rotation.

#### Centering content

When a frame has children (text, icons, or images), the inspector shows a **Content** section with a one-line child summary, two icon toggle groups (Horizontal: left, center, right; Vertical: top, middle, bottom), and a **Center** button.

These controls edit the frame's auto-layout (the same settings shown in **Layout auto**):

- **Center** turns on a row layout (keeping column layouts as columns), sets both `justify` and `align` to `center`, sets padding to `0`, and keeps the existing gap. Children join the flow and stop using manual x/y coordinates.
- Each toggle group edits one axis while preserving the other. In a row, Horizontal maps to `justify` and Vertical to `align`; in a column, they swap. No toggle is active while children are manually positioned or when the layout uses `stretch` or `between`.
- Pressing `Alt+C`, picking **Center content** from the canvas right-click menu, or clicking **Center** applies this to every selected frame in one undo step. If every selected frame is already centered, `Alt+C` and the right-click menu item remove the auto-layout to undo centering.

Rectangles and ellipses cannot hold children in the document model, so Paprika handles shapes with overlaid content automatically. If text, icons, or images sit above a rectangle or circle-shaped ellipse as siblings (fully inside its bounds, visible, unlocked, up to 64 siblings scanned, unrotated, outside an auto-layout parent, and outside an instance), the **Content** section appears on the shape. Applying it converts the shape into a frame in place (preserving its id, geometry, fill, stroke, radius, effects, and z-order; an ellipse gets a `radius` equal to half its size), adopts the overlaid content without moving it, and applies centered auto-layout in a single undo step that restores the original shape if undone.

A shape with nothing over it shows a hint to add text or an icon. A frame with no children hides the **Content** section.

#### Grids

When a frame's **Layout auto** mode is set to **grid**, the inspector lists its tracks under **Columns** and **Rows**. Each track row has a type selector (`px`, `fr`, `hug`), a value field (hidden for `hug`), and a remove button. Click **+ column** or **+ row** to add tracks (up to 24); the last remaining column cannot be removed.

Switching a track's type keeps its current size in place (`fr` converts to `px` at the measured width/height, and `px` converts to `1fr`). When no `rows` are declared, rows default to **automatic (hug)**; clicking **+ row** writes explicit rows, and **Automatic** clears them again.

Gaps appear as **Column gap** and **Row gap** with a link toggle between them. While linked, both share `gap`. Unlinking copies `gap` into `columnGap` and `rowGap`, and relinking copies the column gap to both.

Children of a grid frame show **Cell in the grid** under **Position and size**, with start and span fields for columns and rows. Leaving a start field empty displays `"auto"` for automatic placement, and the inspector warns if a span extends past the declared tracks.

On the canvas, a selected grid frame displays dashed cell outlines, declared track labels (`1fr`, `160`, `hug`) above columns and left of rows, and one draggable bar per gap band placed along the longest stretch uncovered by a spanning child. Dragging a gap bar changes `columnGap` or `rowGap` (or `gap` while linked; holding `Alt` sets both), highlights the band, and shows a value badge. Selecting a grid child highlights its occupied area with a badge such as `col 1 / span 2 · row auto / span 2`. Both overlays read tracks directly from the layout engine, so they match across DOM and WASM renderers.

### Text, colors, components, and themes

#### Inline text editing

Double-click any text node to edit it directly on the canvas. The inline toolbar applies bold, italic, size, color, and links to the current text selection (the **Link address** field applies a URL to the selection or removes the link under the cursor). Press `Enter` for a line break, and `Escape` or `Ctrl/Cmd+Enter` to commit `text` and `runs`. Replacing the entire text string in the inspector clears `runs`.

A link without an explicit color inherits the text color and renders underlined (thickness `max(1px, 0.06em)`, offset `0.15em`, skip-ink auto), matching across the editor, canvas, screenshots, and exports. The canvas paints the same spans as HTML export. Because nested `<a>` elements are invalid HTML, when a block with an `href` also contains another link at any depth, HTML export writes the block as a `<div>` with an empty covering `<a>` as its first child (named by the node name, then its text, then the `href`) and lifts the inner links above it.

#### Font family and workspace fonts

The inspector's **Font** field is a combobox (`FontPicker`) listing common font stacks, workspace-imported fonts (marked with a **Workspace** badge), families already used in the document, and optional system fonts. Opening the dropdown never queries the OS; click **Use system fonts…** to invoke the Local Font Access API (`queryLocalFonts`) on demand in supported browsers. Typing a name outside the list and picking **Use "..."** (or pressing `Enter`) commits a custom `fontFamily`.

Click **Import fonts…** inside the picker to open the **Workspace fonts** dialog and embed `TTF`, `OTF`, `WOFF`, or `WOFF2` files in `doc.fonts` (`import_font`). Paprika inspects OpenType metadata (`family`, `weight`, `italic`) and `OS/2 fsType` licensing flags before committing; imported fonts load immediately on the canvas via `@font-face`, shape offline in `paprika-render`, subset automatically in SVG/PDF exports, and emit `@font-face` / Google Fonts declarations in code exports.

For a personal library across workspaces, open **Settings › Fonts** (`/settings?section=fonts`, backed by SQLite `user_fonts` and `/api/user-fonts`): import `TTF`, `OTF`, `WOFF`, or `WOFF2` files (deduplicated by SHA-256), export the original binary (`GET /api/user-fonts/:id/file`), remove fonts with confirmation (without disturbing copies already embedded in workspaces), and explore every glyph in a searchable, virtualized grid with vector outline preview, toggleable typographic metric guides (ascender, cap height, x-height, baseline, descender, LSB/RSB, bounding box), and OpenType parameters (`UPEM`, GID, codepoints, advance width, bearings, `GSUB`/`GPOS` feature tags, and `fvar` variable axes).

#### Color fields and gradients

Clicking a color swatch opens a custom picker with a saturation/value plane, hue and alpha sliders, and hex and RGB inputs. The pipette tool uses the browser's EyeDropper API when available; otherwise, the next canvas click samples the color of the node under the pointer.

Document color tokens appear as swatches and commit `$token`, recent colors are remembered in the browser, and any alpha value below 1 commits `rgba(...)`. Press `Enter` or `Space` on a swatch to open the picker, use arrow keys to adjust the active control, and press `Escape` to close it and return focus to the swatch.

A selected, unrotated node with a structured `gradient` shows canvas handles for its angle, center, radius, and each color stop. Because `nodeStyle` paints that exact object, the canvas, screenshots, and exports stay identical.

#### Local components and theme modes

To create a local component, select a frame and click **Make component** in the inspector, then click **New instance** to instantiate it. Clicking inside an instance selects the whole instance; double-click a child (or select it in the Layers panel) to override its text, colors, opacity, or visibility. Edits to the component propagate to every instance, and **Detach** turns an instance back into plain nodes.

In the inspector's document panel, you can view tokens by theme mode and add a mode using the syntax `dark: bg = #14161f`. Setting **Theme mode** on a frame or page applies that mode to everything inside it.

### Diagrams and vector paths

#### Diagrams

Create diagram elements with single-key shortcuts:

- `S` box, `D` diamond (decision), `G` triangle, `C` cylinder, `B` parallelogram, `U` cloud, `N` sticky note
- `A` arrow

Click to place a shape at its default size (or drag to size it) and immediately type its label. Double-click any shape later to edit its text (`Enter` adds a new line; `Esc`, `Ctrl+Enter`, or clicking away confirms).

With the arrow tool (`A`), drag from one shape to another so both ends attach and follow the shapes as they move; dropping an end on empty canvas pins it to that coordinate. A selected arrow shows a handle on each end that you can drag onto a shape to attach or onto empty canvas to detach (one undo step). Deleting a shape also deletes its attached arrows. In the inspector, you can add a midpoint label (`"yes"`, `"no"`, drawn in the stroke color), switch between elbow and straight routing, pick each end's attachment side, and configure arrowheads and dashes.

#### Point editing

Double-click a vector path to edit its points:

- Drag a point to move it along with its handles, or drag a handle to adjust the curve (the opposite handle mirrors it; hold `Alt` to move one handle independently).
- Double-click a point to toggle between corner and smooth.
- Double-click the path outline to insert a point.
- Press `Delete` to remove the selected point.
- Press `Esc` or `Enter` to finish editing.

Each gesture records one undo step. Quadratic curves and arcs convert to cubic curves once edited.

### Import, paste, export, and links

#### Dragging files and importing

Drop PNG, JPEG, WebP, AVIF, GIF, SVG, HTML, or Aseprite (`.ase`/`.aseprite`) files from your OS onto the canvas to import them at the drop point. The Import dialog accepts the same formats:

- Raster images become `image` nodes with a data URI.
- SVG and HTML use the same importers as clipboard paste.
- Aseprite files import as editable `sprite` nodes (preserving layers, frames, palette, and tags), decoded on the server via `POST /api/sprite/import`, which accepts the raw file up to 3.5 MB and returns `{node, warnings}`.

#### Paste and SVG export

Press `Ctrl+V` with SVG markup, HTML (such as content copied from a web page), or a raster image (PNG, JPEG, WebP, AVIF, GIF) on the clipboard to create editable nodes inside the selected frame, or at the center of the current view. Pasted images become `image` nodes with a `data:image/` `src` (the same path as `import_image`). `.fig` and PDF files are refused.

Click the `⇩` toolbar button to download the selection (or the current page if nothing is selected) as SVG.

#### Deep links

Copy a direct link to nodes or a page in three ways:

- Right-click the canvas (for the selection or topmost layer under the pointer) or a layer row and choose **Copy link**.
- Open a page's context menu (right-click, `Shift+F10`, or the context menu key) and choose **Copy page link**.
- Press `Alt+L` to copy a link to the current selection, or to the current page if nothing is selected.

Links follow the format `http://127.0.0.1:4777/w/<workspace>?page=<page>&node=<id>,<id>`. A toast confirms the copy and shows the URL; if the browser blocks clipboard access, the toast displays the link so you can copy it manually.

Opening a link opens that workspace only in the current tab (without changing the server's active workspace), switches to the target page, selects the listed nodes, and centers the view on them. Missing node IDs are skipped. If every node is missing, Paprika opens the link's page (or the first page if that page is also gone) and shows a notice. If the workspace does not exist on this server, the app returns to the overview with the reason. The `page` and `node` query parameters are cleared from the address bar after opening.

### Undo per author and history

Pressing `Ctrl+Z` (or clicking the toolbar Undo button) undoes the latest applied step made by the human in this tab, never an agent's step. `Ctrl+Y` and `Ctrl+Shift+Z` redo the last step undone in this tab.

A toast (`role="status"`, one at a time, visible for about 6 s and paused on hover or focus) reports the outcome:

- `"Undone: <step>"` with a **Redo** button.
- `"Undone your step: <step>. N newer steps by agents were kept."` when agents made edits after yours.
- `"Nothing of yours to undo. The latest steps are by <agent>."` with a **View history** button when all recent steps belong to someone else.
- `"Can't undo only this step: newer steps changed the same elements."` when selective undo is not safe (nothing changes).

Press `Ctrl+H` (or use the toolbar menu or **View history**) to open the History panel. It lists up to 500 steps newest first, grouped by author, with undone steps marked `"undone"` and a filter for **All** or **Only mine**. Clicking a step selects its nodes and centers them on the canvas. Each step menu lets you **Undo this step**, **Redo this step**, **Select the step's nodes**, or **Copy label**. Your own steps undo immediately; undoing an agent's step asks for confirmation in a destructive alert dialog.

#### How selective undo works

Every history entry records its author (`actor`) and a footprint of what it touched (node IDs, modified child lists, and layout or component coupling), computed from the step's inverse and persisted in `history.meta`.

Undoing a step that is not the newest runs a selective undo. The server applies that step's stored inverse on top of the current document as one normal write (version bump, WebSocket delta, persistence) only if no newer, still-applied step has an overlapping footprint and the inverse still applies. Otherwise nothing is written and the result is `conflict`.

Undone steps move to the redo list tagged with the author who undid them. Redo runs the same overlap check against newer applied steps, requiring pending redos above it to apply first. Any new write clears only the redo list of the author who wrote.

- Over WebSocket, `Ctrl+Z` sends `{"type":"undo","mode":"own"}` and the History panel sends `{"type":"undo"|"redo","mode":"step","step":<id>}`. Both reply with an `ack` containing `step` (`result` is `undone`, `redone`, `nothing`, `conflict`, or `missing`, along with `label`, `actor`, `newer`, and `withActor`).
- `GET /api/workspaces/<id>/history` returns the History panel feed.
- MCP `undo`/`redo` and plain WebSocket `undo`/`redo` keep linear behavior (undoing the newest step by any author), with the same conflict check on redo.
- Changes arriving from a team peer are not history steps, so selective undo does not see them.

### Agent activity, presence, and comments

#### Activity feed

Edits made by agents flash on the canvas and appear in "Atividade". Each row shows the actor (color dot and name), action, relative timestamp, batch grouping for consecutive edits by the same actor, and an `"agora"` marker for the current undo/redo position. Long labels truncate with the full text in `aria-label`.

Hovering over a row shows where it leads (such as `"Go to 2 nodes by claude"`). Clicking a row switches to the relevant page (loading it first if the tab has not loaded it yet), selects the step's nodes, and centers them in the viewport.

#### Agent presence and follow mode

Every agent connected over MCP has its own cursor, name, and color on the canvas, similar to a multiplayer session. Multiple sessions from the same client receive distinct names (`"claude-code"`, `"claude-code 2"`). Presence is ephemeral and never saved: an idle agent fades after 15 s and disappears after 2 minutes.

Every tool call (including reads) moves the agent's cursor to the affected nodes, outlines them, and labels the action. The list in the top-right corner shows who is currently active; clicking an agent opens its page, selects the nodes it last touched, and centers the viewport (waiting for the page to load if needed).

Click the crosshair button on an agent's row to **follow** it. The viewport gets a colored border, a chip below the toolbar displays `"Following <agent>"` with its current tool (or idle status), and the camera tracks every node the agent reads or writes across pages, throttled to at most once every 300 ms, without altering your selection or zooming in. Follow mode ends with a short toast when you press `Esc`, click **Stop** or the active crosshair button, pan or zoom manually, trigger Fit, switch pages, or when the agent leaves the workspace.

When an agent creates nodes, they appear immediately in their final state on both the DOM and WASM layers. Only the agent's outline walks the new nodes in tree order to show what was built, taking at most about 2 s per write (longer queues move faster and skip some nodes). Concurrent writes from multiple agents each get their own walk. With `prefers-reduced-motion`, the walk is skipped and nodes appear directly in their final state.

#### Comments and pins

Press `I` (or click the pin button on the toolbar) to activate **Comment**. Click an element to pin it or drag to mark a region, then type in the box next to the pin (`Ctrl+Enter` sends, `Esc` cancels).

Choose the recipient in **To**:

- **Any agent** (default): treated as a task any agent can claim.
- A specific agent by name: only that agent may claim it.
- **Everyone on the team** or a specific team member (outside team mode, the people option is **Just a note**, which agents ignore).

Open comments appear on the canvas as numbered pins: red for agents, or the person's color for team members. When an agent claims a pin via `act_on_pin {action: "claim"}`, the pin adopts that agent's color and name; `act_on_pin {action: "resolve"}` removes it from the canvas.

Press `Shift+I` (or click the chip in the top bar) to open the **Comments** panel. The top-bar chip displays `"N for you"` whenever open comments are addressed to you, and the total open comment count otherwise. Inside the panel, filter by recipient (**For me**: addressed to you or everyone; **Agents**; **All**) and status (open, resolved, all). Each card shows the reply thread (human and agent messages), an editable **To** field, and actions to show on canvas, reopen, resolve, or delete. Both the pin popover and the panel composer append replies, and the comments panel and composer can be dragged freely around the canvas. Comments also support up to 6 external reference attachments — raster images (`PNG`, `JPEG`, `WebP`, `GIF`, up to 5 MiB via upload or `Ctrl+V` paste) and `http(s)` links with optional labels — exposed to agents via `list_pins`, `wait_for_events`, and `act_on_pin` (`claim`).

Workspace links pasted into a pin or reply render as clickable chips showing the target name (`Name +2` for multiple nodes, or the page name for a page link) and jump straight to the target. Links to other workspaces or external URLs stay plain text. Pins are separate from the design itself: they are never exported and do not enter the undo history.

#### Comment HTTP routes and events

| Route | Behavior |
| --- | --- |
| `GET /api/pins` | Lists pins (supports `?workspaceId=` and `?status=`). |
| `POST /api/pins` | Creates a pin (`{region, text, nodeId?, pageId?, workspaceId?, to?}`). |
| `PATCH /api/pins/<id>` | Updates `{status: "open" | "resolved"}`, `{text}`, or `{to}`, where `to` is `""` (any agent), `"agent:<name>"`, `"people"`, or `"person:<id>"`. |
| `POST /api/pins/<id>/replies` | Appends a reply (`{text}`). |
| `DELETE /api/pins/<id>` | Deletes a pin. |

The WebSocket broadcasts `{type:"pins", rev}` whenever pins change.

#### Chat on the canvas

Press `Shift+C` (or click the floating bottom pill showing unread counts) to open the workspace **Chat** dock shared by people and connected MCP agents ([ADR 0025](adr/0025-canvas-chat.md)). Messages live in a dedicated per-workspace channel (outside undo history and document exports, synced peer to peer in team mode), support `to` routing (`""`, `"agent:<name>"`, `"people"`, `"person:<id>"`), render clickable cited-node chips that focus the camera, and show live typing and agent-answering indicators. Agents read, wait on, and reply through `read_chat`, `wait_for_events`, and `post_chat`.

#### Connect agent and visual verification overlay

Click **Connect agent** in the overview sidebar, the editor header (when no agent is active), or the active agents popover footer to copy the live `/mcp` URL and ready-made snippets for Claude Code, Cursor, Codex, VS Code, or generic HTTP/stdio clients (including auth token placeholders and alternate-port notices in the desktop app).

When a [visual verification](visual-verification.md) report is published for the workspace (`paprika verify publish`), verified frames display a world-space score badge pill and a pixel-aligned diff/capture overlay with an opacity slider and a **Visual verification** report panel (round switcher, contrast/pixel diagnostics, and human **Approve anyway** / **Request changes** decisions).

## Prototypes, animations, and device bezels

### Frame presets and device bezels

Select any root frame to open **Device and preset** in the inspector:

- Choose from 8 built-in screen presets (`ios-phone`, `android-phone`, `ios-tablet`, `android-tablet`, `notebook-13`, `notebook-15`, `desktop-mac`, `desktop-pc`) with one-click portrait/landscape swap.
- Toggle decorative geometric device bezels with optional safe-area guides (rendered purely as a canvas overlay and omitted from code exports).
- Switch to the **Custom** category to open the **Custom device bezel** dialog, upload a PNG, SVG, or WebP frame into `doc.assets`, calibrate `top`/`right`/`bottom`/`left` screen `inset` live, and reuse saved bezels across frames and in **Present / Demo** mode.

### Interactive flows and Present / Demo mode

In the **Interactions** inspector section, attach up to 16 interactions to any node (`click`, `hover`, `press`, `key` → `navigate`, `back`, `open-overlay`, `close-overlay`, `swap-variant`, `scroll-to`) with optional screen transitions (`instant`, `dissolve`, `slide`, `push`, `smart-animate`). Mark entry screens with `flowStart` to render toggleable curved flow arrows and clickable **Start** pills on the canvas.

Press `Shift+P` (or click **Present** in the top bar) to launch the full-screen **Present / Demo** player with flow/screen switching, navigation history, overlays with click-outside dismissal, ephemeral variant swaps, hotspot highlights, and switchable device bezels.

### Screen and flow animations

Enable **Animation** on a frame in the inspector to author keyframe tracks (`x`, `y`, `width`, `height`, `rotation`, `opacity`, `scale`) with `linear`, `ease-out`, `ease-in`, `ease-in-out`, or `spring` easing, duration, and loop settings. Press `Shift+A` to open the collapsible bottom **Animation timeline** dock for live playback and scrubbing directly on the canvas without mutating the document. Both the timeline and **Present / Demo** mode honor `prefers-reduced-motion`.

## Design system page

When a workspace has tokens, components, or a design system ([ADR 0019](adr/0019-design-system.md)), a pinned **Design system** entry with its own icon appears above the page list. It cannot be renamed, deleted, or dragged.

Opening it renders a generated overview of the same data `get_design_system` returns to agents, without creating canvas nodes:

- Token cards grouped by collection, showing a swatch per theme mode, bars for length scales, and samples for fonts.
- Previews of every component organized into the design system's groups, each with an **Open on the canvas** button that switches to its page, selects it, and centers it.
- Design system fonts with live specimen previews, typographic role badges (e.g. `Display`, `Body`, `Mono`), embedded/web status, and linked `$font-*` tokens. Click **Add font** to attach a font from **Settings › Fonts** (**My library**), upload a font file directly, or register a web font family in one undoable step (optionally embedding it into `doc.fonts` and creating a `fontFamily` token). Both local and inherited library fonts surface at the top of the workspace **Font** picker (`Design system` group) with their role badges, and loading or updating a library automatically brings its embedded fonts into the workspace.
- Design rules with live finding counts for every rule that runs a check.

Local rules can be edited in place. Click **Edit** to change the rule text, check kind (none, `token-only`, `scale`, `font`, `prefer-component`), and check fields, then click **Save rule** to commit a single `set_design_system` op (undoable with one `Ctrl+Z`). Rules imported from a library are read-only and display the library's badge.

Rule findings also appear under **Review** in the properties panel whenever nothing is selected, showing the rule, its description, the value found, and the expected token. Click **Use $token** to fix it in one update wherever a single update applies (fill, color, stroke, font field, radius, gap, or padding), or click **See rule** to jump to the Design system page. Switching pages, following an agent, or opening a link closes the Design system page.

## Editing a sprite's pixels

Double-click a sprite (or select it and press `Enter`) to enter pixel editing mode. Press `Esc`, click **Done**, select another node, or switch pages to exit.

### Pixel tools and painting

While editing a sprite, the toolbar switches to pixel tools:

| Tool | Shortcut | Notes |
| --- | --- | --- |
| Pencil | `B` | Hold `Alt` for temporary eyedropper |
| Eraser | `E` | Erases pixels |
| Paint bucket | `G` | Flood fill |
| Eyedropper | `I` | Samples color |
| Line | `L` | Hold `Shift` to snap to 45° |
| Rectangle | `U` | Hold `Shift` for a square |

Left-click paints with the primary color, right-click paints with the secondary color, and `X` swaps them. The bar above the canvas shows the sprite name, brush size, pixel grid toggle, and onion skin toggle. The right panel displays the palette, where left-click sets the primary color and right-click sets the secondary color.

Strokes preview live as you draw and commit to the document as a single `paint` op on release, so one `Ctrl+Z` undoes the entire stroke. Painting targets the topmost visible, unlocked layer, or whichever layer you pick in the Layers panel. Attempting to paint on a locked layer does nothing and triggers a warning toast.

### Linked cels and palette editing

If you try to paint on a frame whose cel is linked to another frame, Paprika prompts before changing anything. **Separate and paint** gives the frame its own pixel copy and paints the clicked pixel in a single `paint` op with `unlink: true` (one undo step); **Cancel** leaves both frames linked.

Below the palette swatches, the color input edits the primary palette entry (`#rrggbb` or `#rrggbbaa`; an entry pointing to a `$token` turns into a plain color) and repaints every pixel using that index across every frame. Click **+** to add a new entry initialized to the primary color and select it. Each palette edit sends one `update` to the sprite's `palette`, taking about 16 ms and 1.3 KB over WebSocket on a 256×256 sprite with 8 layers × 24 frames because the layer pixel data stays untouched.

### Timeline and playback

The timeline below the canvas displays layers (top first) across frames. A solid dot marks a normal cel, a ring with a line marks a linked cel repeating another frame, and the current frame is highlighted. Click a cell or move with the arrow keys to pick a layer and frame; use the eye and lock icons to hide or lock layers (one `update` each, matching the Layers panel). Tags appear as bands across their frame ranges with direction arrows (`→`, `←`, `↔`).

The playback bar lets you step frames (`,` and `.`), play or pause (`Enter`, including from a timeline cell), toggle onion skin, edit the current frame's duration (`D`, in milliseconds, committing one `update` of the sprite's `frames`), and toggle looping. Playback respects each frame's duration. If the current frame sits inside a tag, playback loops or plays that tag in its direction (forward, reverse, or ping-pong); outside a tag, it plays every frame. Playback is purely local editor state and writes nothing to the document.

## Renderer: Automatic or Compatibility mode (DOM)

The menu to the right of the zoom pill chooses how the canvas draws shapes ([ADR 0002](adr/0002-canvas-renderer-rust-wasm.md), [ADR 0026](adr/0026-desktop-native-gpu-canvas-linux.md)):

- **Automatic** (default): picks the fastest hardware backend automatically — **Linux desktop native Vulkan** (`native-gpu`), then **browser WebGPU** (`gpu`), falling back silently to **DOM** (`Auto · DOM`) when no hardware GPU is available (so pan/zoom and single-node edits never regress to single-threaded software rendering). The zoom bar shows the active backend (`Auto · Vulkan`, `Auto · GPU`, or `Auto · DOM`). When a GPU backend is active, core handles text layout (using the same Inter advances, kerning, and line breaks as `get_bounds`, [ADR 0012](adr/0012-server-render-without-chromium.md)), and the renderer draws glyph outlines from the Inter files served at `/fonts/` (falling back to DOM text if they fail to load).
- **Compatibility mode (DOM)** (`dom`): renders every node as an HTML element styled by `nodeStyle`, useful for diagnostics or unstable graphics drivers.

### Persistence and URL overrides

Your choice (`auto` or `dom`) is stored in `localStorage` under `paprika.renderer`. Automated tests and benchmarks can still force a specific backend per URL with `?renderer=dom`, `?renderer=cpu`, `?renderer=gpu`, `?renderer=native-gpu`, or `?renderer=auto`. Captures (`?capture=`) always use `cpu` for GPU modes so results never depend on host GPU hardware.

### Fallback to DOM

Any node that the WASM layer cannot paint identically stays painted by the DOM. This includes filters or backdrop filters other than blur, backdrop filters on ellipses or paths, any filter or backdrop filter on WebGPU, shadows/outlines/gradients on paths, colors core cannot resolve (`hsl()` or unknown named colors), text outside Inter or with runs or links, and images other than PNG, JPEG, WebP, or AVIF embedded as data URLs (remote URLs, GIF, and SVG stay in DOM).

An image painted by the WASM layer stays visible in the DOM until the browser decodes it, after which only its DOM box remains for selection and hit testing. One known stacking difference remains: DOM-painted text and images sit above WASM-drawn shapes even if a shape comes later in layer order, whereas shapes painted by WASM follow layer order among themselves. Screenshots and HTML exports are unaffected.

The full list of fallback checks is defined in `WASM_FALLBACK_RULES` in `packages/core/src/displayList.ts`, with one test per rule in `packages/core/test/wasmPaintable.test.ts`:

| Rule | Why |
| --- | --- |
| Not a frame, rectangle, ellipse, path, image, sprite, or text | Groups, connectors, and `shape` nodes stay on DOM |
| Text outside Inter (or the default, `sans-serif`, `system-ui`), with rich runs, with a link, or with a non-classic solid color | The renderer embeds three Inter weights, one style per node, and no underline |
| Uneven corner radii, or inside a frame with uneven corner radii | The renderer accepts a single radius |
| Inside a rotated ancestor | The display list rotates each box only around its own center |
| Gradient, or a fill/stroke/shadow color that is not a classic solid | Gradients, `oklch()`, `color-mix()`, Display P3 |
| Outline, filter, or backdrop filter | CSS only |
| More than one shadow, an inner shadow, or any shadow on a path | WASM draws one outer shadow on frames, rectangles, and ellipses |
| Dashed or dotted stroke | CSS only |
| Stroke position other than inside (or center for paths) | WASM strokes shapes inside and paths along the center line |

### Layout measurement and path strokes

The WASM renderer gets node positions from the DOM layout instead of reading raw document coordinates. `measureBoxes` reads each node's exact fractional `getBoundingClientRect` relative to the world, divided by zoom, in 1/64 px units matching the layout engine. Ancestor borders and fractional auto-layout sizes are included automatically; rotated nodes use their center and own size, with descendants chaining through offsets. `wasm.e2e` verifies every box is within 0.1 px of DOM layout on a fixture combining nested inside strokes, fractional padding and gaps, rotation, and a clipped frame, then compares pixels against the DOM.

Path stroke widths are measured in `viewBox` units across every renderer (DOM, WASM, screenshots, and exports). When a path's box differs from its `viewBox`, stroke width scales with the geometry: `stroke.width: 10` on a 20×20 box over a `0 0 100 100` `viewBox` renders at 2 px. WASM multiplies stroke width by the same `min(w/vw, h/vh)` factor applied to path points, and the paint-order overlap check uses the scaled width. `wasm.e2e` tests box ≠ `viewBox` (small, large, and thin strokes) pixel by pixel against the DOM and runs in CI on changes to `crates/render`, `packages/core`, `apps/web`, or `packages/e2e`.

### GPU parity on real hardware

Because CI runners have no physical GPU, `wasm.e2e` covers `vello_cpu`, while the `"WebGPU in the browser"` CI job runs `pnpm test:gpu` with `PAPRIKA_GPU_HEADLESS=1`. That mode launches headless Playwright Chromium with `--use-webgpu-adapter=swiftshader --enable-features=Vulkan --use-angle=vulkan`, where `?renderer=gpu` accepts the software adapter (automatic mode still rejects it).

Without those flags, headless Chromium fires `device.lost` (`"destroyed"`) as soon as a WebGPU canvas is configured even though it keeps drawing, causing the canvas to fall back to `vello_cpu`. On runners without a GPU driver, the Vulkan loader also needs `VK_ICD_FILENAMES` pointing at the `vk_swiftshader_icd.json` bundled beside Chromium, which the suite sets automatically. Before capturing scenes, a plain WebGPU check page verifies that the browser keeps a valid device so environment failures do not look like renderer diffs. SwiftShader validates the WebGPU pipeline, though it does not test vendor drivers.

For hardware verification before a release, run `pnpm test:gpu` (`packages/e2e/test/gpu`) on a machine with a GPU and a display:

- Opens headed Chrome (`/usr/bin/google-chrome` or `PAPRIKA_CHROMIUM`).
- Captures every scene in DOM, WASM · CPU, and WASM · GPU, in both light and dark themes, at fit zoom and three zoom steps in.
- Fails if WebGPU is not active, if GPU pixels fall outside the color range of their 3×3 neighborhood in the CPU capture, or if GPU diverges more from DOM than `vello_cpu` does.
- Runs 10 synthetic boards (`scenes.ts`: shapes, strokes, corners, shadows, gradients, opacity, rotation, text, images, connectors), every fixture in `packages/e2e/fixtures`, and any `.paprika.json` files listed in `PAPRIKA_GPU_EXTRA` (exported workspaces kept outside git).
- Writes PNGs, diff images, and `report.json` to `PAPRIKA_GPU_REPORT`.

Results from the 2026-11-28 run are in [docs/en-US/research/gpu-parity-2026-11-28](research/gpu-parity-2026-11-28/README.md). Because vello's GPU output uses straight alpha while the canvas surface expects premultiplied alpha, `crates/render/src/present.rs` premultiplies pixels during presentation so antialiased edges over empty canvas do not appear brighter than the shape.

### Building the WASM renderer

`pnpm build` compiles the WASM renderer automatically when Rust is installed (`rustup target add wasm32-unknown-unknown` and `cargo install wasm-bindgen-cli --version 0.2.130`). Without Rust, the build logs a warning and leaves the WASM toggle disabled. Set `PAPRIKA_REQUIRE_WASM=1` to fail the build instead of warning.

### Shadows, outlines, and filters

The inspector's **Efeitos** section edits four visual effect fields:

- `shadow`: a single object or a list of up to 8 `{x, y, blur, spread, color, inner?}` entries. Setting `inner` paints an `inset` shadow on the box. Paths and shapes paint outer shadows with CSS `drop-shadow()` and inner shadows as an inset box because CSS `drop-shadow` has no inset mode; on those nodes, SVG export warns and omits inner shadows and spread. On frames, rectangles, ellipses, and images, both SVG and raster exports render every shadow including inner shadows and spread.
- `outline`: `{color, width, style?, offset?}`. When a center or outside stroke already occupies CSS `outline`, the `outline` field renders as a solid ring on `box-shadow` so both stay visible.
- `filter` and `backdropFilter`: `{blur?, saturate?, grayscale?, brightness?, sepia?, invert?, hueRotate?}`. Empty objects are rejected.
