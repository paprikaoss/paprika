🇺🇸 English | [🇧🇷 Português](../pt-BR/lancamento.md)

# Releases

Paprika releases are cut manually. No workflow tags, publishes, or pushes an image on its own; a release goes out only after the maintainer explicitly approves that version.

## Versions

Versions follow [Semantic Versioning](https://semver.org). Git tags use the `v<version>` format (`v1.0.0`), while the build embeds the same number without the `v`.

[`CHANGELOG.md`](../../CHANGELOG.md) keeps an **Unreleased** section for every user-visible change. Cutting a release turns that section into the version's changelog entry.

### How builds get their version

- The Go binary defaults `server.Version` in `server/internal/server/mcp.go` to `"dev"` unless the build passes `-ldflags "-X github.com/paprikaoss/paprika/server/internal/server.Version=<version>"`. `paprika --version` prints this value, and the MCP `initialize` response reports it as `serverInfo.version`.
- The Docker image takes its version from the `VERSION` build argument, which sets both the binary version and the `org.opencontainers.image.version` label (`docs/en-US/docker.md`). If an image build omits `VERSION` (such as `docker compose up --build`), it reads `version` from the root [`package.json`](../../package.json) and appends `+src` (`0.2.0+src`). That lets the [new version notice](install.md#be-told-when-there-is-a-new-version) compare the build against published releases (build metadata does not count in the comparison).
- `pnpm build` and every other build report `dev`, which never checks for updates.

## Before the cut

Run the full checklist on the commit you plan to tag. If any step fails, fix it before continuing.

1. Confirm the release gate is closed. Every backlog item ordered before the release must be done (for 1.0.0, see the [1.0 gate](backlog.md#priority-order-10-gate-2026-12-09); for v0.1.0 it was the [v0.1.0 gate](backlog.md#priority-order-reconciled-2026-11-28)).
2. Open a single release PR that moves the **Unreleased** section of `CHANGELOG.md` (and [its pt-BR copy](../pt-BR/CHANGELOG.md)) to `## <version> - <date>`, and updates `version` in every `package.json` (`release-image.yml` refuses a tag whose root `package.json` does not match) and [`server.json`](../../server.json). Pure version-bump release PRs validate `server.json` + secrets cleanly without rebuilding the Docker image or 4-OS desktop bundles twice (those build once hermetically on the pushed `v*` tag). Add the `ci:full` label only when you explicitly want a full CI sweep before merging ([CI](ci.md)). Merge only when CI is green.
3. Run `pnpm check` on that commit in a clean checkout (`pnpm install --frozen-lockfile`).
4. Verify GPU parity on real hardware. Build the WASM renderer and the app first (`pnpm --filter ./apps/web build:wasm`, then `pnpm build`; the run fails without them), then run `pnpm test:gpu` on a machine with a hardware WebGPU adapter and a headed browser (CI has neither). No scene may end as `gpu-divergent`. See [GPU parity run](research/gpu-parity-2026-11-28/README.md) for how to run it and read the report.
5. Run `pnpm test:perf`. No budget with `enforce: true` may fail ([performance](performance.md)).
6. Build the Docker image with the release version and check both its version output and smoke test:

   ```bash
   VERSION=1.0.0   # the version you are cutting
   docker build \
     --build-arg VERSION=$VERSION \
     --build-arg REVISION=$(git rev-parse HEAD) \
     --build-arg CREATED=$(date -u +%Y-%m-%dT%H:%M:%SZ) \
     -t paprika:$VERSION .
   docker run --rm --no-healthcheck paprika:$VERSION --version        # prints the version, not "dev"
   .github/scripts/docker-smoke.sh paprika:$VERSION                   # the same smoke test as CI
   ```

7. Ask the maintainer for approval, sharing the checklist results. Stop here until you get an explicit yes for this version.

## The cut

Tag the merge commit of the release PR and push the tag:

```bash
VERSION=1.0.0                     # the version you are cutting
git fetch origin main
git switch --detach origin/main   # the merge commit of the release PR
git tag -a v$VERSION -m "Paprika $VERSION"
git push origin v$VERSION
```

Create the GitHub release from that tag, using the version's section of `CHANGELOG.md` as its notes.

### Docker images and Official MCP Registry

Pushing the tag starts [`release-image.yml`](../../.github/workflows/release-image.yml), which builds the image from the tag, smoke-tests it, scans it with Trivy, and publishes it to GHCR and Docker Hub, signed and with an SBOM ([published images](docker.md#published-images)). Once the image is published and verified, the downstream `publish-mcp-registry` job validates [`server.json`](../../server.json) and publishes `io.github.paprikaoss/paprika` to the [Official MCP Registry](https://registry.modelcontextprotocol.io) via GitHub Actions OIDC (verified against the `io.modelcontextprotocol.server.name` OCI label in the `Dockerfile`). Check that the run is green and that every tag listed in its summary is published before announcing the release.

If the GitHub release for the tag already exists when the workflow finishes, it attaches `sbom*.spdx.json`, `digests.txt`, and `SHA256SUMS-image` to the release automatically; otherwise download them from the `paprika-<version>-image` workflow artifact and attach them when creating the release.

To publish a tag cut before the workflow existed (v0.1.0), run it manually in GitHub via **Actions → Release image → Run workflow**, enter the tag, and leave **dry run** off.

### Desktop packages (preview)

The desktop app ([ADR 0017](adr/0017-desktop-app-tauri.md), accepted) is built by [`release-desktop.yml`](../../.github/workflows/release-desktop.yml). That workflow runs only on the pushed `v*` tag (or manual `workflow_dispatch`) so the 4-OS bundles are built once hermetically per release; PRs touching `apps/desktop/src-tauri/` run the fast `Desktop shell` check (`cargo fmt`, `cargo audit`, `clippy`, `cargo test`) in [`ci.yml`](../../.github/workflows/ci.yml).

It produces versioned packages for three platforms:

- Linux: `.deb` and AppImage
- macOS: `.dmg` for Apple Silicon and `.dmg` for Intel
- Windows: NSIS installer (`-setup.exe`, x64)

Each package runs a smoke test on its own OS (Linux runs under Xvfb): a fresh install waits for the first setup, the bundled server reports the release version, and killing the app leaves no server behind. On a tag push, the `finalize` job builds a unified `SHA256SUMS` + SPDX SBOM (`sbom-desktop.spdx.json`), signs both keyless with Sigstore (`SHA256SUMS.sigstore.json` and `sbom-desktop.spdx.json.sigstore.json`), and creates a GitHub SLSA build provenance attestation exported alongside the bundles as `paprika-desktop-<version>.intoto.jsonl`.

If the GitHub release for the tag already exists when the `finalize` job finishes, the downstream `attach` job uploads the packages, `SHA256SUMS`, `SHA256SUMS.sigstore.json`, `sbom-desktop.spdx.json`, `sbom-desktop.spdx.json.sigstore.json`, and `paprika-desktop-<version>.intoto.jsonl` to the release automatically; otherwise download them from the `paprika-desktop-<version>-release` workflow artifact and attach them when creating the release. Users can verify downloaded packages before opening them:

```bash
cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json \
  --certificate-identity-regexp '^https://github\.com/paprikaoss/paprika/\.github/workflows/release-desktop\.yml@refs/tags/v.+$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
sha256sum -c --ignore-missing SHA256SUMS
gh attestation verify <package-file> --repo paprikaoss/paprika
```

Between releases, you can package locally with `pnpm desktop:package` (requires Go, Rust, and the WebKitGTK headers; see `apps/desktop/README.md`).

macOS and Windows builds are not signed yet (PAP-A-141). Mention this in the release notes so users know what to expect on first open:

- macOS prompts on first open. Users can open it via **right click › Open** or **System Settings › Privacy & Security › Open Anyway** (the app carries an ad-hoc signature so it runs on Apple Silicon).
- Windows SmartScreen shows a warning. Users can proceed via **More info › Run anyway**.

## After the cut

- Add an empty **Unreleased** section back to the top of both changelogs in the next PR.
- If something is wrong with a release, fix it in a new patch version. Never move or reuse a tag.
