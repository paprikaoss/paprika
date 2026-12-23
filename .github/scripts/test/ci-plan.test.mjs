import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import {
  INFRA,
  JS_INFRA,
  PLAN_KEYS,
  affectedLockfileImporters,
  isFullRun,
  isVersionOnlyPackageDiff,
  planFor,
  planLines,
  planSummary,
} from "../ci-plan-lib.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const NOTHING = {
  full: false,
  build: false,
  ts: false,
  unit: false,
  unit_matrix: "[]",
  suites: false,
  suites_matrix: "[]",
  golden: false,
  go: false,
  rust: false,
  sync: false,
  desktop: false,
  team_browser: false,
  gpu_browser: false,
  codeql: false,
  codeql_matrix: "[]",
  docker: false,
  site: false,
};

const plan = (files) => planFor(files);

function assertEverythingOn(p, why) {
  assert.equal(p.full, true, `${why}: full`);
  for (const key of ["build", "ts", "unit", "suites", "golden", "go", "rust", "sync", "desktop", "team_browser", "gpu_browser", "codeql", "docker", "site"]) {
    assert.equal(p[key], true, `${why}: ${key}`);
  }
  assert.deepEqual(
    JSON.parse(p.unit_matrix),
    [
      { pkg: "@paprika/core", mode: "all" },
      { pkg: "@paprika/web", mode: "all" },
    ],
    `${why}: unit_matrix`,
  );
  assert.deepEqual(
    JSON.parse(p.suites_matrix),
    [{ suite: "e2e" }, { suite: "api" }, { suite: "bdd" }],
    `${why}: suites_matrix`,
  );
  assert.deepEqual(JSON.parse(p.codeql_matrix), ["actions", "javascript-typescript", "go", "rust"], `${why}: codeql_matrix`);
}

describe("infra files run everything", () => {
  const infraFiles = [
    ".github/workflows/ci.yml",
    ".github/actions/unknown-new-action/action.yml",
    ".github/scripts/ci-plan.mjs",
    ".github/scripts/ci-plan-lib.mjs",
    "package.json",
  ];
  for (const file of infraFiles) {
    it(`${file} forces the full run`, () => {
      assert.equal(isFullRun([file]), true);
      assertEverythingOn(plan([file]), file);
    });
  }

  it("every INFRA rule has at least one fixture here", () => {
    const matched = INFRA.map((re) => infraFiles.filter((f) => re.test(f)).length);
    matched.forEach((count, i) => assert.ok(count > 0, `INFRA[${i}] (${INFRA[i]}) matches no fixture`));
  });

  it("only the workspace-root and core CI files are full infra", () => {
    for (const file of [
      "apps/web/package.json",
      "packages/core/package.json",
      "my-pnpm-lock.yaml",
      ".github/dependabot.yml",
      ".github/CODEOWNERS",
      ".github/workflows/pages.yml",
      ".github/workflows/release-desktop.yml",
      ".github/workflows/docker-cache.yml",
      ".github/codeql/codeql-config.yml",
      ".github/scripts/docker-smoke.sh",
      ".github/scripts/go-affected.sh",
      ".github/scripts/check-actions-pinned.mjs",
      ".github/scripts/test/ci-plan.test.mjs",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "tsconfig.base.json",
      ".npmrc",
    ]) {
      assert.equal(isFullRun([file]), false, file);
    }
  });

  it("one infra file in a large change forces the full run", () => {
    assertEverythingOn(plan(["docs/en-US/ci.md", "packages/core/src/ops.ts", ".github/workflows/ci.yml"]), "mixed + ci.yml");
  });
});

