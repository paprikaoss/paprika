@smoke
Feature: Spacing handles (padding and gap)
  As a designer adjusting the spacing of an auto-layout frame
  I want to edit padding and gap by dragging the spacing bars
  So that I can tune layout without opening the inspector

  # Behavior validated against apps/web/src/components/frontends/canvas/
  # overlays/spacing-handles.tsx + gestures/spacing-handle.ts (1:1 drag in px,
  # Alt equalizes all four sides) and e2e spec handle-hints.e2e.test.ts
  # ([data-spacing="padding-top"], [data-spacing="gap-0"], hint "Padding superior").
  # Each scenario creates a controlled frame (padding 0, gap 0, 2 children) via the
  # MCP agent — the Background selects that frame.

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open with an auto-layout frame selected

  Scenario: Padding bar edits the dragged side
    When I drag the top padding bar by 12px
    Then the frame top padding is 12
    And the other three sides remain 0

  Scenario: Alt equalizes all four sides
    When I hold Alt and drag the top padding bar by 8px
    Then all four padding sides are 8

  Scenario: Drag commit is a single undo step
    When I drag the top padding bar by 10px
    And I press "Ctrl+Z"
    Then padding returns to its original value in a single undo

  Scenario: Click without drag writes nothing
    When I click the padding bar without dragging
    Then the document version does not change

  Scenario: Gap bar edits layout.gap
    When I drag the gap bar to the right by 6px
    Then the frame layout.gap is 6

  Scenario: Bars are hidden on a locked frame or component instance
    Given the selected frame is locked
    Then the spacing bars are not displayed
    Given the selected node is a component instance
    Then the spacing bars are not displayed
