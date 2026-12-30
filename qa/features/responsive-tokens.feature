Feature: Computed tokens, cross-workspace copy, scales, and responsive frames (RF-03)
  As a designer or MCP agent using Paprika
  I want to use computed calc() and color-mix() tokens, copy tokens across workspaces, scale tokens in instances, and configure responsive frames with @container
  So that dynamic design systems and adaptive layouts work end to end on the canvas and in exported code

  # Code evidence:
  # - PR #723: packages/core/src/tokenExpr.ts, packages/core/src/tokenCopy.ts,
  #   server/internal/core/tokenexpr.go, server/internal/server/tokens_copy.go,
  #   server/internal/server/http.go (GET /api/workspaces/:id/tokens),
  #   apps/web/src/components/frontends/design-system/copy-tokens-dialog.tsx.
  # - PR #725: packages/core/src/component.ts (scaleGeometry with $token resolution),
  #   server/internal/core/scale_tokens_test.go.
  # - PR #727: packages/core/src/responsive.ts, server/internal/core/responsive.go,
  #   server/internal/core/render.go, server/internal/core/exporttailwind.go,
  #   apps/web/src/components/frontends/properties-panel/sections/responsive-section.tsx.
  #
  # QA findings (PR #727 — resolved in PR #770 / 8d7e6160 for BUG-5 and BUG-6; see qa/BUGS-FOUND.md):
  # 1. BUG-5: server/internal/core/derived.go (derivedScope.webSemanticsError)
  #    now shares webSemanticsNodeError with ops.go so incremental mutations
  #    resolve $tokens in minWidth/maxWidth, validate responsive[] rule bounds,
  #    and walk container descendants on mode/parent changes.
  # 2. BUG-6: apps/web/src/components/frontends/canvas/render-index.ts now
  #    re-renders descendants when resizing a responsive frame crosses a
  #    breakpoint, so child overrides (fontSize/display:none) update live over WS
  #    without reloading the page.

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page

  @responsive
  Scenario: Computed calc() and color-mix() tokens resolve on canvas, in modes, and in CSS variable export
    When the agent defines computed calc and color-mix tokens with mode "dark"
    And the agent creates light and dark cards using those computed tokens
    Then get_nodes with resolve returns computed values for light and dark modes
    And the cards render on the canvas with radius, gap, and padding resolved from calc tokens
    When I open the fixed "Design system" page in the pages panel
    Then the "Design system" page displays computed tokens "space.md" and "accent.soft" with mode "dark"
    When the agent exports the light card to HTML with CSS variables
    Then the exported HTML preserves CSS calc and color-mix expressions with var references

  @responsive
  Scenario: Cyclic or invalid calc() and color-mix() expressions are rejected by set_tokens
    When the agent attempts to register tokens with cyclic calc, division by zero, invalid unit, and invalid color-mix
    Then all invalid computed token definitions are rejected with an error
    And none of the invalid computed tokens are written to the document

  @responsive
  Scenario: Copying tokens across workspaces preserves expressions, modes, and metadata and supports undo in destination
    Given the agent prepared source workspace "Token Source Kit" with computed tokens and mode "dark" and destination "Token Dest App" with a conflict on "bg"
    Then the source workspace token bundle endpoint returns the portable TokenBundle
    When the agent copies tokens from the source workspace to the destination without overwriting conflicts
    Then the copy skips "bg", copies the remaining tokens and mode "dark", and preserves metadata
    When the agent copies token "bg" again to the destination with overwrite enabled
    Then token "bg" and its "dark" mode are overwritten in the destination workspace
    When the agent undoes the token copies in the destination workspace via step_history
    Then the destination workspace returns to its previous state with "bg" preserved and without the copied tokens

  @responsive
  Scenario: Importing tokens from another workspace via the Design system page respects conflicts and allows overwriting
    Given another workspace "UI Token Kit" exists with computed tokens and mode "dark" and the current workspace already defines "bg"
    When I open the fixed "Design system" page in the pages panel
    And I import tokens from workspace "UI Token Kit" via the dialog without overwriting conflicts
    Then the new computed tokens and mode "dark" exist in the current workspace while preserving the local value of "bg"

  @responsive
  Scenario: Scaled component instances with size tokens compute geometry and rescale when the token changes
    Given the agent configured size tokens with mode "compact" and a master component using those tokens
    When the agent instantiates the master component with scale 2 in base mode and in mode "compact"
    Then the scaled instances compute dimensions, stroke, gap, padding, and fontSize multiplied by 2 in the document and on the canvas
    When the agent changes font token "$sz.fs" to 20
    Then the scaled instance text in base mode automatically rescales to fontSize 40

  @responsive
  Scenario: Responsive frame with container and breakpoint tokens switches layout and visibility on resize and reverts on undo
    Given the agent configured container and breakpoint tokens and validated invalid bounds constraints
    When the agent creates responsive frame "respBoard" with width 1000 and a mobile rule below "$bp.mobile"
    Then at desktop width 1000 frame "respBoard" displays row layout, container "board", and visible child "respSide"
    When the agent resizes frame "respBoard" to width 500 crossing the breakpoint
    Then at mobile width 500 frame "respBoard" switches to column, adjusts the title to 18px, stretches "respHero", and hides "respSide"
    When the agent undoes the responsive frame resize via step_history
    Then frame "respBoard" returns to width 1000 in row layout with "respSide" visible again

  @responsive
  Scenario: Incremental updates rejecting inverted token bounds and invalid responsive rule bounds preserve the document
    Given the agent configured container and breakpoint tokens and created responsive frame "respInc"
    When the agent attempts incremental updates on "respInc" with inverted token bounds and invalid responsive rule bounds
    Then both incremental updates are rejected with actionable bounds errors
    And frame "respInc" keeps its original minWidth, maxWidth, and responsive rules unchanged

  @responsive
  Scenario: Responsive frame export to HTML, React, and Tailwind emits faithful container-type and @container rules
    Given the agent configured container and breakpoint tokens and created responsive frame "respBoard"
    When the agent exports responsive frame "respBoard" in HTML, React, and Tailwind formats
    Then the responsive frame HTML export declares container-type, container bounds, and an @container rule for 640px
    And the responsive frame React export exports responsiveCss with @container and container attributes
    And the responsive frame Tailwind export declares named @container and exports responsiveCss
