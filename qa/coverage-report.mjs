#!/usr/bin/env node
/**
 * QA Traceability & Coverage Report for Paprika (zero external dependencies).
 *
 * Reads `qa/EXTRACTED-RULES.json`, scans `qa/features/*.feature`, validates
 * that every referenced test file exists on disk, prints a summary table by
 * RF area, and can generate (`--write`) or verify (`--check`)
 * `qa/COVERAGE-MATRIX.md`.
 *
 * Usage:
 *   node qa/coverage-report.mjs           # validate + print summary table
 *   node qa/coverage-report.mjs --write   # validate + write qa/COVERAGE-MATRIX.md
 *   node qa/coverage-report.mjs --check   # validate + verify qa/COVERAGE-MATRIX.md is up to date
 *   node qa/coverage-report.mjs --json    # validate + print summary JSON
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const RULES_PATH = path.join(REPO_ROOT, "qa", "EXTRACTED-RULES.json");
const FEATURES_DIR = path.join(REPO_ROOT, "qa", "features");
const MATRIX_PATH = path.join(REPO_ROOT, "qa", "COVERAGE-MATRIX.md");

export const RF_META = [
  { rf: "RF-01", name: "Canvas & Editor" },
  { rf: "RF-02", name: "History & Undo" },
  { rf: "RF-03", name: "Components & Design System" },
  { rf: "RF-04", name: "Workspaces & Pages" },
  { rf: "RF-05", name: "Sprites & Animation" },
  { rf: "RF-06", name: "MCP & Agents" },
  { rf: "RF-07", name: "Team Collaboration" },
  { rf: "RF-08", name: "Import & Export" },
  { rf: "RF-09", name: "Security & Auth" },
  { rf: "RF-10", name: "Accessibility" },
  { rf: "RF-11", name: "Performance" },
  { rf: "RF-12", name: "Installation & Distribution" },
  { rf: "RF-VV", name: "Visual Verification" },
];

const RF_KNOWN = new Set(RF_META.map((m) => m.rf));
const VALID_STATUSES = new Set(["covered", "partial", "manual", "gap"]);
const COVERAGE_FIELDS = ["bdd", "e2e", "api", "unit"];

/** Primary RF attribution for BDD feature files (used for per-RF BDD counts). */
const FEATURE_RF_MAP = {
  "editor-canvas-shortcuts.feature": "RF-01",
  "spacing-handles.feature": "RF-01",
  "surfaces-2-0.feature": "RF-01",
  "surfaces-2-2.feature": "RF-01",
  "vectors-handdrawn.feature": "RF-01",
  "shaders-and-embeds.feature": "RF-01",
  "author-aware-undo-history.feature": "RF-02",
  "components-design-system.feature": "RF-03",
  "responsive-tokens.feature": "RF-03",
  "library-favorites-and-scoping.feature": "RF-03",
  "overview-workspaces.feature": "RF-04",
  "open-file-tabs.feature": "RF-04",
  "sprites-animation.feature": "RF-05",
  "mcp-agent-canvas.feature": "RF-06",
  "mcp-advanced-flows.feature": "RF-06",
  "mcp-unified-surface.feature": "RF-06",
  "team-collaboration.feature": "RF-07",
  "code-export.feature": "RF-08",
  "video-export.feature": "RF-08",
  "federation-explore.feature": "RF-09",
  "access-security.feature": "RF-09",
  "cli-security.feature": "RF-09",
  "accessibility-audit.feature": "RF-10",
  "memory-eviction.feature": "RF-11",
  "ota-updater.feature": "RF-12",
  "distribution-cli.feature": "RF-12",
  "visual-verification.feature": "RF-VV",
};

function isSafeRepoRelative(p) {
  if (typeof p !== "string" || p.length === 0) return false;
  if (path.isAbsolute(p) || p.includes("\\")) return false;
  const normalized = path.posix.normalize(p);
  return !normalized.startsWith("../") && normalized !== "..";
}

