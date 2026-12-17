# Docker

The `Dockerfile` at the root packages everything Paprika needs into one image, with no Chrome and nothing else to install on the host:

- The Go server (MCP over HTTP and stdio, HTTP/WS API, SQLite)
- The web app (`apps/web`, with Tailwind) and the Rust/WASM renderer (`crates/render`)
- `paprika-render`, a sidecar that draws `render_screenshot` and raster exports without a browser ([ADR 0012](adr/0012-server-render-without-chromium.md))
- `paprika-sync`, the team sync sidecar (`crates/sync`)

Português: [docs/pt-BR/docker.md](../pt-BR/docker.md).

## Run

```bash
docker build -t paprika .
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data paprika
# canvas: http://localhost:4777   ·   MCP: http://localhost:4777/mcp
```

Or run with Compose (same settings plus the hardening options below, defined in `compose.yaml`):

```bash
docker compose up -d --build
```

Connect an agent the same way as with a local server: `claude mcp add --transport http paprika http://localhost:4777/mcp`.

### Run it hardened

The image runs with a read-only root filesystem and no privileges. `compose.yaml` sets these flags by default; with `docker run`, pass them explicitly:

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data \
  --read-only --tmpfs /tmp:size=256m,mode=1777 \
  --cap-drop=ALL --security-opt no-new-privileges \
  --memory 2g --pids-limit 512 \
  paprika
