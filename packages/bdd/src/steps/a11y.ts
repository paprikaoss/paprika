// Steps de auditoria de acessibilidade (qa/features/acessibilidade-auditoria.feature).
// axe-core é injetado na página como script (devDep de @paprika/bdd); a região
// de status do canvas vem do editor-header (components/ui/connection-status.tsx,
// role="status"); <html lang> é definido em routes/__root.tsx:34
// (document.documentElement.lang = i18n.resolvedLanguage). Reflow segue WCAG
// 1.4.10: sem rolagem horizontal em viewport estreita.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";

/** Fonte do axe-core resolvida pelo require do pacote (axe.min.js é um IIFE). */
async function axeSource(): Promise<string> {
  const require = createRequire(import.meta.url);
  const path = require.resolve("axe-core/axe.min.js");
  return fs.readFile(path, "utf8");
}

interface AxeViolationNode {
  target: string;
  html?: string;
  failureSummary?: string;
}

interface AxeViolation {
  id: string;
  impact?: string;
  help: string;
  targets: string[];
  nodes: AxeViolationNode[];
}

When("eu executo a auditoria axe na página", async function (this: PaprikaWorld) {
  await this.page.addScriptTag({ content: await axeSource() });
  this.data.axeViolations = (await this.page.evaluate(async () => {
    const w = window as unknown as {
      axe?: { run: (root: Document, opts: unknown) => Promise<{ violations: Array<Record<string, unknown>> }> };
    };
    const res = await w.axe!.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
    // Normaliza para o shape que o Then consome (nodes → targets e detalhes por nó).
    return res.violations.map((v) => {
      const nodes = (v.nodes as Array<Record<string, unknown>>) ?? [];
      return {
        id: String(v.id),
        impact: v.impact as string | undefined,
        help: String(v.help),
        targets: nodes
          .slice(0, 5)
          .map((n) => ((n.target as string[] | undefined) ?? []).join(" ")),
        nodes: nodes.slice(0, 5).map((n) => ({
          target: ((n.target as string[] | undefined) ?? []).join(" "),
          html: n.html as string | undefined,
          failureSummary: n.failureSummary as string | undefined,
        })),
      };
    });
  })) as AxeViolation[];
});

Then(
  "não há violações de impacto {string} ou {string}",
  async function (this: PaprikaWorld, impactA: string, impactB: string) {
    const all = (this.data.axeViolations ?? []) as AxeViolation[];
    const bad = all.filter((v) => v.impact === impactA || v.impact === impactB);
    assert.ok(
      bad.length === 0,
      `violações axe de impacto ${impactA}/${impactB}: ` +
        bad
          .map(
            (v) =>
              `${v.id} (${v.help}) em ${v.targets.join(", ")}` +
              v.nodes
                .map(
                  (n) =>
                    `\n    [${n.target}] html: ${(n.html ?? "").slice(0, 400)}` +
                    (n.failureSummary ? `\n    axe: ${n.failureSummary.replace(/\n/g, " ").slice(0, 300)}` : ""),
                )
                .join(""),
          )
          .join(" | "),
    );
  },
);

Then("o elemento html tem lang {string}", async function (this: PaprikaWorld, lang: string) {
  const actual = await this.page.evaluate(() => document.documentElement.lang);
  assert.equal(actual, lang, `document.documentElement.lang deveria ser "${lang}"`);
});

Then(
  "existe pelo menos uma região role={string} na página",
  async function (this: PaprikaWorld, role: string) {
    const count = await this.page.locator(`[role="${role}"]`).count();
    assert.ok(count >= 1, `nenhuma região role="${role}" encontrada na página`);
  },
);

When(
  "eu reduzo a viewport para {int}x{int}",
  async function (this: PaprikaWorld, width: number, height: number) {
    this.data.viewportBefore = await this.page.viewportSize();
    await this.page.setViewportSize({ width, height });
  },
);

Then("a página não tem rolagem horizontal", async function (this: PaprikaWorld) {
  const overflow = await this.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(overflow <= 2, `a página excede a viewport em ${overflow}px (rolagem horizontal)`);
});

When("eu restauro a viewport original", async function (this: PaprikaWorld) {
  const before = this.data.viewportBefore as { width: number; height: number } | null | undefined;
  assert.ok(before, "viewport original não registrada");
  await this.page.setViewportSize(before);
});

Then("a página volta a caber normalmente", async function (this: PaprikaWorld) {
  const overflow = await this.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(overflow <= 2, `após restaurar a viewport a página excede em ${overflow}px`);
});