/**
 * Parses a single English Gherkin `.feature` file and counts executable,
 * `@todo`, and `@todo-ui` scenarios (expanding `Examples:` rows for Scenario Outlines).
 */
export function parseFeatureFile(absPath) {
  const raw = fs.readFileSync(absPath, "utf8");
  const lines = raw.split(/\r?\n/);

  let featureTitle = "";
  let inFeature = false;
  const featureTags = [];
  let pendingTags = [];
  const scenarios = [];

  let activeOutline = null;
  let inExamples = false;
  let sawExamplesHeader = false;

  const finalizeOutline = () => {
    if (!activeOutline) return;
    const count = activeOutline.exampleRows > 0 ? activeOutline.exampleRows : 1;
    for (let i = 0; i < count; i++) {
      scenarios.push({
        name: count > 1 ? `${activeOutline.name} (#${i + 1})` : activeOutline.name,
        tags: activeOutline.tags,
        bucket: activeOutline.bucket,
      });
    }
    activeOutline = null;
    inExamples = false;
    sawExamplesHeader = false;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    if (line.startsWith("@")) {
      const tags = line.split(/\s+/).filter((t) => t.startsWith("@"));
      if (!inFeature) {
        featureTags.push(...tags);
      } else {
        if (inExamples) finalizeOutline();
        pendingTags.push(...tags);
      }
      continue;
    }

    const colonIdx = line.indexOf(":");
    if (colonIdx > 0) {
      const keyword = line.slice(0, colonIdx).trim();
      const rest = line.slice(colonIdx + 1).trim();

      if (keyword === "Feature") {
        inFeature = true;
        featureTitle = rest;
        continue;
      }

      if (keyword === "Background") {
        finalizeOutline();
        pendingTags = [];
        continue;
      }

      if (keyword === "Scenario Outline" || keyword === "Scenario Template") {
        finalizeOutline();
        const tags = [...new Set([...featureTags, ...pendingTags])];
        pendingTags = [];
        const bucket = tags.includes("@todo-ui")
          ? "todoUi"
          : tags.includes("@todo")
            ? "todo"
            : "executable";
        activeOutline = { name: rest, tags, bucket, exampleRows: 0 };
        inExamples = false;
        sawExamplesHeader = false;
        continue;
      }

      if (keyword === "Scenario" || keyword === "Example") {
        finalizeOutline();
        const tags = [...new Set([...featureTags, ...pendingTags])];
        pendingTags = [];
        const bucket = tags.includes("@todo-ui")
          ? "todoUi"
          : tags.includes("@todo")
            ? "todo"
            : "executable";
        scenarios.push({ name: rest, tags, bucket });
        continue;
      }

      if (keyword === "Examples" || keyword === "Scenarios") {
        if (activeOutline) {
          inExamples = true;
          sawExamplesHeader = false;
        }
        pendingTags = [];
        continue;
      }
    }

    if (inExamples && activeOutline) {
      if (line.startsWith("|")) {
        if (!sawExamplesHeader) {
          sawExamplesHeader = true;
        } else {
          activeOutline.exampleRows++;
        }
      } else {
        finalizeOutline();
      }
    }
  }
  finalizeOutline();

  let executable = 0;
  let todo = 0;
  let todoUi = 0;
  for (const s of scenarios) {
    if (s.bucket === "executable") executable++;
    else if (s.bucket === "todo") todo++;
    else todoUi++;
  }

  return {
    file: path.basename(absPath),
    relPath: path.posix.join("qa/features", path.basename(absPath)),
    title: featureTitle,
    featureTags,
    executable,
    todo,
    todoUi,
    total: scenarios.length,
    scenarios,
  };
}

