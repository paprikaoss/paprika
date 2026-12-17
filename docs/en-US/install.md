🇺🇸 English | [🇧🇷 Português](../pt-BR/instalar.md)

# Install Paprika

Paprika runs on your own computer. Pick the desktop app for a direct install, or run the published Docker image in one command.

## Desktop app

Direct downloads for Linux, macOS, and Windows are available on the [Downloads page](https://paprikaspice.org/downloads/) and on each [GitHub release](https://github.com/paprikaoss/paprika/releases/latest):

- **Linux**: `.deb` (Debian/Ubuntu) and AppImage (amd64)
- **macOS**: `.dmg` for Apple Silicon (`aarch64`) and `.dmg` for Intel (`x64`)
- **Windows**: 64-bit NSIS installer (`-setup.exe`, x64)

The desktop app bundles the Go server together with **`paprika-render`** (server-side screenshots and PNG/JPEG/WebP/AVIF/PDF exports) and **`paprika-sync`** (P2P team mode and Explore), so everything works out of the box without Docker or a separate browser.

It runs with local login and encryption at rest enabled, optional **Remember on this computer** (OS keychain), a native OS menu bar (*Check for Updates…*, *Connect Agent (MCP)…*, *Open Data Folder*), Stable/Beta update channels, automatic pre-update versioned backups, and startup rollback recovery. Data lives in the app data folder (`~/.local/share/org.paprikaspice.desktop/` on Linux) and the live MCP URL is written to `mcp-url.txt` (port 4777 when free).

### First launch notes

- The macOS and Windows builds are not signed with paid platform certificates yet. On macOS, open the app the first time with right-click › **Open**, or **System Settings** › **Privacy & Security** › **Open Anyway**. On Windows, click **More info** › **Run anyway** on the SmartScreen warning.
- Release artifacts include signed SHA-256 checksums, an SPDX SBOM, and SLSA build provenance.

Details: [Desktop app](../../apps/desktop/README.md) · [Code signing policy](code-signing-policy.md).

## Run with Docker

A single multi-arch image (`linux/amd64` and `linux/arm64`) includes the server, the canvas, `paprika-render`, and `paprika-sync`, signed and with an SBOM.

### Without building (recommended)

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:latest
```

Also published on Docker Hub (`paprikaoss/paprika:latest`, no anonymous pull rate limits via the Docker-Sponsored Open Source Program). Open http://localhost:4777 in your browser and double-click a workspace to open its canvas.

See [published images](docker.md#published-images) for tags and signature verification.

### With Docker Compose (build locally)

If you want to clone the repository and build locally (needs [Docker](https://docs.docker.com/get-docker/) with Compose and Git):

```bash
git clone https://github.com/paprikaoss/paprika.git
cd paprika
docker compose up -d --build
```

```bash
docker compose down   # stop
docker compose up -d  # start again
```

Your designs live in a Docker volume, so they survive restarts and upgrades.

## Update

Updating leaves your designs intact in the app data folder, the `paprika-data` volume, or your SQLite file. On its first start, a newer version copies the database to `<db>.v<from>-to-v<to>.<UTC time>.bak` and then migrates it.

### Desktop app

Open **Check for Updates…** from the native menu bar or click the version badge in the sidebar. You can switch between **Stable** and **Beta** channels, review automatic **Versioned update backups** under **Settings › Backups**, and rely on automatic startup rollback if an update fails to boot.

### With the published Docker image

Replace the container while keeping the volume:

```bash
VERSION=1.5.1   # the version you are moving to
docker pull ghcr.io/paprikaoss/paprika:$VERSION
docker rm -f paprika
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:$VERSION
```

### With Docker Compose

```bash
cd paprika
git pull
docker compose up -d --build
```

### From source

Run `git pull`, `pnpm install --frozen-lockfile`, and `pnpm build`, then start `server/bin/paprika serve` again. See [run from source](development.md#run-from-source) for full instructions.

### Be told when there is a new version

Update checks are off by default, so nothing leaves your machine until you turn them on.

To enable them, click the version at the bottom of the side menu (for example **Paprika 1.5.1**) and check **Tell me when there is a new version**.

Once turned on:

- The server checks GitHub's public releases API once a day. The request is anonymous, with no ID and no data about your workspaces.
- When a release is available, a **New version** item appears in the side menu. It opens the update steps above, along with a ready prompt to paste into your agent or the commands to run yourself.
- **Skip this version** hides the notice until the next release.
- Paprika never downloads or installs updates on its own.

To control this for every browser, set `PAPRIKA_UPDATE_CHECK=on` or `off` on the server. That locks the checkbox in the app. Development builds (`dev`) have no version to compare, so they never check.

## Good to know

- Keep the port at 4777 when running in Docker or from source. The server checks Host/Origin headers to stop other websites from talking to it.
- In Docker and from source, Paprika listens only on your own machine (`127.0.0.1`) and starts without login by default. To turn on owner login, encryption at rest, 2FA, encrypted backups, and scoped agent tokens, start with `PAPRIKA_LOGIN=1` and follow [first setup with login](docker.md#first-setup-with-login). Either way, don't expose it to a network you don't trust.
- Both the desktop app and the Docker image include Paprika's own `paprika-render` sidecar for screenshots and image/PDF exports, so you don't need a browser.

## Next steps

- [Connect your agent](connect-agent.md) so it can draw and chat on the canvas.
- Read [Docker](docker.md) for backups, import and export, team mode, and other ports.
- Prefer not to use Docker or the desktop bundle? [Run from source](development.md#run-from-source).