describe("non-CI workflows, composite actions, scripts, and CodeQL config are scoped", () => {
  it("pages.yml + site + docs (PR #635 shape) runs only site build and actions CodeQL", () => {
    const p = plan([
      ".github/workflows/pages.yml",
      "README.md",
      "apps/site/design/landing.paprika.json",
      "apps/site/src/layouts/Downloads.astro",
      "apps/site/src/lib/releases.ts",
      "docs/en-US/install.md",
      "docs/pt-BR/instalar.md",
    ]);
    assert.deepEqual(p, {
      ...NOTHING,
      site: true,
      codeql: true,
      codeql_matrix: JSON.stringify(["actions"]),
    });
  });

  it("docker-cache.yml runs only docker and actions CodeQL", () => {
    assert.deepEqual(plan([".github/workflows/docker-cache.yml"]), {
      ...NOTHING,
      docker: true,
      codeql: true,
      codeql_matrix: JSON.stringify(["actions"]),
    });
  });

  it("other non-CI workflows run only actions CodeQL (Plan still checks pinned actions)", () => {
    for (const file of [
      ".github/workflows/release-desktop.yml",
      ".github/workflows/release-image.yml",
      ".github/workflows/fuzz.yml",
      ".github/workflows/main-health.yml",
      ".github/workflows/perf.yml",
      ".github/workflows/scorecard.yml",
      ".github/workflows/visual-verify.yml",
    ]) {
      assert.deepEqual(
        plan([file]),
        { ...NOTHING, codeql: true, codeql_matrix: JSON.stringify(["actions"]) },
        file,
      );
    }
  });

  it("setup-cargo-audit runs only rust, sync, desktop, and actions CodeQL", () => {
    assert.deepEqual(plan([".github/actions/setup-cargo-audit/action.yml"]), {
      ...NOTHING,
      rust: true,
      sync: true,
      desktop: true,
      codeql: true,
      codeql_matrix: JSON.stringify(["actions"]),
    });
  });

  it("setup-playwright runs only browser suites (and build) plus actions CodeQL", () => {
    assert.deepEqual(plan([".github/actions/setup-playwright/action.yml"]), {
      ...NOTHING,
      build: true,
      suites: true,
      suites_matrix: JSON.stringify([{ suite: "e2e" }, { suite: "bdd" }]),
      team_browser: true,
      gpu_browser: true,
      codeql: true,
      codeql_matrix: JSON.stringify(["actions"]),
    });
  });

  it("setup-rust-wasm runs only WASM-consuming web/browser checks and actions CodeQL", () => {
    assert.deepEqual(plan([".github/actions/setup-rust-wasm/action.yml"]), {
      ...NOTHING,
      build: true,
      ts: true,
      unit: true,
      unit_matrix: JSON.stringify([{ pkg: "@paprika/web", mode: "all" }]),
      suites: true,
      suites_matrix: JSON.stringify([{ suite: "e2e" }]),
      gpu_browser: true,
      codeql: true,
      codeql_matrix: JSON.stringify(["actions"]),
    });
  });

  it("setup-node-pnpm runs JS/TS/browser/site jobs and skips Go, Rust, sync, desktop, and Docker", () => {
    const p = plan([".github/actions/setup-node-pnpm/action.yml"]);
    assert.equal(p.full, false);
    assert.equal(p.build, true);
    assert.equal(p.ts, true);
    assert.deepEqual(JSON.parse(p.unit_matrix), [
      { pkg: "@paprika/core", mode: "all" },
      { pkg: "@paprika/web", mode: "all" },
    ]);
    assert.deepEqual(JSON.parse(p.suites_matrix), [{ suite: "e2e" }, { suite: "api" }, { suite: "bdd" }]);
    assert.equal(p.golden, true);
    assert.equal(p.team_browser, true);
    assert.equal(p.gpu_browser, true);
    assert.equal(p.site, true);
    assert.deepEqual(JSON.parse(p.codeql_matrix), ["actions"]);
    assert.equal(p.go, false);
    assert.equal(p.rust, false);
    assert.equal(p.sync, false);
    assert.equal(p.desktop, false);
    assert.equal(p.docker, false);
  });

  it("setup-node-pnpm combined with core source still builds Docker", () => {
    const p = plan([".github/actions/setup-node-pnpm/action.yml", "packages/core/src/ops.ts"]);
    assert.equal(p.docker, true);
    assert.deepEqual(JSON.parse(p.codeql_matrix), ["actions", "javascript-typescript"]);
  });

  it("scoped scripts run only the jobs that execute them", () => {
    assert.deepEqual(plan([".github/scripts/docker-smoke.sh"]), { ...NOTHING, docker: true });
    assert.deepEqual(plan([".github/scripts/go-affected.sh"]), { ...NOTHING, go: true });
    assert.deepEqual(plan([".github/scripts/check-actions-pinned.mjs"]), NOTHING);
    assert.deepEqual(plan([".github/scripts/test/ci-plan.test.mjs"]), NOTHING);
  });

  it(".github/codeql/* runs only CodeQL across all languages", () => {
    assert.deepEqual(plan([".github/codeql/codeql-config.yml"]), {
      ...NOTHING,
      codeql: true,
      codeql_matrix: JSON.stringify(["actions", "javascript-typescript", "go", "rust"]),
    });
  });

  it("non-workflow .github files (dependabot, CODEOWNERS) run nothing", () => {
    assert.deepEqual(plan([".github/dependabot.yml", ".github/CODEOWNERS"]), NOTHING);
  });
});

