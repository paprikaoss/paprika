# Bugs Found — QA (axe-core Audit & BDD)

Initial date: 2026-12-20 · Last updated: 2026-12-23.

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

## QA Findings — Responsive Frames (PR #727, Wave 4 — open)

Discovered on 2026-12-23 while implementing BDD scenarios in
`qa/features/responsive-tokens.feature` (out of scope for the QA test PR;
product code left untouched).

## BUG-5 — Incremental fast path `derivedScope.webSemanticsError` ignores `$token` in `minWidth`/`maxWidth` and `responsive[]` rules (**open**)

- **Where**: `server/internal/core/derived.go:404-412` (in contrast to the full
  validation path `webSemanticsError(draft)` in `server/internal/core/ops.go:2691-2706`)
- **Observed behavior**: in the incremental web semantics validation fast path,
  the server compares `n.Num("minWidth") > n.Num("maxWidth")` directly on raw
  values without resolving `$token` references (e.g.
  `minWidth: "$cnt.lg"`, `maxWidth: "$cnt.sm"` evaluates `0 > 0 == false`) and
  does not inspect rule bounds in `n.Arr("responsive")`.
- **Impact**: incremental mutations that set inverted bounds via `$token` or
  `responsive[]` rules with invalid bounds can bypass the incremental validation
  that the full path in `ops.go` rejects.
- **Suite reference**: `qa/features/responsive-tokens.feature` (header comment
  and the responsive frame container/breakpoint resize + undo scenario).

## BUG-6 — `OWN_ONLY` includes `"width"` in `render-index.ts`, preventing live updates of child overrides on responsive frames over WS (**open**)

- **Where**: `apps/web/src/components/frontends/canvas/render-index.ts:26-41`
- **Observed behavior**: `OWN_ONLY` lists `"width"` as a property that never
  affects descendants in `reachesDescendants(prev, next)`, even when the frame
  has `responsive[]` rules with per-child overrides (`visible`, `fontSize`,
  `width`, `height`, `layoutGrow`).
- **Impact**: when resizing a responsive frame over WebSocket across a
  breakpoint, the frame itself updates `flex-direction` immediately in the DOM,
  but child overrides (e.g. `fontSize: 18px` and `display: none`) only appear
  in the canvas DOM after a remount/reload (while `get_bounds` and
  `export_code` reflect the new state immediately).
- **Suite reference**: `qa/features/responsive-tokens.feature` (header comment
  and its corresponding step definitions in `packages/bdd/src/steps/`).
