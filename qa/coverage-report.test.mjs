import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import {
  RF_META,
  computeSummary,
  parseFeatureFile,
  renderMarkdown,
} from "./coverage-report.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const realScript = path.join(here, "coverage-report.mjs");

function runScript(scriptPath, args = [], cwd = path.resolve(path.dirname(scriptPath), "..")) {
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

/**
 * Builds a minimal, self-contained temporary copy of a repo with `qa/coverage-report.mjs`,
 * `qa/EXTRACTED-RULES.json`, `qa/features/*.feature`, and referenced test files so CLI tests
 * can mutate fixtures freely without touching tracked `qa/` files.
 */
function withTempRepo(setupFn, testFn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "paprika-cov-test-"));
  try {
    fs.mkdirSync(path.join(tmpRoot, "qa", "features"), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, "packages", "core", "test"), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, "packages", "e2e", "test"), { recursive: true });

    const scriptCopy = path.join(tmpRoot, "qa", "coverage-report.mjs");
    fs.copyFileSync(realScript, scriptCopy);

    fs.writeFileSync(path.join(tmpRoot, "packages", "core", "test", "sample.test.ts"), "// stub\n");
    fs.writeFileSync(path.join(tmpRoot, "packages", "e2e", "test", "api.test.ts"), "// stub\n");

    fs.writeFileSync(
      path.join(tmpRoot, "qa", "features", "editor-canvas-shortcuts.feature"),
      [
        "Feature: Canvas shortcuts",
        "",
        "  Scenario: Select node",
        "    Given an open canvas",
        "",
        "  Example: Nudge selection",
        "    Given an open canvas",
        "",
        "  @todo",
        "  Scenario: Pending shortcut",
        "    Given an open canvas",
        "",
        "  @todo-ui",
        "  Scenario Outline: UI shortcut",
        "    Given the key <key>",
        "    Examples:",
        "      | key |",
        "      | A   |",
        "      | B   |",
        "",
      ].join("\n"),
    );

    const rules = {
      productVersion: "2.2.0",
      updatedAt: "2026-12-23",
      total: 2,
      rules: [
        {
          id: "R-001",
          rf: "RF-01",
          area: "Canvas & Editor",
          rule: "Selection shortcut works on the canvas",
          source: "docs/en-US/canvas.md",
          status: "covered",
          bdd: ["qa/features/editor-canvas-shortcuts.feature"],
          e2e: [],
          api: ["packages/e2e/test/api.test.ts"],
          unit: ["packages/core/test/sample.test.ts"],
        },
        {
          id: "R-002",
          rf: "RF-11",
          area: "Performance",
          rule: "Performance suite runs in CI",
          source: "docs/en-US/performance.md",
          status: "partial",
          note: "Report-only for WebKit",
          bdd: [],
          e2e: [],
          api: [],
          unit: [],
        },
      ],
    };

    const rulesPath = path.join(tmpRoot, "qa", "EXTRACTED-RULES.json");
    const matrixPath = path.join(tmpRoot, "qa", "COVERAGE-MATRIX.md");
    fs.writeFileSync(rulesPath, JSON.stringify(rules, null, 2));

    if (setupFn) {
      setupFn({ tmpRoot, scriptCopy, rulesPath, matrixPath, rules });
    }

    return testFn({ tmpRoot, scriptCopy, rulesPath, matrixPath, rules });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

describe("qa/coverage-report.mjs (real repository)", () => {
  it("--check passes on the current repository", () => {
    const res = runScript(realScript, ["--check"], repoRoot);
    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.match(res.stdout, /OK: qa\/EXTRACTED-RULES\.json validated and qa\/COVERAGE-MATRIX\.md is up to date\./);
  });

  it("--json prints a valid summary matching RF_META", () => {
    const res = runScript(realScript, ["--json"], repoRoot);
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.equal(typeof parsed.productVersion, "string");
    assert.ok(parsed.totals.total > 0);
    assert.equal(parsed.byRf.length, RF_META.length);
    const sumByRf = parsed.byRf.reduce((acc, r) => acc + r.total, 0);
    assert.equal(sumByRf, parsed.totals.total);
    assert.ok(Array.isArray(parsed.features) && parsed.features.length > 0);
  });
});

