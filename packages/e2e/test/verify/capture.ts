import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Browser } from "playwright";
import { launchBrowser } from "../browser.js";
import { authenticateContext, serverAuth, startServer, type ExternalServer } from "../harness.js";
import {
  effectiveScale,
  expectedPixelSize,
  loadManifests,
  readPngDimensions,
  sha256Hash,
  type LoadedVerifyManifest,
  type VerifyMask,
  type VerifyMode,
} from "./manifest.js";
import { resolveScenario, type ScreenScenario } from "./scenarios.js";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const defaultSeed = join(repoRoot, "packages/e2e/fixtures/demo.paprika.json");
const defaultWebDist = join(repoRoot, "apps/web/dist/client");

export interface CaptureRecord {
  screen: string;
  mode: VerifyMode;
  scenario: string;
  manifestPath: string;
  capturePath: string;
  pngHash: string;
  width: number;
  height: number;
  masks: VerifyMask[];
  durationMs: number;
}

export interface CaptureSummary {
  schemaVersion: 1;
  outDir: string;
  captures: CaptureRecord[];
}

export interface CaptureOptions {
  /** Single *.manifest.json file or directory of manifests. */
  target: string;
  /** Directory where <screen>.<mode>.capture.png and captures.json are written. */
  outDir: string;
  /** Optional already-running Paprika server URL; starts an ephemeral server when omitted. */
  baseUrl?: string;
  /** Optional workspace ID to open (queried from /api/doc when omitted). */
  workspaceId?: string;
  /** Optional seed .paprika.json when starting an ephemeral server (defaults to demo fixture). */
  seed?: string;
  /** Optional built web app root (defaults to apps/web/dist/client). */
  webDist?: string;
  /** Optional additional or overridden screen scenarios. */
  scenarios?: Record<string, ScreenScenario>;
}

async function fetchActiveWorkspaceId(baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/document`, { headers: serverAuth(baseUrl)?.authHeaders });
  if (!res.ok) {
    throw new Error(`verify: GET ${baseUrl}/api/document returned ${res.status}`);
  }
  const body = (await res.json()) as { doc?: { id?: string } };
  if (!body.doc?.id) {
    throw new Error("verify: active document has no id");
  }
  return body.doc.id;
}

export async function captureScreens(opts: CaptureOptions): Promise<CaptureSummary> {
  const loaded: LoadedVerifyManifest[] = loadManifests(opts.target);
  // Pre-validate that every manifest maps to a known scenario before booting a server/browser.
  const plan = loaded.map((item) => ({
    item,
    resolved: resolveScenario(item.manifest, opts.scenarios),
  }));

  const outDir = resolve(opts.outDir);
  mkdirSync(outDir, { recursive: true });

  let ownedServer: ExternalServer | undefined;
  let baseUrl = opts.baseUrl;
  if (!baseUrl) {
    const webRoot = opts.webDist ?? defaultWebDist;
    if (!existsSync(webRoot)) {
      throw new Error(`verify: built web app not found at ${webRoot} (run pnpm build first)`);
    }
    ownedServer = await startServer({
      seed: opts.seed ?? defaultSeed,
      webRoot,
    });
    baseUrl = ownedServer.url;
  }
  const resolvedBaseUrl = baseUrl;

  let browser: Browser | undefined;
  try {
    const workspaceId = opts.workspaceId ?? (await fetchActiveWorkspaceId(resolvedBaseUrl));
    browser = await launchBrowser();

    const captures: CaptureRecord[] = [];
    for (const { item, resolved } of plan) {
      const m = item.manifest;
      const scale = effectiveScale(m);
      const locale = m.capture?.locale ?? "en";
      const want = expectedPixelSize(m);
      const started = performance.now();

      const context = await browser.newContext({
        viewport: { width: m.width, height: m.height },
        deviceScaleFactor: scale,
        colorScheme: m.mode,
        reducedMotion: "reduce",
      });
      await authenticateContext(context, resolvedBaseUrl);
      try {
        await context.addInitScript(
          ({ theme, lang }) => {
            try {
              localStorage.setItem("paprika-theme", theme);
              localStorage.setItem("i18nextLng", lang);
              localStorage.setItem("paprika.locale", lang);
              document.documentElement.setAttribute("data-theme", theme);
            } catch {
              // Ignore storage restrictions on about:blank.
            }
          },
          { theme: m.mode, lang: locale },
        );
        const page = await context.newPage();
        await resolved.run({ page, baseUrl: resolvedBaseUrl, workspaceId, manifest: m });

        // Ensure theme attribute stays pinned to the manifest mode before capturing.
        await page.evaluate((theme) => {
          document.documentElement.setAttribute("data-theme", theme);
        }, m.mode);

        let pngBuf: Buffer;
        if (m.capture?.selector) {
          const loc = page.locator(m.capture.selector).first();
          await loc.waitFor({ state: "visible", timeout: 10_000 });
          pngBuf = await loc.screenshot({ animations: "disabled" });
        } else {
          pngBuf = await page.screenshot({ animations: "disabled", fullPage: false });
        }

        const got = readPngDimensions(pngBuf);
        if (got.width !== want.width || got.height !== want.height) {
          throw new Error(
            `verify: capture for "${m.screen}" (${m.mode}) is ${got.width}x${got.height}, expected reference size ${want.width}x${want.height}`,
          );
        }

        const capturePath = join(outDir, `${m.screen}.${m.mode}.capture.png`);
        writeFileSync(capturePath, pngBuf);
        captures.push({
          screen: m.screen,
          mode: m.mode,
          scenario: resolved.name,
          manifestPath: item.path,
          capturePath,
          pngHash: sha256Hash(pngBuf),
          width: got.width,
          height: got.height,
          masks: m.masks ?? [],
          durationMs: Math.round(performance.now() - started),
        });
      } finally {
        await context.close();
      }
    }

    const summary: CaptureSummary = {
      schemaVersion: 1,
      outDir,
      captures,
    };
    writeFileSync(join(outDir, "captures.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
    return summary;
  } finally {
    await browser?.close();
    await ownedServer?.stop();
  }
}