export function scanFeatures(rules) {
  if (!fs.existsSync(FEATURES_DIR)) return [];
  const entries = fs
    .readdirSync(FEATURES_DIR)
    .filter((name) => name.endsWith(".feature"))
    .sort();

  const inferredRf = new Map();
  for (const r of rules) {
    for (const rel of r.bdd ?? []) {
      const base = path.posix.basename(rel);
      if (!inferredRf.has(base)) inferredRf.set(base, r.rf);
    }
  }

  return entries.map((name) => {
    const parsed = parseFeatureFile(path.join(FEATURES_DIR, name));
    const rf = FEATURE_RF_MAP[name] ?? inferredRf.get(name) ?? "Other";
    return { ...parsed, rf };
  });
}

export function loadAndValidateRules() {
  const errors = [];
  if (!fs.existsSync(RULES_PATH)) {
    return { data: null, errors: [`File not found: ${RULES_PATH}`] };
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(RULES_PATH, "utf8"));
  } catch (err) {
    return { data: null, errors: [`Invalid JSON in qa/EXTRACTED-RULES.json: ${err.message}`] };
  }

  if (!data || typeof data !== "object" || !Array.isArray(data.rules)) {
    return { data: null, errors: ["Missing or non-array 'rules' field in qa/EXTRACTED-RULES.json"] };
  }

  if (data.total !== data.rules.length) {
    errors.push(`Field 'total' (${data.total}) does not match 'rules' length (${data.rules.length})`);
  }

  const seenIds = new Set();
  for (let i = 0; i < data.rules.length; i++) {
    const r = data.rules[i];
    const label = r?.id ?? `rules[${i}]`;

    if (typeof r?.id !== "string" || !/^R-\d{3}$/.test(r.id)) {
      errors.push(`${label}: invalid 'id' field (expected R-001…)`);
    } else if (seenIds.has(r.id)) {
      errors.push(`${label}: duplicate id '${r.id}'`);
    } else {
      seenIds.add(r.id);
    }

    if (!RF_KNOWN.has(r?.rf)) {
      errors.push(`${label}: invalid 'rf' field ('${r?.rf}')`);
    }

    for (const textField of ["area", "rule", "source"]) {
      if (typeof r?.[textField] !== "string" || r[textField].trim().length === 0) {
        errors.push(`${label}: missing or empty '${textField}' field`);
      }
    }

    if (!VALID_STATUSES.has(r?.status)) {
      errors.push(`${label}: invalid status ('${r?.status}'; expected: covered|partial|manual|gap)`);
    }

    let totalRefs = 0;
    for (const field of COVERAGE_FIELDS) {
      const list = r?.[field];
      if (!Array.isArray(list)) {
        errors.push(`${label}: field '${field}' must be an array`);
        continue;
      }
      const seenPaths = new Set();
      for (const rel of list) {
        if (!isSafeRepoRelative(rel)) {
          errors.push(`${label} [${field}]: invalid path '${rel}'`);
          continue;
        }
        if (seenPaths.has(rel)) {
          errors.push(`${label} [${field}]: duplicate reference '${rel}'`);
          continue;
        }
        seenPaths.add(rel);
        if (field === "bdd" && (!rel.startsWith("qa/features/") || !rel.endsWith(".feature"))) {
          errors.push(`${label} [bdd]: must point to qa/features/*.feature ('${rel}')`);
        }
        const abs = path.join(REPO_ROOT, rel);
        let exists = false;
        try {
          exists = fs.statSync(abs).isFile();
        } catch {
          exists = false;
        }
        if (!exists) {
          errors.push(`${label} [${field}]: referenced file does not exist on disk: ${rel}`);
        }
        totalRefs++;
      }
    }

    if (r?.status === "covered" && totalRefs === 0) {
      errors.push(`${label}: marked as 'covered' but has no referenced test files`);
    }
  }

  return { data, errors };
}

function pct(part, total) {
  if (total === 0) return "0.0%";
  return `${((part / total) * 100).toFixed(1)}%`;
}

