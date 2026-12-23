@federation @cli
Feature: Federation, opt-in Explore, and signed .paprika-lib packages

  As the owner of a Paprika instance
  I want Federation and Explore to start disabled, require explicit human consent, and verify signatures on .paprika-lib packages
  So that my instance stays isolated by default and protected against tampered or unauthorized external content

  # End-to-end coverage against the real `server/bin/paprika` binary (RF-09 / Gap G7, ADR 0020 & ADR 0028):
  #   - In v2.0 (ADR 0028), Federation and Explore are 100% opt-in via human consent persisted in SQLite
  #     (no PAPRIKA_FEDERATION=off / PAPRIKA_EXPLORE=off env vars); while disabled, HTTP routes return
  #     409 {"off":true} and MCP tools (`search_explore`, `follow_library`) return an explicit error;
  #   - Agent tokens (`Authorization: Bearer ppk_...`) are rejected with 403 on consent and config;
  #     consent requires `understood: true` (422) and the current text version (409), and each feature is independent;
  #   - Federation listener config requires a public `https://` URL and loopback without `PAPRIKA_BIND_INTERNAL=1`,
  #     allowing `0.0.0.0:4778` when `PAPRIKA_BIND_INTERNAL=1` is set;
  #   - Signed `.paprika-lib` package (ed25519 + SHA-256): `paprika lib export`/`import` and MCP `install_library`
  #     mark external content as `readOnly: true` and `untrusted: true`; a tampered package or one signed by another
  #     key without rotation is rejected in both CLI and MCP.

  Scenario: Federation and Explore start disabled and block API and MCP until human consent
    Given I started an isolated login-protected instance for community tests
    When I query the Federation and Explore surfaces without consent
    Then the community status reports both disabled and the HTTP routes return 409
    And the Federation and Explore MCP tools are rejected while disabled
    And the CLI refuses to enable consent without the exact acceptance phrase

  Scenario: Agent token cannot enable consent or change community settings
    Given I started an isolated login-protected instance for community tests
    When a token-authenticated agent attempts to enable Federation, Explore, or change configuration
    Then all attempts with an agent token are rejected with 403
    And human validation rejects consent without confirmation or with an outdated text version

  Scenario: Human consent is independent per feature and turning off revokes immediately
    Given I started an isolated login-protected instance for community tests
    When the owner accepts only the Federation consent
    Then Federation becomes active while Explore remains disabled and blocked
    When the owner disables Federation and then enables and disables Explore
    Then each disablement immediately blocks its corresponding surface

  Scenario: Federation listener requires public HTTPS and loopback without PAPRIKA_BIND_INTERNAL
    Given I started an isolated login-protected instance for community tests
    When I try to save federation config with plain HTTP or a non-loopback bind
    Then the invalid config is rejected with 422 and an HTTPS loopback bind is accepted
    When I start another instance with PAPRIKA_BIND_INTERNAL enabled
    Then the non-loopback listen address 0.0.0.0:4778 is accepted

  Scenario: Signed .paprika-lib package is exported and imported as a read-only external library
    Given I published a local library and exported the signed ".paprika-lib" package
    When I import the signed package into another database via CLI and via MCP install_library
    Then the CLI imports it as a non-reexportable external library
    And MCP marks the installed library as read-only and untrusted

  Scenario: Tampered .paprika-lib package or one signed by another key without rotation is rejected
    Given I published a local library and exported the signed ".paprika-lib" package
    When I tamper with package bytes and generate another package signed by an unknown key
    Then both CLI and MCP reject the tampered package
    And the unknown-key package is rejected without rotation in both CLI and MCP
