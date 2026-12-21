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
 * `qa/REGRAS-EXTRAIDAS.json`, `qa/features/*.feature`, and referenced test files so CLI tests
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
      path.join(tmpRoot, "qa", "features", "editor-atalhos-canvas.feature"),
      [
        "# language: pt",
        "Funcionalidade: Atalhos do canvas",
        "",
        "  Cenário: Selecionar nó",
        "    Dado um canvas aberto",
        "",
        "  @todo",
        "  Cenário: Atalho pendente",
        "    Dado um canvas aberto",
        "",
        "  @todo-ui",
        "  Esquema do Cenário: Atalho de UI",
        "    Dado a tecla <tecla>",
        "    Exemplos:",
        "      | tecla |",
        "      | A     |",
        "      | B     |",
        "",
      ].join("\n"),
    );

    const rules = {
      versaoProduto: "2.2.0",
      atualizadoEm: "2026-12-21",
      total: 2,
      regras: [
        {
          id: "R-001",
          rf: "RF-01",
          area: "Canvas & Editor",
          regra: "Atalho de seleção funciona no canvas",
          fonte: "docs/en-US/canvas.md",
          status: "coberta",
          bdd: ["qa/features/editor-atalhos-canvas.feature"],
          e2e: [],
          api: ["packages/e2e/test/api.test.ts"],
          unit: ["packages/core/test/sample.test.ts"],
        },
        {
          id: "R-002",
          rf: "RF-11",
          area: "Performance",
          regra: "Suite de performance roda no CI",
          fonte: "docs/en-US/performance.md",
          status: "parcial",
          nota: "Report-only para WebKit",
          bdd: [],
          e2e: [],
          api: [],
          unit: [],
        },
      ],
    };

    const rulesPath = path.join(tmpRoot, "qa", "REGRAS-EXTRAIDAS.json");
    const matrixPath = path.join(tmpRoot, "qa", "MATRIZ-COBERTURA.md");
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
    assert.match(res.stdout, /OK: qa\/REGRAS-EXTRAIDAS\.json validado e qa\/MATRIZ-COBERTURA\.md está atualizado\./);
  });

  it("--json prints a valid summary matching RF_META", () => {
    const res = runScript(realScript, ["--json"], repoRoot);
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.equal(typeof parsed.versaoProduto, "string");
    assert.ok(parsed.totals.total > 0);
    assert.equal(parsed.byRf.length, RF_META.length);
    const sumByRf = parsed.byRf.reduce((acc, r) => acc + r.total, 0);
    assert.equal(sumByRf, parsed.totals.total);
    assert.ok(Array.isArray(parsed.features) && parsed.features.length > 0);
  });
});

