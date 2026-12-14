import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Lang } from "../docs.config";
import { REPO } from "./paths";
import { ROOT } from "./root";

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };

export const RELEASE_VERSION = process.env.PAPRIKA_RELEASE_VERSION?.trim() || pkg.version;
export const RELEASE_TAG = `v${RELEASE_VERSION}`;
export const RELEASE_URL = `${REPO}/releases/tag/${RELEASE_TAG}`;
export const RELEASES_URL = `${REPO}/releases`;
export const assetUrl = (filename: string) => `${REPO}/releases/download/${RELEASE_TAG}/${filename}`;

export type PlatformId = "linux" | "macos" | "windows";

export interface DownloadAsset {
  label: Record<Lang, string>;
  meta: Record<Lang, string>;
  filename: string;
  url: string;
  primary: boolean;
}

export interface PlatformCard {
  id: PlatformId;
  name: string;
  accent: "yellow" | "red" | "green";
  subtitle: Record<Lang, string>;
  note: Record<Lang, string>;
  assets: DownloadAsset[];
}

export const PLATFORMS: PlatformCard[] = [
  {
    id: "linux",
    name: "Linux",
    accent: "yellow",
    subtitle: {
      en: "Ubuntu 22.04+, Debian, Fedora and other x64 distros.",
      "pt-BR": "Ubuntu 22.04+, Debian, Fedora e outras distros x64.",
    },
    note: {
      en: "Bundled server with local login. App data lives in ~/.local/share/org.paprikaspice.desktop/.",
      "pt-BR": "Servidor embutido com login local. Os dados ficam em ~/.local/share/org.paprikaspice.desktop/.",
    },
    assets: [
      {
        label: { en: "Download .deb", "pt-BR": "Baixar .deb" },
        meta: { en: "amd64 · Debian / Ubuntu", "pt-BR": "amd64 · Debian / Ubuntu" },
        filename: `Paprika_${RELEASE_VERSION}_amd64.deb`,
        url: assetUrl(`Paprika_${RELEASE_VERSION}_amd64.deb`),
        primary: true,
      },
      {
        label: { en: "Download AppImage", "pt-BR": "Baixar AppImage" },
        meta: { en: "amd64 · Universal Linux", "pt-BR": "amd64 · Linux universal" },
        filename: `Paprika_${RELEASE_VERSION}_amd64.AppImage`,
        url: assetUrl(`Paprika_${RELEASE_VERSION}_amd64.AppImage`),
        primary: false,
      },
    ],
  },
  {
    id: "macos",
    name: "macOS",
    accent: "red",
    subtitle: {
      en: "Apple Silicon (M1+) and Intel Macs as disk images.",
      "pt-BR": "Macs Apple Silicon (M1+) e Intel em imagem de disco.",
    },
    note: {
      en: "Unsigned preview — on first open, right-click → Open or System Settings → Privacy & Security → Open Anyway.",
      "pt-BR": "Prévia sem assinatura — na primeira abertura, clique com o botão direito → Abrir ou Ajustes do Sistema → Privacidade e Segurança → Abrir Mesmo Assim.",
    },
    assets: [
      {
        label: { en: "Apple Silicon (.dmg)", "pt-BR": "Apple Silicon (.dmg)" },
        meta: { en: "aarch64 · M1 and newer", "pt-BR": "aarch64 · M1 ou mais recente" },
        filename: `Paprika_${RELEASE_VERSION}_aarch64.dmg`,
        url: assetUrl(`Paprika_${RELEASE_VERSION}_aarch64.dmg`),
        primary: true,
      },
      {
        label: { en: "Intel (.dmg)", "pt-BR": "Intel (.dmg)" },
        meta: { en: "x64 · Intel Mac", "pt-BR": "x64 · Mac Intel" },
        filename: `Paprika_${RELEASE_VERSION}_x64.dmg`,
        url: assetUrl(`Paprika_${RELEASE_VERSION}_x64.dmg`),
        primary: false,
      },
    ],
  },
  {
    id: "windows",
    name: "Windows",
    accent: "green",
    subtitle: {
      en: "Windows 10 and 11 (64-bit NSIS installer).",
      "pt-BR": "Windows 10 e 11 (instalador NSIS 64 bits).",
    },
    note: {
      en: "Unsigned preview — if SmartScreen warns on first run, click More info → Run anyway.",
      "pt-BR": "Prévia sem assinatura — se o SmartScreen avisar na primeira execução, clique em Mais informações → Executar assim mesmo.",
    },
    assets: [
      {
        label: { en: "Download Installer (.exe)", "pt-BR": "Baixar instalador (.exe)" },
        meta: { en: "x64 · Windows installer", "pt-BR": "x64 · Instalador Windows" },
        filename: `Paprika_${RELEASE_VERSION}_x64-setup.exe`,
        url: assetUrl(`Paprika_${RELEASE_VERSION}_x64-setup.exe`),
        primary: true,
      },
    ],
  },
];