export function computeSummary(data, features) {
  const byRf = new Map();
  for (const meta of RF_META) {
    byRf.set(meta.rf, {
      rf: meta.rf,
      name: meta.name,
      total: 0,
      covered: 0,
      partial: 0,
      manual: 0,
      gap: 0,
      bddExec: 0,
      bddTodo: 0,
      bddTodoUi: 0,
      featureCount: 0,
    });
  }

  for (const r of data.rules) {
    const row = byRf.get(r.rf);
    row.total++;
    row[r.status]++;
  }

  for (const f of features) {
    const row = byRf.get(f.rf);
    if (row) {
      row.bddExec += f.executable;
      row.bddTodo += f.todo;
      row.bddTodoUi += f.todoUi;
      row.featureCount++;
    }
  }

  const rows = [...byRf.values()];
  const totals = rows.reduce(
    (acc, r) => ({
      total: acc.total + r.total,
      covered: acc.covered + r.covered,
      partial: acc.partial + r.partial,
      manual: acc.manual + r.manual,
      gap: acc.gap + r.gap,
      bddExec: acc.bddExec + r.bddExec,
      bddTodo: acc.bddTodo + r.bddTodo,
      bddTodoUi: acc.bddTodoUi + r.bddTodoUi,
      featureCount: acc.featureCount + r.featureCount,
    }),
    { total: 0, covered: 0, partial: 0, manual: 0, gap: 0, bddExec: 0, bddTodo: 0, bddTodoUi: 0, featureCount: 0 },
  );

  // Also add any features whose RF wasn't in RF_META (e.g. "Other") to totals
  for (const f of features) {
    if (!byRf.has(f.rf)) {
      totals.bddExec += f.executable;
      totals.bddTodo += f.todo;
      totals.bddTodoUi += f.todoUi;
      totals.featureCount++;
    }
  }

  return { rows, totals };
}

