@smoke
Feature: Canvas keyboard shortcuts
  As a designer using the Paprika canvas
  I want keyboard shortcuts to behave predictably and not interfere with typing
  So that I can edit without leaving the keyboard

  # Behavior validated against apps/web/src/editor/shortcuts.ts and
  # apps/web/src/adapters/canvas-keys.ts: tool keys (V/R/T) in the "letters"
  # scope that yield to text inputs, 1px nudge / 10px Shift+nudge,
  # Esc=select parent, Enter=select children, PageUp/Down=Z reorder,
  # "Single-key shortcuts" header toggle (persisted in localStorage).
  # UI labels in the seeded app are pt-BR (apps/web/src/i18n/locales/app.ts).

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page

  Scenario: Single-key shortcuts select the tool
    When I press "V"
    Then the "Select" tool is active
    When I press "R"
    Then the "Rectangle" tool is active

  Scenario: Shortcuts do not fire inside text fields
    # Adapted to the verified flow: double-clicking a layer opens the rename
    # input ("Nome da camada", panels.e2e.test.ts). The rule covered is the same
    # — single-key shortcuts yield to input/textarea/contenteditable (TEXT_ENTRY scope).
    Given the node "plano" is selected
    And the layer rename field is focused
    When I type "r" in the focused field
    Then the "Rectangle" tool is NOT active
    And the character "r" was typed in the field

  Scenario: "Single-key shortcuts" toggle disables shortcuts and persists
    When I turn off the header toggle
    And I reload the page
    Then single-key shortcuts remain disabled

  Scenario: Arrow keys move the selection and Shift moves 10px
    Given the node "plano" is selected
    When I press the right arrow once
    Then the node moves 1px to the right
    When I press Shift+right arrow
    Then the node moved another 10px to the right
    And a single Ctrl+Z undoes only the last move

  Scenario: Esc selects parent and Enter selects children
    Given the frame "login" has children on the canvas
    And the child "Título" is selected
    When I press "Esc"
    Then the frame "login" becomes selected
    When I press "Enter"
    Then the child "Título" becomes selected

  Scenario: Page Up and Page Down reorder Z one step at a time
    Given the frame "login" has three or more stacked children
    And the child "Campo Senha" is selected
    When I press "Page Down"
    Then "Campo Senha" moves down one step in Z order
    And the operation counts as a single undo step
