export const INFRA = [
  /^\.github\/(workflows|actions|scripts|codeql)\//,
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^tsconfig\.base\.json$/,
  /^\.npmrc$/,
];

export const PLAN_KEYS = [
  "full",
  "build",
  "ts",
  "unit",
  "unit_matrix",
  "suites",
  "suites_matrix",
  "golden",
  "go",
  "rust",
  "sync",
  "desktop",
  "team_browser",
  "gpu_browser",
  "codeql",
  "codeql_matrix",
  "docker",
  "site",
];

function stableJsonWithoutVersion(raw) {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  if (typeof parsed.version !== "string") return null;
  const copy = { ...parsed };
  delete copy.version;
  return { version: parsed.version, rest: JSON.stringify(copy) };
}

/**
 * Returns true only when both inputs are valid package.json objects whose
 * `version` field changed while every other field is identical.
 */
export function isVersionOnlyPackageDiff(baseRaw, headRaw) {
  try {
    const a = stableJsonWithoutVersion(baseRaw);
    const b = stableJsonWithoutVersion(headRaw);
    if (!a || !b) return false;
    return a.version !== b.version && a.rest === b.rest;
  } catch {
    return false;
  }
}

function effectiveChangedFiles(files, versionOnlyPackageJsons) {
  if (!versionOnlyPackageJsons || versionOnlyPackageJsons.size === 0) return files;
  return files.filter((f) => !versionOnlyPackageJsons.has(f));
}

export function isFullRun(files, ciFull = false, { versionOnlyPackageJsons } = {}) {
  const effective = effectiveChangedFiles(files, versionOnlyPackageJsons);
  return ciFull || effective.some((f) => INFRA.some((re) => re.test(f)));
}

export function planFor(files, { ciFull = false, versionOnlyPackageJsons } = {}) {
  const effective = effectiveChangedFiles(files, versionOnlyPackageJsons);
  const touched = (re) => effective.some((f) => re.test(f));
  const full = isFullRun(effective, ciFull);
  const area = (re) => full || touched(re);

  const core = area(/^packages\/core\//);
  const e2e = area(/^packages\/e2e\//);
  const wasm = area(/^crates\/render\//);
  const rust = wasm || area(/^(proto|server\/internal\/render)\//);
  const app = area(/^apps\/web\//) || wasm;
  const go = area(/^server\//);
  const sync = area(/^crates\/sync\//) || go;
  const desktop = area(/^apps\/desktop\/src-tauri\//);
  const actions = area(/^\.github\//);
  const dockerfiles = area(/^(Dockerfile|\.dockerignore|compose(\.team)?\.yaml)$/);

  const unit = [];
  if (core) unit.push({ pkg: "@paprika/core", mode: full ? "all" : "changed" });
  if (app || core) unit.push({ pkg: "@paprika/web", mode: "all" });

  const suites = [];
  if (core || e2e || app || go) suites.push({ suite: "e2e" });
  if (core || e2e || go) suites.push({ suite: "api" });

  // The app in team mode, two servers with their sidecars: what the team panel, the Go team service or the sidecar touch.
  const teamBrowser = sync || app || core || area(/^packages\/e2e\/test\/(team\/|harness\.ts$)/);
  // DOM × WASM on WebGPU (SwiftShader): only what paints the GPU layer, since a run takes about half an hour.
  const gpuBrowser =
    wasm ||
    area(/^packages\/core\/src\/(displayList|style)\.ts$/) ||
    area(/^apps\/web\/src\/(components\/frontends\/canvas\/wasm\/|wasm\/|editor\/wasm-module\.ts$)/) ||
    area(/^packages\/e2e\/test\/gpu\//);

  const ts = core || e2e || app;
  const golden = core || go;
  const build = ts || go || unit.length > 0 || suites.length > 0 || teamBrowser || gpuBrowser;

  const codeql = [];
  if (actions) codeql.push("actions");
  if (core || app) codeql.push("javascript-typescript");
  if (go) codeql.push("go");
  if (rust || area(/^crates\/sync\//) || desktop) codeql.push("rust");

  const site = core || area(/^(apps\/site|scripts\/brand)\//);

  const docker = dockerfiles || core || app || go || rust || area(/^crates\/sync\//);

  return {
    full,
    build,
    ts,
    unit: unit.length > 0,
    unit_matrix: JSON.stringify(unit),
    suites: suites.length > 0,
    suites_matrix: JSON.stringify(suites),
    golden,
    go,
    rust,
    sync,
    desktop,
    team_browser: teamBrowser,
    gpu_browser: gpuBrowser,
    codeql: codeql.length > 0,
    codeql_matrix: JSON.stringify(codeql),
    docker,
    site,
  };
}

export function planLines(plan) {
  return Object.entries(plan)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n")
    .concat("\n");
}

export function planSummary(plan, files) {
  const rows = Object.entries(plan).map(([k, v]) => `| \`${k}\` | \`${v}\` |`).join("\n");
  const list = files.length ? files.map((f) => `- \`${f}\``).join("\n") : "_none_";
  return `### CI plan\n\n| output | value |\n| --- | --- |\n${rows}\n\n<details><summary>${files.length} changed files</summary>\n\n${list}\n</details>\n`;
}