describe("JS workspace infra and pnpm-lock.yaml scoping", () => {
  it("every JS_INFRA rule has a fixture and skips Go, Rust, sync, desktop, WebGPU, and non-JS CodeQL", () => {
    const jsInfraFiles = ["pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json", ".npmrc"];
    const matched = JS_INFRA.map((re) => jsInfraFiles.filter((f) => re.test(f)).length);
    matched.forEach((count, i) => assert.ok(count > 0, `JS_INFRA[${i}] (${JS_INFRA[i]}) matches no fixture`));

    for (const file of jsInfraFiles) {
      const p = plan([file]);
      assert.equal(p.full, false, file);
      assert.equal(p.build, true, file);
      assert.equal(p.ts, true, file);
      assert.deepEqual(
        JSON.parse(p.unit_matrix),
        [
          { pkg: "@paprika/core", mode: "all" },
          { pkg: "@paprika/web", mode: "all" },
        ],
        file,
      );
      assert.deepEqual(JSON.parse(p.suites_matrix), [{ suite: "e2e" }, { suite: "api" }, { suite: "bdd" }], file);
      assert.equal(p.golden, true, file);
      assert.equal(p.team_browser, true, file);
      assert.equal(p.docker, true, file);
      assert.equal(p.site, true, file);
      assert.deepEqual(JSON.parse(p.codeql_matrix), ["javascript-typescript"], file);
      assert.equal(p.go, false, file);
      assert.equal(p.rust, false, file);
      assert.equal(p.sync, false, file);
      assert.equal(p.desktop, false, file);
      assert.equal(p.gpu_browser, false, file);
    }
  });

  it("pnpm-lock.yaml scoped to apps/site runs only the site build", () => {
    const p = planFor(["apps/site/package.json", "pnpm-lock.yaml"], {
      lockfileImporters: new Set(["apps/site"]),
    });
    assert.deepEqual(p, { ...NOTHING, site: true });
  });

  it("pnpm-lock.yaml scoped to apps/web runs only web + Docker + JS CodeQL", () => {
    const p = planFor(["apps/web/package.json", "pnpm-lock.yaml"], {
      lockfileImporters: new Set(["apps/web"]),
    });
    assert.deepEqual(p, {
      ...NOTHING,
      build: true,
      ts: true,
      unit: true,
      unit_matrix: JSON.stringify([{ pkg: "@paprika/web", mode: "all" }]),
      suites: true,
      suites_matrix: JSON.stringify([{ suite: "e2e" }]),
      team_browser: true,
      codeql: true,
      codeql_matrix: JSON.stringify(["javascript-typescript"]),
      docker: true,
    });
  });

  it("pnpm-lock.yaml scoped to packages/e2e runs only e2e/api/team suites", () => {
    const p = planFor(["packages/e2e/package.json", "pnpm-lock.yaml"], {
      lockfileImporters: new Set(["packages/e2e"]),
    });
    assert.deepEqual(p, {
      ...NOTHING,
      build: true,
      ts: true,
      suites: true,
      suites_matrix: JSON.stringify([{ suite: "e2e" }, { suite: "api" }]),
      team_browser: true,
    });
  });

  it("pnpm-lock.yaml scoped to packages/bdd runs only the bdd suite", () => {
    const p = planFor(["packages/bdd/package.json", "pnpm-lock.yaml"], {
      lockfileImporters: new Set(["packages/bdd"]),
    });
    assert.deepEqual(p, {
      ...NOTHING,
      build: true,
      ts: true,
      suites: true,
      suites_matrix: JSON.stringify([{ suite: "bdd" }]),
    });
  });

  it("pnpm-lock.yaml affecting root importer '.' falls back to all JS workspace packages", () => {
    const p = planFor(["pnpm-lock.yaml"], { lockfileImporters: new Set(["."]) });
    assert.equal(p.site, true);
    assert.equal(p.docker, true);
    assert.equal(p.golden, true);
    assert.equal(p.go, false);
    assert.equal(p.rust, false);
  });

  it("affectedLockfileImporters resolves the real workspace pnpm-lock.yaml accurately", () => {
    const lock = readFileSync(join(repoRoot, "pnpm-lock.yaml"), "utf8");

    assert.deepEqual(affectedLockfileImporters(lock, lock), new Set());

    const siteOnly = lock.replace(
      /(  pagefind@[^\n]+:\n    resolution: \{integrity: )[^}]+(\})/,
      "$1sha512-SITE-TEST$2",
    );
    assert.notEqual(siteOnly, lock, "pagefind must exist in pnpm-lock.yaml");
    assert.deepEqual(affectedLockfileImporters(lock, siteOnly), new Set(["apps/site"]));

    const webOnly = lock.replace(
      /(  uqr@[^\n]+:\n    resolution: \{integrity: )[^}]+(\})/,
      "$1sha512-WEB-TEST$2",
    );
    assert.notEqual(webOnly, lock, "uqr must exist in pnpm-lock.yaml");
    assert.deepEqual(affectedLockfileImporters(lock, webOnly), new Set(["apps/web"]));

    const e2eOnly = lock.replace(
      /(  playwright@[^\n]+:\n    resolution: \{integrity: )[^}]+(\})/,
      "$1sha512-E2E-TEST$2",
    );
    assert.notEqual(e2eOnly, lock, "playwright must exist in pnpm-lock.yaml");
    assert.deepEqual(affectedLockfileImporters(lock, e2eOnly), new Set(["packages/e2e"]));

    const overridesChanged = lock.replace("overrides:", "overrides:\n  fake@1.0.0: 2.0.0");
    assert.equal(affectedLockfileImporters(lock, overridesChanged), null);
    assert.equal(affectedLockfileImporters("not-a-lockfile", lock), null);
  });
});

