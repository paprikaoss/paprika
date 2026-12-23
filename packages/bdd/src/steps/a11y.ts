// Accessibility audit steps (qa/features/accessibility-audit.feature).
// axe-core is injected into the page as a script (devDep of @paprika/bdd); the
// canvas status region comes from editor-header (components/ui/connection-status.tsx,
// role="status"); <html lang> is set in routes/__root.tsx:34
// (document.documentElement.lang = i18n.resolvedLanguage). Reflow follows WCAG
// 1.4.10: no horizontal scroll in a narrow viewport.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";

/** axe-core source resolved via package require (axe.min.js is an IIFE). */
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

When("I run the axe audit on the page", async function (this: PaprikaWorld) {
  await this.page.addScriptTag({ content: await axeSource() });
  this.data.axeViolations = (await this.page.evaluate(async () => {
    const w = window as unknown as {
      axe?: { run: (root: Document, opts: unknown) => Promise<{ violations: Array<Record<string, unknown>> }> };
    };
    const res = await w.axe!.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
    // Normalize to the shape consumed by Then (nodes -> targets and per-node details).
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
  "there are no {string} or {string} impact violations",
  async function (this: PaprikaWorld, impactA: string, impactB: string) {
    const all = (this.data.axeViolations ?? []) as AxeViolation[];
    const bad = all.filter((v) => v.impact === impactA || v.impact === impactB);
    assert.ok(
      bad.length === 0,
      `axe ${impactA}/${impactB} violations: ` +
        bad
          .map(
            (v) =>
              `${v.id} (${v.help}) at ${v.targets.join(", ")}` +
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

Then("the html element has lang {string}", async function (this: PaprikaWorld, lang: string) {
  const actual = await this.page.evaluate(() => document.documentElement.lang);
  assert.equal(actual, lang, `document.documentElement.lang should be "${lang}"`);
});

Then(
  "there is at least one role={string} region on the page",
  async function (this: PaprikaWorld, role: string) {
    const count = await this.page.locator(`[role="${role}"]`).count();
    assert.ok(count >= 1, `no role="${role}" region found on the page`);
  },
);

When(
  "I resize the viewport to {int}x{int}",
  async function (this: PaprikaWorld, width: number, height: number) {
    this.data.viewportBefore = await this.page.viewportSize();
    await this.page.setViewportSize({ width, height });
  },
);

Then("the page has no horizontal scroll", async function (this: PaprikaWorld) {
  const overflow = await this.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(overflow <= 2, `page overflows the viewport by ${overflow}px (horizontal scroll)`);
});

When("I restore the original viewport", async function (this: PaprikaWorld) {
  const before = this.data.viewportBefore as { width: number; height: number } | null | undefined;
  assert.ok(before, "original viewport was not recorded");
  await this.page.setViewportSize(before);
});

Then("the page fits normally again", async function (this: PaprikaWorld) {
  const overflow = await this.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(overflow <= 2, `after restoring the viewport the page still overflows by ${overflow}px`);
});
