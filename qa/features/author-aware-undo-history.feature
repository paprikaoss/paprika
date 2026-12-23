@smoke
Feature: Author-aware history and undo
  As a designer working on a shared canvas with MCP agents
  I want my Ctrl+Z to only undo my own actions
  So that I do not accidentally lose the agent's work

  # Behavior validated against packages/e2e/test/e2e/history-undo.e2e.test.ts:
  # pt-BR toasts ("Desfeito: mover", "Nada seu para desfazer…", "Desfeito o seu
  # passo: mover. N passos de agentes mais recentes foram mantidos."), panel with
  # Ctrl+H, "Mine only" ("Só meus") filter, "Step actions" ("Ações do passo") menu
  # and destructive confirmation dialog ("Desfazer um passo do <agent>?"). The BDD
  # agent connects as "bdd-agent". Footprint conflict: Ctrl+Z after a newer step on
  # the same node -> toast explaining the conflict and nothing is undone (version unchanged).

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open with an active MCP agent connection

  Scenario: Ctrl+Z undoes the human's last step
    Given the human moved the node "plano" with a keyboard arrow
    When I press "Ctrl+Z"
    Then the node "plano" returns to its original position
    And the toast shows "Undone: move"

  Scenario: Ctrl+Z never undoes an agent step
    Given the human moved the node "login" with a keyboard arrow
    And the MCP agent made 2 edits to the node "plano"
    When I press "Ctrl+Z"
    Then the node "login" returns to its original position
    And the agent edits to the node "plano" remain
    And the toast shows "2 newer agent steps were kept"

  Scenario: Undoing an agent step from the panel asks for confirmation
    Given the MCP agent made 1 edit to the node "plano"
    And the history panel is open
    When I open the agent step menu and choose "Undo this step"
    Then a destructive confirmation dialog is displayed
    When I confirm
    Then the agent step is undone
    And the step is marked as undone in the panel

  Scenario: "Mine only" filter in the history panel
    Given the human moved the node "login" with a keyboard arrow
    And the MCP agent made 1 edit to the node "plano"
    And the history panel is open
    When I enable the "Mine only" filter
    Then only human steps are listed

  Scenario: Footprint conflict blocks selective undo
    Given the human moved the node "login" with a keyboard arrow
    And a newer agent step touched the same node
    When I press "Ctrl+Z"
    Then nothing is undone
    And the toast explains the footprint conflict
    And the node "login" remains as the agent left it

  # Validated against two real `paprika serve --team` instances coupled to the
  # stdio loopback sidecar (see packages/bdd/src/steps/team.ts).
  Scenario: Team peer edits do not become history steps
    Given two Paprika team instances with Ana and Bruno connected to the same workspace
    And Ana has the shared workspace open on the canvas
    When Bruno edits the "login" node remotely
    Then Ana sees the updated node on the canvas
    And Ana's history panel does not list Bruno's edit
    And local Ctrl+Z does not revert the peer's edit