describe("qa/coverage-report.mjs (isolated temp fixtures)", () => {
  it("parses executable, @todo, and Scenario Outline @todo-ui scenarios accurately", () => {
    withTempRepo(null, ({ tmpRoot }) => {
      const parsed = parseFeatureFile(path.join(tmpRoot, "qa", "features", "editor-atalhos-canvas.feature"));
      assert.equal(parsed.title, "Atalhos do canvas");
      assert.equal(parsed.executable, 1);
      assert.equal(parsed.todo, 1);
      assert.equal(parsed.todoUi, 2);
      assert.equal(parsed.total, 4);
    });
  });

  it("--write generates MATRIZ-COBERTURA.md and subsequent --check succeeds", () => {
    withTempRepo(null, ({ scriptCopy, matrixPath }) => {
      const writeRes = runScript(scriptCopy, ["--write"]);
      assert.equal(writeRes.status, 0, writeRes.stderr);
      assert.ok(fs.existsSync(matrixPath), "MATRIZ-COBERTURA.md must be created by --write");

      const checkRes = runScript(scriptCopy, ["--check"]);
      assert.equal(checkRes.status, 0, checkRes.stderr);
      assert.match(checkRes.stdout, /OK: qa\/REGRAS-EXTRAIDAS\.json validado/);
    });
  });

  it("--json reports exact counts from the isolated fixture", () => {
    withTempRepo(null, ({ scriptCopy }) => {
      const res = runScript(scriptCopy, ["--json"]);
      assert.equal(res.status, 0, res.stderr);
      const report = JSON.parse(res.stdout);
      assert.equal(report.versaoProduto, "2.2.0");
      assert.equal(report.totals.total, 2);
      assert.equal(report.totals.coberta, 1);
      assert.equal(report.totals.parcial, 1);
      assert.equal(report.totals.gap, 0);
      assert.equal(report.totals.bddExec, 1);
      assert.equal(report.totals.bddTodo, 1);
      assert.equal(report.totals.bddTodoUi, 2);
      assert.equal(report.features.length, 1);
      assert.equal(report.features[0].rf, "RF-01");
    });
  });

  it("--check fails when MATRIZ-COBERTURA.md is missing or drifted", () => {
    withTempRepo(null, ({ scriptCopy, matrixPath }) => {
      const missingRes = runScript(scriptCopy, ["--check"]);
      assert.equal(missingRes.status, 1);
      assert.match(missingRes.stderr, /qa\/MATRIZ-COBERTURA\.md não existe/);

      assert.equal(runScript(scriptCopy, ["--write"]).status, 0);
      fs.appendFileSync(matrixPath, "\n<!-- stale manual edit -->\n");

      const driftRes = runScript(scriptCopy, ["--check"]);
      assert.equal(driftRes.status, 1);
      assert.match(driftRes.stderr, /qa\/MATRIZ-COBERTURA\.md está desatualizado/);
    });
  });

  it("detects broken test paths on disk and fails with exit 1", () => {
    withTempRepo(
      ({ rulesPath, rules }) => {
        rules.regras[0].unit.push("packages/core/test/does-not-exist.test.ts");
        fs.writeFileSync(rulesPath, JSON.stringify(rules, null, 2));
      },
      ({ scriptCopy }) => {
        const res = runScript(scriptCopy, ["--check"]);
        assert.equal(res.status, 1);
        assert.match(res.stderr, /arquivo referenciado não existe no disco: packages\/core\/test\/does-not-exist\.test\.ts/);
      },
    );
  });

  it("rejects path traversal, invalid bdd paths, mismatched totals, and coberta rules with no refs", () => {
    withTempRepo(
      ({ rulesPath, rules }) => {
        rules.total = 999;
        rules.regras[0].bdd = ["packages/e2e/test/api.test.ts"];
        rules.regras[0].unit = ["../outside.test.ts"];
        rules.regras[1].status = "coberta";
        fs.writeFileSync(rulesPath, JSON.stringify(rules, null, 2));
      },
      ({ scriptCopy }) => {
        const res = runScript(scriptCopy, ["--check"]);
        assert.equal(res.status, 1);
        assert.match(res.stderr, /Campo 'total' \(999\) diverge/);
        assert.match(res.stderr, /deve apontar para qa\/features\/\*\.feature/);
        assert.match(res.stderr, /caminho inválido '\.\.\/outside\.test\.ts'/);
        assert.match(res.stderr, /marcada como 'coberta' mas não possui nenhum arquivo de teste referenciado/);
      },
    );
  });

  it("exits 2 when --write and --check are passed together", () => {
    withTempRepo(null, ({ scriptCopy }) => {
      const res = runScript(scriptCopy, ["--write", "--check"]);
      assert.equal(res.status, 2);
      assert.match(res.stderr, /use --write ou --check separadamente/);
    });
  });

  it("computeSummary + renderMarkdown produces deterministic markdown with attention table", () => {
    const data = {
      versaoProduto: "2.2.0",
      atualizadoEm: "2026-12-21",
      total: 1,
      regras: [
        {
          id: "R-001",
          rf: "RF-11",
          area: "Performance",
          regra: "Baseline registrada",
          fonte: "qa/BASELINE.md",
          status: "gap",
          nota: "Em andamento",
          bdd: [],
          e2e: [],
          api: [],
          unit: [],
        },
      ],
    };
    const summary = computeSummary(data, []);
    const md = renderMarkdown(data, [], summary);
    assert.match(md, /Total de regras mapeadas \| \*\*1\*\*/);
    assert.match(md, /## Regras em atenção — gaps, parciais e manuais \(1\)/);
    assert.match(md, /\| R-001 \| RF-11 \| gap \| Baseline registrada \| Em andamento \|/);
  });
});
