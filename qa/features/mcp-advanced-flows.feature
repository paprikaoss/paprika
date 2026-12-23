Feature: Advanced MCP agent flows on the canvas
  As a user working with a design agent over MCP
  I want auto-placement, diagrams, reference fitting, and path tools to work predictably and reversibly
  So that I can compose complex screens without accidental overlaps or silent regressions

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page

  @mcp-advanced
  Scenario: create_nodes with place positions without overlap and warns on intentional overlap
    When the agent creates frames using place modes free, right, and below
    Then the new frames are positioned without overlapping each other or existing content
    When the agent creates an intentionally overlapping frame with place none
    Then the MCP response includes an overlap warning with a suggested free spot

  @mcp-advanced
  Scenario: draw_diagram creates a flowchart with connectors and relayout reorganizes in a single undo step
    When the agent calls draw_diagram with shapes and elbow and straight connectors
    Then the shapes and connectors appear on the canvas with the elbow routing around the obstacle
    When the agent calls draw_diagram with relayout true moving a shape
    Then the shape and connectors update in a single history step
    When the agent undoes the relayout via step_history
    Then the diagram shape returns to its pre-relayout position

  @mcp-advanced
  Scenario: fit_to_reference measures deterministic IoU, converges on improvement, and does not overwrite when worse
    Given a fitting frame exists with a rectangle misaligned relative to the reference
    When the agent calls fit_to_reference with the reference image
    Then the fit is applied improving rendered IoU deterministically
    Given a clipped frame exists whose adjustment would worsen rendered IoU
    When the agent calls fit_to_reference on the clipped rectangle
    Then fit_to_reference does not overwrite the document when the change worsens the fit

  @mcp-advanced
  Scenario: create_shape_path, round_path_corners, and normalize_paths transform paths with undo
    When the agent creates a star and a polygon with create_shape_path
    Then both nodes are created as paths and displayed on the canvas
    When the agent rounds the polygon corners with round_path_corners
    Then the polygon path contains arcs and undo restores the sharp corners
    When the agent normalizes offset paths with normalize_paths
    Then the path bounding box hugs the ink, viewBox paths are skipped, and undo restores the original box
