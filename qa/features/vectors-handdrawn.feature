Feature: Advanced vectors, vector point snapping, and hand-drawn style
  As a designer or MCP agent creating illustrations and diagrams in Paprika
  I want to mirror nodes, combine regions with shape_builder, edit vector networks,
  apply deterministic hand-drawn styling, and rely on vector and half-pixel snapping
  So that I can produce precise vector artwork with atomic undo and faithful export

  # Contract and code references:
  # - PR #744: mirror_nodes, shape_builder, and vector networks (path.network)
  #   packages/core/src/mirror.ts, shapeBuilder.ts, vectorNetwork.ts, server/contract/mcp.json
  # - PR #741: vector point / half-pixel snapping and hand-drawn style (handDrawn, roughness)
  #   packages/core/src/sketch.ts, style.ts, apps/web/src/components/frontends/canvas/snap.ts,
  #   gestures/path-edit.ts, overlays/path-edit.tsx

  Background:
    Given the Paprika server is running with the "demo" fixture

  @vectors @mcp
  Scenario: mirror_nodes mirrors an arc path and row frame order horizontally in a single undo
    Given the canvas is open on the home page
    When the agent creates an arc path with rotation and an ordered row frame for mirroring
    And the agent calls mirror_nodes horizontally on the path and frame in a single call
    Then the mirrored path has inverted arc geometry, negated rotation, and reflected position in the document
    And the row frame children have their order reversed in the document
    When the agent calls step_history with direction "undo"
    Then the path and row frame fully restore their original geometry, positions, rotation, and order

  @vectors @mcp
  Scenario: mirror_nodes creates a vertically mirrored copy with gap and reverts on undo
    Given the canvas is open on the home page
    When the agent creates an asymmetric path for a vertical mirrored copy
    And the agent calls mirror_nodes vertically with copy and gap 16
    Then the vertically mirrored copy appears positioned below with inverted geometry in the document and on the canvas
    When the agent calls step_history with direction "undo"
    Then the vertically mirrored copy is removed from the document and canvas

  @vectors @mcp
  Scenario: shape_builder inspects regions, subtracts overlap, and merges adjacent regions with undo
    Given the canvas is open on the home page
    When the agent creates two overlapping rectangles for shape_builder
    And the agent inspects the regions via shape_builder
    Then shape_builder reports 3 elementary regions without modifying the document
    When the agent subtracts the center region and merges the remaining ones via shape_builder
    Then the vector result replaces the original rectangles in the document and on the canvas
    When the agent calls step_history with direction "undo"
    Then the two original shape_builder rectangles return to the document and canvas
    When the agent merges two adjacent regions preserving the sources via shape_builder
    Then the newly merged path coexists with the original rectangles and is removed on undo

  @vectors @mcp
  Scenario: Vector network with shared vertices, tangents, and closed region persists, renders, and exports SVG
    Given the canvas is open on the home page
    When the agent creates a vector network with a closed region, T-junction, and Bezier curve
    Then the vector network persists vertices, segments, and region with a compiled path in the document and on the canvas
    When the agent updates the vector network vertices
    Then the compiled path and dimensions of the vector network are recalculated in the document
    And export_code in SVG for the vector network preserves the compiled geometry
    And the agent receives an error when sending a vector network with an invalid segment index

  @vectors @mcp
  Scenario: Hand-drawn style persists on shapes, connectors, and paths, renders deterministically, and reverts on undo
    Given the canvas is open on the home page
    When the agent creates a diagram and a path with hand-drawn style and configured roughness
    Then the document persists handDrawn and roughness on the shapes, connector, and path
    And the canvas and SVG export_code render deterministic organic curves for the hand-drawn style
    When the agent disables hand-drawn style on the path and undoes with step_history
    Then the path restores its previous hand-drawn style in the document and on the canvas

  @vectors
  Scenario: Vector point snapping aligns to edges with guides and applies half-pixel grid on odd strokes
    Given a dedicated page exists with a reference rectangle and a 1px-stroke path
    When I enter path point editing on the canvas
    And I drag a path anchor close to the reference rectangle edge
    Then alignment guides appear during the drag and the anchor snaps to the rectangle edge
    When I drag the 1px-stroke path anchor to a free position without alignment
    Then the coordinate saved on the path follows the half-pixel grid
    When I disable snap in the zoom bar and drag the anchor near the reference edge
    Then alignment guides do not appear during the drag with snap disabled
