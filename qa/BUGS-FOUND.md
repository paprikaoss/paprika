# Bugs Found — QA (axe-core Audit & BDD)

Initial date: 2026-12-20 · Last updated: 2026-12-30.

## axe-core Audit (G3, resolved)

Tool: axe-core 4.14.1 (`wcag2a`/`wcag2aa`/`wcag21a`/`wcag21aa` rules) ·
Discovered by scenarios in `qa/features/accessibility-audit.feature`.

Rule violated in all four cases: `label-content-name-mismatch` — impact
**serious** — WCAG 2.5.3 *Label in Name* (AA): the accessible name must contain
the visible text of the control, for users navigating with speech input or
screen readers alongside visible labels.

> **Diagnostic note (2026-12-21)**: the original step in
> `packages/bdd/src/steps/a11y.ts` printed only `nodes[0]` per rule,
> masking BUG-3 and BUG-4 behind BUG-1 and BUG-2. The step was updated to
> report all violating nodes per rule.

## BUG-1 — Version button in the overview header (**resolved**)

- **Where**: `apps/web/src/components/frontends/overview/overview-header.tsx:97-105`
  (moved from `sidebar.tsx` in PR #721) and `apps/web/src/i18n/locales/frontends/overview.ts`
- **Observed HTML**:
  `<button type="button" aria-label="Sobre o Paprika dev" ...>vdev</button>`
- **Cause**: `frontends.overview.sidebar.version` renders `"v{{version}}"`
  (e.g. `vdev`, `v2.2.0`), while `versionLabel` was
  `"About Paprika {{version}}"` / `"Sobre o Paprika {{version}}"` (missing the `v`).
- **Fix**: updated `versionLabel` in EN (`"About Paprika v{{version}}"`)
  and pt-BR (`"Sobre o Paprika v{{version}}"`) in
  `apps/web/src/i18n/locales/frontends/overview.ts`, along with the
  corresponding unit tests.

## BUG-2 — "Apresentar" (`present-button`) button in editor-header (**resolved**)

- **Where**: `apps/web/src/components/frontends/editor-header/editor-header.tsx:218-228`
  and `apps/web/src/i18n/locales/frontends/editorHeader.ts`
- **Observed HTML**:
  `<button data-testid="present-button" aria-label="Abrir demonstração interativa (Shift+P)" type="button">…Apresentar…</button>`
- **Cause**: in pt-BR, `frontends.editorHeader.present` renders `"Apresentar"`,
  but `presentLabel` was `"Abrir demonstração interativa (Shift+P)"` (missing
  `"Apresentar"`). EN (`"Present"` / `"Present interactive demo (Shift+P)"`)
  was already compliant.
- **Fix**: updated `presentLabel` in pt-BR to
  `"Apresentar demonstração interativa (Shift+P)"` in
  `apps/web/src/i18n/locales/frontends/editorHeader.ts`.

## BUG-3 — Profile menu trigger button in the overview sidebar (**resolved**)

- **Where**: `apps/web/src/components/frontends/overview/sidebar.tsx:278-291`
- **Observed HTML**:
  `<button aria-label="E2E Owner · Abrir menu do perfil" data-slot="menu-trigger" ...>…</button>`
- **Cause**: `MenuTrigger` used an `aria-label` containing only `profile.name`,
  while the visible content (`<Profile>`) also rendered decorative avatar
  initials and `profile.detail`, causing axe-core to fail
  `label-content-name-mismatch`.
- **Fix**: replaced `aria-label` on `MenuTrigger` with
  `<span className="sr-only">` using the same `profileMenu` message and
  `<Profile aria-hidden="true" ... />`, with no visual change and preserving
  the exact accessible name expected by unit and E2E suites.

## BUG-4 — Collapsed chat trigger button (`data-chat-trigger`) on the canvas (**resolved**)

- **Where**: `apps/web/src/components/frontends/chat/chat-dock.tsx:163-203`
- **Observed HTML**:
  `<button type="button" data-chat-trigger="" aria-expanded="false" aria-label="Abrir chat do workspace">…Chat…<kbd>Shift</kbd><kbd>C</kbd></button>`
- **Cause**: the `<button>` set `aria-label="Abrir chat do workspace"` while
  visibly rendering the text `"Chat"` followed by the `<Kbd>` shortcut
  (`Shift` `C`), causing axe-core's `visibleVirtual` text to diverge from
  `aria-label`.
- **Fix**: replaced `aria-label` on the button with
  `<span className="sr-only">{t("frontends.chat.openLabel")}</span>` and marked
  the visual content `aria-hidden="true"`, with no visual change and preserving
  the exact accessible name (`"Open workspace chat"` /
  `"Abrir chat do workspace"`) as well as unread/activity visual indicators.

## Suite status (G3)

All 4 accessibility bugs have been fixed and the `@todo` tag was removed from
the 2 strict audit scenarios (*The overview screen has no serious accessibility
violations* and *The canvas has no serious accessibility violations*) in
`qa/features/accessibility-audit.feature`. All 6 `@a11y` scenarios are now
executable and blocking in `pnpm test:bdd`.

---

## QA Findings — Responsive Frames (PR #727, Wave 4 — resolved in PR #770)

Discovered on 2026-12-23 while implementing BDD scenarios in
`qa/features/responsive-tokens.feature` (resolved on 2026-12-30 in PR #770,
commit `8d7e6160`; re-verified in Wave 7 on `451a3e7a`).

## BUG-5 — Incremental fast path `derivedScope.webSemanticsError` ignores `$token` in `minWidth`/`maxWidth` and `responsive[]` rules (**resolved**)

- **Where**: `server/internal/core/derived.go` and `server/internal/core/ops.go`
- **Observed behavior**: in the incremental web semantics validation fast path,
  the server compared `n.Num("minWidth") > n.Num("maxWidth")` directly on raw
  values without resolving `$token` references (e.g.
  `minWidth: "$cnt.lg"`, `maxWidth: "$cnt.sm"` evaluated `0 > 0 == false`) and
  did not inspect rule bounds in `n.Arr("responsive")`.
- **Impact**: incremental mutations that set inverted bounds via `$token` or
  `responsive[]` rules with invalid bounds could bypass the incremental
  validation that the full path in `ops.go` rejected.
- **Fix (PR #770 / `8d7e6160`)**: extracted `webSemanticsNodeError(doc, n)` in
  `server/internal/core/ops.go` (shared by both full and incremental paths) and
  updated `derivedScope.webSemanticsError` in `server/internal/core/derived.go`
  to validate every touched node with it and walk container descendants when
  `mode` or `parentId` changes, delegating to `webSemanticsError(draft)` on a
  hit for full-pass parity. Added Go regression tests in
  `server/internal/core/responsive_test.go` and live server assertions in
  `packages/bdd/src/steps/responsive-tokens.ts`.
- **Verification (Wave 7)**: added an explicit incremental `update_nodes` BDD
  scenario (*Incremental updates rejecting inverted token bounds and invalid
  responsive rule bounds preserve the document*) in
  `qa/features/responsive-tokens.feature` +
  `packages/bdd/src/steps/responsive-tokens.ts` that creates a valid responsive
  frame, settles `History`, attempts incremental updates with inverted `$token`
  bounds and invalid `$token`/numeric `responsive[]` rule bounds, confirms the
  server rejects all with actionable bounds errors, and asserts the document
  remains unmutated.

## BUG-6 — `OWN_ONLY` includes `"width"` in `render-index.ts`, preventing live updates of child overrides on responsive frames over WS (**resolved**)

- **Where**: `apps/web/src/components/frontends/canvas/render-index.ts`
- **Observed behavior**: `OWN_ONLY` listed `"width"` as a property that never
  affected descendants in `reachesDescendants(prev, next)`, even when the frame
  had `responsive[]` rules with per-child overrides (`visible`, `fontSize`,
  `width`, `height`, `layoutGrow`).
- **Impact**: when resizing a responsive frame over WebSocket across a
  breakpoint, the frame itself updated `flex-direction` immediately in the DOM,
  but child overrides (e.g. `fontSize: 18px` and `display: none`) only appeared
  in the canvas DOM after a remount/reload (while `get_bounds` and
  `export_code` reflected the new state immediately).
- **Fix (PR #770 / `8d7e6160`)**: updated `reachesDescendants` in
  `apps/web/src/components/frontends/canvas/render-index.ts` to compare
  `matchingResponsiveRules(prevDoc, prev)` against
  `matchingResponsiveRules(nextDoc, next)` when a responsive frame's `width`
  changes, dirtying descendants only when active responsive rules change
  (keeping non-responsive and within-breakpoint resizes cheap). Added Vitest
  coverage in `apps/web/src/components/frontends/canvas/render-index.test.ts`
  and removed the `page.reload()` workarounds from
  `packages/bdd/src/steps/responsive-tokens.ts`.
- **Verification (Wave 7)**: tightened the resize and undo assertions in
  `packages/bdd/src/steps/responsive-tokens.ts` with a live-document marker to
  prove frame `flex-direction` and child overrides (`fontSize`, `display: none`)
  update immediately over WebSocket in the same page instance without reload.
- **Suite reference**: `qa/features/responsive-tokens.feature` (header comment
  and its corresponding step definitions in `packages/bdd/src/steps/responsive-tokens.ts`).

## Suite status (Wave 4 & Wave 7)

Both responsive frame bugs (BUG-5 and BUG-6) have been fixed in PR #770
(`8d7e6160`) and verified in Wave 7 (`8/8` `@responsive` scenarios passing
2x with 0 flakes). The `@a11y` audit (`6/6` scenarios) also passes on
`451a3e7a` with zero new `axe-core` WCAG 2.2 AA violations after PR #772
(open-file tabs) and PR #773 (X link in overview).

---

## QA Findings — Native EmbedNode Live Asset Sync (PR #756, Wave 6 — open)

Discovered on 2026-12-30 while implementing BDD scenarios in
`qa/features/shaders-and-embeds.feature` (out of scope for the QA test PR;
product code left untouched).

## BUG-7 — Partial-page WS `computeClosure` and `resumeMessage` omit `$asset` references on `embed` nodes (**open**)

- **Where**: `server/internal/server/pageview.go:165-179` (`computeClosure`)
  and `server/internal/server/changelog.go:208-211` (`resumeMessage`)
- **Observed behavior**:
  1. `computeClosure` collects `$asset` keys only for `case "image":` (`src`)
     and `case "frame":` (`deviceFrame.assetId`), with no `case "embed":` to
     include `$asset` references stored in `embed.src` or `embed.poster`.
  2. `resumeMessage` collects `$asset` keys for sent nodes only from
     `Obj(id).Str("src")`, omitting `poster` on `embed` nodes (and because
     `computeClosure` omits `embed` assets from `c.assets`, even `src` is
     filtered out by `if want[k] && c.assets[k]`).
- **Impact**: when an agent or user creates or updates an `EmbedNode` whose
  `src` or `poster` points to a `$asset` registered via `set_assets`, the
  referenced asset bytes are not synced over live WebSocket partial-page
  snapshots/deltas to the browser canvas.
- **Suite reference**: `qa/features/shaders-and-embeds.feature` (header comment
  above the native `EmbedNode` scenario; canvas scenarios use inline data URIs
  matching `packages/e2e/test/e2e/embeds.e2e.test.ts`).
- **Status check (Wave 7 on `451a3e7a`)**: confirmed still **open** — PR #770
  addressed BUG-5 and BUG-6 only; `computeClosure` still lacks `case "embed":`
  and `resumeMessage` still ignores `poster` on `embed` nodes.
