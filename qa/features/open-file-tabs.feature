Feature: Open-file tabs strip, quick switcher, and overview X link
  As a designer working across multiple workspaces and component libraries
  I want an open-file tabs strip with quick switching, per-tab session state, and an official X link on the overview screen
  So that I can switch files smoothly without losing context and discover Paprika community updates safely

  # Code evidence:
  # - PR #772: apps/web/src/components/frontends/file-tabs/file-tabs.tsx,
  #   apps/web/src/editor/open-tabs-store.tsx,
  #   apps/web/src/editor/regions/file-tabs.tsx,
  #   apps/web/src/editor/editor.tsx (TabSessionSync + EditorHeaderChrome),
  #   apps/web/src/editor/regions/canvas.tsx (initialView / onViewChange),
  #   apps/web/src/adapters/file-tabs.ts,
  #   apps/web/src/i18n/locales/frontends/fileTabs.ts.
  # - PR #773: apps/web/src/components/frontends/overview/sidebar.tsx,
  #   apps/web/src/overview/overview-container.tsx (paprikaXUrl = "https://x.com/paprikaoss"),
  #   apps/web/src/i18n/locales/frontends/overview.ts.

  Background:
    Given the Paprika server is running with the "demo" fixture

  @tabs
  Scenario: Opening and switching multiple workspace and library tabs updates the strip, URL, and canvas
    Given additional workspace "Mobile App" and component library "UI Kit" exist for tab testing
    And the canvas is open on the home page
    Then the open-file tab strip shows "Demo Paprika" as the active tab
    When I open workspace "Mobile App" from the tab quick switcher
    Then the URL and tab strip switch to "Mobile App" while keeping "Demo Paprika" open
    And the canvas displays the workspace "Mobile App"
    When I open library "UI Kit" from the tab quick switcher
    Then the tab strip shows library tab "UI Kit" as active
    When I click the open-file tab "Demo Paprika"
    Then the URL and tab strip switch back to "Demo Paprika" with its canvas nodes visible
    When I cycle open-file tabs forward and backward with keyboard shortcuts
    Then cycling forward activates "Mobile App" and cycling backward returns to "Demo Paprika"
    When I toggle focus mode on and off in the editor
    Then the open-file tab strip hides in focus mode and reappears when focus mode ends

  @tabs
  Scenario: Closing background, active, and final open-file tabs activates the neighbor and returns to overview
    Given additional workspace "Mobile App" and component library "UI Kit" exist for tab testing
    And the open-file tab strip has "Demo Paprika", "Mobile App", and library "UI Kit" open with "Mobile App" active
    When I close the background open-file tab "UI Kit" via its close button
    Then "UI Kit" is removed from the tab strip while "Mobile App" stays active
    When I close the active open-file tab with Alt+W
    Then "Mobile App" is removed from the tab strip and "Demo Paprika" becomes active
    When I close the active open-file tab with Alt+W
    Then the browser returns to the overview screen with no persisted open tabs

  @tabs
  Scenario: Switching between open-file tabs preserves per-tab active page, selection, and zoom state
    Given additional workspace "Mobile App" exists for tab testing
    And the canvas is open on the home page
    When I select node "login" and zoom in on "Demo Paprika"
    And I open workspace "Mobile App" from the tab quick switcher
    And I create and activate a second page in "Mobile App"
    And I click the open-file tab "Demo Paprika"
    Then "Demo Paprika" restores node "login" as selected and preserves its zoom level
    When I click the open-file tab "Mobile App"
    Then "Mobile App" restores its second page as active

  @tabs
  Scenario: Quick switcher filters workspaces and libraries, jumps to a match with Enter, and dismisses with Escape
    Given additional workspace "Mobile App" and component library "UI Kit" exist for tab testing
    And the canvas is open on the home page
    When I open the tab quick switcher
    Then the quick switcher search field is focused and marks "Demo Paprika" as open
    When I type "NonexistentFile" into the quick switcher filter
    Then the quick switcher shows the empty state with no matches
    When I press Escape to clear the filter and dismiss the quick switcher
    Then the quick switcher closes without leaving "Demo Paprika"
    When I open the tab quick switcher, filter for "Mobile", and press Enter
    Then the URL and tab strip switch to "Mobile App" while keeping "Demo Paprika" open

  @tabs
  Scenario: Open-file tabs survive page reload with ID-only storage and expose accessible keyboard navigation
    Given additional workspace "Mobile App" and component library "UI Kit" exist for tab testing
    And the open-file tab strip has "Demo Paprika", "Mobile App", and library "UI Kit" open with "Mobile App" active
    Then persisted open-file tabs store only opaque IDs without names or session snapshots
    When I reload the editor page
    Then the open-file tab strip restores "Demo Paprika", "Mobile App", and library "UI Kit" with "Mobile App" active
    And the tab strip exposes accessible navigation semantics and roving keyboard navigation with Delete close

  @tabs
  Scenario: Overview sidebar displays the official X (@paprikaoss) link with safe external attributes
    Given I am on the overview screen
    Then the overview sidebar displays the official X link for "@paprikaoss" pointing to "https://x.com/paprikaoss" with safe external attributes
