@collaboration
Feature: Team collaboration — invites, roles, agent cap, and synchronization
  As a member of a team in Paprika
  I want to share workspaces with controlled invites, roles, and agent caps
  So that we can collaborate safely without losing control over who can edit the canvas

  # End-to-end coverage against the real `server/bin/paprika serve --team` binary
  # wired to a stdio protocol loopback sidecar (`PAPRIKA_SYNC`), with no external
  # network and without depending on the Rust `paprika-sync` binary in the CI `bdd` job:
  #   - team creation, workspace sharing, issuing/inspecting/revoking `paprika://join/...`
  #     invites with role and expiration (and rejection after revocation);
  #   - `viewer` role enforcement on a shared workspace (blocks HTTP and MCP citing the role)
  #     while preserving writes on an unshared local workspace;
  #   - `commenter` role enforcement on a shared workspace (allows pins and chat via HTTP
  #     and MCP, blocks canvas mutations and rename citing the role);
  #   - per-member agent cap (`PUT /api/team/agents/cap`), interaction with `ppk_...` token
  #     scopes, blocking agent attempts to change the cap, and clearing the cap;
  #   - synchronization between two peers (canvas edits and chat converge across instances).

  Scenario: Creating a team, sharing a workspace, and revoking an invite prevents joining
    Given "Ana" started Paprika in team mode with workspace "demo"
    When "Ana" creates team "North Studio" and shares the active workspace
    And "Ana" issues an invite with role "viewer" and TTL of 900 seconds
    Then the invite link follows the paprika://join format with role "viewer" and a future expiration
    When "Bruno" inspects the invite issued by "Ana"
    Then the invite preview shows team "North Studio" as valid
    When "Ana" revokes all active team invites
    And "Bruno" tries to join the team with the revoked invite
    Then joining the team is rejected reporting a revoked invite

  Scenario: Viewer role blocks writes on the shared workspace and preserves the local workspace
    Given "Ana" shared workspace "demo" in team "North Studio" with "Bruno" as "viewer"
    When "Bruno" opens the shared team workspace
    Then HTTP canvas writes for "Bruno" are rejected with 403 citing "viewer"
    And creating a pin and sending chat over HTTP for "Bruno" are also rejected with 403 citing "viewer"
    And an "editor" MCP agent connected to "Bruno" can read the outline but has create_nodes rejected citing "viewer"
    When "Bruno" opens their unshared local workspace
    Then "Bruno" can edit the local workspace via HTTP and via the MCP agent

  Scenario: Commenter role allows pins and chat and blocks mutations on the shared canvas
    Given "Ana" shared workspace "demo" in team "North Studio" with "Bruno" as "commenter"
    When "Bruno" opens the shared team workspace
    Then "Bruno" can create a pin and send a chat message via HTTP and MCP
    And HTTP canvas writes and workspace rename for "Bruno" are rejected with 403 citing "commenter"
    And an "editor" MCP agent connected to "Bruno" has create_nodes rejected citing "commenter"

  Scenario: Per-member agent cap limits agents below the role and respects token scopes
    Given "Ana" started Paprika in team mode with workspace "demo"
    And "Ana" creates team "North Studio" and shares the active workspace
    When "Ana" sets the instance agent cap to "commenter"
    Then team status reports agentCap "commenter"
    And a tokenless agent has canvas writes rejected with 403 by the "commenter" cap
    And "Ana" as a human can still edit the shared workspace
    And an agent token "cap-reviewer" with scope "viewer" on "Ana" has writes rejected citing "viewer"
    And the agent cannot change the agent cap via the API
    When "Ana" clears the instance agent cap
    Then team status reports an empty agentCap and the tokenless agent can edit the canvas again

  Scenario: Canvas edits and chat messages synchronize between two team peers
    Given "Ana" shared workspace "demo" in team "North Studio" with "Bruno" as "editor"
    When "Bruno" opens the shared team workspace
    And "Bruno" updates node "login" in the shared workspace and sends a chat message
    Then "Ana" receives the update to node "login" and the chat message from "Bruno"
