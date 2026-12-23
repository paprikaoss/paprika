Feature: Visual verification — reference manifests (paprika verify refs)
  As a quality engineer
  I want to cover the 2 rules in the Visual Verification area of the inventory (qa/EXTRACTED-RULES.json)
  So that the visual reference pipeline (PAP-A-150/PAP-A-153) never regresses silently

  # Evidence: server/cmd/paprika/verify.go — `verify refs MANIFEST_OR_DIR
  # [--write|--rerender] [--json]` (PAP-A-150) and `verify loop --max-rounds 1-3
  # --generator-cmd [--session] [--publish]` (PAP-A-153). Manifest schema:
  # server/internal/verify/manifest.go (schemaVersion 1; screen slug; mode
  # light|dark; board|db; frameId; widthxheight; reference {path, frameHash,
  # pngHash} with 64-char sha256:). JSON report: {ok, results: RefStatus[]}
  # (verify.go l.64; render.go l.28). Manual probes 2026-12-20
  # (server/bin/paprika + paprika-render in /usr/bin): --write wrote
  # login.light.ref.png 390x760 with both hashes; altered frame (390->391)
  # failed verification with exit 1 ("changed on board since reference was
  # rendered" — render.go l.198).

  @verification
  Scenario: verify refs --write writes the reference PNG and hashes to the manifest
    Given the verification directory has board "demo" and a manifest for frame "login" 390x760
    When the agent runs verify refs on the manifest with --write
    Then the verify CLI exits with code 0 and the report marks "wrote"
    And the manifest records SHA-256 frameHash and pngHash
    And the reference PNG "login.light.ref.png" exists with dimensions 390x760
    When the agent runs verify refs on the manifest to verify
    Then the verify CLI exits with code 0 and the reference matches

  @verification
  Scenario: Modifying the frame on the board invalidates the recorded reference
    Given the verification directory has board "demo" and a manifest for frame "login" 390x760
    And the frame reference has already been written
    When the agent changes the width of frame "login" on the board to 391
    And the agent runs verify refs on the manifest to verify
    Then the verify CLI exits with a non-zero code
    And the report indicates that frame "login" changed since the reference was rendered

  @verification
  Scenario: The verification loop runs up to three rounds and the human decides
    # Exercises `paprika verify loop` end-to-end against the real binary,
    # using the registered "overview" scenario (packages/e2e/test/verify/scenarios.ts)
    # compared against the "login" 390x760 reference from the demo fixture (deterministic
    # divergence <95%), with a no-op generator that logs each round.
    Given the verification directory has a manifest for screen "overview" with reference from frame "login" 390x760
    When the agent runs the verification loop with a no-op generator and at most 3 rounds
    Then the verification session stops with a recorded decision and at most 3 rounds
