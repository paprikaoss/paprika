#!/usr/bin/env node
/**
 * QA Traceability & Coverage Report for Paprika (zero external dependencies).
 *
 * Reads `qa/REGRAS-EXTRAIDAS.json`, scans `qa/features/*.feature`, validates
 * that every referenced test file exists on disk, prints a summary table by
 * RF area, and can generate (`--write`) or verify (`--check`)
 * `qa/MATRIZ-COBERTURA.md`.
 *
 * Usage:
 *   node qa/coverage-report.mjs           # validate + print summary table
 *   node qa/coverage-report.mjs --write   # validate + write qa/MATRIZ-COBERTURA.md
 *   node qa/coverage-report.mjs --check   # validate + verify qa/MATRIZ-COBERTURA.md is up to date
 *   node qa/coverage-report.mjs --json    # validate + print summary JSON
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const RULES_PATH = path.join(REPO_ROOT, "qa", "REGRAS-EXTRAIDAS.json");
const FEATURES_DIR = path.join(REPO_ROOT, "qa", "features");
const MATRIX_PATH = path.join(REPO_ROOT, "qa", "MATRIZ-COBERTURA.md");

export const RF_META = [
  { rf: "RF-01", nome: "Canvas & Editor" },
  { rf: "RF-02", nome: "Histórico & Undo" },
  { rf: "RF-03", nome: "Componentes & Design System" },
  { rf: "RF-04", nome: "Workspaces & Páginas" },
  { rf: "RF-05", nome: "Sprites & Animação" },
  { rf: "RF-06", nome: "MCP & Agentes" },
  { rf: "RF-07", nome: "Colaboração & Time" },
  { rf: "RF-08", nome: "Importação & Exportação" },
  { rf: "RF-09", nome: "Segurança & Auth" },
  { rf: "RF-10", nome: "Acessibilidade" },
  { rf: "RF-11", nome: "Performance" },
  { rf: "RF-12", nome: "Instalação & Distribuição" },
  { rf: "RF-VV", nome: "Verificação Visual" },
];

const RF_KNOWN = new Set(RF_META.map((m) => m.rf));
const VALID_STATUSES = new Set(["coberta", "parcial", "manual", "gap"]);
const COVERAGE_FIELDS = ["bdd", "e2e", "api", "unit"];

/** Primary RF attribution for BDD feature files (used for per-RF BDD counts). */
const FEATURE_RF_MAP = {
  "editor-atalhos-canvas.feature": "RF-01",
  "spacing-handles.feature": "RF-01",
  "superficies-2-0.feature": "RF-01",
  "superficies-2-2.feature": "RF-01",
  "vetores-handdrawn.feature": "RF-01",
  "historico-undo-por-autor.feature": "RF-02",
  "componentes-design-system.feature": "RF-03",
  "tokens-responsivos.feature": "RF-03",
  "overview-workspaces.feature": "RF-04",
  "sprites-animacao.feature": "RF-05",
  "agente-mcp-canvas.feature": "RF-06",
  "mcp-fluxos-avancados.feature": "RF-06",
  "mcp-superficie-unificada.feature": "RF-06",
  "colaboracao-time.feature": "RF-07",
  "exportacao.feature": "RF-08",
  "federation-explore.feature": "RF-09",
  "seguranca-acesso.feature": "RF-09",
  "seguranca-cli.feature": "RF-09",
  "acessibilidade-auditoria.feature": "RF-10",
  "atualizador-ota.feature": "RF-12",
  "distribuicao-cli.feature": "RF-12",
  "verificacao-visual.feature": "RF-VV",
};

function isSafeRepoRelative(p) {
  if (typeof p !== "string" || p.length === 0) return false;
  if (path.isAbsolute(p) || p.includes("\\")) return false;
  const normalized = path.posix.normalize(p);
  return !normalized.startsWith("../") && normalized !== "..";
}

