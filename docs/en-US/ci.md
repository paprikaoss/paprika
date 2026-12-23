# CI

> Português: [docs/pt-BR/ci.md](../pt-BR/ci.md)

Paprika's CI runs only on pull requests (`opened`, `synchronize`, `reopened`, `ready_for_review`). The PR run gates merges; after a merge, only light post-merge checks and deployment or cache workflows run. A new push to the same PR cancels any run still in progress.

PR CI lives in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml), alongside [`.github/dependabot.yml`](../../.github/dependabot.yml).

## Jobs

| Job | What it checks | Runs when the PR touches |
| --- | --- | --- |
| Plan | Runs CI script tests ([`.github/scripts/test/`](../../.github/scripts/test/)), verifies every third-party action is pinned to a commit SHA ([`check-actions-pinned.mjs`](../../.github/scripts/check-actions-pinned.mjs)), validates QA traceability and test references (`node qa/coverage-report.mjs --check`), lists changed files, and decides which jobs run ([`ci-plan.mjs`](../../.github/scripts/ci-plan.mjs)). | always |
| TS build + tscheck | Runs `pnpm build` (core, web, the WASM canvas renderer from `crates/render` with `PAPRIKA_REQUIRE_WASM=1`, and the Go server binary) and `pnpm typecheck` (including the `packages/e2e` and `packages/bdd` suites). Uploads `dist/` (including `apps/web/dist`), `apps/web/src/wasm`, and the Go binary as the `build` artifact for downstream jobs, so the e2e suite also runs WASM renderer tests. | TS (including `apps/web`), non-test Go server code, Rust WASM, or any job that consumes the `build` artifact |
| Unit `<pkg>` (shard n/2) | Runs Vitest for `@paprika/core` and/or `@paprika/web`, split into 2 shards. | `@paprika/core`: `packages/core` (or its deps); `@paprika/web`: `apps/web`, `packages/core` source, or `crates/render` |
| e2e / api vs Go server | Runs the `packages/e2e` black-box suites against the Go binary as 2 parallel jobs: `test:e2e` (canvas in Playwright) and `test:api` (MCP over HTTP and stdio, HTTP API, WebSocket). | e2e: core/web/server source, `crates/render`, `packages/e2e` browser/fixture/shared files; api: core/server source, `packages/e2e/test/api.test.ts` or shared harness |
| bdd vs Go server | Runs the Cucumber BDD layer (`pnpm test:bdd` → `packages/bdd`): the Gherkin specs in `qa/features/` drive the seeded canvas through Playwright and the MCP agent over HTTP. | bdd: `packages/bdd`, `qa/`, the e2e helpers and the `demo.paprika.json` fixture the specs import, or the setup actions |
| Go fixtures up to date | Runs `pnpm go:golden`, then `git diff --exit-code` on `server/internal/core/testdata` and `server/contract` (the measure script). | `packages/core` source, `packages/e2e/fixtures/*.paprika.json`, `server/scripts`, `server/internal/core/testdata`, `server/contract` |
| golangci-lint | Runs golangci-lint v2 ([`server/.golangci.yml`](../../server/.golangci.yml)) and `go vet`. | `server` (excluding `server/README*.md` and `server/scripts`), `.github/scripts/go-affected.sh` |
| govulncheck | Checks for known vulnerabilities reachable from Go code. | `server` (excluding `server/README*.md` and `server/scripts`), `.github/scripts/go-affected.sh` |
| Go test (shard n/2) | Runs `go test -shuffle=on` on affected packages, split into 2 shards. | `server` (excluding `server/README*.md` and `server/scripts`), `.github/scripts/go-affected.sh` |
| Rust lint / test | Runs `cargo fmt --check`, `cargo-audit` (checksum-pinned release via [`setup-cargo-audit`](../../.github/actions/setup-cargo-audit/action.yml)), clippy (native, native with `--features server`, and `wasm32-unknown-unknown`, `-D warnings`), `buf lint` on `proto/` plus a check that committed Go code in `server/internal/render/renderv1` matches it, `cargo test --features server`, and the release-built `paprika-render` sidecar against the Go client (`go test ./internal/render/`). | `crates/render`, `proto`, `server/internal/render`, `server/internal/export/fonts`, `setup-cargo-audit` |
| Team sync | Runs `cargo fmt --check`, `cargo-audit` (checksum-pinned release via [`setup-cargo-audit`](../../.github/actions/setup-cargo-audit/action.yml)), clippy (`-D warnings`), and `cargo test` in `crates/sync` (two sidecars over loopback), then `go test ./internal/team` with `PAPRIKA_SYNC` pointing at the built sidecar so two real instances (store + sidecar) connect and share presence. See [team-sync.md](team-sync.md). | `crates/sync`, non-test `server` code, `server/internal/{team,explore}/*_test.go`, `setup-cargo-audit` |
| Team mode in the browser | Builds `paprika-sync` and runs `pnpm --filter @paprika/e2e test:team`: two Go servers in team mode, each with its sidecar, over loopback without relays; two browsers create a team, invite, join with the link, share the workspace, and edit the canvas both ways (`packages/e2e/test/team`). | `crates/sync`, non-test `server`/`apps/web`/`packages/core` code, `packages/e2e/test/team`, shared browser/harness helpers, `setup-playwright` |
| WebGPU in the browser (SwiftShader) | Runs `pnpm --filter @paprika/e2e test:gpu` with `PAPRIKA_GPU_HEADLESS=1`: headless Playwright Chromium on the Vulkan SwiftShader adapter, comparing the WebGPU layer (device, surface, vello shaders, compositing over the DOM) with vello_cpu and the DOM on every change. Takes about 26 minutes and uploads the report on failure. The headed run on a real GPU stays in the release checklist (and can also run automatically in CI via `PAPRIKA_GPU_RUNNER` below). | `crates/render`, `packages/core/src/displayList.ts`, `packages/core/src/style.ts`, the canvas WASM layer in `apps/web`, `packages/e2e/test/gpu` (and its shared helpers), `setup-playwright`, `setup-rust-wasm`, `setup-node-pnpm` |
| WebGPU in the browser (hardware GPU, opt-in) | Runs headed `pnpm --filter @paprika/e2e test:gpu` (wrapped in `xvfb-run -a` when no display is set) against a hardware WebGPU adapter on same-repo, non-Dependabot PRs when repository variable `PAPRIKA_GPU_RUNNER` is set to a runner label or JSON label array (e.g. `paprika-gpu` or `["self-hosted","linux","gpu"]`). Uploads `gpu-hardware-report` on failure; skipped when `PAPRIKA_GPU_RUNNER` is unset. | Same as `WebGPU in the browser (SwiftShader)`, gated on `vars.PAPRIKA_GPU_RUNNER` |
| CodeQL `<language>` | Runs `security-and-quality` queries for `actions`, `javascript-typescript`, `go`, and `rust`, configured in [`.github/codeql/codeql-config.yml`](../../.github/codeql/codeql-config.yml) (ignoring non-bundled scripts, design boards, tests, and spikes). Results go to PR code scanning. | non-ignored files of that language (`actions`: `.github/{workflows,actions}/`; `javascript-typescript`: `packages/core` or `apps/web` source; `go`: `server` source; `rust`: `crates/{render,sync}` or `apps/desktop/src-tauri`), or `.github/codeql/` |
| Docker image | Builds the `Dockerfile` with Docker Build Cloud when `DOCKER_CLOUD_BUILDER` is configured (falling back automatically to the GitHub runner with the GitHub Actions layer cache on fork/Dependabot PRs, missing credentials, outages, or exhausted monthly minutes), runs [`docker-smoke.sh`](../../.github/scripts/docker-smoke.sh) against it (canvas and WASM asset, foreign `Host` refused, MCP over `/mcp` with `render_screenshot` and `export_image` drawn by `paprika-render`, database kept across a restart, and team mode), gates on fixable `CRITICAL`/`HIGH` CVEs with Trivy, and writes an advisory Docker Scout comparison against the latest published Docker Hub image to the job summary (skipped on fork and Dependabot PRs, or when `DOCKERHUB_IMAGE` is unset). Validates both Compose files with `docker compose config`. See [docker.md](docker.md). | `Dockerfile`, `.dockerignore`, `compose.yaml`, `compose.team.yaml`, `.github/workflows/docker-cache.yml`, `.github/scripts/docker-smoke.sh`, non-test core/`apps/web`/`server`, `crates/render`, `proto`, `crates/sync`, JS workspace config or lockfile changes affecting `.`/core/web |
| Site build | Runs `astro build` and Pagefind over `apps/site` ([ADR 0006](adr/0006-astro-site.md)): the landing page rendered from its Paprika document and every docs page. Docs-only changes skip this job; the Pages workflow builds them after merge. | `apps/site`, `scripts/brand`, `packages/core` source, `.github/workflows/pages.yml`, JS workspace config or lockfile changes affecting `apps/site` |
| Secret leak scan | Runs [gitleaks](https://github.com/gitleaks/gitleaks) over the whole git history (checksum-pinned release, findings redacted in the log, SARIF report uploaded as an artifact on failure). | always |
| CI OK | Fails if any job failed or was cancelled. This is the single check to require in branch protection: it passes when every scheduled job passed and the rest were skipped by the plan. | always |

### Full runs, scoped infra, and docs-only PRs

Only changes to `.github/workflows/ci.yml`, `.github/scripts/ci-plan*.mjs`, unknown `.github/actions/` or `.github/scripts/` files, or root `package.json` (except pure `"version"` bumps on release PRs) trigger a full run. Other workflows (`.github/workflows/pages.yml`, `docker-cache.yml`, `release-*.yml`, `fuzz.yml`, `main-health.yml`, `perf.yml`, `scorecard.yml`, `visual-verify.yml`), known composite actions, scoped scripts (`docker-smoke.sh`, `go-affected.sh`, `check-actions-pinned.mjs`, `.github/scripts/test/`), and `.github/codeql/` only trigger the jobs that actually use them (plus `CodeQL actions` for workflows and composite actions).

JS/TS workspace files (`pnpm-workspace.yaml`, `tsconfig.base.json`, `.npmrc`, and `pnpm-lock.yaml`) never trigger Go, Rust, Team sync, Desktop, WebGPU, or non-JS CodeQL. For `pnpm-lock.yaml`, `ci-plan.mjs` diffs the resolved dependency graph per workspace importer (`packages/core`, `apps/web`, `packages/e2e`, `packages/bdd`, `apps/site`) so a dependency update confined to one package (for example `astro` in `apps/site` or `@ui-sdk/*` in `apps/web`) runs only that package's jobs; global lockfile changes (`settings`, `overrides`, root `.`, or an unparseable diff) fall back safely to all JS/TS workspace packages. Test-only edits (`packages/core/test/`, `apps/web/**/*.test.ts(x)`, `server/**/*_test.go`) run only the matching unit/Go suites and skip Docker, CodeQL, and unrelated browser suites.

Changes to `apps/desktop/src-tauri/` run the fast `Desktop shell` check (`cargo fmt`, `cargo audit`, `clippy`, `cargo test`) and Rust CodeQL without running the 4-OS release bundler. Adding the `ci:full` label triggers a full run on the next push to the PR. Docs-only PRs (including `server/README*.md`) and pure version-bump release PRs run only Plan (including `server-json.test.mjs`), Secret leak scan, and CI OK.

### Go version in CI

Go jobs install the latest patch release of the minor set in `GO_VERSION` (at the top of `ci.yml`) instead of using the exact `go` line from `server/go.mod`. That line declares the minimum version the modules need (for example, `go 1.26.0`), and its standard library would fail `govulncheck`. Bump `GO_VERSION` when `go.mod` moves to a new minor.

## Running only what changed

CI narrows down what runs at three levels:

1. Area selection ([`ci-plan.mjs`](../../.github/scripts/ci-plan.mjs)) skips any job whose area had no changes, matching the Jobs table above.
2. TypeScript test selection runs `vitest --changed <base-sha>` when a single package changed, executing only test files whose import graph reaches a modified file (currently only `@paprika/core` uses `--changed`). When a dependency changed, the dependent runs its full suite because Vitest cannot trace changes through a dependency's built `dist/`. `@paprika/web` (`apps/web`) always runs its full suite because its architecture test reads source files that no test imports, and it also runs whenever `packages/core` or `crates/render` changes since the WASM renderer is built into it.
3. Go package selection ([`go-affected.sh`](../../.github/scripts/go-affected.sh)) picks packages with changed files (files under `testdata/` belong to their package) plus every package that imports them, tests included. Changes to `go.mod` or `go.sum` select all packages.

### Previewing the plan locally

Check what CI would run for your branch:

```bash
node .github/scripts/ci-plan.mjs origin/main HEAD
.github/scripts/go-affected.sh origin/main          # all affected Go packages
.github/scripts/go-affected.sh origin/main 1 2      # only shard 1 of 2
```

### Testing the selectors

A broken selection rule can make a PR skip a job without anyone noticing. The decision logic lives in [`ci-plan-lib.mjs`](../../.github/scripts/ci-plan-lib.mjs) as a pure function (changed files and `CI_FULL` in, `key=value` lines out). [`ci-plan.mjs`](../../.github/scripts/ci-plan.mjs) wraps it as a CLI handling `git diff`, the environment, `GITHUB_OUTPUT`, and `GITHUB_STEP_SUMMARY`.

The tests in [`.github/scripts/test/`](../../.github/scripts/test/) cover these rules. The Plan job runs them before planning, with no dependencies to install:

```bash
node --test .github/scripts/test/*.mjs
```

Pass the `*.mjs` glob instead of the directory path, because `node --test` stopped accepting a bare directory argument in Node 24.

## Parallelism and sharding

- Independent jobs start together after Plan: TS build, Go lint, govulncheck, Go tests, Rust, and CodeQL run concurrently. Unit tests, the black-box suites, and the fixture check start once the `build` artifact exists.
- Vitest uses `--shard=n/2` per package; Go splits the sorted package list round-robin across 2 shards.
- The e2e, api and bdd suites run as separate jobs, all against the Go binary.
- Rust runs lint and test as 2 parallel jobs.

To add shards, update `shard: [1, 2]` in the matrix and change the `/2` (Vitest) or the `2` passed to `go-affected.sh` in the same job.

## Caches

| What | How | Key |
| --- | --- | --- |
| pnpm store | `actions/setup-node` with `cache: pnpm` (composite action [`setup-node-pnpm`](../../.github/actions/setup-node-pnpm/action.yml)) | `pnpm-lock.yaml` |
| Go modules + build/test cache | `actions/setup-go` | `server/go.sum` |
| golangci-lint | `golangci-lint-action` | its own key |
| Rust `target/` and registry | `Swatinem/rust-cache`, one per task, plus one for the release WASM build (composite action [`setup-rust-wasm`](../../.github/actions/setup-rust-wasm/action.yml), which also installs the checksum-pinned `wasm-bindgen` CLI) | `Cargo.lock` + toolchain |
| Playwright Chromium (e2e, api and bdd suites) | `actions/cache` on `~/.cache/ms-playwright` (composite action [`setup-playwright`](../../.github/actions/setup-playwright/action.yml)) | Playwright version |
| Build output | `build` artifact (`dist/` + Go binary), built once and reused by 7+ jobs | per run |
| Docker layers | Remote persistent cache on Docker Build Cloud when `DOCKER_CLOUD_BUILDER` is set; fallback/fork/Dependabot runs read the GitHub Actions cache written on `main` by [`docker-cache.yml`](../../.github/workflows/docker-cache.yml) (`cache-to: type=gha,scope=docker,mode=max`, `outputs: type=cacheonly`). A stage is rebuilt only when its inputs change (the cold release build of `paprika-sync` alone takes ~340 s on a GitHub runner) | each layer's inputs |

GitHub lets a PR read caches from its own ref and from its base branch, never from another PR. Writing the Docker cache from `main` lets every PR read it; writing it from each PR cost ~210 s per run for entries no other PR could use.

## Other workflows

These workflows run outside PR gating for post-merge checks, deployments, caches, and releases:

| Workflow | Trigger | What it does |
| --- | --- | --- |
| [`main-health.yml`](../../.github/workflows/main-health.yml) | Every push to `main`, weekly (Monday 06:17 UTC), or manually | Runs CodeQL (actions, JavaScript/TypeScript, Go, Rust), `go vet`, `govulncheck`, `cargo-audit` (checksum-pinned release via [`setup-cargo-audit`](../../.github/actions/setup-cargo-audit/action.yml)), and `pnpm audit`. Gives `main` its own code scanning baseline and check status, which MCP directories such as Glama read for their maintenance grade. Does not gate merges. |
| [`scorecard.yml`](../../.github/workflows/scorecard.yml) | Every push to `main`, branch protection changes, weekly (Monday 06:23 UTC), or manually on `main` | Runs [OpenSSF Scorecard](https://scorecard.dev/viewer/?uri=github.com/paprikaoss/paprika) (`ossf/scorecard-action`), publishes the score via OIDC for the README badge (`publish_results: true`), and uploads SARIF alerts to GitHub code scanning. Kept in its own workflow to satisfy Scorecard's publishing restrictions. Does not gate merges. |
| [`fuzz.yml`](../../.github/workflows/fuzz.yml) | Weekly (Sunday 04:37 UTC) or manually (`fuzztime` input, default `30s`) | Runs Go's native `testing.F` fuzzer across all 6 server fuzz targets (SVG/HTML/document parsers, Aseprite decoder, raster sniffer, and package content checks), persists the fuzz corpus via `actions/cache`, and uploads failing inputs as workflow artifacts. Does not gate merges. |
| [`perf.yml`](../../.github/workflows/perf.yml) | Weekly (Sunday 05:17 UTC) or manually (optional `webkit` boolean input) | Builds Paprika (core, web, WASM renderer, and Go server), runs `pnpm test:perf` against the 15k-node synthetic worst-case document (and optionally `pnpm test:perf:webkit` as report-only), and uploads the JSON report as the `perf-report` workflow artifact ([performance.md](performance.md)). Does not gate merges. |
| [`pages.yml`](../../.github/workflows/pages.yml) | Push to `main` touching the site or docs | Deployment workflow that builds `apps/site` and publishes it to GitHub Pages ([apps/site/README.md](../../apps/site/README.md)). |
| [`docker-cache.yml`](../../.github/workflows/docker-cache.yml) | Push changing files packaged in the Docker image (skips pure release `"version"` bumps), weekly (Monday 03:41 UTC), or manually | Writes the Docker layer cache read by the PR job (see [Caches](#caches)) and keeps the 7-day GitHub Actions cache warm across quiet weeks. |
| [`release-image.yml`](../../.github/workflows/release-image.yml) | Pushed `v*` tag or manually | Publishes a signed release container image with its SBOM ([docker.md](docker.md#published-images)). |
| [`release-desktop.yml`](../../.github/workflows/release-desktop.yml) | Pushed `v*` tag or manually | Builds Linux, macOS, and Windows desktop bundles once per release, signs unified checksums/SBOM + SLSA provenance, and attaches them automatically to the matching GitHub release when it exists. Does not run on PRs and does not gate merges ([release](release.md#the-cut)). |
| [`visual-verify.yml`](../../.github/workflows/visual-verify.yml) | Manually (`workflow_dispatch`, inputs `manifest`, `max_rounds`, `min_similarity`, optional `publish_url`) | Builds Paprika and `paprika-render`, runs `paprika verify loop` (up to 3 rounds), and uploads `session.json`, `report.json`, captures, and annotated diff PNGs as workflow artifacts ([visual-verification.md](visual-verification.md)). Does not gate merges. |

## Workflow security

- Default permissions are `permissions: contents: read` (or `permissions: {}` in `scorecard.yml`); only CodeQL receives `security-events: write`, and Scorecard's `analysis` job receives `security-events: write` and `id-token: write` for SARIF upload and OIDC result publishing.
- Every third-party action is pinned by commit SHA with the version in a comment, and Dependabot updates both. The Plan job enforces this with [`check-actions-pinned.mjs`](../../.github/scripts/check-actions-pinned.mjs), which prints one `file:line` per `uses:` pointing to a tag, a branch, a short SHA, or a SHA without a version comment (local `./…` actions and `docker://…` images are fine). Run it locally:

  ```bash
  node .github/scripts/check-actions-pinned.mjs
  ```
- `actions/checkout` runs with `persist-credentials: false`.
- Workflows trigger on `pull_request` (never `pull_request_target`), so PRs from forks run without secrets and with a read-only token.

## Secrets

The Secret leak scan job fails the PR when gitleaks finds a credential in any commit reachable from it, including one that a later commit removed. Removing the secret from the latest commit is not enough: revoke or rotate it first, then rewrite git history if needed.

For a false positive, add `gitleaks:allow` in a comment on that line, or add the finding's fingerprint (printed in the job log) to a `.gitleaksignore` file at the repository root. Run the same check locally:

```bash
gitleaks git --redact -v .
```

GitHub's **secret scanning** and **push protection** (free on public repositories) complement the job by blocking pushes that contain a known provider's token before they reach a PR: **Settings → Code security → Secret Protection**.

## Dependabot

Dependabot runs weekly (Monday) with a 3-day `cooldown` across npm (pnpm workspace), Go modules (`server` and `proto/tools`), Cargo (`crates/render`, `crates/sync`, and `apps/desktop/src-tauri`), `Dockerfile` base images, `docker-compose` service images, and GitHub Actions (workflows and composite actions under `.github/actions/*`). Minor and patch bumps are grouped per ecosystem, and coupled families are grouped together (`@ui-sdk/*`, `@tanstack/*`, `vello_cpu` + `vello_common`, `iroh*`/`n0-*`, and `tauri*`). `wasm-bindgen` is excluded because it is pinned with `=` to match `wasm-bindgen-cli` in `crates/render/build.mjs` and `setup-rust-wasm`, and `wgpu` ignores semver-major bumps so it stays aligned with `vello`. Dependabot PRs go through the same CI.

Security updates (PRs for vulnerable dependencies outside the schedule) are configured in **Settings → Code security → Dependabot security updates**.

## Branch protection

To block merges on a red CI, add a rule or ruleset for `main` in **Settings → Rules** requiring the **CI OK** status check. CodeQL alerts also appear as the `CodeQL` check when code scanning is enabled.
