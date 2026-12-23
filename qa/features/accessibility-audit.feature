Feature: Accessibility audit across screens
  As a quality engineer
  I want to run automated accessibility audits on the main screens
  So that WCAG violations do not reach production

  # Code evidence:
  # - axe-core is injected into the page as a script (devDep of @paprika/bdd);
  #   tags wcag2a/2aa/21a/21aa, assertions restricted to serious/critical impact.
  # - Canvas status region: apps/web/src/components/ui/connection-status.tsx
  #   (role="status", mounted in editor-header) — screen readers announce
  #   connection state without stealing focus.
  # - <html lang>: apps/web/src/routes/__root.tsx:34 sets
  #   document.documentElement.lang = i18n.resolvedLanguage; the app runs in
  #   pt-BR in tests (pt-BR labels verified across the remaining BDD scenarios).
  # - Reflow (WCAG 1.4.10): content reorganizes in a narrow viewport without
  #   horizontal scrolling; overview is the surface with a responsive grid.
  # The e2e suite already covers manual WCAG contrast (a11y.e2e.test.ts); this
  # feature complements it with automated audits + lang + status region + reflow.

  # Strict axe-core audit (WCAG 2.0/2.1 A+AA, serious/critical impact).
  # The 4 label-content-name-mismatch bugs (BUG-1..BUG-4 in qa/BUGS-ENCONTRADOS.md)
  # were fixed and these scenarios now block regressions in `pnpm test:bdd`.
  @a11y @smoke
  Scenario: Overview screen has no serious accessibility violations
    Given I am on the overview screen
    When I run the axe audit on the page
    Then there are no "serious" or "critical" impact violations

  @a11y @smoke
  Scenario: Canvas has no serious accessibility violations
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page
    When I run the axe audit on the page
    Then there are no "serious" or "critical" impact violations

  @a11y @smoke
  Scenario: Canvas lang attribute matches the app locale
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page
    Then the html element has lang "pt-BR"

  @a11y @smoke
  Scenario: Overview lang attribute matches the app locale
    Given I am on the overview screen
    Then the html element has lang "pt-BR"

  @a11y @smoke
  Scenario: Canvas exposes a live status region for screen readers
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page
    Then there is at least one role="status" region on the page

  @a11y @smoke
  Scenario: Overview adapts to a narrow viewport without horizontal scrolling
    # WCAG 1.4.10 (reflow): at 500x800 content reorganizes into a column without
    # requiring two-dimensional scrolling.
    Given I am on the overview screen
    When I resize the viewport to 500x800
    Then the page has no horizontal scroll
    When I restore the original viewport
    Then the page fits normally again
