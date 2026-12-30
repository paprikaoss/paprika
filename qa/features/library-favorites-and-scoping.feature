Feature: Component library favorites and project scoping (v2.4)
  As a designer or MCP agent organizing design systems in Paprika
  I want to favorite component libraries and scope libraries to specific projects
  So that frequently used kits stay prioritized and project-only kits remain isolated to their project's workspaces

  # Code evidence:
  # - PR #753: server/internal/server/libraries.go (SetLibraryFavorited),
  #   server/internal/server/libraries_http.go (POST/DELETE /api/libraries/:id/favorite),
  #   server/internal/server/libraries_mcp.go (manage_library action favorite/unfavorite),
  #   apps/web/src/components/frontends/overview/{overview,library-item,model,sidebar}.tsx,
  #   apps/web/src/components/frontends/library-load/library-load-dialog.tsx,
  #   apps/web/src/adapters/libraries.ts (toLoadableLibraries favorite-first sort).
  # - PR #754: server/internal/server/libraries.go (CreateLibraryInFolder, checkLibraryScope,
  #   listLibraries, MoveToNewLibraryInFolder),
  #   server/internal/server/libraries_http.go (POST /api/libraries, POST /api/libraries/:id/folder,
  #   403 on out-of-scope load/instantiate),
  #   server/internal/server/libraries_mcp.go (create_library folderId, list_libraries all/folderId,
  #   manage_library action move),
  #   apps/web/src/components/frontends/overview/{overview,library-item,sidebar}.tsx.

  Background:
    Given the Paprika server is running with the "demo" fixture

  @libraries-v24
  Scenario: Favorite and unfavorite a component library via MCP and HTTP without polluting undo history
    Given a published component library "Brand Kit v24" with component "Brand Button" exists
    When the agent favorites library "Brand Kit v24" via MCP
    Then library "Brand Kit v24" is reported as favorited in MCP and HTTP listings
    And favoriting library "Brand Kit v24" did not add undo history entries
    When library "Brand Kit v24" is unfavorited via HTTP and favorited again via HTTP
    Then library "Brand Kit v24" is reported as favorited in MCP and HTTP listings
    And invalid library favorite requests are rejected over HTTP and MCP

  @libraries-v24
  Scenario: Favorite libraries filter in overview, persist across reload, and sort first in Load library dialog
    Given a published component library "Alpha Components" with component "Alpha Pill" exists
    And a published component library "Zeta Components" with component "Zeta Badge" exists
    When I open the libraries overview and favorite library "Zeta Components" from its card
    Then filtering the libraries overview by Favorites shows only "Zeta Components"
    And the sidebar Favorites view lists library "Zeta Components" even after reloading the browser
    When I open the load library dialog in workspace "Demo Paprika"
    Then "Zeta Components" appears before "Alpha Components" with a favorite indicator
    When I unfavorite library "Zeta Components" from the libraries overview
    Then library "Zeta Components" is no longer favorited in the UI or API

  @libraries-v24
  Scenario: Project-scoped library is usable inside its project and isolated from other projects and root workspaces
    Given projects "Project Alpha" and "Project Beta" exist with workspaces "Alpha App" and "Beta App"
    And a published library "Alpha Kit" scoped to project "Project Alpha" with component "Alpha CTA" exists
    And a published component library "Shared Kit" with component "Shared Badge" exists
    Then workspace "Alpha App" can list, search, load, and instantiate "Alpha CTA" from library "Alpha Kit"
    And workspaces "Beta App" and "Demo Paprika" cannot see "Alpha Kit" in library listings or component search
    And workspaces "Beta App" and "Demo Paprika" are rejected when loading or instantiating "Alpha Kit" over MCP and HTTP
    And MCP list_libraries with all or folderId for "Project Alpha" still discovers "Alpha Kit"

  @libraries-v24
  Scenario: Moving a workspace into and out of a project updates access while preserving existing loads and deletion protection
    Given projects "Project Alpha" and "Project Beta" exist with workspaces "Alpha App" and "Beta App"
    And workspace "Mover App" exists in project "Project Beta"
    And a published library "Alpha Kit" scoped to project "Project Alpha" with component "Alpha CTA" exists
    When workspace "Mover App" moves into project "Project Alpha"
    Then workspace "Mover App" can list and load library "Alpha Kit"
    When workspace "Mover App" moves back to project "Project Beta"
    Then workspace "Mover App" keeps its loaded library "Alpha Kit" and can still instantiate "Alpha CTA"
    And deleting library "Alpha Kit" is rejected with 409 listing "Mover App"
    When workspace "Mover App" unloads library "Alpha Kit"
    Then workspace "Mover App" can no longer see or reload library "Alpha Kit"

  @libraries-v24
  Scenario: Un-scoping and re-scoping a library updates availability and preserves deletion protection
    Given projects "Project Alpha" and "Project Beta" exist with workspaces "Alpha App" and "Beta App"
    And a published library "Alpha Kit" scoped to project "Project Alpha" with component "Alpha CTA" exists
    When the agent un-scopes library "Alpha Kit" to global via MCP
    Then workspace "Beta App" can list and load library "Alpha Kit"
    When library "Alpha Kit" is scoped back to project "Project Alpha" via HTTP
    Then workspace "Beta App" keeps its loaded library "Alpha Kit" while "Demo Paprika" is blocked with 403
    And deleting library "Alpha Kit" is rejected with 409 listing "Beta App"

  @libraries-v24
  Scenario: Moving workspace pages into a new library inherits the source project scope and supports global override
    Given projects "Project Alpha" and "Project Beta" exist with workspaces "Alpha App" and "Beta App"
    And workspace "Alpha App" has component pages "Buttons Page" and "Icons Page"
    When the agent extracts page "Buttons Page" from "Alpha App" into a new library "Alpha Extracted" with default scope
    Then library "Alpha Extracted" is scoped to project "Project Alpha" and loaded in "Alpha App"
    When the agent extracts page "Icons Page" from "Alpha App" into a new library "Global Extracted" with global scope
    Then library "Global Extracted" is global and visible to workspace "Beta App"
    And extracting a page from "Alpha App" into project "Project Beta" is rejected

  @libraries-v24
  Scenario: Overview and Load library UI show project scope badges, project libraries section, and scope move controls
    Given projects "Project Alpha" and "Project Beta" exist with workspaces "Alpha App" and "Beta App"
    And a published library "Alpha Kit" scoped to project "Project Alpha" with component "Alpha CTA" exists
    And a published component library "Shared Kit" with component "Shared Badge" exists
    When I open the libraries overview
    Then library card "Alpha Kit" shows the project badge "Project Alpha" and "Shared Kit" shows no project badge
    When I select project "Project Alpha" in the overview sidebar
    Then the project libraries section shows "Alpha Kit" and omits "Shared Kit"
    When I open the load library dialog in workspace "Alpha App"
    Then the load library dialog lists "Alpha Kit" with scope "Project Alpha" alongside "Shared Kit"
    When I open the load library dialog in workspace "Beta App"
    Then the load library dialog lists "Shared Kit" and omits "Alpha Kit"
    When I move library "Alpha Kit" to no project from the libraries overview card menu
    Then library "Alpha Kit" is global in the API and appears in the load library dialog for "Beta App"
