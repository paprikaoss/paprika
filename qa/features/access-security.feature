@security
Feature: Access security — login, TOTP, setup-link, key-file, and agent tokens

  As an operator of a login-protected Paprika instance
  I want first-time setup, login lockout, TOTP, key-file handling, and agent scopes to have verifiable behavior
  So that I can trust credentials and data remain protected

  # End-to-end coverage against the real `server/bin/paprika` binary (v2.0+):
  #   - setup-link: single-use link (10 min TTL) + browser setup wizard;
  #   - lockout / exponential backoff: 429 Too Many Requests + Retry-After after 5 failures;
  #   - TOTP RFC 6238 (6 digits / 30 s) and rejection of code reuse;
  #   - key-file: 0600 permissions and refusal to overwrite an existing file;
  #   - ppk_... agent tokens with viewer and commenter scopes over MCP;
  #   - unauthenticated /mcp returns 401 Bearer; /api/health returns only {"ok":true}
  #     and `paprika health` confirms instance health.

  Scenario: First access via setup-link completes setup
    When I request a setup-link on a login-protected instance
    Then I receive a single-use link valid for 10 minutes
    And I complete the password setup in the browser

  Scenario: Wrong password locks out after 5 failures with backoff
    When the wrong password is entered 5 times in a row
    Then login returns 429 with increasing backoff

  Scenario: 6-digit TOTP is accepted within the 30-second window
    Given TOTP two-factor authentication is enabled on the instance
    When I submit the current TOTP code
    Then the second factor is accepted
    And reusing the same TOTP code is rejected

  Scenario: key-file never overwrites an existing file
    When I run key-file with --out pointing to an existing file
    Then the key-file command fails without overwriting the file

  Scenario: Viewer agent token allows MCP reads and rejects writes
    Given I created an agent token "bdd-reader" with scope "viewer"
    When the token-authenticated agent calls get_document_outline
    Then the MCP read call is accepted
    When the token-authenticated agent attempts to call create_nodes
    Then the MCP write is rejected by the "viewer" scope

  Scenario: Commenter agent token allows chat and pins and rejects canvas mutations
    Given I created an agent token "bdd-reviewer" with scope "commenter"
    When the token-authenticated agent posts a chat message and replies to a pin
    Then the MCP comment actions are accepted
    When the token-authenticated agent attempts to call create_nodes
    Then the MCP write is rejected by the "commenter" scope

  Scenario: Unauthenticated MCP returns 401 while /api/health returns only ok
    When I send an unauthenticated request to the MCP endpoint
    Then the MCP endpoint responds 401 requiring Bearer
    When I query the health endpoint without authentication
    Then the health endpoint responds only with ok true
    And the paprika health command confirms the instance is healthy
