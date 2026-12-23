Feature: Release 2.1 and 2.2 surfaces with dedicated coverage
  As a quality engineer
  I want to cover the surfaces shipped in v2.1 and v2.2 end to end
  So that visual, model, and collaboration regressions are detected

  # Contract and code references (v2.1.0 and v2.2.0):
  # - PAP-A-102: blendMode and multiple fills per node (packages/core/src/style.ts)
  # - PAP-A-103: image fills, tile patterns, and procedural noise
  # - PAP-A-104: 3D transforms (rotateX, rotateY, translateZ, backfaceVisible) and perspective
  # - Advanced typography: fontAxes, fontFeatures, italic fontStyle, and lineHeight "auto"
  # - PAP-A-116: pixel art v2.2 (transform_pixels, sprite as component, groups, and .ase round-trip)
  # - PAP-A-076: overview top header (brand, version, MCP status)
  # - PAP-A-044: related pins and automatic region snapshots
  # - PAP-A-069 / RF-01: shape-to-frame conversion (convert_to_frame) with exact undo

  Background:
    Given the Paprika server is running with the "demo" fixture

  @v22 @mcp
  Scenario: Multiple fills and blendMode persist, render on canvas, and appear in export_code
    Given the canvas is open on the home page
    When the agent creates a card "Blend Card" with multiple fills and blendMode "multiply"
    Then node "Blend Card" persists multiple fills and blendMode "multiply" in the document
    And the canvas renders node "Blend Card" with mixBlendMode "multiply" and fill layers
    When the agent exports node "Blend Card" in HTML and Tailwind
    Then the exports preserve the node's blendMode and fill layers

  @v22 @mcp
  Scenario: Tiled image fills and procedural noise render without errors
    Given the canvas is open on the home page
    When the agent registers a texture and creates a card "Texture Card" with a tiled image fill and procedural noise
    Then node "Texture Card" persists the image and noise fills in the document
    And the canvas renders node "Texture Card" with pattern repeat and without page errors

  @v22 @mcp
  Scenario: 3D transforms and frame perspective apply styles on canvas and revert on undo
    Given the canvas is open on the home page
    When the agent creates a flat stage "Stage 3D" with child "Card 3D"
    And the agent applies perspective 800 and 3D rotation to "Stage 3D" and "Card 3D"
    Then the canvas applies 800px perspective to "Stage 3D" and a 3D transform to "Card 3D"
    When the agent calls step_history with direction "undo"
    Then the perspective on "Stage 3D" and the 3D transform on "Card 3D" are reverted

  @v22 @mcp
  Scenario: Advanced typography configures variable axes, OpenType features, and lineHeight auto
    Given the canvas is open on the home page
    When the agent creates a text "Variable Heading" with variable axes, OpenType features, and lineHeight "auto"
    Then node "Variable Heading" persists fontAxes, fontFeatures, italic, and lineHeight "auto" in the document
    And the canvas renders node "Variable Heading" with font variation settings, OpenType features, and normal line-height

  @v22 @mcp
  Scenario: Pixel art v2.2 transforms pixels, becomes an instantiated component, and joins a group
    Given the canvas is open on the home page
    When the agent creates a v2.2 sprite "Emblem" and applies transform_pixels outline and shift
    Then the transformed pixels of sprite "Emblem" reflect the shifted outline
    When the agent turns sprite "Emblem" into a component, instantiates it, and groups it with another sprite
    Then the instance of sprite "Emblem" tracks new paintings on the master and remains in the group

  @v22 @mcp
  Scenario: Pixel art v2.2 exports and reimports an Aseprite file faithfully
    Given the canvas is open on the home page
    When the agent creates a sprite "Knight" with layers, group, and slice and performs an Aseprite round-trip
    Then the reimported sprite appears on the canvas preserving layers, blendMode, groups, and slices

  @v22
  Scenario: Overview top header displays brand, version, and MCP status
    Given I am on the overview screen
    Then the overview header displays the "Paprika" brand, version, and MCP status
    And the sidebar footer does not duplicate version, language, or theme
    When I open the MCP status and version dialogs from the overview header
    Then the "Connect your agent" and "About Paprika" dialogs open properly

  @v22 @mcp
  Scenario: Related pins capture region snapshots and reach the agent with context
    Given the canvas is open on the home page
    When a frame "Pin Card" is created and two related pins are registered on it
    Then the PNG region snapshot of the first pin is accessible via the API
    When the agent queries list_pins with images and claims the related pin
    Then the agent receives the embedded snapshot and the reference to the original pin

  @v22 @mcp
  Scenario: Shape-to-frame conversion preserves the contour and reverts exactly on undo
    Given the canvas is open on the home page
    When the agent creates an ellipse "Oval Badge" and converts it to a frame via convert_to_frame
    Then node "Oval Badge" becomes a frame with contour "ellipse" in the document and on the canvas
    When the agent calls step_history with direction "undo"
    Then node "Oval Badge" reverts to an ellipse in the document and on the canvas