describe("ci:full and empty diffs", () => {
  it("CI_FULL=1 runs everything with no changed file", () => {
    assertEverythingOn(planFor([], { ciFull: true }), "ci:full");
  });

  it("an empty diff without CI_FULL runs nothing", () => {
    assert.deepEqual(plan([]), NOTHING);
  });

  it("a falsy ciFull does not force the full run", () => {
    assert.deepEqual(planFor(["docs/en-US/ci.md"], { ciFull: "" }), NOTHING);
    assert.deepEqual(planFor(["docs/en-US/ci.md"], { ciFull: false }), NOTHING);
  });
});

describe("docs-only changes run only Plan and CI OK", () => {
  it("a docs and README change (including server/README*.md) selects no job", () => {
    assert.deepEqual(
      plan(["README.md", "docs/pt-BR/README.md", "docs/en-US/ci.md", "docs/pt-BR/ci.md", "server/README.md", "server/README.pt-BR.md"]),
      NOTHING,
    );
  });

  it("a design or notes change selects no job", () => {
    assert.deepEqual(plan(["docs/en-US/adr/0001-go-server-sqlite.md", "AGENTS.md", "design/marca.paprika.json"]), NOTHING);
  });
});

describe("each area selects its jobs", () => {
  it("packages/core source runs its unit tests, web unit tests, golden, suites, site, docker, and JS CodeQL", () => {
    const p = plan(["packages/core/src/ops.ts", "packages/core/src/schema.ts"]);
    assert.equal(p.full, false);
    assert.equal(p.ts, true);
    assert.equal(p.build, true);
    assert.equal(p.golden, true, "the Go fixtures come from the TS core");
    assert.deepEqual(JSON.parse(p.unit_matrix), [
      { pkg: "@paprika/core", mode: "changed" },
      { pkg: "@paprika/web", mode: "all" },
    ]);
    assert.equal(p.suites, true);
    assert.deepEqual(JSON.parse(p.suites_matrix), [{ suite: "e2e" }, { suite: "api" }]);
    assert.deepEqual(JSON.parse(p.codeql_matrix), ["javascript-typescript"]);
    assert.equal(p.docker, true);
    assert.equal(p.site, true);
    assert.equal(p.go, false);
    assert.equal(p.rust, false);
  });

  it("packages/core test-only edits run only build and @paprika/core changed unit tests", () => {
    assert.deepEqual(plan(["packages/core/test/ops.test.ts"]), {
      ...NOTHING,
      build: true,
      ts: true,
      unit: true,
      unit_matrix: JSON.stringify([{ pkg: "@paprika/core", mode: "changed" }]),
    });
  });

  it("packages/e2e routes each sub-suite without running unrelated suites", () => {
    assert.deepEqual(plan(["packages/e2e/test/api.test.ts"]), {
      ...NOTHING,
      build: true,
      ts: true,
      suites: true,
      suites_matrix: JSON.stringify([{ suite: "api" }]),
    });

    assert.deepEqual(plan(["packages/e2e/test/e2e/canvas.e2e.test.ts"]), {
      ...NOTHING,
      build: true,
      ts: true,
      suites: true,
      suites_matrix: JSON.stringify([{ suite: "e2e" }]),
    });

    assert.deepEqual(plan(["packages/e2e/test/team/team.e2e.test.ts"]), {
      ...NOTHING,
      build: true,
      ts: true,
      team_browser: true,
    });

    assert.deepEqual(plan(["packages/e2e/test/gpu/scenes.ts"]), {
      ...NOTHING,
      build: true,
      ts: true,
      gpu_browser: true,
    });

    assert.deepEqual(plan(["packages/e2e/test/harness.ts"]), {
      ...NOTHING,
      build: true,
      ts: true,
      suites: true,
      suites_matrix: JSON.stringify([{ suite: "e2e" }, { suite: "api" }, { suite: "bdd" }]),
      team_browser: true,
    });

    assert.deepEqual(plan(["packages/e2e/test/e2e/locale.ts"]), {
      ...NOTHING,
      build: true,
      ts: true,
      suites: true,
      suites_matrix: JSON.stringify([{ suite: "e2e" }, { suite: "bdd" }]),
      team_browser: true,
      gpu_browser: true,
    });

    assert.deepEqual(plan(["packages/e2e/scripts/seed-demo.mjs"]), NOTHING);
  });

  it("packages/bdd and qa/features run the bdd suite; bdd source also tschecks", () => {
    const bddSrc = plan(["packages/bdd/src/steps/mcp.ts"]);
    assert.deepEqual(JSON.parse(bddSrc.suites_matrix), [{ suite: "bdd" }]);
    assert.equal(bddSrc.ts, true, "root typecheck (pnpm -r run typecheck) covers packages/bdd");
    assert.equal(bddSrc.build, true);
    assert.equal(bddSrc.team_browser, false);
    assert.equal(bddSrc.gpu_browser, false);
    assert.equal(bddSrc.docker, false);

    const feature = plan(["qa/features/overview-workspaces.feature"]);
    assert.deepEqual(JSON.parse(feature.suites_matrix), [{ suite: "bdd" }]);
    assert.equal(feature.ts, false, "Gherkin specs are not TypeScript");
    assert.equal(feature.build, true, "the bdd suite needs the Go binary and web build");
  });

  it("the removed TypeScript server path is no longer an area", () => {
    assert.deepEqual(plan(["packages/server/src/mcp.ts"]), NOTHING);
  });

  it("apps/web source triggers build, web unit tests, e2e, team_browser, JS CodeQL, and Docker", () => {
    const p = plan(["apps/web/src/routes/index.tsx"]);
    assert.equal(p.ts, true);
    assert.equal(p.build, true);
    assert.equal(p.unit, true);
    assert.deepEqual(JSON.parse(p.unit_matrix), [{ pkg: "@paprika/web", mode: "all" }]);
    assert.equal(p.docker, true, "the image ships the app");
    assert.equal(p.golden, false);
    assert.equal(p.suites, true, "the browser suites drive the app");
    assert.deepEqual(JSON.parse(p.suites_matrix), [{ suite: "e2e" }]);
    assert.equal(p.team_browser, true);
    assert.deepEqual(JSON.parse(p.codeql_matrix), ["javascript-typescript"]);
  });

  it("apps/web test-only edits run only build and @paprika/web unit tests", () => {
    for (const file of ["apps/web/src/editor/shell.test.tsx", "apps/web/src/test/live-harness.tsx"]) {
      assert.deepEqual(
        plan([file]),
        {
          ...NOTHING,
          build: true,
          ts: true,
          unit: true,
          unit_matrix: JSON.stringify([{ pkg: "@paprika/web", mode: "all" }]),
        },
        file,
      );
    }
  });

  it("the e2e fixtures run the e2e suite (demo also bdd) and golden, not api", () => {
    const p = plan(["packages/e2e/fixtures/demo.paprika.json"]);
    assert.deepEqual(JSON.parse(p.suites_matrix), [{ suite: "e2e" }, { suite: "bdd" }]);
    assert.equal(p.unit, false);
    assert.equal(p.golden, true, "gen-golden.mjs reads packages/e2e/fixtures/*.paprika.json");
    assert.equal(p.build, true);

    const ase = plan(["packages/e2e/fixtures/knight.aseprite"]);
    assert.deepEqual(JSON.parse(ase.suites_matrix), [{ suite: "e2e" }]);
    assert.equal(ase.golden, false);
  });

  it("crates/render builds WASM for the app and skips team_browser and JS CodeQL", () => {
    const p = plan(["crates/render/src/lib.rs"]);
    assert.equal(p.rust, true);
    assert.equal(p.ts, true, "the web build embeds the renderer");
    assert.equal(p.build, true);
    assert.deepEqual(JSON.parse(p.suites_matrix), [{ suite: "e2e" }]);
    assert.deepEqual(JSON.parse(p.unit_matrix), [{ pkg: "@paprika/web", mode: "all" }], "apps/web loads the same WASM build");
    assert.equal(p.gpu_browser, true);
    assert.equal(p.team_browser, false);
    assert.equal(p.docker, true);
    assert.deepEqual(JSON.parse(p.codeql_matrix), ["rust"]);
  });

  it("every file the WASM parity depends on runs the e2e suite that compares DOM and WASM", () => {
    for (const file of [
      "crates/render/src/scene.rs",
      "packages/core/src/displayList.ts",
      "packages/core/src/style.ts",
      "apps/web/src/editor/wasm-module.ts",
      "packages/e2e/test/e2e/wasm.e2e.test.ts",
      "packages/e2e/fixtures/wasm-path-stroke.paprika.json",
    ]) {
      const p = plan([file]);
      assert.equal(p.build, true, file);
      assert.ok(JSON.parse(p.suites_matrix).some((s) => s.suite === "e2e"), file);
    }
  });

  it("the render contract runs Rust and Docker without triggering Rust CodeQL for Go/proto files", () => {
    const protoPlan = plan(["proto/render/v1/render.proto"]);
    assert.equal(protoPlan.rust, true);
    assert.equal(protoPlan.docker, true);
    assert.equal(protoPlan.ts, false);
    assert.deepEqual(JSON.parse(protoPlan.codeql_matrix), []);

    const goRenderPlan = plan(["server/internal/render/render.go"]);
    assert.equal(goRenderPlan.rust, true);
    assert.equal(goRenderPlan.go, true);
    assert.equal(goRenderPlan.docker, true);
    assert.equal(goRenderPlan.ts, false);
    assert.deepEqual(JSON.parse(goRenderPlan.codeql_matrix), ["go"]);
  });

  it("embedded server fonts also run Rust (crates/render embeds them)", () => {
    const p = plan(["server/internal/export/fonts/Inter-Regular.ttf"]);
    assert.equal(p.rust, true);
    assert.equal(p.go, true);
    assert.equal(p.docker, true);
  });

  it("crates/sync runs the team sync job, team_browser, Rust CodeQL, and Docker, not the canvas e2e", () => {
    const p = plan(["crates/sync/src/node.rs"]);
    assert.equal(p.sync, true);
    assert.equal(p.team_browser, true);
    assert.equal(p.rust, false, "the WASM renderer jobs stay off");
    assert.equal(p.ts, false);
    assert.equal(p.go, false);
    assert.equal(p.docker, true, "the image ships paprika-sync");
    assert.deepEqual(JSON.parse(p.codeql_matrix), ["rust"]);
  });

  it("apps/desktop/src-tauri triggers the fast desktop check and Rust CodeQL without rebuilding the app or image", () => {
    const p = plan(["apps/desktop/src-tauri/src/main.rs"]);
    assert.equal(p.desktop, true);
    assert.equal(p.codeql, true);
    assert.deepEqual(JSON.parse(p.codeql_matrix), ["rust"]);
    assert.equal(p.build, false);
    assert.equal(p.docker, false);
  });

  it("pure version-only release bumps skip redundant full CI and Docker builds", () => {
    const before = JSON.stringify({ name: "paprika", version: "1.4.0", scripts: { test: "vitest" } });
    const afterVersionOnly = JSON.stringify({ name: "paprika", version: "1.5.0", scripts: { test: "vitest" } });
    const afterScriptChange = JSON.stringify({ name: "paprika", version: "1.5.0", scripts: { test: "vitest run" } });
    assert.equal(isVersionOnlyPackageDiff(before, afterVersionOnly), true);
    assert.equal(isVersionOnlyPackageDiff(before, afterScriptChange), false);
    assert.equal(isVersionOnlyPackageDiff(before, before), false);

    const releaseFiles = [
      "package.json",
      "packages/core/package.json",
      "packages/e2e/package.json",
      "apps/web/package.json",
      "apps/site/package.json",
      "server.json",
      "CHANGELOG.md",
      "docs/pt-BR/CHANGELOG.md",
      "ROADMAP.md",
      "docs/pt-BR/ROADMAP.md",
    ];
    const versionOnlyPackageJsons = new Set(releaseFiles.filter((f) => f.endsWith("package.json")));
    assert.deepEqual(planFor(releaseFiles, { versionOnlyPackageJsons }), NOTHING);
    // Adding a real code change alongside a release bump still runs that area.
    const withDesktopFix = planFor([...releaseFiles, "apps/desktop/src-tauri/src/main.rs"], { versionOnlyPackageJsons });
    assert.equal(withDesktopFix.full, false);
    assert.equal(withDesktopFix.desktop, true);
    assert.equal(withDesktopFix.docker, false);
    // ci:full still forces everything even for a pure release bump.
    assertEverythingOn(planFor(releaseFiles, { ciFull: true, versionOnlyPackageJsons }), "ci:full release");
  });

  it("the team browser suite runs for the sidecar, the server, the app and its own files, with the build it needs", () => {
    for (const file of ["crates/sync/src/node.rs", "server/internal/team/team.go", "apps/web/src/editor/regions/team.tsx", "packages/core/src/ops.ts", "packages/e2e/test/team/team.e2e.test.ts"]) {
      const p = plan([file]);
      assert.equal(p.team_browser, true, file);
      assert.equal(p.build, true, `${file}: the job downloads the build`);
    }
    assert.equal(plan(["packages/e2e/test/e2e/canvas.e2e.test.ts"]).team_browser, false);
  });

  it("the GPU browser suite runs only for what paints the GPU layer", () => {
    for (const file of [
      "crates/render/src/web.rs",
      "packages/core/src/displayList.ts",
      "apps/web/src/components/frontends/canvas/wasm/layer.ts",
      "apps/web/src/editor/wasm-module.ts",
      "packages/e2e/test/gpu/scenes.ts",
    ]) {
      const p = plan([file]);
      assert.equal(p.gpu_browser, true, file);
      assert.equal(p.build, true, file);
    }
    for (const file of ["apps/web/src/routes/index.tsx", "packages/core/src/ops.ts", "server/internal/core/ops.go"]) {
      assert.equal(plan([file]).gpu_browser, false, file);
    }
  });

  it("server source runs Go, sync, suites, Docker, and Go CodeQL, skipping golden for unrelated packages", () => {
    const p = plan(["server/internal/core/ops.go"]);
    assert.equal(p.go, true);
    assert.equal(p.sync, true);
    assert.equal(p.ts, false);
    assert.equal(p.unit, false);
    assert.equal(p.golden, false);
    assert.equal(p.docker, true);
    assert.deepEqual(JSON.parse(p.suites_matrix), [{ suite: "e2e" }, { suite: "api" }]);
    assert.deepEqual(JSON.parse(p.codeql_matrix), ["go"]);
  });

  it("server/contract and server/scripts run golden; server/scripts skips Go and Docker", () => {
    const contract = plan(["server/contract/styles.md"]);
    assert.equal(contract.go, true);
    assert.equal(contract.golden, true);
    assert.equal(contract.docker, true);

    const script = plan(["server/scripts/gen-golden.mjs"]);
    assert.deepEqual(script, { ...NOTHING, build: true, golden: true });
  });

  it("Go *_test.go edits skip build, suites, Docker, and Go CodeQL", () => {
    assert.deepEqual(plan(["server/internal/core/ops_test.go"]), { ...NOTHING, go: true });
    assert.deepEqual(plan(["server/internal/team/team_test.go"]), { ...NOTHING, go: true, sync: true });
    assert.deepEqual(plan(["server/internal/render/render_test.go"]), { ...NOTHING, go: true, rust: true });
  });

  it("the Docker recipe builds the image and runs nothing else", () => {
    for (const file of ["Dockerfile", ".dockerignore", "compose.yaml", "compose.team.yaml"]) {
      assert.deepEqual(plan([file]), { ...NOTHING, docker: true }, file);
    }
  });

  it("everything the image packages also builds the image", () => {
    for (const file of ["packages/core/src/ops.ts", "apps/web/src/routes/index.tsx", "crates/render/src/lib.rs", "server/internal/core/ops.go"]) {
      assert.equal(plan([file]).docker, true, file);
    }
  });

  it("what the image does not package skips the image", () => {
    for (const file of ["packages/e2e/test/api.test.ts", "packages/e2e/fixtures/demo.paprika.json", "docs/en-US/docker.md", "apps/site/scripts/build.mjs", "server.md", "nested/Dockerfile"]) {
      assert.equal(plan([file]).docker, false, file);
    }
  });

  it("the site, the brand geometry and core build the site", () => {
    for (const file of ["apps/site/src/docs.config.ts", "apps/site/design/landing.paprika.json", "scripts/brand/trio-pixel.mjs", "packages/core/src/style.ts"]) {
      assert.equal(plan([file]).site, true, file);
    }
  });

  it("what the site does not read skips the site build", () => {
    for (const file of ["apps/web/src/routes/index.tsx", "server/internal/server/mcp.go", "crates/render/src/lib.rs", "packages/e2e/test/api.test.ts", "docs/en-US/mcp.md"]) {
      assert.equal(plan([file]).site, false, file);
    }
  });

  it("a path no area owns runs nothing", () => {
    assert.deepEqual(plan(["notes/todo.md", "design/marca.paprika.json", "tools/scratch.sh"]), NOTHING);
  });
});

