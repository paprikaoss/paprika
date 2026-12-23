Feature: Desktop app OTA updater
  As a Paprika maintainer
  I want to verify the desktop app over-the-air update flow
  So that signed builds update safely and unsigned builds never simulate an update

  # ── Existing coverage (do not reimplement here) ───────────────────────────
  # 1. Rust unit tests in apps/desktop/src-tauri/src/updater.rs:745-800:
  #    - monotonic_upgrade_never_downgrades -> downgrade is rejected (version)
  #    - rollout_bucket_is_deterministic_and_bounded -> rollout bucketing
  #    - extracts_rollout_percent_safely -> defensive percentage parsing
  #    - capabilities_reflect_pubkey_and_bundle_type -> capabilities depend on
  #      pubkey + bundle type (build without pubkey reports no capabilities)
  # 2. Node contract test in .github/scripts/test/updater-contract.test.mjs
  #    (runs in CI via `node --test .github/scripts/test/*.mjs`, Plan job):
  #    tauri.conf.json pubkey, endpoints, installMode "passive", manifest
  #    signature and latest.json in release-desktop.yml.
  #
  # What is MISSING (manual scenarios below): the real update flow against an
  # update server with minisign, including progress, persistence, and honest
  # behavior on builds without a pubkey. These require the desktop app paired
  # with an update server — outside this runner's headless environment.

  @todo @updater
  Scenario: Signed build downloads, verifies, and installs the update
    # Manual: signed desktop app (PAPRIKA_UPDATER_PUBKEY set at build time)
    # against an update server with a newer release.
    # Expected evidence: download with visible progress, minisign verification
    # before installation, passive install (installMode: "passive"), and
    # restart on the new version.
    Given the desktop app was built with the update pubkey configured
    And a newer signed release exists on the update server
    When the app checks for updates
    Then the download shows progress
    And the update is installed after minisign verification
    And the app restarts on the new version

  @todo @updater
  Scenario: Downgrade to an earlier version is rejected
    # Comparison logic covered by monotonic_upgrade_never_downgrades
    # (updater.rs:749); end-to-end behavior is still missing.
    Given the app is on version N
    And the update server offers signed version N-1
    When the app checks for updates
    Then no update is offered

  @todo @updater
  Scenario: Invalid signature blocks installation
    Given the app checks an update whose minisign signature does not match
    When the download completes
    Then the update is NOT installed
    And the error is reported legibly to the user

  @todo @updater
  Scenario: Pending update survives restart
    # pending-update.json persists the downloaded update across sessions.
    Given a signed update was downloaded but not installed
    When the app is restarted
    Then the pending update is resumed or reinstalled

  @todo @updater
  Scenario: Build without pubkey honestly reports manual updates
    # capabilities_reflect_pubkey_and_bundle_type covers the capability in Rust;
    # visible behavior is missing: "Manual" badge and no simulated download.
    Given the desktop app runs without an update pubkey (dev build)
    When the app checks for updates
    Then the app informs the user that updates are manual
    And no download is simulated
