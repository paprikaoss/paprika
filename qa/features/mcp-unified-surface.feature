Feature: Unified MCP surface, hardened batch, pagination, 2026-07-28 extensions, and conveniences
  As an MCP agent connected to Paprika v2.3
  I want to operate on the unified tool surface with atomic batches, opaque pagination, read-only SQL, token resolution, per-page creation, and live covers
  So that I can compose and inspect documents with predictability, safety, and full reversibility

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page

  @mcp-v23
  Scenario: Unified MCP tool surface exposes 73 tools with annotations, descriptions, and rejects nonexistent tools
    When the agent queries the tool list via tools/list
    Then tools/list exposes exactly 73 unified tools with complete annotations and descriptions on every parameter
    And absorbed legacy tools stay hidden in tools/list while remaining compatible as aliases
    And calling a nonexistent tool returns a clear MCP error

  @mcp-v23
  Scenario: Hardened apply_ops batch and openBatch grouping with atomicity and single undo
    When the agent validates an apply_ops batch with dryRun and symbolic references
    Then the document and history remain intact after dryRun
    When the agent sends an apply_ops batch with an unknown field that triggers a structured hint
    Then the failing batch aborts atomically without applying partial mutations and suggests the right field
    When the agent executes multiple mutations grouped in the same openBatch with symbolic references
    Then get_history exposes the active openBatch and undo via step_history reverts all mutations at once closing the openBatch
    When the agent executes an apply_ops batch in best_effort mode with an invalid operation
    Then valid operations are applied with a structured failure report

  @mcp-v23
  Scenario: Opaque cursor pagination and 2026-07-28 MCP extensions (skills, resources, events, and tasks)
    Given multiple rectangles and workspaces exist for paginated traversal
    When the agent iterates through find_nodes and list_workspaces using limit and nextCursor to the end
    Then all items are traversed without duplication or loss and invalid or mismatched-filter cursors are rejected
    When the agent queries server/discover and the 2026-07-28 MCP extensions over HTTP
    Then skills, resources, events/poll, and tasks capability gating respond according to the 2026-07-28 protocol

  @mcp-v23
  Scenario: sql_query executes read-only queries isolated per workspace and rejects SQL mutations
    Given the document has tokens, pages, nodes, and an isolated second workspace
    When the agent executes SELECT queries with and without limit via sql_query
    Then sql_query returns structured rows from the active workspace respecting truncation without leaking other workspaces or internal tables
    When the agent attempts to execute SQL write statements and destructive PRAGMA via sql_query
    Then all SQL mutations are rejected keeping the document intact

  @mcp-v23
  Scenario: create_nodes with target pageId and get_nodes with resolve true for mode-aware computed tokens
    Given two pages exist in the document along with tokens having distinct dark mode values
    When the agent creates nodes directly on the second page via pageId without switching the active page
    Then the nodes reside on the second page and invalid pageId combinations are rejected
    When the agent queries the nodes via get_nodes without and with resolve true
    Then get_nodes omits resolved by default and with resolve true returns computed styles respecting dark mode

  @mcp-v23
  Scenario: Live and exported covers via manage_workspace preserve the image across export/import round-trip
    Given a dedicated frame exists for the workspace cover
    When the agent sets the workspace cover to live mode via manage_workspace and edits the frame
    Then the initial cover is served as PNG and updates automatically after editing the frame
    When the workspace with cover is exported and reimported as a new workspace
    Then the new workspace preserves the same PNG cover and invalid combinations or cover clearing work as expected
