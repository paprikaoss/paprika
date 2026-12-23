Feature: Components, Design System, and Libraries (RF-03)
  As a designer or MCP agent using Paprika
  I want to create components with instances and overrides, manage tokens and rules on the Design system page, and share libraries
  So that the design system stays consistent across screens and workspaces

  # Code evidence: server/contract/mcp.json (create_component, create_instance,
  # detach, propose_tokens, set_tokens, set_design_rules, get_design_system,
  # create_library, publish_library, search_components, load_library);
  # server/internal/server/http.go (DELETE /api/workspaces/:id -> 409 with loadedBy);
  # apps/web/src/components/frontends/pages-panel/pages-panel.tsx (fixed Design system entry);
  # apps/web/src/components/frontends/design-system/design-system-page.tsx and rule-editor.tsx.

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page

  @design-system
  Scenario: Create component and instance via MCP and propagate master edits
    When the agent creates component "DS Button" with text "Save" and fill "#3355ff"
    And the agent instantiates component "DS Button" as "Action Button"
    Then instance "Action Button" appears on the canvas linked to component "DS Button"
    When the agent changes the master component fill to "#14532d" and text to "Confirm"
    Then instance "Action Button" receives fill "#14532d" and text "Confirm"

  @design-system
  Scenario: Instance child override is preserved when master changes and detach unlinks the instance
    Given component "DS Button" with text "Save" and fill "#3355ff" and instance "Override Button" exist
    When the agent overrides the instance child text to "Send" and color to "#fef08a"
    And the agent changes the master component text to "Confirm" and font size to 20
    Then the instance child preserves text "Send" and color "#fef08a" and inherits fontSize 20
    When the agent runs detach on instance "Override Button"
    And the agent changes the master component fill to "#7c2d12"
    Then the detached instance becomes an independent frame and does not receive fill "#7c2d12"

  @design-system
  Scenario: Fixed Design system page cannot be renamed or deleted and displays tokens and rules
    Given the agent configured color token "brand.accent" with "#c43d27" and rule "ds-colors" in the design system
    When I open the fixed "Design system" page in the pages panel
    Then the "Design system" entry cannot be renamed or deleted
    And the "Design system" page displays token "brand.accent" and rule "ds-colors" without creating document nodes

  @design-system
  Scenario: Creating and saving a design system rule via the UI persists in the document and API
    When I open the fixed "Design system" page in the pages panel
    And I create and save a rule via the UI with text "Use only semantic tokens for background colors" and check token-only
    Then rule "Use only semantic tokens for background colors" appears listed on the "Design system" page with check token-only
    And rule "Use only semantic tokens for background colors" persists in the document and is returned by get_design_system

  @design-system
  Scenario: propose_tokens parses CSS, Tailwind, and DTCG without writing and rejects filesystem paths
    When the agent calls propose_tokens for CSS, Tailwind, and DTCG JSON
    Then propose_tokens returns valid proposals for all 3 formats without modifying the document
    When the agent calls propose_tokens with filesystem paths "/etc/passwd" and "../tokens.json"
    Then propose_tokens rejects the filesystem paths with an error

  @design-system
  Scenario: set_tokens with $name and theme mode reflects in get_design_system and the Design system page
    When the agent sets color token "brand.primary" to "#c43d27" in collection "brand" with mode "dark" "#ff7a5c"
    And the agent creates a rectangle using token "$brand.primary" as fill
    Then get_design_system returns token "brand.primary" with value "#c43d27", collection "brand", and mode "dark" "#ff7a5c"
    When I open the fixed "Design system" page in the pages panel
    Then the "Design system" page displays token "brand.primary" with the "dark" mode column

  @design-system
  Scenario: Library lifecycle — publish, search, load, instantiate, and reject deletion while in use
    Given the agent created and published library "Brand Kit BDD" with component "Primary Button"
    When the agent searches "button" with search_components
    Then search_components finds component "Primary Button" from library "Brand Kit BDD"
    When the agent loads library "Brand Kit BDD" into workspace "Consumer App" and instantiates "Primary Button"
    Then workspace "Consumer App" displays the library instance with a read-only copy
    When I try to delete library "Brand Kit BDD" while it is loaded
    Then library deletion is rejected with 409 listing "Consumer App" in loadedBy
