Feature: Code export — export_code, import_html, and bezels
  As a quality engineer
  I want to cover the 3 rules of the Export area from the inventory (qa/EXTRACTED-RULES.json)
  So that code exports and computed HTML imports do not regress silently

  # Evidence: server/contract/mcp.json (export_code, import_html); handlers in
  # server/internal/server/mcp.go — export_code returns code as a text block
  # (textResult); import_html with computed=true appends the warning
  # "styles were resolved from <style> rules and written inline" and returns
  # {created, version, warnings} in structuredContent (importWrite;
  # htmlcomputed_test.go covers var()/rem/:hover state in the Go parser).
  # Output markers verified in server/internal/core/render.go:
  # html -> "<!doctype html>" (l.608); react -> "export function <Component>()"
  # (ExportReactOpts, l.855); svg -> "<svg" (svgExport.go); fonts link ->
  # <link rel="stylesheet" href="https://fonts.googleapis.com/css2?...">
  # (exportfonts.go l.230/395). The fixture uses "Inter, system-ui, sans-serif".
  #
  # Rule 1 (8 presets + Custom upload + overlay-only bezel): the preset catalog
  # is the DeviceFrameKind enum in packages/core/src/schema.ts (ios-phone,
  # android-phone, ios-tablet, android-tablet, notebook, desktop-mac,
  # desktop-pc, custom); PNG/SVG/WebP upload for Custom is desktop app UI
  # (custom-bezel-dialog.tsx), outside web BDD scope. Covered here is the
  # verifiable product contract: the bezel is a canvas overlay and never leaks
  # into code exports.

  Background:
    Given the Paprika server is running with the "demo" fixture

  @export
  Scenario: export_code generates standalone HTML, React, and SVG for the "login" frame
    When the agent exports code for frame "login" in format "html"
    Then the export contains "<!doctype html>"
    And the export contains "Bem-vindo de volta"
    When the agent exports code for frame "login" in format "react"
    Then the export contains "export function"
    When the agent exports code for frame "login" in format "svg"
    Then the export contains "<svg"

  @export
  Scenario: the fonts option controls the Google Fonts link in the export
    When the agent exports code for frame "login" in format "html" with fonts "link"
    Then the export contains "fonts.googleapis.com"
    When the agent exports code for frame "login" in format "html" with fonts "none"
    Then the export does not contain "fonts.googleapis.com"

  @export
  Scenario: import_html with computed resolves styles from <style> without Chromium
    # The container uses display:flex intentionally: without it, the importer
    # flattens inline text descendants into a single text run with the container
    # style (htmlimport.go l.744 + htmlInline map — intentional canvas text model
    # behavior; the product test TestComputedHTMLParserCascade in
    # htmlcomputed_test.go also anchors on flex). Inside flex, each inline
    # element becomes its own node with computed styling.
    When the agent imports the following HTML with the style resolver:
      """
      <style>
        :root { --brand: #00aa44; font-size: 16px; }
        .card { display: flex; width: 120px; padding: 4px; color: #112233; }
        .card > span { color: var(--brand); font-size: 1.25rem; }
        .card > span:hover { color: #ff0000; }
      </style>
      <div class="card"><span>Offer</span></div>
      """
    Then the report states that styles were resolved from <style> rules
    And the imported frame has width 120
    And the text "Offer" has color "#00aa44" and size 20

  @export
  Scenario: the device frame bezel is a canvas overlay and stays out of the export
    Given frame "login" has device frame "custom" with asset "test-bezel"
    When the agent exports code for frame "login" in format "html"
    Then the export does not contain "test-bezel"
    And the export contains "Bem-vindo de volta"