describe("qa/coverage-report.mjs (isolated temp fixtures)", () => {
  it("parses executable, Example, @todo, and Scenario Outline @todo-ui scenarios accurately", () => {
    withTempRepo(null, ({ tmpRoot }) => {
      const parsed = parseFeatureFile(path.join(tmpRoot, "qa", "features", "editor-canvas-shortcuts.feature"));
      assert.equal(parsed.title, "Canvas shortcuts");
      assert.equal(parsed.executable, 2);
      assert.equal(parsed.todo, 1);
      assert.equal(parsed.todoUi, 2);
      assert.equal(parsed.total, 5);
    });
  });

  it("--write generates COVERAGE-MATRIX.md and subsequent --check succeeds", () => {
    withTempRepo(null, ({ scriptCopy, matrixPath }) => {
      const writeRes = runScript(scriptCopy, ["--write"]);
      assert.equal(writeRes.status, 0, writeRes.stderr);
      assert.ok(fs.existsSync(matrixPath), "COVERAGE-MATRIX.md must be created by --write");

      const checkRes = runScript(scriptCopy, ["--check"]);
      assert.equal(checkRes.status, 0, checkRes.stderr);
      assert.match(checkRes.stdout, /OK: qa\/EXTRACTED-RULES\.json validated/);
    });
  });

  it("--json reports exact counts from the isolated fixture", () => {
    withTempRepo(null, ({ scriptCopy }) => {
      const res = runScript(scriptCopy, ["--json"]);
      assert.equal(res.status, 0, res.stderr);
      const report = JSON.parse(res.stdout);
      assert.equal(report.productVersion, "2.2.0");
      assert.equal(report.totals.total, 2);
      assert.equal(report.totals.covered, 1);
      assert.equal(report.totals.partial, 1);
      assert.equal(report.totals.gap, 0);
      assert.equal(report.totals.bddExec, 2);
      assert.equal(report.totals.bddTodo, 1);
      assert.equal(report.totals.bddTodoUi, 2);
      assert.equal(report.features.length, 1);
      assert.equal(report.features[0].rf, "RF-01");
    });
  });

  it("--check fails when COVERAGE-MATRIX.md is missing or drifted", () => {
    withTempRepo(null, ({ scriptCopy, matrixPath }) => {
      const missingRes = runScript(scriptCopy, ["--check"]);
      assert.equal(missingRes.status, 1);
      assert.match(missingRes.stderr, /qa\/COVERAGE-MATRIX\.md does not exist/);

      assert.equal(runScript(scriptCopy, ["--write"]).status, 0);
      fs.appendFileSync(matrixPath, "\n<!-- stale manual edit -->\n");

      const driftRes = runScript(scriptCopy, ["--check"]);
      assert.equal(driftRes.status, 1);
      assert.match(driftRes.stderr, /qa\/COVERAGE-MATRIX\.md is out of date/);
    });
  });

  it("detects broken test paths on disk and fails with exit 1", () => {
    withTempRepo(
      ({ rulesPath, rules }) => {
        rules.rules[0].unit.push("packages/core/test/does-not-exist.test.ts");
        fs.writeFileSync(rulesPath, JSON.stringify(rules, null, 2));
      },
      ({ scriptCopy }) => {
        const res = runScript(scriptCopy, ["--check"]);
        assert.equal(res.status, 1);
        assert.match(res.stderr, /referenced file does not exist on disk: packages\/core\/test\/does-not-exist\.test\.ts/);
      },
    );
  });

  it("rejects path traversal, invalid bdd paths, mismatched totals, and covered rules with no refs", () => {
    withTempRepo(
      ({ rulesPath, rules }) => {
        rules.total = 999;
        rules.rules[0].bdd = ["packages/e2e/test/api.test.ts"];
        rules.rules[0].unit = ["../outside.test.ts"];
        rules.rules[1].status = "covered";
        fs.writeFileSync(rulesPath, JSON.stringify(rules, null, 2));
      },
      ({ scriptCopy }) => {
        const res = runScript(scriptCopy, ["--check"]);
        assert.equal(res.status, 1);
        assert.match(res.stderr, /Field 'total' \(999\) does not match/);
        assert.match(res.stderr, /must point to qa\/features\/\*\.feature/);
        assert.match(res.stderr, /invalid path '\.\.\/outside\.test\.ts'/);
        assert.match(res.stderr, /marked as 'covered' but has no referenced test files/);
      },
    );
  });

  it("exits 2 when --write and --check are passed together", () => {
    withTempRepo(null, ({ scriptCopy }) => {
      const res = runScript(scriptCopy, ["--write", "--check"]);
      assert.equal(res.status, 2);
      assert.match(res.stderr, /use --write or --check separately/);
    });
  });

  it("computeSummary + renderMarkdown produces deterministic markdown with attention table", () => {
    const data = {
      productVersion: "2.2.0",
      updatedAt: "2026-12-23",
      total: 1,
      rules: [
        {
          id: "R-001",
          rf: "RF-11",
          area: "Performance",
          rule: "Baseline recorded | path\\check",
          source: "qa/BASELINE.md",
          status: "gap",
          note: "In progress",
          bdd: [],
          e2e: [],
          api: [],
          unit: [],
        },
      ],
    };
    const summary = computeSummary(data, []);
    const md = renderMarkdown(data, [], summary);
    assert.match(md, /Total mapped rules \| \*\*1\*\*/);
    assert.match(md, /## Rules needing attention — gaps, partial, and manual \(1\)/);
    assert.match(md, /\| R-001 \| RF-11 \| gap \| Baseline recorded \\\| path\\\\check \| In progress \|/);
  });
});