function escapeMdCell(text) {
  return String(text ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .trim();
}

function formatRefsCell(refs) {
  if (!refs || refs.length === 0) return "—";
  return refs
    .map((p) => {
      const base = path.posix.basename(p);
      return `\`${base}\``;
    })
    .join(", ");
}

function statusBadge(status) {
  switch (status) {
    case "covered":
      return "covered";
    case "partial":
      return "partial";
    case "manual":
      return "manual";
    case "gap":
      return "gap";
    default:
      return status;
  }
}

export function renderMarkdown(data, features, summary) {
  const { rows, totals } = summary;
  const totalTodoAll = totals.bddTodo + totals.bddTodoUi;
  const totalScenarios = totals.bddExec + totalTodoAll;
  const automated = totals.covered + totals.partial;

  const lines = [];
  lines.push("# Coverage and Traceability Matrix — Paprika");
  lines.push("");
  lines.push(
    "> Automatically generated by `node qa/coverage-report.mjs --write` from `qa/EXTRACTED-RULES.json` and `qa/features/*.feature`. Do not edit manually — verify with `node qa/coverage-report.mjs --check`.",
  );
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | --- |");
  lines.push(`| Product version | ${escapeMdCell(data.productVersion ?? "—")} |`);
  lines.push(`| Inventory updated | ${escapeMdCell(data.updatedAt ?? "—")} |`);
  lines.push(`| Total mapped rules | **${totals.total}** |`);
  lines.push(`| Covered (full automation) | **${totals.covered}** (${pct(totals.covered, totals.total)}) |`);
  lines.push(`| Partial (partial automation / BDD \`@todo\`) | **${totals.partial}** (${pct(totals.partial, totals.total)}) |`);
  lines.push(`| With any automation (covered + partial) | **${automated}** (${pct(automated, totals.total)}) |`);
  lines.push(`| Manual (outside CI scope) | **${totals.manual}** (${pct(totals.manual, totals.total)}) |`);
  lines.push(`| Gaps (no automated test) | **${totals.gap}** (${pct(totals.gap, totals.total)}) |`);
  lines.push(
    `| BDD scenarios (\`qa/features/*.feature\`) | **${totals.bddExec}** executable, **${totals.bddTodo}** \`@todo\`, **${totals.bddTodoUi}** \`@todo-ui\` (**${totalScenarios}** total across ${totals.featureCount} features) |`,
  );
  lines.push("");

  lines.push("## Summary by area (RF)");
  lines.push("");
  lines.push("| RF | Area | Rules | Covered | Partial | Manual | Gaps | % Covered | % Automated | BDD exec | BDD @todo |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const r of rows) {
    const todoSum = r.bddTodo + r.bddTodoUi;
    lines.push(
      `| ${r.rf} | ${r.name} | ${r.total} | ${r.covered} | ${r.partial} | ${r.manual} | ${r.gap} | ${pct(r.covered, r.total)} | ${pct(r.covered + r.partial, r.total)} | ${r.bddExec} | ${todoSum} |`,
    );
  }
  lines.push(
    `| **Total** | **All areas** | **${totals.total}** | **${totals.covered}** | **${totals.partial}** | **${totals.manual}** | **${totals.gap}** | **${pct(totals.covered, totals.total)}** | **${pct(automated, totals.total)}** | **${totals.bddExec}** | **${totalTodoAll}** |`,
  );
  lines.push("");

  lines.push("## BDD feature inventory (`qa/features/*.feature`)");
  lines.push("");
  lines.push("| Feature | RF | Executable | `@todo` | `@todo-ui` | Total |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: |");
  for (const f of features) {
    lines.push(`| \`${f.file}\` | ${f.rf} | ${f.executable} | ${f.todo} | ${f.todoUi} | ${f.total} |`);
  }
  lines.push(
    `| **Total (${features.length} files)** | — | **${totals.bddExec}** | **${totals.bddTodo}** | **${totals.bddTodoUi}** | **${totalScenarios}** |`,
  );
  lines.push("");

  const attention = data.rules.filter((r) => r.status !== "covered");
  lines.push(`## Rules needing attention — gaps, partial, and manual (${attention.length})`);
  lines.push("");
  if (attention.length === 0) {
    lines.push("No open rules.");
  } else {
    lines.push("| ID | RF | Status | Rule | Note |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const r of attention) {
      lines.push(
        `| ${r.id} | ${r.rf} | ${statusBadge(r.status)} | ${escapeMdCell(r.rule)} | ${escapeMdCell(r.note ?? "—")} |`,
      );
    }
  }
  lines.push("");

  lines.push("## Full rule → test matrix");
  lines.push("");
  for (const meta of RF_META) {
    const rfRules = data.rules.filter((r) => r.rf === meta.rf);
    if (rfRules.length === 0) continue;
    const covCount = rfRules.filter((r) => r.status === "covered").length;
    lines.push(`### ${meta.rf} — ${meta.name} (${covCount}/${rfRules.length} covered)`);
    lines.push("");
    lines.push("| ID | Status | Rule | BDD | E2E | API | Unit | Source |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const r of rfRules) {
      lines.push(
        `| ${r.id} | ${statusBadge(r.status)} | ${escapeMdCell(r.rule)} | ${formatRefsCell(r.bdd)} | ${formatRefsCell(r.e2e)} | ${formatRefsCell(r.api)} | ${formatRefsCell(r.unit)} | ${escapeMdCell(r.source)} |`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

function pad(str, width, right = false) {
  const s = String(str);
  if (s.length >= width) return s;
  return right ? " ".repeat(width - s.length) + s : s + " ".repeat(width - s.length);
}

function printConsoleTable(data, summary) {
  const { rows, totals } = summary;
  const totalTodoAll = totals.bddTodo + totals.bddTodoUi;

  console.log(
    `Paprika QA Coverage — v${data.productVersion ?? "?"} (${totals.total} rules, ${totals.featureCount} BDD features)`,
  );
  console.log("");

  const header = [
    pad("RF", 6),
    pad("Area", 28),
    pad("Rules", 6, true),
    pad("Cov.", 5, true),
    pad("Part.", 5, true),
    pad("Man.", 5, true),
    pad("Gap", 4, true),
    pad("% Cov.", 7, true),
    pad("BDD", 5, true),
    pad("@todo", 6, true),
  ].join("  ");
  console.log(header);
  console.log("-".repeat(header.length));

  for (const r of rows) {
    const todoSum = r.bddTodo + r.bddTodoUi;
    console.log(
      [
        pad(r.rf, 6),
        pad(r.name, 28),
        pad(r.total, 6, true),
        pad(r.covered, 5, true),
        pad(r.partial, 5, true),
        pad(r.manual, 5, true),
        pad(r.gap, 4, true),
        pad(pct(r.covered, r.total), 7, true),
        pad(r.bddExec, 5, true),
        pad(todoSum, 6, true),
      ].join("  "),
    );
  }

  console.log("-".repeat(header.length));
  console.log(
    [
      pad("TOTAL", 6),
      pad("All areas", 28),
      pad(totals.total, 6, true),
      pad(totals.covered, 5, true),
      pad(totals.partial, 5, true),
      pad(totals.manual, 5, true),
      pad(totals.gap, 4, true),
      pad(pct(totals.covered, totals.total), 7, true),
      pad(totals.bddExec, 5, true),
      pad(totalTodoAll, 6, true),
    ].join("  "),
  );
  console.log("");
  console.log(
    `Automation (covered + partial): ${totals.covered + totals.partial}/${totals.total} (${pct(totals.covered + totals.partial, totals.total)}) | BDD: ${totals.bddExec} executable, ${totals.bddTodo} @todo, ${totals.bddTodoUi} @todo-ui`,
  );
}

function main() {
  const args = new Set(process.argv.slice(2));
  const writeMode = args.has("--write");
  const checkMode = args.has("--check");
  const jsonMode = args.has("--json");

  if (writeMode && checkMode) {
    console.error("Error: use --write or --check separately.");
    process.exit(2);
  }

  const { data, errors } = loadAndValidateRules();
  if (errors.length > 0) {
    console.error(`Validation failed for qa/EXTRACTED-RULES.json (${errors.length} error(s)):`);
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const features = scanFeatures(data.rules);
  const summary = computeSummary(data, features);
  const markdown = renderMarkdown(data, features, summary);

  if (writeMode) {
    fs.writeFileSync(MATRIX_PATH, markdown, "utf8");
    printConsoleTable(data, summary);
    console.log(`\nWritten: ${path.relative(REPO_ROOT, MATRIX_PATH)}`);
    return;
  }

  if (checkMode) {
    if (!fs.existsSync(MATRIX_PATH)) {
      console.error("Error: qa/COVERAGE-MATRIX.md does not exist. Run: node qa/coverage-report.mjs --write");
      process.exit(1);
    }
    const current = fs.readFileSync(MATRIX_PATH, "utf8");
    if (current !== markdown) {
      console.error("Error: qa/COVERAGE-MATRIX.md is out of date. Run: node qa/coverage-report.mjs --write");
      process.exit(1);
    }
    printConsoleTable(data, summary);
    console.log("\nOK: qa/EXTRACTED-RULES.json validated and qa/COVERAGE-MATRIX.md is up to date.");
    return;
  }

  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          productVersion: data.productVersion,
          updatedAt: data.updatedAt,
          totals: summary.totals,
          byRf: summary.rows,
          features: features.map(({ file, rf, executable, todo, todoUi, total }) => ({
            file,
            rf,
            executable,
            todo,
            todoUi,
            total,
          })),
        },
        null,
        2,
      ),
    );
    return;
  }

  printConsoleTable(data, summary);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
