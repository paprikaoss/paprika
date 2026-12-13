import type { Page } from "playwright";
import type { VerifyManifest } from "./manifest.js";

export interface ScenarioContext {
  page: Page;
  baseUrl: string;
  workspaceId: string;
  manifest: VerifyManifest;
}

export type ScreenScenario = (ctx: ScenarioContext) => Promise<void>;

export async function waitSettled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function openEditorWorkspace(page: Page, baseUrl: string, workspaceId: string): Promise<void> {
  await page.goto(`${baseUrl}/w/${workspaceId}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("banner").waitFor({ state: "visible", timeout: 20_000 });
  await page.getByRole("tree").waitFor({ state: "visible", timeout: 20_000 });
  await waitSettled(page);
}

export const defaultScenarios: Record<string, ScreenScenario> = {
  overview: async ({ page, baseUrl }) => {
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.getByRole("main").waitFor({ state: "visible", timeout: 20_000 });
    await waitSettled(page);
  },

  editor: async ({ page, baseUrl, workspaceId }) => {
    await openEditorWorkspace(page, baseUrl, workspaceId);
  },

  "connect-agent": async ({ page, baseUrl, workspaceId, manifest }) => {
    await openEditorWorkspace(page, baseUrl, workspaceId);
    const label = manifest.capture?.locale === "pt-BR" ? "Conectar agente" : "Connect agent";
    await page.getByRole("banner").getByRole("button", { name: label }).click();
    await page.getByRole("dialog").waitFor({ state: "visible", timeout: 10_000 });
    await waitSettled(page);
  },

  "workspace-fonts": async ({ page, baseUrl, workspaceId, manifest }) => {
    await openEditorWorkspace(page, baseUrl, workspaceId);
    // Select a text node on the canvas so Typography / FontPicker is visible in the properties panel.
    const textNode = page.locator('[data-paprika-id][data-node-type="text"], [data-type="text"]').first();
    if ((await textNode.count()) > 0) {
      await textNode.click({ force: true });
    } else {
      // Fallback: pick any text row from the layers tree (demo workspace always has text nodes).
      const treeItem = page.getByRole("treeitem").filter({ hasText: /Paprika|Title|Text|Heading|Card|Button/i }).first();
      if ((await treeItem.count()) > 0) {
        await treeItem.click();
      }
    }
    const toggleLabel = manifest.capture?.locale === "pt-BR" ? /fontes|família/i : /font|family/i;
    const toggle = page.getByRole("button", { name: toggleLabel }).first();
    await toggle.waitFor({ state: "visible", timeout: 10_000 });
    await toggle.click();
    const importLabel = manifest.capture?.locale === "pt-BR" ? "Importar fontes…" : "Import fonts…";
    await page.getByRole("button", { name: importLabel }).click();
    await page.getByRole("dialog").waitFor({ state: "visible", timeout: 10_000 });
    await waitSettled(page);
  },

  "export-dialog": async ({ page, baseUrl, workspaceId, manifest }) => {
    await openEditorWorkspace(page, baseUrl, workspaceId);
    const label = manifest.capture?.locale === "pt-BR" ? "Exportar" : "Export";
    await page.getByRole("banner").getByRole("button", { name: label }).click();
    await page.getByRole("dialog").waitFor({ state: "visible", timeout: 10_000 });
    await waitSettled(page);
  },

  settings: async ({ page, baseUrl }) => {
    await page.goto(`${baseUrl}/settings`, { waitUntil: "domcontentloaded" });
    await page.getByRole("main").waitFor({ state: "visible", timeout: 20_000 });
    await waitSettled(page);
  },
};

export function resolveScenario(
  manifest: VerifyManifest,
  extra?: Record<string, ScreenScenario>,
): { name: string; run: ScreenScenario } {
  const name = manifest.capture?.scenario ?? manifest.screen;
  const fn = extra?.[name] ?? defaultScenarios[name];
  if (!fn) {
    const known = Object.keys({ ...defaultScenarios, ...extra }).sort().join(", ");
    throw new Error(`verify: no Playwright capture scenario registered for "${name}" (known: ${known})`);
  }
  return { name, run: fn };
}