```

#### Filesystem, privileges, and user

Only two paths are writable: `/data` (the volume holding the database, tokens, undo history, and team key) and `/tmp` (the private Unix socket for `paprika-render`). Everything else is read-only, and binaries have mode `0555`.

The server binds port 4777 (above 1024), so it needs no Linux capabilities. `--cap-drop=ALL` leaves `CapEff` and `CapBnd` at zero.

The container runs as numeric `USER 65532:65532`, which Kubernetes `runAsNonRoot` can verify directly. A named volume is created with the right owner; a bind mount for `/data` must belong to that uid (`chown 65532:65532 ./data`).

Because the base image is distroless `static`, it has no `sh`, `apt`, `curl`, or `tar`. Use `docker cp` or `docker export` to inspect a running container, and mount the volume in a throwaway container of your own to debug data. Do not add a shell to the image for debugging.

#### Memory and process limits

With an empty database, the server uses about 12 MiB. It keeps the active workspace in memory along with the two workspaces read most recently (by a tab or an agent); any workspace left idle for five minutes goes back to the database.

Workspaces take much more memory than disk space. One with 15,000 nodes (2.8 MB of JSON) uses about 75 MiB of Go heap including undo history. `render_screenshot` starts `paprika-render` on first use and keeps it running. While drawing, it holds one pixmap per screenshot (4 bytes per pixel, or 7.7 MB for a 1600x1200 frame). That is why the examples allocate 2 GiB of memory and 512 pids.

In a container, the server gives the Go heap a soft limit of 60% of the memory limit so the garbage collector works harder before the kernel kills the process. `GOMEMLIMIT` overrides that limit. Past 80% of it, the server logs a warning at most once every ten minutes.

#### Shutdown and health check

`docker stop` sends `SIGTERM`, and the server shuts down cleanly on its own (exit code 0, well under a second).

`HEALTHCHECK` runs `/app/healthcheck`, a small static client for `GET /api/health` (since the image has no `curl`). It probes port 4777 by default. If you move the server (`--port 5000`), set `-e PAPRIKA_HEALTH_PORT=5000`; in Compose, `healthcheck.test: ["CMD", "/app/healthcheck", "5000"]` also works. For one-shot commands (`mcp`, `import`, `export`), pass `--no-healthcheck`.

### Team mode

`compose.team.yaml` turns on peer-to-peer team sync ([team-sync.md](team-sync.md)) on top of `compose.yaml`:

```bash
PAPRIKA_TEAM_NAME=Ana docker compose -f compose.yaml -f compose.team.yaml up -d --build
```

- `PAPRIKA_TEAM_NAME` sets how other members see you (default `paprika`).
- The key, team file, invites, and operation log live in `/data/paprika.team/` on the same volume as the database, so they survive `docker rm` and upgrades. Back up the volume; losing the key means being invited again.
- The Iroh endpoint binds UDP `4778` inside the container. Behind Docker's NAT, peers still reach each other through relays. Uncomment `4778:4778/udp` in `compose.team.yaml` for direct connections. Only keys on the team's allowlist are accepted, though that port is open to anyone who can reach the host.
- `paprika-sync` lives at `/app/paprika-sync`. If the server reports that it cannot find it, the image is broken or custom.
- Run `docker compose up -d` (without the second file) to return to local mode without `--team`. Team data stays in the volume.

### Federation (opt-in)

`compose.yaml` passes `PAPRIKA_FEDERATION_LISTEN`, `PAPRIKA_FEDERATION_URL`, and `PAPRIKA_FEDERATION` to the server. It also defines an optional `federation-proxy` service (Caddy, `caddy:2.11.9-alpine` pinned by digest, running non-root) that runs only with `--profile federation` and puts TLS in front of the federation listener (TCP 4778 inside the Docker network, never published on the host; team sync's UDP 4778 is a separate socket). Set `PAPRIKA_FEDERATION_DOMAIN` (empty refuses to start) and set `PAPRIKA_TOKEN` or `PAPRIKA_LOGIN=1` before enabling `--profile federation`. Nothing federates until you run `docker compose exec paprika /app/paprika federation consent`. See [federation](federation.md) for steps and risks.

`compose.yaml` also passes `PAPRIKA_EXPLORE` and `PAPRIKA_EXPLORE_BOOTSTRAP` (Explore stays off until `paprika explore consent`) and includes an optional `explore-node` service enabled only with `--profile explore-node`. That service runs a standing Explore node (`paprika-sync --explore --node`) from the same image, with UDP 4779 published, its own volume, no database, and no API. Build the image first (`docker compose build`). See [explore](explore.md#running-a-standing-node).

### Data, port, exposure

The SQLite database lives at `/data/paprika.db` inside the container (`PAPRIKA_DB`). Because `/data` is a volume, documents, tokens, and undo/redo history survive `docker rm` and image upgrades. Back it up with `paprika export` or by copying the volume.

Keep the host port at 4777. As DNS-rebinding protection (so a web page you visit cannot make your browser talk to a Paprika instance under another name), the server only accepts requests whose `Host` or `Origin` is `localhost:4777`, `127.0.0.1:4777`, or `[::1]:4777`. Mapping `-p 8080:4777` returns `403`. To use another port, change both sides of the mapping and the server flag: `-p 127.0.0.1:5000:5000 paprika serve --host 0.0.0.0 --port 5000`, and update the health check port as shown above.

Inside the container, the server binds `0.0.0.0` so Docker port forwarding works. The image sets `PAPRIKA_BIND_INTERNAL=1` so `serve` treats that bind as internal and does not ask for a token. Publish the port on loopback (`127.0.0.1:4777:4777`). Before publishing it anywhere else, set `PAPRIKA_TOKEN` ([mcp](mcp.md#connecting-an-agent)), because the server cannot see how Docker publishes the port.

#### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PAPRIKA_DB` | `/data/paprika.db` | Path to the SQLite database inside the container. |
| `PAPRIKA_WEB_ROOT` | `/app/web` | Directory serving the web app. |
| `PAPRIKA_SYNC` | `/app/paprika-sync` | Path to the team sync sidecar (found next to the binary). |
| `PAPRIKA_RENDER` | `/app/paprika-render` | Path to the render sidecar (found next to the binary). |
| `PAPRIKA_TOKEN` | empty | Requires a token on `/api`, `/ws`, `/mcp`, and the web app. Agents send `Authorization: Bearer <token>`; browsers open `http://localhost:4777/?token=<token>` once ([mcp](mcp.md#connecting-an-agent)). `compose.yaml` passes this through, along with the legacy `PAPRIKA_MCP_TOKEN`. |
| `PAPRIKA_IMPORT_DIRS` | `/import` | Directories MCP tools may read local files from (defaults to the read-only `/import` directory, never `/data`). |
| `PAPRIKA_UPDATE_CHECK` | unset | Set to `on` or `off` to toggle the new version notice for every browser and lock the choice in the app ([update](install.md#update)). |
| `PAPRIKA_INSTALL` | `docker` | Set by the image so the update notice shows Docker steps. |

## Import, export and stdio

The image entrypoint is the `paprika` CLI, so every subcommand works against the same volume:

```bash
# import a .paprika.json into the volume's database
docker run --rm -i --no-healthcheck -v paprika-data:/data paprika import /dev/stdin < packages/e2e/fixtures/demo.paprika.json
# export the active workspace (stdout)
docker run --rm --no-healthcheck -v paprika-data:/data paprika export > design.paprika.json
# list workspaces
docker run --rm --no-healthcheck -v paprika-data:/data paprika list
```

For agents that only speak stdio:

```json
{
  "mcpServers": {
    "paprika": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "--no-healthcheck", "--read-only", "--tmpfs", "/tmp:size=256m,mode=1777,noexec,nosuid,nodev", "--cap-drop=ALL", "-v", "paprika-data:/data", "paprika", "mcp", "--no-ui"]
    }
  }
}
```

Stop the HTTP container first if both would write to the same volume at once.

### Importing files by path

MCP tools that read an image or sprite from a path (`import_image`, `import_sprite`, `compare_reference`, `analyze_image`, and `render_screenshot` with `compare`) read from the server's disk, and the container cannot see host files directly. `compose.yaml` mounts `./import` (next to `compose.yaml`) as `/import` read-only and sets `PAPRIKA_IMPORT_DIRS=/import:/data`:

```bash
mkdir -p import && cp ~/art/hero.aseprite import/
# then ask the agent to import /import/hero.aseprite
```

- Mount a different host folder with `PAPRIKA_IMPORT_HOST=/some/folder docker compose up -d`.
- Replace the allowed container folders with `PAPRIKA_IMPORT_DIRS` (a `:`-separated list of container paths). Any missing path or path outside those folders is refused with an error listing the allowed directories.
- With `docker run`, add `-v "$PWD/import:/import:ro" -e PAPRIKA_IMPORT_DIRS=/import:/data`.
- Data URLs work without any folder mounts, up to 3,500,000 bytes.

### Backups

`paprika backup` runs next to the server in the same container and writes into the volume (with Compose, use `docker compose exec paprika /app/paprika backup …`):

```bash
docker exec paprika /app/paprika backup --to /data/backups
# without login, keep the key somewhere else: without it the backups do not open
docker exec paprika /app/paprika backup export-key > paprika-backup-key.txt
docker cp paprika:/data/backups ./paprika-backups
```

#### Restoring a backup

With login on (`PAPRIKA_LOGIN=1`), skip the key file. The backup opens with your password or a recovery code, and `docker run --rm -it --no-healthcheck -v paprika-new:/data -v "$PWD/paprika-backups:/in:ro" paprika restore /in/<file>.paprika-backup` prompts for one.

Without login, restore into a fresh volume by passing the key on stdin (`--key -`), since the container user cannot read a host `0600` file:

```bash
docker run --rm -i --no-healthcheck -v paprika-new:/data -v "$PWD/paprika-backups:/in:ro" \
  paprika restore /in/<file>.paprika-backup --key - < paprika-backup-key.txt
```

#### Scheduled backups

For scheduled off-machine backups, give the container a destination and bucket credentials. The server backs up once a day by default (`serve --backup-every` changes the interval):

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data \
  -e PAPRIKA_BACKUP_TO=s3://my-bucket/paprika \
  -e PAPRIKA_BACKUP_S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com \
  -e PAPRIKA_BACKUP_S3_ACCESS_KEY_ID=<id> -e PAPRIKA_BACKUP_S3_SECRET_ACCESS_KEY=<secret> \
  paprika
curl -s http://127.0.0.1:4777/api/backup/status
```

Format, retention, S3 variables, and verification checks are in [the server README](../../server/README.md#backups).

### First setup with login

Turn login on with `PAPRIKA_LOGIN=1 docker compose up -d` (`compose.yaml` passes it through; with `docker run`, add `-e PAPRIKA_LOGIN=1`).

With login on, initial setup is restricted to a browser on the same machine as the server. Behind Docker's port mapping, the server sees your browser coming from the bridge (`172.x`), not from loopback, so the page asks you to set it up from the terminal. Ask the container for a one-time link and open it:

```sh
docker compose exec paprika /app/paprika setup-link
# or: docker exec <container> /app/paprika setup-link
```

The command talks to the server over the container's own loopback, so only someone who can run commands in the container gets a link. Each link works once and lasts 10 minutes; requesting another cancels the previous one, and nothing secret goes to the log. Opening it reserves setup for that browser for the usual 30 minutes. With a different host port, pass `--open http://localhost:<port>` so the printed link points to it.

### Unattended start with login

With login on, a restarted container comes up locked until someone types the password. For a server that must restart unattended, write a key file once (after initial setup in the browser) into a folder outside the volume owned by the container user, then mount it read-only:

```bash
mkdir paprika-key && sudo chown 65532:65532 paprika-key
docker run --rm -it --no-healthcheck -v paprika-data:/data -v "$PWD/paprika-key:/out" paprika key-file --out /out/paprika.key
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data \
  -e PAPRIKA_LOGIN=1 -e PAPRIKA_KEY_FILE=/run/paprika.key \
  -v "$PWD/paprika-key/paprika.key:/run/paprika.key:ro" \
  paprika
```

The server refuses the file if other users can read it or if the instance was never set up. Whoever reads the file can unlock the data, so keep it out of backups. To revoke it, delete the file and restart. See [SECURITY.md](../../SECURITY.md#threat-model-and-scope) and [the server README](../../server/README.md#login-experimental).

### Running CLI commands inside the container with login and 2FA

When `PAPRIKA_LOGIN=1` and two-factor authentication (TOTP) are active, the first CLI command inside the container that accesses the encrypted database or keystore (for example `docker exec -it <container> /app/paprika backup --to /data/backups`) prompts for both the owner's password and the 6-digit 2FA code. Once authenticated while the server stays unlocked, subsequent CLI runs inside the container reuse that in-memory unlock-cycle session without prompting again until the server locks or restarts.

## Screenshots without a browser

`paprika-render` draws `render_screenshot` (both renderers), `/api/screenshot`, `export_image` (PNG, JPEG, WebP, and AVIF), `compare_reference`, and `fit_to_reference` from a display list built by the Go core ([ADR 0012](adr/0012-server-render-without-chromium.md)). Results include `painter: "paprika-render"` and match Chrome at 0.997 or higher on every fixture board. Anything it does not draw is listed in `warnings`, grouped by rule.

### Fonts

Text in a family other than Inter uses that family's font file ([ADR 0016](adr/0016-server-text-beyond-inter.md)). `paprika-render` fetches each font from Google Fonts on first use and caches it in `/data/fonts/cache`. Characters missing from the family fall back to Inter and then to the Noto family for their script: CJK (Japanese by default), Arabic, Hebrew, Indic scripts, Thai, and so on. Emoji use Noto Color Emoji.

Generic names map to Noto fonts: `serif` uses Noto Serif and `monospace` uses Noto Sans Mono.

For offline rendering, put TTF or OTF files in `/data/fonts/local` or in the folders listed in `PAPRIKA_FONT_DIRS`. Files are matched by the family name inside the font. Set `PAPRIKA_WEB_FONTS=off` to stop downloads.

`warnings` reports any family that could not be loaded (with the reason and target folder) and characters no font covers (drawn as empty boxes). Rich runs and links are not drawn yet; box sizes (`hug` and wrapped text) use real metrics from the loaded font (PAP-A-133) and fall back to the shared estimate only when a font cannot be loaded.

### Unsupported effects and shapes

- Color filters (`saturate`, `grayscale`, `brightness`, `sepia`, `invert`, and `hue-rotate` in `filter` or `backdropFilter`) render without their color effect; blur is kept.
- Backdrop filters on an ellipse or a path, along with remote, GIF, and SVG images, are not drawn.

## Targets

There is one image, based on distroless `static-debian13:nonroot`. `runtime` is the default target, and `--target slim` still builds it for scripts that pass that name. Its current size appears in the "Image sizes" step of the CI `docker` job (the old image with Chrome was 354 MB / 162 MB).

The image runs as uid/gid 65532, like earlier images, so existing volumes keep working.

### Build arguments and labels

OCI labels (`org.opencontainers.image.source`, `.licenses`, `.version`, `.revision`, `.created`) come from build arguments: `docker build --build-arg VERSION=1.2.3 --build-arg REVISION=$(git rev-parse HEAD) .` (Compose reads `PAPRIKA_VERSION` and `PAPRIKA_REVISION`).

`VERSION` also sets the binary version (`paprika --version` and MCP `serverInfo.version`). Without it, the label is `dev` and the binary takes the root `package.json` version with `+src` (`0.2.0+src`), which the [new version notice](install.md#be-told-when-there-is-a-new-version) compares against releases. See [releases](release.md) for cutting a release.

## Published images

Each release is published by [`release-image.yml`](../../.github/workflows/release-image.yml) to the GitHub Container Registry and Docker Hub for `linux/amd64` and `linux/arm64` under the same tags (`docker pull` picks the host architecture):

| Registry | Image |
| --- | --- |
| GHCR | `ghcr.io/paprikaoss/paprika` |
| Docker Hub | `paprikaoss/paprika` (set via the repository variable `DOCKERHUB_IMAGE`; part of the [Docker-Sponsored Open Source Program](https://www.docker.com/community/open-source/application/), exempt from anonymous pull rate limits) |

Every release gets its exact version tag (`0.1.0`). The `<major>.<minor>` (`0.1`), `<major>` (from 1.0 on), and `latest` tags move only when the release is stable and the newest one, so a patch on an older line or a pre-release never moves them.

Run a published image instead of building one:

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:1.0.0
```

### Verifying an image

The digest (`sha256:…`) is the image's checksum; pull and run by digest to get the exact image that was signed. Verify signatures, SBOM attestations, and BuildKit metadata before running:

```bash
IMAGE=ghcr.io/paprikaoss/paprika@sha256:<digest>   # or :<version>
ID='^https://github.com/paprikaoss/paprika/.github/workflows/release-image.yml@refs/(tags/v.+|heads/main)$'
cosign verify "$IMAGE" \
  --certificate-identity-regexp "$ID" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
cosign verify-attestation "$IMAGE" --type spdxjson \
  --certificate-identity-regexp "$ID" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  | jq -r '.payload' | base64 -d | jq '.predicate.packages | length'   # the SBOM's package count
docker buildx imagetools inspect "$IMAGE" --format '{{ json .SBOM }}'   # the SBOM BuildKit attached
docker buildx imagetools inspect "$IMAGE" --format '{{ json .Provenance }}'
```

### Release workflow

The workflow runs when a `v*` tag is pushed (see [releases](release.md)), or manually from the Actions tab (**Release image** > **Run workflow**) for an existing tag with **dry run** on by default (build and smoke test, nothing pushed). Nothing else publishes an image.

Both platforms build natively on Docker Build Cloud when `DOCKER_CLOUD_RELEASE_BUILDER` or `DOCKER_CLOUD_BUILDER` is configured (with `no-cache: true` on the tag builds so releases never reuse shared PR cache layers, and automatic fallback to the GitHub runner on outage or exhausted monthly minutes). On the GitHub runner fallback, both platforms come from a single amd64 runner with no build emulation: every stage that compiles runs on the build machine (`--platform=$BUILDPLATFORM`) and cross-compiles to the target (PAP-A-200). See [how the image is built](#how-the-image-is-built).

In order, `release-image.yml`:

1. Builds the amd64 image from the tag with `VERSION`, `REVISION`, and `CREATED` (the tag's commit time) set.
2. Checks that `paprika --version` prints the version and runs the CI smoke test ([CI](#ci)).
3. Runs the same version check and smoke test for the arm64 build under QEMU.
4. Pushes both platforms as one image index with a BuildKit SBOM (SPDX) and provenance (`mode=max`) attached, then verifies that every tag points to the pushed digest.
5. Signs the digest in each registry with cosign (`--recursive`: the index and each platform's image) using keyless Sigstore signing (the certificate names this workflow and the tag; no key is stored).
6. Attests each platform's SBOM with the same signature and verifies both signature and attestation.
7. Saves `sbom-amd64.spdx.json`, `sbom-arm64.spdx.json` (plus `sbom.spdx.json`, the amd64 file under its old name), `digests.txt`, and `SHA256SUMS` as a workflow artifact.
8. When `DOCKERHUB_IMAGE` is set, runs an advisory Docker Scout CVE summary on the pushed Docker Hub image and, for newest stable releases (the same ones that move `latest`), records the image in Docker Scout's `production` environment.

### Repository setup

One-time setup in the GitHub repository settings:

- Under **Secrets and variables** > **Actions** > **Variables**, set `DOCKERHUB_IMAGE` to `<namespace>/paprika`. Without it, the workflow publishes to GHCR only and prints a warning.
- Under **Variables** (optional), set `DOCKER_CLOUD_BUILDER` to `<namespace>/<builder>` (for example `paprikaoss/paprikaoss-ci`) to run both the PR `docker` job (`ci.yml`) and `release-image.yml` on Docker Build Cloud with automatic fallback to the GitHub runner when unavailable or out of monthly minutes. Leaving it unset disables Build Cloud. Set `DOCKER_CLOUD_RELEASE_BUILDER` if you want `release-image.yml` to use a separate dedicated cloud builder instead of `DOCKER_CLOUD_BUILDER`.
- Under **Secrets**, add `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (a Docker Hub personal access token with *Read & Write* on that repository, not the account password; on real releases with `DOCKERHUB_IMAGE` set, `release-image.yml` uses this token for both Docker Build Cloud and the Docker Hub push). For least-privilege Build Cloud access in PR CI and release dry-runs, you may optionally add `DOCKER_CLOUD_TOKEN` (an organization access token with `cloud-connect` and public repository read; if unset, workflows reuse `DOCKERHUB_TOKEN`) and, only if that token is a personal access token rather than an organization token, the variable `DOCKER_CLOUD_USERNAME` (defaults to the `<namespace>` prefix of the builder).
- GHCR needs no extra secrets because the job's `GITHUB_TOKEN` pushes directly. After the first push, set the package to **Public** in the package settings (GHCR creates it private), so it can be pulled without logging in.

`cosign-release` in the workflow is not a GitHub Action, so Dependabot does not bump it; update it by hand with the installer.

## How the image is built

The Dockerfile uses `# syntax=docker/dockerfile:1` and BuildKit for `linux/amd64` and `linux/arm64` (`docker buildx build --platform linux/amd64,linux/arm64 .`). Every compiling stage runs on the build machine and cross-compiles to the target: the WASM module and web app do not depend on the target, Go builds with `GOARCH=$TARGETARCH`, and the Rust sidecars target `<arch>-unknown-linux-musl` using Debian's cross gcc (`gcc-<arch>-linux-gnu`) as linker and C compiler (for `ring`) when target and host differ. The final stage only copies files, so no build stage needs QEMU. `wasm-bindgen` runs on the build machine and has one checksum-pinned download per build architecture.

The stages are independent, so the Rust, Go, and Node builds run in parallel. Each splits dependencies from application code so editing a source file rebuilds only the last step:

1. `wasm` (`rust`): runs `cargo build --release --target wasm32-unknown-unknown` and `wasm-bindgen` (release binary, checksum-pinned to the same version and checksum as `.github/actions/setup-rust-wasm`). Dependencies compile first against an empty crate in a layer keyed by `Cargo.toml`, `Cargo.lock`, and `.cargo/config.toml` (which turns on WASM SIMD), then the crate itself. The stage fails if `WASM_BINDGEN_VERSION` differs from the `=` pin in `crates/render/Cargo.toml`.
2. `sync` (`rust` + `musl-tools`, or cross gcc): builds `paprika-sync` as a static musl binary with stripped symbols and remapped build paths (set through Cargo environment variables, not `Cargo.toml`), using the same dependency split.
3. `render` (`rust` + `musl-tools`, or cross gcc): builds `paprika-render` (`--features server`) the same way. `build.rs` compiles `proto/render/v1/render.proto` with `protox`, so `protoc` is not needed.
4. `web` (`node`, pnpm checked against `packageManager`): runs `pnpm install --frozen-lockfile --ignore-scripts --filter @paprika/web...` with the pnpm store in a cache mount, builds `packages/core`, copies the WASM output from stage 1 into `apps/web/src/wasm`, and runs `vite build`. It checks that `dist/client/_shell.html` and a `.wasm` exist.
5. `server` (`golang`): downloads modules in one layer, compiles third-party packages in the next (listed via `go list -deps`), then compiles the server with `CGO_ENABLED=0 -tags nodynamic -trimpath -ldflags "-s -w"` (`modernc.org/sqlite` is pure Go, and webp/avif stay on WASM so purego does not pull libc). A cache mount seeded from that layer keeps local rebuilds to a few seconds. The `healthcheck` client is a small program written out in the same Dockerfile.
6. `slim` / `runtime` (distroless `static`): copies the binary to `/app/paprika`, the sidecars to `/app/paprika-sync` (found by `serve --team`) and `/app/paprika-render`, and the canvas to `/app/web` (`PAPRIKA_WEB_ROOT`).

`.dockerignore` is an allowlist: the build context carries only what the stages copy, keeping tests, test fixtures, and the other apps out so editing them never invalidates a layer. The context is 5.6 MB.

Base images and downloads are pinned: every `FROM` uses `name:tag@sha256:digest`, and both `wasm-bindgen` and `pnpm` (the npm tarball) use `ADD --checksum`.

## Keeping the pins up to date

- Base image digests: Dependabot (`docker` ecosystem in `.github/dependabot.yml`) updates the tag and digest in `FROM` lines together. By hand, run `docker buildx imagetools inspect <image>:<tag> --format '{{.Manifest.Digest}}'` and replace the `@sha256:` part.
- Overriding a base image (for a mirror, an internal registry, or a CA injected for a proxy): override the full pinned reference with `docker buildx build --build-context rust:1.100-slim-trixie@sha256:<digest>=docker-image://<other> .`.
- `wasm-bindgen`: keep `wasm-bindgen = "=…"` in `crates/render/Cargo.toml` in sync with `WASM_BINDGEN_VERSION`, the amd64/arm64 checksums in `wasm-bindgen-tgz`, and the x86_64 checksum in `.github/actions/setup-rust-wasm`. The build checks the first two against each other; Dependabot ignores this crate.
- `pnpm`: keep `packageManager` in `package.json` in sync with `PNPM_VERSION` and the checksum in the `pnpm-tgz` stage. The build fails if the version differs. Compute the checksum with `curl -sL https://registry.npmjs.org/pnpm/-/pnpm-<version>.tgz | sha256sum`.
- Go: the `golang:` tag must be at least the `go` line of `server/go.mod` (`GOTOOLCHAIN=local` stops the toolchain from downloading another version).
- Node: the `node:` tag follows the `engines` floor and the version CI uses.

## CI

The `docker` job in `.github/workflows/ci.yml` lints the `Dockerfile` with hadolint, builds the image on Docker Build Cloud when `DOCKER_CLOUD_BUILDER` is set (falling back automatically to the GitHub runner and its GitHub Actions layer cache on fork/Dependabot PRs, outages, or exhausted monthly minutes), runs `.github/scripts/docker-smoke.sh` against it, gates on fixable `CRITICAL`/`HIGH` CVEs with Trivy, and writes an advisory Docker Scout comparison against the latest published Docker Hub image to the job summary (skipped on fork and Dependabot PRs, or when `DOCKERHUB_IMAGE` is unset). It then builds the arm64 image (also preferring Docker Build Cloud with local fallback) and runs the same smoke test under QEMU with `SLOW=10` (ten times the usual waits).

The smoke test runs the image hardened (`--read-only --cap-drop=ALL --security-opt no-new-privileges`, memory and pid limits) and checks:

- Numeric non-root user, no shell, and no capabilities left
- `HEALTHCHECK` turning healthy
- Canvas and WASM asset served, and foreign `Host` refused
- MCP over `/mcp`: `initialize`, `tools/list`, `create_nodes`, `render_screenshot` (drawn by `paprika-render`, with no warnings), and `export_image`
- `/app/paprika-sync` present and mode `0555`
- Database surviving a container restart
- Team mode (sidecar up, key kept on the volume)
- Clean `docker stop` in under 8 seconds

The job runs when a PR touches `Dockerfile`, `.dockerignore`, `compose.yaml`, or anything that goes into the image (`server/`, `apps/web/`, `crates/render/`, `crates/sync/`, `packages/core/`), plus on full runs. See [ci.md](ci.md).

Run the same checks locally (the port must be 4777):

```bash
docker build -t paprika:dev . && .github/scripts/docker-smoke.sh paprika:dev
```
