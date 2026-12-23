@cli @security
Feature: CLI security — encrypted backup, restore, and refusals

  As an operator of a Paprika instance
  I want backup and restore to behave predictably and reject invalid states
  So that I can trust data protection at rest

  # Backup: age-encrypted paprika-backup/1, VACUUM INTO, key at <db>.backup-key (0600),
  # retention --keep-daily 7 / --keep-weekly 4, destination folder or s3://.
  # Restore: refuses if database/keyring/team folder already exists; checks manifest
  # and integrity_check before placing files into position.
  # Reference: server/cmd/paprika/backup.go, restore.go (Go tests in *_test.go).

  Background:
    Given the test database exists with the document "Demo Paprika" imported
    And a database backup already exists in the destination folder

  @smoke
  Scenario: Backup creates an encrypted artifact and a 0600 backup key
    Then a ".paprika-backup" artifact was created in the destination folder
    And the backup key exists with 0600 permissions

  @smoke
  Scenario: Restore reconstructs the document in a new database
    When I restore the backup into a new database
    Then the restored database lists the document "Demo Paprika"

  @smoke
  Scenario: Restore refuses a target database that already exists
    Given the target database already exists
    When I restore the backup into the existing database
    Then the restore fails

  @smoke
  Scenario: Restore with an invalid key fails
    When I restore the backup with an invalid key
    Then the restore fails