describe("a mixed change unions every touched area", () => {
  it("core + server + docs keeps the full flags of both areas", () => {
    const p = plan(["packages/core/src/style.ts", "docs/en-US/adr/0002.md", "server/internal/server/routes.go"]);
    assert.equal(p.full, false);
    assert.deepEqual(JSON.parse(p.unit_matrix), [
      { pkg: "@paprika/core", mode: "changed" },
      { pkg: "@paprika/web", mode: "all" },
    ]);
    assert.equal(JSON.parse(p.suites_matrix).length, 2);
    assert.equal(p.golden, true);
    assert.equal(p.go, true);
    assert.equal(p.rust, false);
    assert.deepEqual(JSON.parse(p.codeql_matrix), ["javascript-typescript", "go"]);
  });

  it("web + server selects both stacks without being a full run", () => {
    const p = plan(["apps/web/src/editor/editor.tsx", "server/go.mod"]);
    assert.equal(p.full, false);
    assert.equal(p.ts, true);
    assert.equal(p.go, true);
    assert.equal(p.unit, true);
    assert.equal(JSON.parse(p.suites_matrix).length, 2);
    assert.deepEqual(JSON.parse(p.codeql_matrix), ["javascript-typescript", "go"]);
  });

  it("deleted and renamed files still select their area", () => {
    const p = plan(["packages/core/src/old-query.ts", "apps/web/src/routes/index.tsx"]);
    assert.equal(p.unit, true);
    assert.equal(p.ts, true);
    assert.equal(p.go, false);
  });
});

