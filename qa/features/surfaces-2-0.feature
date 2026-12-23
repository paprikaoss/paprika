Feature: Release 2.0 surfaces with dedicated coverage
  As a quality engineer
  I want to cover the surfaces shipped in 2.0.0 that lacked dedicated tests
  So that regressions in these features are caught before release

  # CHANGELOG 2.0.0 entries (2026-12-18):
  # - PAP-A-090 (#666): focus mode (Ctrl+\), configurable nudge step
  #   (paprika.nudge popover), and selection colors (batch replace).
  # - PAP-A-094/053/054 (#665): combine_paths in UI, flex-grow -> layoutGrow
  #   mapping, and Grow control in the inspector.
  # - #668: about:srcdoc in desktop app previews.
  # - ADR 0026 (#664): native Vulkan on Linux desktop.
  # Code evidence: server/contract/mcp.json (combine_paths: {ids, operation, id};
  # result is a path), packages/core/src/style.ts (layoutGrow),
  # apps/web/src/editor/regions/stage.tsx (focusMode, exit pill),
  # apps/web/src/components/frontends/zoom-bar/zoom-bar.tsx (NudgeStepPopover,
  # nudge-step-trigger), properties-panel/sections/selection-colors-section.tsx
  # (selection-color-row, ColorValueField).
  # Existing coverage: nudge popover unit tests in zoom-bar.test.tsx; Go boolean
  # tests in server/internal/core/boolean_test.go. These scenarios prove the
  # end-to-end wiring.

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page

  @g4 @mcp @smoke
  Scenario: combine_paths merges two overlapping rectangles into a single path
    When the agent creates two overlapping rectangles "Union A" and "Union B"
    And the agent calls combine_paths with operation "union"
    Then a single node of type "path" remains
    And get_document_outline no longer lists the original rectangles
    When the agent calls step_history with direction "undo"
    Then the two rectangles return to the canvas

  @g4 @mcp @smoke
  Scenario: layoutGrow makes the child fill the remaining space in the frame
    When the agent creates a row frame "Grow Row" with two 100px children and layoutGrow 1 on the second
    Then the layoutGrow child measures 300px wide
    When the agent sets layoutGrow 0 on the layoutGrow child
    Then the layoutGrow child measures 100px wide

  @g4 @smoke
  Scenario: Focus mode collapses the interface and shows the exit pill
    # stage.tsx:238-263 — in focusMode, StageToolbar unmounts and a pill with the
    # exit shortcut appears; the canvas remains mounted (does not unmount).
    When I press "Control+backslash"
    Then the "Focus mode" pill appears with the "Exit" button
    And the canvas remains mounted
    When I press "Control+backslash"
    Then the "Focus mode" pill disappears

  @g4 @smoke
  Scenario: Configurable nudge step applies to arrow keys
    # NudgeStepPopover (zoom-bar.tsx) writes the step to editor-store (paprika.nudge)
    # and canvas arrow keys read the configured step (selection-ops.ts nudgePlan).
    # The default scenario (1px/Shift 10px) is already in editor-canvas-shortcuts.feature;
    # here we prove that the configured value is actually used.
    Given the node "plano" is selected
    When I set the small nudge step to 5
    And I press the right arrow once
    Then the node moves 5px to the right

  @g4 @smoke
  Scenario: Selection colors panel replaces color in batch
    # selection-colors-section.tsx aggregates colors across the selection and
    # replaces them in batch (replaceSelectionColorOps); multi-selection follows
    # canvas.e2e.test.ts ("Select" mode + Ctrl+click on layers -> multi-panel).
    When the agent creates two rectangles "Color 1" and "Color 2" with fill "#339966"
    And I enter select mode and select both nodes from the layers panel
    Then the panel shows the "Selection colors" section with "2 uses"
    When I replace the color with "#ff0000"
    Then both rectangles have fill "#ff0000"
    When the agent calls step_history with direction "undo"
    Then both rectangles revert to "#339966"

  # Desktop-only (Tauri) surfaces: not headless-executable in this environment;
  # they remain manual scenarios.
  @todo @g4
  Scenario: srcdoc previews render in the desktop app
    # #668: is_allowed_navigation in apps/desktop/src-tauri allows about:srcdoc
    # for sandboxed component preview iframes.
    # Manual: desktop app > Design system > component preview.
    Given the desktop app is running on Linux or macOS
    When I open a component preview
    Then the preview renders inside the desktop app

  @todo @g4
  Scenario: Native Vulkan is the default renderer on Linux desktop
    # ADR 0026 (#664): PAPRIKA_DESKTOP_NATIVE_GPU removed; Linux desktop exposes
    # native Vulkan rendering by default. Manual: paprika-desktop on Linux and
    # verify the renderer chip in ZoomBar.
    Given paprika-desktop is running on Linux with Vulkan available
    When I open a document
    Then the canvas renders via native Vulkan
