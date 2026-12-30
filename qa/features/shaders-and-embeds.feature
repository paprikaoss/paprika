@shaders-media
Feature: Procedural shader fills, surface filters, and native EmbedNode
  As a designer or MCP agent working in Paprika
  I want to apply procedural shader fills (mesh, halftone, warp), apply surface filters
  (texture, glass, distortion), and embed video, Lottie JSON, and Rive (.riv) media natively
  So that rich procedural graphics and motion media persist, render reliably on the canvas,
  export accurately, reject invalid configurations, and undo atomically

  # Contract and code references:
  # - PR #752: procedural shader fills (mesh, halftone, warp) and surface filters (texture, glass, distortion)
  #   packages/core/src/{schema,procedural,style,svgEffects,svgExport,render,exportTailwind}.ts,
  #   server/internal/core/{schema,procedural,style,svgeffects,svgexport,render}.go,
  #   apps/web/src/components/frontends/_shared/shader-filter-defs.tsx
  # - PR #756: native EmbedNode for video, Lottie JSON, and Rive (.riv)
  #   packages/core/src/{schema,ops,render,svgExport,style}.ts,
  #   server/internal/core/{schema,ops,render,svgexport,style}.go,
  #   server/contract/mcp.json,
  #   apps/web/src/components/frontends/_shared/embed-view.tsx,
  #   apps/web/src/components/frontends/properties-panel/sections/embed-section.tsx

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page

  @mcp
  Scenario: Procedural shader fills (mesh, halftone, warp) persist, render, export, and undo in one step
    Given shader and media console error monitoring is active
    When the agent creates color tokens and a shader board with mesh, halftone, and warp fills
    Then the document persists the mesh, halftone, and warp fill layers on the shader board
    And the shader board nodes render procedural PNG fills on the canvas with zero console or page errors
    When the agent exports code for frame "shaderBoard" in format "html"
    Then the export contains "data:image/png;base64,"
    And render_screenshot in SVG for "shaderBoard" preserves the procedural pattern fills
    When the agent calls step_history with direction "undo"
    Then the shader board is removed from the document and canvas

  @mcp
  Scenario: Updating shader fills, detaching color tokens, and rejecting invalid shader parameters
    When the agent creates a mesh shader node backed by color tokens
    And the agent adds a warp fill layer to the mesh shader node and detaches tokens
    Then the shader fill layers persist resolved hex colors instead of token references
    When the agent calls step_history with direction "undo"
    Then the shader fill layers restore their color token references in the document
    And invalid procedural shader fill payloads are rejected with an actionable error

  @mcp
  Scenario: Surface filters (texture, glass, distortion) persist, mount SVG filter defs on canvas, export, and undo
    Given shader and media console error monitoring is active
    When the agent creates a filter board with texture, glass, and distortion surface filters
    Then the document persists the surface filter and backdropFilter parameters on the filter board
    And the canvas mounts SVG shader filter definitions for "paprika-fx-t40-g50-d20" with zero console or page errors
    When the agent exports code for frame "filterBoard" in format "html"
    Then the export contains "paprika-fx-t40-g50-d20"
    And the export contains "feDisplacementMap"
    And the export contains "feDiffuseLighting"
    When the agent exports code for frame "filterBoard" in format "react"
    Then the export contains "export const svgFilterDefs"
    And render_screenshot in SVG for "filterBoard" includes the surface filter primitives
    When the agent calls step_history with direction "undo"
    Then the filter board and its SVG shader filter definitions are removed from the document and canvas

  @mcp
  Scenario: Invalid surface filter parameters are rejected with an actionable error without mutating the node
    When the agent creates a plain target rectangle for surface filter validation
    And the agent attempts to apply invalid surface filter parameters to the target rectangle
    Then every invalid surface filter attempt is rejected with an actionable error
    And the surface filter target rectangle remains without a filter in the document

  # Note: EmbedNode canvas scenarios use inline data URIs (matching embeds.e2e.test.ts)
  # because server/internal/server/pageview.go computeClosure currently only collects
  # $asset refs for "image" and "frame" (not "embed"), preventing live WS sync of $asset embeds.
  @mcp
  Scenario: Native EmbedNode (video, Lottie JSON, Rive) persists, renders with accurate bounds, and exports
    Given shader and media console error monitoring is active
    When the agent creates an embed board with video, lottie, and rive nodes
    Then the document persists the video, lottie, and rive EmbedNode configurations
    And the video, lottie, and rive embeds render on the canvas with accurate bounds and zero page errors
    When the agent exports code for frame "embedBoard" in format "html"
    Then the export contains "<video"
    And the export contains 'data-paprika-embed="lottie"'
    And the export contains 'data-paprika-embed="rive"'
    And the export contains 'data-artboard="HeroArtboard"'
    When the agent exports code for frame "embedBoard" in format "react"
    Then the export contains "playsInline"
    And render_screenshot in SVG for "embedBoard" contains the LOTTIE and RIVE fallback markers
    When the agent calls step_history with direction "undo"
    Then the embed board is removed from the document and canvas

  @mcp
  Scenario: EmbedNode inspects in the properties panel, plays interactively in Present mode, and undoes updates
    When the agent creates an embed board with video, lottie, and rive nodes
    And I select the Rive embed in the layers panel
    Then the embed properties panel highlights the "rive" embed kind
    When I open Present mode for the embed board
    Then Present mode displays interactive video controls alongside the Lottie and Rive embeds
    When I exit Present mode
    And the agent updates the Rive embed artboard, stateMachine, and speed
    Then the document and canvas reflect the updated Rive embed configuration
    When the agent calls step_history with direction "undo"
    Then the Rive embed restores its original artboard, stateMachine, and speed

  @mcp
  Scenario: Invalid and malformed EmbedNode payloads are rejected or handled safely without crashing the canvas
    Given shader and media console error monitoring is active
    When the agent attempts to create EmbedNode nodes with unsafe schemes, missing assets, and invalid properties
    Then every invalid EmbedNode request is rejected with an actionable error and nothing is persisted
    When the agent creates Lottie and Rive embeds with malformed inline payloads
    Then the malformed embeds render safe fallback cards on the canvas with zero page errors
    When the agent calls step_history with direction "undo"
    Then the malformed embeds are removed from the document and canvas
