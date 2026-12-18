🇺🇸 English | [🇧🇷 Português](../pt-BR/politica-assinatura-codigo.md)

# Code signing policy

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

## Scope

This policy covers official Windows desktop release artifacts for Paprika (`paprikaoss/paprika`):

- Windows x64 NSIS installer (`*-setup.exe`)
- Bundled Windows executables (`paprika-desktop.exe`, `paprika.exe`)

Only binaries built transparently from signed/tagged commits in GitHub Actions ([`release-desktop.yml`](../../.github/workflows/release-desktop.yml)) on GitHub-hosted `windows-latest` runners are submitted for code signing. Locally built binaries and third-party software are never signed under this certificate.

Alongside Authenticode signing for Windows releases, every desktop release publishes unified `SHA256SUMS`, keyless Sigstore Cosign bundles (`SHA256SUMS.sigstore.json`), an SPDX SBOM (`sbom-desktop.spdx.json`), and GitHub build provenance attestations ([Releases](release.md#desktop-packages-preview)).

## Team roles

- **Committers and reviewers:** [Leonardo Moraes (`@leonardo-moraes360`)](https://github.com/leonardo-moraes360), owner of the [`paprikaoss`](https://github.com/paprikaoss) organization. All changes to `main` go through pull requests gated by CI ([CI](ci.md)).
- **Approvers:** [Leonardo Moraes (`@leonardo-moraes360`)](https://github.com/leonardo-moraes360). Multi-factor authentication (MFA) is enforced on GitHub and SignPath accounts, and release signing requires explicit maintainer approval.

## Privacy policy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

Paprika is a local-first application that stores designs in a local SQLite database and binds to loopback (`127.0.0.1`) by default, with no accounts, analytics, or telemetry. Outbound network connections occur only in the explicit, documented cases listed in [SECURITY.md](../../SECURITY.md):

- Fetching font files from Google Fonts when a document uses a family other than Inter (can be turned off in **Settings › Fonts**).
- Checking GitHub's public releases API when the user explicitly opts in to the new-version notice (off by default, anonymous, no workspace data).
- Peer-to-peer team sync ([Team sync](team-sync.md)), [Federation](federation.md), and [Explore](explore.md), all strictly opt-in and inactive unless enabled by the user.

## Reporting issues

To report a security vulnerability or suspect an unauthorized or compromised signed binary, follow [SECURITY.md](../../SECURITY.md) using GitHub Private Vulnerability Reporting.