export const VERIFY_ARTIFACTS = [
  { label: "SHA256SUMS", url: assetUrl("SHA256SUMS") },
  { label: "SHA256SUMS.sigstore.json", url: assetUrl("SHA256SUMS.sigstore.json") },
  { label: "sbom-desktop.spdx.json", url: assetUrl("sbom-desktop.spdx.json") },
  { label: `paprika-desktop-${RELEASE_VERSION}.intoto.jsonl`, url: assetUrl(`paprika-desktop-${RELEASE_VERSION}.intoto.jsonl`) },
];

export const DOCKER_CMD = `docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:${RELEASE_VERSION}`;

export const DOWNLOADS_COPY: Record<
  Lang,
  {
    pageTitle: string;
    description: string;
    badge: string;
    eyebrowMeta: string;
    heading: string;
    lead: string;
    yourOs: string;
    versionLabel: string;
    verifyTitle: string;
    verifyLead: string;
    releaseNotes: string;
    codeSigningPolicy: string;
    dockerTitle: string;
    dockerLead: string;
    dockerGuide: string;
    sourceTitle: string;
    sourceLead: string;
    devGuide: string;
    allReleases: string;
    copy: string;
    copied: string;
    footerNote: string;
    navLabel: string;
  }
> = {
  en: {
    pageTitle: `Download Paprika ${RELEASE_TAG}`,
    description: `Download Paprika ${RELEASE_TAG} for Linux (.deb, AppImage), macOS (Apple Silicon and Intel .dmg), and Windows (x64 installer). Free and open source (MIT).`,
    badge: "Downloads",
    eyebrowMeta: "Desktop preview · MIT",
    heading: "Download Paprika",
    lead: "Run the canvas and MCP server directly on your computer. Pick your operating system for a direct download.",
    yourOs: "Your OS",
    versionLabel: "Version",
    verifyTitle: `Verify ${RELEASE_TAG} checksums & provenance`,
    verifyLead: "Every release ships with signed SHA-256 checksums, an SPDX SBOM, and SLSA build provenance.",
    releaseNotes: "Release notes",
    codeSigningPolicy: "Code signing policy",
    dockerTitle: "Run with Docker",
    dockerLead: "Includes paprika-render for server screenshots and raster exports, with a signed image and SBOM.",
    dockerGuide: "Docker installation guide",
    sourceTitle: "Build from source",
    sourceLead: "Prefer compiling locally or contributing? Build the Go server, web canvas, and Rust renderer from Git.",
    devGuide: "Development guide",
    allReleases: "All GitHub releases",
    copy: "Copy",
    copied: "Copied",
    footerNote: `MIT License · Paprika ${RELEASE_TAG}`,
    navLabel: "Main navigation",
  },
  "pt-BR": {
    pageTitle: `Baixar Paprika ${RELEASE_TAG}`,
    description: `Baixe o Paprika ${RELEASE_TAG} para Linux (.deb, AppImage), macOS (Apple Silicon e Intel .dmg) e Windows (instalador x64). Gratuito e código aberto (MIT).`,
    badge: "Downloads",
    eyebrowMeta: "Prévia desktop · MIT",
    heading: "Baixar o Paprika",
    lead: "Rode o canvas e o servidor MCP direto no seu computador. Escolha o seu sistema operacional para fazer o download direto.",
    yourOs: "Seu sistema",
    versionLabel: "Versão",
    verifyTitle: `Verificar checksums e proveniência da ${RELEASE_TAG}`,
    verifyLead: "Cada versão inclui checksums SHA-256 assinados, SBOM em SPDX e proveniência de build SLSA.",
    releaseNotes: "Notas da versão",
    codeSigningPolicy: "Política de assinatura de código",
    dockerTitle: "Rodar com Docker",
    dockerLead: "Inclui o paprika-render para screenshots no servidor e exportação raster, com imagem assinada e SBOM.",
    dockerGuide: "Guia de instalação com Docker",
    sourceTitle: "Compilar do código-fonte",
    sourceLead: "Prefere compilar localmente ou contribuir? Compile o servidor Go, o canvas web e o renderizador Rust a partir do Git.",
    devGuide: "Guia de desenvolvimento",
    allReleases: "Todas as releases no GitHub",
    copy: "Copiar",
    copied: "Copiado",
    footerNote: `Licença MIT · Paprika ${RELEASE_TAG}`,
    navLabel: "Navegação principal",
  },
};
