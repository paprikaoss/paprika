Feature: Sprites and animation — pixel mode, tools, cels, and timeline
  As a quality engineer
  I want to cover the 7 rules of the Sprites/Animation area from the inventory (qa/EXTRACTED-RULES.json)
  So that pixel editor regressions are detected before release

  # Code evidence: server/contract/mcp.json (create_sprite, paint_pixels,
  # get_pixels, set_palette, step_history); server/internal/server/mcp_sprite.go
  # (create_sprite returns spriteId/layerIds; legendAlphabet in sprite_pixels.go
  # fixes the symbol for each palette index in indexed layers); apps/web/src/
  # components/frontends/pixel-editor/* (pixel-bar, pixel-palette, pixel-timeline);
  # apps/web/src/editor/use-pixel-edit.ts (enter/exit/step) and shortcuts.ts
  # (pixelHotkeys B/E/G/I/L/U; ","/"." switch frame; Shift+A opens the timeline).
  # Behavior verified by packages/e2e/test/e2e/sprite-edit.e2e.test.ts and
  # sprite-canvas.e2e.test.ts. Tools I (eyedropper), L (line), and U (rectangle)
  # with Shift modifiers are covered in pixel-editor.test.tsx (component tests)
  # and remain outside these scenarios.

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page
    And the sprite "Hero" exists with a 4x4 grid, 2 frames, and layer "Base"

  @sprites @smoke
  Scenario: Double-clicking enters pixel mode and Esc exits
    When the agent double-clicks the sprite "Hero"
    Then pixel edit mode is visible
    And the color palette is visible
    When the agent presses the "Escape" key
    Then pixel edit mode disappears

  @sprites
  Scenario: The Done button also exits pixel mode
    When the agent double-clicks the sprite "Hero"
    And the agent clicks "Done"
    Then pixel edit mode disappears

  @sprites
  Scenario: Brush paints, eraser erases, and each Ctrl+Z undoes one operation
    When the agent double-clicks the sprite "Hero"
    And the agent paints a stroke from cell (0, 1) to cell (3, 1)
    Then frame 0 of sprite "Hero" has row 1 "1111"
    When the agent presses the "e" key and clicks cell (1, 1)
    Then frame 0 of sprite "Hero" has row 1 "1.11"
    When the agent presses the "Control+z" key
    Then frame 0 of sprite "Hero" has row 1 "1111"
    When the agent presses the "Control+z" key
    Then frame 0 of sprite "Hero" has row 1 "...."

  @sprites
  Scenario: Bucket fills the clicked region with the primary color
    When the agent double-clicks the sprite "Hero"
    And the agent clicks palette color "Color 2"
    And the agent paints a stroke from cell (0, 1) to cell (3, 1)
    Then frame 0 of sprite "Hero" has row 1 "2222"
    When the agent clicks palette color "Color 1"
    And the agent presses the "g" key and clicks cell (0, 1)
    Then frame 0 of sprite "Hero" has row 1 "1111"

  @sprites
  Scenario: Painting on a linked cel prompts before unlinking
    Given frame 0 has a red pixel at (0, 0)
    And frame 1 repeats frame 0
    When the agent double-clicks the sprite "Hero"
    And the agent presses the "." key
    And the agent clicks cell (1, 1)
    Then the dialog "This cel repeats frame 1" appears
    When the agent clicks "Unlink and paint"
    Then frame 1 of sprite "Hero" has row 0 "1..."
    And frame 1 of sprite "Hero" has row 1 ".1.."
    And frame 0 of sprite "Hero" has row 1 "...."
    And the cel link on frame 1 was removed

  @sprites @mcp
  Scenario: Editing the palette repaints all frames in a single operation
    Given frame 0 has a red pixel at (0, 0)
    And frame 1 has a red pixel at (3, 3)
    Then frame 0 of sprite "Hero" has row 0 "1..."
    And frame 1 of sprite "Hero" has row 3 "...1"
    When the agent calls set_palette changing index 1 to "#00ff00"
    Then the palette of sprite "Hero" has color "#00ff00" at index 1
    And frame 0 of sprite "Hero" has row 0 "1..."
    And frame 1 of sprite "Hero" has row 3 "...1"
    When the agent calls step_history with direction "undo"
    Then the palette of sprite "Hero" has color "#ff0000" at index 1
    And frame 0 of sprite "Hero" has row 0 "1..."

  @sprites
  Scenario: The timeline shows cels, marks linked cels, and locks/hides layers
    Given frame 0 has a red pixel at (0, 0)
    And frame 1 repeats frame 0
    When the agent double-clicks the sprite "Hero"
    Then the sprite timeline is visible
    And the timeline shows the cel "Base, frame 1"
    And the timeline shows the cel "Base, frame 2, repeats frame 1"
    When the agent clicks "Lock Base"
    Then layer "Base" is locked in the document
    When the agent clicks "Hide Base"
    Then layer "Base" is hidden in the document

  @sprites
  Scenario: Shift+A opens the animation timeline without modifying the document
    Given the document node count was recorded
    When the agent presses the "Shift+a" key
    Then the animation timeline is visible
    And the document node count did not change
    When the agent presses the "Escape" key
    Then the animation timeline disappears
