@memory @cli
Feature: Container memory limits, aside workspace eviction, and large-workspace stability

  As an operator running Paprika under memory bounds
  I want GOMEMLIMIT overrides, multi-workspace LRU aside-cache eviction, and large documents to remain stable without data or history loss
  So that bounded-memory deployments serve multiple workspaces reliably

  # Black-box coverage for externally observable R-112 guarantees against the real Go binary:
  #   - GOMEMLIMIT overrides container cgroup soft-limit calculation without startup failure;
  #     health checks and writes remain stable across clean SIGTERM shutdown and restart;
  #   - Reading and writing more than 3 workspaces (active + 5 aside workspaces > maxAside=2)
  #     evicts earlier aside workspaces back to SQLite while preserving both writes and undo
  #     history on reload, and switching across all workspaces keeps every document intact;
  #   - Importing, opening, reading, and mutating a 2,000-node workspace under GOMEMLIMIT
  #     completes cleanly and shuts down with exit code 0 and no lingering WAL.
  # Note: hardcoded 5-minute idle TTL (`asideIdle`), 30s/10m `WatchMemory` ticker, and
  # 15,000-node real-cgroup container soak remain covered by Go unit tests
  # (`aside_memory_test.go`, `memlimit_test.go`) and manual container soak.

  Scenario: GOMEMLIMIT soft-limit startup stays healthy and persists writes across restart
    Given I started an isolated memory-bounded server with GOMEMLIMIT "128MiB"
    Then the memory-bounded server is healthy and skips the cgroup auto-limit log
    When I apply a node write to the memory-bounded server and restart it cleanly
    Then the written node survives restart under GOMEMLIMIT

  Scenario: Evicting aside workspaces beyond the 2-slot cache preserves writes and undo history
    Given I started an isolated memory-bounded server with 5 additional non-active workspaces
    When an MCP agent creates and updates a node in each of the 5 non-active workspaces
    Then the earliest evicted workspace reloads its latest write from SQLite
    And undoing the latest step on the evicted workspace reverts only the update
    And switching the active workspace across all 6 workspaces preserves every document

  Scenario: Large 2,000-node workspace stays stable under GOMEMLIMIT
    Given I started an isolated memory-bounded server with GOMEMLIMIT "128MiB"
    When I import and open a synthetic workspace with 2000 nodes
    Then the document endpoint returns all 2000 nodes and accepts a live update
    And sending SIGTERM shuts down the large-workspace server cleanly with no lingering WAL
