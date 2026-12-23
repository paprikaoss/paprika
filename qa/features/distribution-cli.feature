@distribution @cli
Feature: Distribution, hardening, and document CLI

  As an operator of a Paprika instance in a local or container environment
  I want DNS rebinding protection, non-loopback bind rules, import path confinement, graceful shutdown, and CLI commands to work with verifiable guarantees
  So that I can operate and distribute the instance safely

  # End-to-end coverage against the real `server/bin/paprika` binary (RF-12 / Gap G9, ADR 0028):
  #   - DNS rebinding: foreign Host/Origin or mismatched port return 403; loopback returns 200 with hardening headers;
  #   - Non-loopback bind (0.0.0.0): owner login and SQLite encryption remain always active in v2.0;
  #     key-file rejects loose permissions (0644) and an unconfigured instance;
  #   - PAPRIKA_IMPORT_DIRS: confines local path reads over MCP and blocks outside paths, traversal (..), and symlinks;
  #   - SIGTERM: graceful shutdown with exit code 0 in under 3s, clean WAL checkpoint, and persistence across restart;
  #   - CLI import/list/export: round-trip preserves document nodes; `paprika mcp` requires PAPRIKA_AGENT_TOKEN.

  Scenario: DNS rebinding protection blocks foreign Host and Origin and accepts loopback
    Given I started an isolated server instance for distribution tests
    When I send HTTP requests with a foreign Host, a foreign Origin, and a mismatched port
    Then all requests with a non-loopback Host or Origin receive 403
    And a loopback request receives 200 with hardening headers

  Scenario: Non-loopback bind enforces mandatory login and key-file rejects loose permissions
    When I start the server with a non-loopback bind on a fresh instance
    Then the API remains locked against anonymous access and rejects a foreign Host
    And the server rejects a key file with loose permissions or an unconfigured instance

  Scenario: PAPRIKA_IMPORT_DIRS confines local path import and blocks traversal
    Given I started an instance with PAPRIKA_IMPORT_DIRS restricted to an allowed directory
    When the agent imports an image from inside the allowed directory
    Then the local import from the allowed directory succeeds
    When the agent attempts to import images from outside the directory, via traversal, and via symlink
    Then all import attempts outside PAPRIKA_IMPORT_DIRS are rejected

  Scenario: Graceful SIGTERM shutdown closes the database and preserves data on restart
    Given I started a persistent instance and saved the "SIGTERM Persistence" node
    When I send SIGTERM to the server process
    Then the server exits with code 0 in under 3 seconds without a lingering WAL
    When I restart the server on the same encrypted database
    Then the "SIGTERM Persistence" node survives restart and paprika health confirms health

  Scenario: CLI round-trip via paprika import, list, and export preserves document nodes
    When I run a full CLI import, list, and export round-trip with the demo document
    Then the listed and reimported document preserves all original nodes

  Scenario: CLI proxy paprika mcp requires PAPRIKA_AGENT_TOKEN
    When I run paprika mcp without PAPRIKA_AGENT_TOKEN set
    Then the paprika mcp command fails instructing to set PAPRIKA_AGENT_TOKEN
