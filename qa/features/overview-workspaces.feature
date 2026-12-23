Feature: Workspace overview
  As a Paprika user
  I want to manage my workspaces from the overview screen
  So that I can open, rename, organize, and delete documents safely

  # Docs vs code divergence (QA finding, 2026-12-18):
  # docs/en-US/canvas.md:15 says "Click a card to select it, or double-click (or press Enter)
  # to open", but actual behavior (canvas.e2e.test.ts:1138) opens on a SINGLE click.
  # The specs below follow observable behavior; the docs need updating.

  Background:
    Given the Paprika server is running with the "demo" fixture
    And there are workspaces in the database

  @overview @smoke
  Scenario: Single click on a card opens the workspace on the canvas
    Given I am on the overview screen
    When I click the workspace card "Demo Paprika"
    Then the canvas opens at /w/<workspaceId>

  @overview @smoke
  Scenario: F2 renames the focused workspace
    Given I am on the overview screen
    And the workspace card "Demo Paprika" is focused
    When I press F2
    And I type "Renamed Demo" and confirm
    Then the card shows "Renamed Demo"
    And the API lists the workspace with the new name

  @overview @smoke
  Scenario: Delete requires confirmation by typing the name
    Given a workspace "To delete" exists
    And I am on the overview screen
    And the workspace card "To delete" is focused
    When I press Delete on the focused card
    Then a confirmation dialog is displayed
    When I cancel
    Then the workspace still exists
    When I repeat Delete and type the name to confirm
    Then the workspace is deleted

  @overview @smoke
  Scenario: The sole remaining workspace cannot be deleted
    Given there is only one workspace in the database
    When I try to delete it via the API using DELETE /api/workspaces/<id>
    Then the operation is rejected with 409

  @overview @smoke
  Scenario: Atomic import never leaves an orphan workspace
    Given I send an invalid SVG import to POST /api/workspaces/import
    Then the import fails with 400
    And no partial workspace is created in the database

  @overview @smoke
  Scenario: All/Favorites/Archived filter
    Given I am on the overview screen
    And there are favorited and archived workspaces
    When I enable the workspace filter "Favorites"
    Then only favorited workspaces are displayed
    When I enable the workspace filter "Archived"
    Then only archived workspaces are displayed

  # Isolated server with a plaintext SQLite database where a second workspace has
  # an image node referencing a missing asset ($gone), reproducing the corruption
  # covered by server/internal/server/store_invalid_test.go in a real browser.
  @overview
  Scenario: Damaged workspace shows Damaged card with restricted menu
    Given a workspace has a corrupted document
    Then the card displays the "Damaged" state with an error preview
    And opening and drag-and-drop are disabled
    And the restricted menu offers Export stored JSON, Archive/Restore, and Delete

  @overview
  Scenario: delete_workspace via MCP requires a scoped single-use token and protects the last workspace
    Given a workspace "Disposable workspace" exists
    When the agent requests delete_workspace without a token for "Disposable workspace"
    Then MCP returns a single-use confirmation token and keeps the workspace
    When the agent tries to reuse that token on another workspace
    Then deletion with a token from another scope is rejected
    When the agent confirms delete_workspace with the issued token
    Then the workspace "Disposable workspace" is deleted and reusing the token fails
    When the agent tries to delete the only remaining workspace via MCP
    Then deleting the last workspace via MCP is rejected

  @overview
  Scenario: set_workspace_cover accepts a valid PNG image and rejects SVG
    When the agent sets a valid PNG image as the active workspace cover via set_workspace_cover
    Then the workspace cover is saved and served as image/png
    When the agent tries to set an SVG as the active workspace cover via set_workspace_cover
    Then MCP rejects the SVG as a cover