describe("the published interface", () => {
  it("every plan key is published, in order", () => {
    assert.deepEqual(Object.keys(plan(["packages/core/src/ops.ts"])), PLAN_KEYS);
  });

  it("ci.yml reads exactly the keys the plan publishes", () => {
    const yml = readFileSync(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");
    const read = new Set([...yml.matchAll(/steps\.plan\.outputs\.([a-z_]+)/g)].map((m) => m[1]));
    assert.deepEqual([...read].sort(), [...PLAN_KEYS].sort());
  });

  it("docker-cache.yml keeps a weekly schedule and unsets GITHUB_OUTPUT when reading ci-plan stdout", () => {
    const yml = readFileSync(join(repoRoot, ".github", "workflows", "docker-cache.yml"), "utf8");
    assert.match(yml, /^\s*schedule:\s*\n\s*-\s*cron:\s*"[^"]+"/m);
    assert.match(yml, /GITHUB_OUTPUT=\s+node\s+\.github\/scripts\/ci-plan\.mjs/);
  });

  it("ci.yml checks QA coverage traceability in the plan job", () => {
    const yml = readFileSync(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");
    assert.match(yml, /run:\s*node qa\/coverage-report\.mjs --check/);
  });

  it("perf.yml runs on schedule and workflow_dispatch and uploads the perf report", () => {
    const yml = readFileSync(join(repoRoot, ".github", "workflows", "perf.yml"), "utf8");
    assert.match(yml, /^\s*schedule:\s*\n(?:\s*#.*\n)*\s*-\s*cron:\s*"[^"]+"/m);
    assert.match(yml, /^\s*workflow_dispatch:/m);
    assert.match(yml, /^permissions:\s*\n\s*contents:\s*read/m);
    assert.match(yml, /PAPRIKA_PERF_REPORT:/);
    assert.match(yml, /run:\s*pnpm test:perf\b/);
    assert.match(yml, /if:\s*always\(\)/);
  });

  it("the lines are the booleans and JSON strings GitHub expects", () => {
    const lines = planLines(plan(["docs/en-US/ci.md"]));
    assert.equal(
      lines,
      "full=false\nbuild=false\nts=false\nunit=false\nunit_matrix=[]\nsuites=false\nsuites_matrix=[]\ngolden=false\ngo=false\nrust=false\nsync=false\ndesktop=false\nteam_browser=false\ngpu_browser=false\ncodeql=false\ncodeql_matrix=[]\ndocker=false\nsite=false\n",
    );
  });

  it("the step summary lists the plan and every changed file", () => {
    const summary = planSummary(plan(["docs/en-US/ci.md", "README.md"]), ["docs/en-US/ci.md", "README.md"]);
    assert.match(summary, /^### CI plan\n\n\| output \| value \|\n\| --- \| --- \|\n/);
    assert.match(summary, /\| `full` \| `false` \|/);
    assert.match(summary, /<details><summary>2 changed files<\/summary>/);
    assert.ok(summary.includes("- `docs/en-US/ci.md`"));
    assert.ok(planSummary(plan([]), []).includes("_none_"));
  });
});

describe("the CLI wrapper", () => {
  const script = join(repoRoot, ".github", "scripts", "ci-plan.mjs");

  const run = (args, env) =>
    execFileSync(process.execPath, [script, ...args], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, GITHUB_OUTPUT: "", GITHUB_STEP_SUMMARY: "", CI_FULL: "", ...env },
    });

  it("prints usage and exits 2 without a base ref", () => {
    assert.throws(
      () => run([], {}),
      (err) => {
        assert.equal(err.status, 2);
        assert.match(err.stderr, /usage: ci-plan\.mjs <base-sha> \[head-ref\]/);
        return true;
      },
    );
  });

  it("reports a missing git instead of spawning one from PATH", () => {
    assert.throws(
      () => run(["HEAD", "HEAD"], { PATH: "" }),
      (err) => {
        assert.equal(err.status, 3);
        assert.match(err.stderr, /ci-plan: git not found on PATH/);
        return true;
      },
    );
  });

  it("writes the plan to stdout when GITHUB_OUTPUT is unset", () => {
    assert.equal(run(["HEAD", "HEAD"], {}), planLines(plan([])));
  });

  it("appends the plan to GITHUB_OUTPUT and the summary to GITHUB_STEP_SUMMARY", () => {
    const dir = mkdtempSync(join(tmpdir(), "ci-plan-test-"));
    try {
      const out = join(dir, "output");
      const summary = join(dir, "summary");
      assert.equal(run(["HEAD", "HEAD"], { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary }), "");
      assert.equal(readFileSync(out, "utf8"), planLines(plan([])));
      assert.match(readFileSync(summary, "utf8"), /^### CI plan\n/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads CI_FULL from the environment", () => {
    assert.equal(run(["HEAD", "HEAD"], { CI_FULL: "1" }), planLines(planFor([], { ciFull: true })));
    assert.equal(run(["HEAD", "HEAD"], { CI_FULL: "0" }), planLines(plan([])));
  });
});