/**
 * Parses a single Gherkin `.feature` file (pt-BR or EN) and counts executable,
 * `@todo`, and `@todo-ui` scenarios (expanding `Exemplos:` rows for Scenario Outlines).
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

    const featMatch = line.match(/^(?:Funcionalidade|Feature)\s*:\s*(.*)$/);
    if (featMatch) {
      inFeature = true;
      featureTitle = featMatch[1].trim();
      continue;
    }

    if (/^(?:Contexto|Background)\s*:/.test(line)) {
      finalizeOutline();
      pendingTags = [];
      continue;
    }

    const outlineMatch = line.match(/^(?:Esquema do Cenário|Esquema do Cenario|Scenario Outline|Scenario Template)\s*:\s*(.*)$/);
    if (outlineMatch) {
      finalizeOutline();
      const tags = [...new Set([...featureTags, ...pendingTags])];
      pendingTags = [];
      const bucket = tags.includes("@todo-ui")
        ? "todoUi"
        : tags.includes("@todo")
          ? "todo"
          : "executable";
      activeOutline = { name: outlineMatch[1].trim(), tags, bucket, exampleRows: 0 };
      inExamples = false;
      sawExamplesHeader = false;
      continue;
    }

    const scenMatch = line.match(/^(?:Cenário|Cenario|Scenario|Example)\s*:\s*(.*)$/);
    if (scenMatch) {
      finalizeOutline();
      const tags = [...new Set([...featureTags, ...pendingTags])];
      pendingTags = [];
      const bucket = tags.includes("@todo-ui")
        ? "todoUi"
        : tags.includes("@todo")
          ? "todo"
          : "executable";
      scenarios.push({ name: scenMatch[1].trim(), tags, bucket });
      continue;
    }

    if (/^(?:Exemplos|Examples)\s*:/.test(line)) {
      if (activeOutline) {
        inExamples = true;
        sawExamplesHeader = false;
      }
      pendingTags = [];
      continue;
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
    const rf = FEATURE_RF_MAP[name] ?? inferredRf.get(name) ?? "Outros";
    return { ...parsed, rf };
  });
}

export function loadAndValidateRules() {
  const errors = [];
  if (!fs.existsSync(RULES_PATH)) {
    return { data: null, errors: [`Arquivo não encontrado: ${RULES_PATH}`] };
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(RULES_PATH, "utf8"));
  } catch (err) {
    return { data: null, errors: [`JSON inválido em qa/REGRAS-EXTRAIDAS.json: ${err.message}`] };
  }

  if (!data || typeof data !== "object" || !Array.isArray(data.regras)) {
    return { data: null, errors: ["Campo 'regras' ausente ou não é array em qa/REGRAS-EXTRAIDAS.json"] };
  }

  if (data.total !== data.regras.length) {
    errors.push(`Campo 'total' (${data.total}) diverge do tamanho de 'regras' (${data.regras.length})`);
  }

  const seenIds = new Set();
  for (let i = 0; i < data.regras.length; i++) {
    const r = data.regras[i];
    const label = r?.id ?? `regras[${i}]`;

    if (typeof r?.id !== "string" || !/^R-\d{3}$/.test(r.id)) {
      errors.push(`${label}: campo 'id' inválido (esperado R-001…)`);
    } else if (seenIds.has(r.id)) {
      errors.push(`${label}: id duplicado '${r.id}'`);
    } else {
      seenIds.add(r.id);
    }

    if (!RF_KNOWN.has(r?.rf)) {
      errors.push(`${label}: campo 'rf' inválido ('${r?.rf}')`);
    }

    for (const textField of ["area", "regra", "fonte"]) {
      if (typeof r?.[textField] !== "string" || r[textField].trim().length === 0) {
        errors.push(`${label}: campo '${textField}' ausente ou vazio`);
      }
    }

    if (!VALID_STATUSES.has(r?.status)) {
      errors.push(`${label}: status inválido ('${r?.status}'; esperados: coberta|parcial|manual|gap)`);
    }

    let totalRefs = 0;
    for (const field of COVERAGE_FIELDS) {
      const list = r?.[field];
      if (!Array.isArray(list)) {
        errors.push(`${label}: campo '${field}' deve ser um array`);
        continue;
      }
      const seenPaths = new Set();
      for (const rel of list) {
        if (!isSafeRepoRelative(rel)) {
          errors.push(`${label} [${field}]: caminho inválido '${rel}'`);
          continue;
        }
        if (seenPaths.has(rel)) {
          errors.push(`${label} [${field}]: referência duplicada '${rel}'`);
          continue;
        }
        seenPaths.add(rel);
        if (field === "bdd" && (!rel.startsWith("qa/features/") || !rel.endsWith(".feature"))) {
          errors.push(`${label} [bdd]: deve apontar para qa/features/*.feature ('${rel}')`);
        }
        const abs = path.join(REPO_ROOT, rel);
        let exists = false;
        try {
          exists = fs.statSync(abs).isFile();
        } catch {
          exists = false;
        }
        if (!exists) {
          errors.push(`${label} [${field}]: arquivo referenciado não existe no disco: ${rel}`);
        }
        totalRefs++;
      }
    }

    if (r?.status === "coberta" && totalRefs === 0) {
      errors.push(`${label}: marcada como 'coberta' mas não possui nenhum arquivo de teste referenciado`);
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
      nome: meta.nome,
      total: 0,
      coberta: 0,
      parcial: 0,
      manual: 0,
      gap: 0,
      bddExec: 0,
      bddTodo: 0,
      bddTodoUi: 0,
      featureCount: 0,
    });
  }

  for (const r of data.regras) {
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
      coberta: acc.coberta + r.coberta,
      parcial: acc.parcial + r.parcial,
      manual: acc.manual + r.manual,
      gap: acc.gap + r.gap,
      bddExec: acc.bddExec + r.bddExec,
      bddTodo: acc.bddTodo + r.bddTodo,
      bddTodoUi: acc.bddTodoUi + r.bddTodoUi,
      featureCount: acc.featureCount + r.featureCount,
    }),
    { total: 0, coberta: 0, parcial: 0, manual: 0, gap: 0, bddExec: 0, bddTodo: 0, bddTodoUi: 0, featureCount: 0 },
  );

  // Also add any features whose RF wasn't in RF_META (e.g. "Outros") to totals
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
    case "coberta":
      return "coberta";
    case "parcial":
      return "parcial";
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
  const automated = totals.coberta + totals.parcial;

  const lines = [];
  lines.push("# Matriz de Cobertura e Rastreabilidade — Paprika");
  lines.push("");
  lines.push(
    "> Arquivo gerado automaticamente por `node qa/coverage-report.mjs --write` a partir de `qa/REGRAS-EXTRAIDAS.json` e `qa/features/*.feature`. Não edite manualmente — valide com `node qa/coverage-report.mjs --check`.",
  );
  lines.push("");
  lines.push("| Métrica | Valor |");
  lines.push("| --- | --- |");
  lines.push(`| Versão do produto | ${escapeMdCell(data.versaoProduto ?? "—")} |`);
  lines.push(`| Inventário atualizado em | ${escapeMdCell(data.atualizadoEm ?? "—")} |`);
  lines.push(`| Total de regras mapeadas | **${totals.total}** |`);
  lines.push(`| Cobertas (automação completa) | **${totals.coberta}** (${pct(totals.coberta, totals.total)}) |`);
  lines.push(`| Parciais (automação parcial / BDD \`@todo\`) | **${totals.parcial}** (${pct(totals.parcial, totals.total)}) |`);
  lines.push(`| Com alguma automação (coberta + parcial) | **${automated}** (${pct(automated, totals.total)}) |`);
  lines.push(`| Manuais (fora de escopo de CI) | **${totals.manual}** (${pct(totals.manual, totals.total)}) |`);
  lines.push(`| Gaps (sem teste automatizado) | **${totals.gap}** (${pct(totals.gap, totals.total)}) |`);
  lines.push(
    `| Cenários BDD (\`qa/features/*.feature\`) | **${totals.bddExec}** executáveis, **${totals.bddTodo}** \`@todo\`, **${totals.bddTodoUi}** \`@todo-ui\` (**${totalScenarios}** total em ${totals.featureCount} features) |`,
  );
  lines.push("");

  lines.push("## Resumo por área (RF)");
  lines.push("");
  lines.push("| RF | Área | Regras | Cobertas | Parciais | Manual | Gaps | % Coberta | % Automação | BDD exec | BDD @todo |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const r of rows) {
    const todoSum = r.bddTodo + r.bddTodoUi;
    lines.push(
      `| ${r.rf} | ${r.nome} | ${r.total} | ${r.coberta} | ${r.parcial} | ${r.manual} | ${r.gap} | ${pct(r.coberta, r.total)} | ${pct(r.coberta + r.parcial, r.total)} | ${r.bddExec} | ${todoSum} |`,
    );
  }
  lines.push(
    `| **Total** | **Todas as áreas** | **${totals.total}** | **${totals.coberta}** | **${totals.parcial}** | **${totals.manual}** | **${totals.gap}** | **${pct(totals.coberta, totals.total)}** | **${pct(automated, totals.total)}** | **${totals.bddExec}** | **${totalTodoAll}** |`,
  );
  lines.push("");

  lines.push("## Inventário de features BDD (`qa/features/*.feature`)");
  lines.push("");
  lines.push("| Feature | RF | Executáveis | `@todo` | `@todo-ui` | Total |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: |");
  for (const f of features) {
    lines.push(`| \`${f.file}\` | ${f.rf} | ${f.executable} | ${f.todo} | ${f.todoUi} | ${f.total} |`);
  }
  lines.push(
    `| **Total (${features.length} arquivos)** | — | **${totals.bddExec}** | **${totals.bddTodo}** | **${totals.bddTodoUi}** | **${totalScenarios}** |`,
  );
  lines.push("");

  const attention = data.regras.filter((r) => r.status !== "coberta");
  lines.push(`## Regras em atenção — gaps, parciais e manuais (${attention.length})`);
  lines.push("");
  if (attention.length === 0) {
    lines.push("Nenhuma regra em aberto.");
  } else {
    lines.push("| ID | RF | Status | Regra | Nota |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const r of attention) {
      lines.push(
        `| ${r.id} | ${r.rf} | ${statusBadge(r.status)} | ${escapeMdCell(r.regra)} | ${escapeMdCell(r.nota ?? "—")} |`,
      );
    }
  }
  lines.push("");

  lines.push("## Matriz completa regra → teste");
  lines.push("");
  for (const meta of RF_META) {
    const rfRules = data.regras.filter((r) => r.rf === meta.rf);
    if (rfRules.length === 0) continue;
    const covCount = rfRules.filter((r) => r.status === "coberta").length;
    lines.push(`### ${meta.rf} — ${meta.nome} (${covCount}/${rfRules.length} cobertas)`);
    lines.push("");
    lines.push("| ID | Status | Regra | BDD | E2E | API | Unit | Fonte |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const r of rfRules) {
      lines.push(
        `| ${r.id} | ${statusBadge(r.status)} | ${escapeMdCell(r.regra)} | ${formatRefsCell(r.bdd)} | ${formatRefsCell(r.e2e)} | ${formatRefsCell(r.api)} | ${formatRefsCell(r.unit)} | ${escapeMdCell(r.fonte)} |`,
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
    `Paprika QA Coverage — v${data.versaoProduto ?? "?"} (${totals.total} regras, ${totals.featureCount} features BDD)`,
  );
  console.log("");

  const header = [
    pad("RF", 6),
    pad("Área", 28),
    pad("Regras", 6, true),
    pad("Cob.", 5, true),
    pad("Parc.", 5, true),
    pad("Man.", 5, true),
    pad("Gap", 4, true),
    pad("% Cob.", 7, true),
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
        pad(r.nome, 28),
        pad(r.total, 6, true),
        pad(r.coberta, 5, true),
        pad(r.parcial, 5, true),
        pad(r.manual, 5, true),
        pad(r.gap, 4, true),
        pad(pct(r.coberta, r.total), 7, true),
        pad(r.bddExec, 5, true),
        pad(todoSum, 6, true),
      ].join("  "),
    );
  }

  console.log("-".repeat(header.length));
  console.log(
    [
      pad("TOTAL", 6),
      pad("Todas as áreas", 28),
      pad(totals.total, 6, true),
      pad(totals.coberta, 5, true),
      pad(totals.parcial, 5, true),
      pad(totals.manual, 5, true),
      pad(totals.gap, 4, true),
      pad(pct(totals.coberta, totals.total), 7, true),
      pad(totals.bddExec, 5, true),
      pad(totalTodoAll, 6, true),
    ].join("  "),
  );
  console.log("");
  console.log(
    `Automação (coberta + parcial): ${totals.coberta + totals.parcial}/${totals.total} (${pct(totals.coberta + totals.parcial, totals.total)}) | BDD: ${totals.bddExec} executáveis, ${totals.bddTodo} @todo, ${totals.bddTodoUi} @todo-ui`,
  );
}

function main() {
  const args = new Set(process.argv.slice(2));
  const writeMode = args.has("--write");
  const checkMode = args.has("--check");
  const jsonMode = args.has("--json");

  if (writeMode && checkMode) {
    console.error("Erro: use --write ou --check separadamente.");
    process.exit(2);
  }

  const { data, errors } = loadAndValidateRules();
  if (errors.length > 0) {
    console.error(`Falha na validação de qa/REGRAS-EXTRAIDAS.json (${errors.length} erro(s)):`);
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const features = scanFeatures(data.regras);
  const summary = computeSummary(data, features);
  const markdown = renderMarkdown(data, features, summary);

  if (writeMode) {
    fs.writeFileSync(MATRIX_PATH, markdown, "utf8");
    printConsoleTable(data, summary);
    console.log(`\nEscrito: ${path.relative(REPO_ROOT, MATRIX_PATH)}`);
    return;
  }

  if (checkMode) {
    if (!fs.existsSync(MATRIX_PATH)) {
      console.error("Erro: qa/MATRIZ-COBERTURA.md não existe. Rode: node qa/coverage-report.mjs --write");
      process.exit(1);
    }
    const current = fs.readFileSync(MATRIX_PATH, "utf8");
    if (current !== markdown) {
      console.error("Erro: qa/MATRIZ-COBERTURA.md está desatualizado. Rode: node qa/coverage-report.mjs --write");
      process.exit(1);
    }
    printConsoleTable(data, summary);
    console.log("\nOK: qa/REGRAS-EXTRAIDAS.json validado e qa/MATRIZ-COBERTURA.md está atualizado.");
    return;
  }

  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          versaoProduto: data.versaoProduto,
          atualizadoEm: data.atualizadoEm,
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
