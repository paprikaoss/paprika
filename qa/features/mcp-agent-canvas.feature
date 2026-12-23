Feature: MCP agent edits the canvas the human sees
  As an MCP agent connected to Paprika
  I want to create and edit nodes through the server
  So that my work appears on the human's canvas in real time

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page

  @mcp @smoke
  Scenario: Agent creates nodes and the human sees them on the canvas
    When the agent calls create_nodes with a rectangle named "BDD Card"
    Then the node "BDD Card" appears on the canvas
    And get_document_outline lists the node "BDD Card"

  @mcp @smoke
  Scenario: Batch creation is a single undo step
    When the agent calls create_nodes with a batch grouping 5 rectangles
    And the agent calls step_history with direction "undo"
    Then the 5 rectangles disappear at once

  @mcp @smoke
  Scenario: step_history undoes the agent's last transaction
    When the agent calls create_nodes creating a frame "BDD Header"
    And the agent calls step_history with direction "undo"
    Then the frame "BDD Header" is removed from the canvas

  @mcp @smoke
  Scenario: Agent reads the recommended ladder without overflowing context
    When the agent calls get_document_outline
    Then the response starts with the line 'workspace <id> "<name>"'
    And it includes the line "renderer:" indicating wasm or dom

  @mcp @smoke
  Scenario: Idle agent fades and release_nodes clears presence
    # AGENT_IDLE_MS=15s and 2s ticker re-evaluating idle (apps/web/src/adapters/canvas-collab.ts).
    Given the agent called a targeted tool, such as get_nodes
    When the agent stops calling tools for 15 seconds
    Then the agent cursor fades on the canvas
    When the agent calls release_nodes
    # release_nodes clears presence on the server (server/internal/server/presence_release_test.go).
    Then the agent presence is cleared immediately

  # Code evidence (server/internal/server/presence.go, PresenceTargets): the canvas cursor
  # is only drawn for tool calls targeting nodes — structured.created or the keys ids/id/rootId/
  # componentId/within/parentId in args. find_nodes (text search) reports presence without a
  # target, so it does not move the cursor; this scenario uses get_nodes, which targets via "ids".
  @mcp @smoke
  Scenario: Every targeted tool call moves the agent presence cursor
    When the agent calls a targeted read tool, such as get_nodes, on two different nodes
    Then the agent presence cursor moves on the canvas
