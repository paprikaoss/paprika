🇺🇸 English | [🇧🇷 Português](../pt-BR/instalar.md)

# Install with Docker

Paprika runs on your own computer. Docker is the quickest way to start: a single image includes the server, the canvas, and the renderer, so you don't need to install anything else.

## What you need

- [Docker](https://docs.docker.com/get-docker/) with Docker Compose (Docker Desktop includes both).
- Git, if you want to clone the repository and build locally.

## Start Paprika

```bash
git clone https://github.com/paprikaoss/paprika.git
cd paprika
docker compose up -d --build
```

The first build takes a few minutes. When it finishes, open http://localhost:4777 in your browser. You'll see your workspaces; double-click one to open its canvas.

### Without building

Each release also ships as a signed image with an SBOM, so you can skip Git and the local build:

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:latest
```

See [published images](docker.md#published-images) for the Docker Hub name and how to verify the signature.

## Stop and start again

```bash
docker compose down   # stop
docker compose up -d  # start again
```

Your designs live in a Docker volume, so they survive restarts and upgrades.

## Update

Updating leaves your designs intact in the `paprika-data` volume (or in your SQLite file when running from source). On its first start, a newer version copies the database to `<db>.v<from>-to-v<to>.<UTC time>.bak` and then migrates it.

### With Docker Compose

```bash
cd paprika
git pull
docker compose up -d --build
```

### With the published image

Replace the container while keeping the volume:

```bash
VERSION=1.0.0   # the version you are moving to
docker pull ghcr.io/paprikaoss/paprika:$VERSION
docker rm -f paprika
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:$VERSION
```

### From source

Run `git pull`, `pnpm install --frozen-lockfile`, and `pnpm build`, then start `server/bin/paprika serve` again. See [run from source](development.md#run-from-source) for full instructions.

### Be told when there is a new version

Update checks are off by default, so nothing leaves your machine until you turn them on.

To enable them, click the version at the bottom of the side menu (**Paprika 1.0.0**) and check **Tell me when there is a new version**.

Once turned on:

- The server checks GitHub's public releases API once a day. The request is anonymous, with no ID and no data about your workspaces.
- When a release is available, a **New version** item appears in the side menu. It opens the update steps above, along with a ready prompt to paste into your agent or the commands to run yourself.
- **Skip this version** hides the notice until the next release.
- Paprika never downloads or installs updates on its own.

To control this for every browser, set `PAPRIKA_UPDATE_CHECK=on` or `off` on the server. That locks the checkbox in the app. Development builds (`dev`) have no version to compare, so they never check.

## Desktop app (preview)

Each [GitHub release](https://github.com/paprikaoss/paprika/releases/latest) also attaches desktop builds:

- Linux: `.deb` and AppImage
- macOS: `.dmg` for Apple Silicon and `.dmg` for Intel
- Windows: installer (`-setup.exe`, x64)

The app runs the same server in a window, with login turned on. It keeps its data in the app data folder (`~/.local/share/org.paprikaspice.desktop/` on Linux) and writes the MCP address to `mcp-url.txt` inside that folder (port 4777 when it is free).

### Current limitations

- The macOS and Windows builds are not signed yet. On macOS, open the app the first time with right-click › **Open**, or **System Settings** › **Privacy & Security** › **Open Anyway**. On Windows, click **More info** › **Run anyway** on the SmartScreen warning.
- There is no updater yet.
- Screenshots and raster exports still require the Docker image or a source build.

Details: [`apps/desktop`](../../apps/desktop/README.md) · [Code signing policy](code-signing-policy.md).

## Good to know

- Keep the port at 4777. The server only accepts that port to stop other websites from talking to it.
- Paprika listens only on your own machine and has no login by default. An owner login with an encrypted database is available as an experimental option: start with `PAPRIKA_LOGIN=1 docker compose up -d` and follow [first setup with login](docker.md#first-setup-with-login). Either way, don't expose it to a network you don't trust.
- The Docker image already includes Paprika's own renderer for screenshots and image exports, so you don't need a browser.

## Next steps

- [Connect your agent](connect-agent.md) so it can draw on the canvas.
- Read [Docker](docker.md) for backups, import and export, team mode, and other ports.
- Prefer not to use Docker? [Run from source](development.md#run-from-source).
