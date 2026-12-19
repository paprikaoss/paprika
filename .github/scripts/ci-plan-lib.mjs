/**
 * Files whose change can affect every job in PR CI (`full = true`).
 *
 * Non-CI workflows (pages, release-*, docker-cache, fuzz, main-health, scorecard,
 * visual-verify), scoped composite actions, scoped scripts, CodeQL config, and
 * JS/TS workspace files are routed specifically below instead of forcing every
 * language stack and Docker/WebGPU run.
 */
export const INFRA = [
  /^\.github\/workflows\/ci\.yml$/,
  /^\.github\/actions\/(?!setup-(?:node-pnpm|rust-wasm|playwright|cargo-audit)\/)/,
  /^\.github\/scripts\/(?!docker-smoke\.sh$|go-affected\.sh$|check-actions-pinned\.mjs$|test\/)/,
  /^package\.json$/,
];

/**
 * Workspace-level JS/TS files that affect the JS/TS packages (and Docker web
 * stage) without affecting Go, Rust, Team sync, Desktop, WebGPU, or non-JS CodeQL.
 */
export const JS_INFRA = [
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

const KNOWN_LOCKFILE_IMPORTERS = new Set([".", "packages/core", "apps/web", "packages/e2e", "packages/bdd", "apps/site"]);
const KNOWN_LOCKFILE_SECTIONS = new Set([
  "lockfileVersion",
  "settings",
  "overrides",
  "patchedDependencies",
  "catalogs",
  "importers",
  "packages",
  "snapshots",
]);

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

function unquoteYamlKey(raw) {
  const s = raw.trim();
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    try {
      return JSON.parse(s);
    } catch {
      return null;
    }
  }
  return s;
}

/**
 * Splits a YAML mapping line (`key: value` or `'key': value`) into `[key, rest]`.
 * Respects single- and double-quoted keys that may contain colons.
 */
function splitYamlEntry(trimmed) {
  if (!trimmed) return null;
  if (trimmed[0] === "'") {
    let i = 1;
    while (i < trimmed.length) {
      if (trimmed[i] === "'") {
        if (trimmed[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (trimmed[i + 1] === ":") {
          const key = unquoteYamlKey(trimmed.slice(0, i + 1));
          return key === null ? null : [key, trimmed.slice(i + 2).trim()];
        }
        return null;
      }
      i++;
    }
    return null;
  }
  if (trimmed[0] === '"') {
    let i = 1;
    while (i < trimmed.length) {
      if (trimmed[i] === "\\") {
        i += 2;
        continue;
      }
      if (trimmed[i] === '"') {
        if (trimmed[i + 1] === ":") {
          const key = unquoteYamlKey(trimmed.slice(0, i + 1));
          return key === null ? null : [key, trimmed.slice(i + 2).trim()];
        }
        return null;
      }
      i++;
    }
    return null;
  }
  const colon = trimmed.indexOf(":");
  if (colon <= 0) return null;
  return [trimmed.slice(0, colon).trim(), trimmed.slice(colon + 1).trim()];
}

function parseTwoSpaceBlocks(lines) {
  const blocks = new Map();
  let currentKey = null;
  let currentLines = [];
  const flush = () => {
    if (currentKey !== null) blocks.set(currentKey, currentLines.join("\n"));
  };
  for (const line of lines) {
    if (!line || line.trim() === "") continue;
    if (line.startsWith("  ") && !line.startsWith("   ")) {
      flush();
      const entry = splitYamlEntry(line.slice(2));
      if (!entry) return null;
      currentKey = entry[0];
      currentLines = [line];
    } else if (currentKey !== null) {
      currentLines.push(line);
    } else {
      return null;
    }
  }
  flush();
  return blocks;
}

function parsePnpmLockV9(raw) {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  if (!/^lockfileVersion:\s*['"]?9\./.test(lines[0] ?? "")) return null;

  const sections = new Map();
  let current = null;
  for (const line of lines) {
    if (/^[a-zA-Z0-9_-]+:/.test(line)) {
      const name = line.slice(0, line.indexOf(":"));
      if (!KNOWN_LOCKFILE_SECTIONS.has(name)) return null;
      current = name;
      if (!sections.has(current)) sections.set(current, []);
      sections.get(current).push(line);
    } else if (current !== null) {
      sections.get(current).push(line);
    } else if (line.trim() !== "") {
      return null;
    }
  }

  const headerLines = [];
  for (const [name, secLines] of sections) {
    if (name === "importers" || name === "packages" || name === "snapshots") continue;
    headerLines.push(...secLines);
  }

  const importers = parseTwoSpaceBlocks((sections.get("importers") ?? []).slice(1));
  const packages = parseTwoSpaceBlocks((sections.get("packages") ?? []).slice(1));
  const snapshots = parseTwoSpaceBlocks((sections.get("snapshots") ?? []).slice(1));
  if (!importers || !packages || !snapshots) return null;

  return { header: headerLines.join("\n"), importers, packages, snapshots };
}

function resolveSnapshotKey(depName, ver, snapshots) {
  const cleanVer = unquoteYamlKey(ver);
  if (!cleanVer) return null;
  if (cleanVer.startsWith("link:")) return "";
  const direct = `${depName}@${cleanVer}`;
  if (snapshots.has(direct)) return direct;
  if (snapshots.has(cleanVer)) return cleanVer;
  return null;
}

function importerDirectDeps(blockText, snapshots) {
  const keys = [];
  let inDeps = false;
  let depName = null;
  for (const line of blockText.split("\n").slice(1)) {
    if (/^    [a-zA-Z]/.test(line)) {
      const name = line.slice(4, line.indexOf(":"));
      inDeps = name === "dependencies" || name === "devDependencies" || name === "optionalDependencies";
      depName = null;
    } else if (inDeps && /^      [^ ]/.test(line)) {
      const entry = splitYamlEntry(line.slice(6));
      depName = entry ? entry[0] : null;
    } else if (inDeps && depName !== null && /^        version:\s+/.test(line)) {
      const ver = line.slice(line.indexOf(":") + 1).trim();
      const key = resolveSnapshotKey(depName, ver, snapshots);
      if (key === null) return null;
      if (key) keys.push(key);
    }
  }
  return keys;
}

function snapshotChildDeps(blockText, snapshots) {
  const keys = [];
  let inDeps = false;
  for (const line of blockText.split("\n").slice(1)) {
    if (/^    [a-zA-Z]/.test(line)) {
      const name = line.slice(4, line.indexOf(":"));
      inDeps = name === "dependencies" || name === "optionalDependencies";
    } else if (inDeps && /^      [^ ]/.test(line)) {
      const entry = splitYamlEntry(line.slice(6));
      if (!entry) return null;
      const key = resolveSnapshotKey(entry[0], entry[1], snapshots);
      if (key === null) return null;
      if (key) keys.push(key);
    }
  }
  return keys;
}

function packageKeyForSnapshot(snapKey, packages) {
  if (packages.has(snapKey)) return snapKey;
  const paren = snapKey.indexOf("(");
  if (paren > 0) {
    const base = snapKey.slice(0, paren);
    if (packages.has(base)) return base;
  }
  return null;
}

function importerSubgraph(impKey, lock) {
  const impText = lock.importers.get(impKey);
  if (impText === undefined) return null;
  const seeds = importerDirectDeps(impText, lock.snapshots);
  if (seeds === null) return null;

  const visited = new Map();
  const pkgs = new Map();
  const queue = [...seeds];
  while (queue.length > 0) {
    const snapKey = queue.pop();
    if (visited.has(snapKey)) continue;
    const snapText = lock.snapshots.get(snapKey);
    if (snapText === undefined) return null;
    visited.set(snapKey, snapText);

    const pkgKey = packageKeyForSnapshot(snapKey, lock.packages);
    if (pkgKey === null) return null;
    pkgs.set(pkgKey, lock.packages.get(pkgKey));

    const children = snapshotChildDeps(snapText, lock.snapshots);
    if (children === null) return null;
    for (const child of children) {
      if (!visited.has(child)) queue.push(child);
    }
  }
  return { impText, visited, pkgs };
}

function mapsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) {
    if (b.get(k) !== v) return false;
  }
  return true;
}

/**
 * Returns the set of workspace importer paths (e.g. `apps/site`, `apps/web`)
 * whose direct or transitive resolved dependency graph changed between two
 * pnpm v9 lockfiles. Returns `null` when global settings/overrides changed or
 * the lockfile cannot be parsed completely, signalling a safe workspace-wide fallback.
 */
export function affectedLockfileImporters(baseRaw, headRaw) {
  try {
    const before = parsePnpmLockV9(baseRaw);
    const after = parsePnpmLockV9(headRaw);
    if (!before || !after) return null;
    if (before.header !== after.header) return null;

    const allImporters = new Set([...before.importers.keys(), ...after.importers.keys()]);
    const affected = new Set();

    for (const imp of allImporters) {
      const a = before.importers.has(imp) ? importerSubgraph(imp, before) : null;
      const b = after.importers.has(imp) ? importerSubgraph(imp, after) : null;
      if (before.importers.has(imp) && !a) return null;
      if (after.importers.has(imp) && !b) return null;
      if (!a || !b) {
        affected.add(imp);
        continue;
      }
      if (a.impText !== b.impText || !mapsEqual(a.visited, b.visited) || !mapsEqual(a.pkgs, b.pkgs)) {
        affected.add(imp);
      }
    }
    return affected;
  } catch {
    return null;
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

const CORE_TEST_ONLY = /^packages\/core\/(test\/|.*\.test\.m?[jt]sx?$)/;
const WEB_TEST_ONLY = /^apps\/web\/(src\/test\/|.*\.test\.m?[jt]sx?$)/;
const SERVER_SCRIPTS = /^server\/scripts\//;
const SERVER_TEST_GO = /^server\/.*_test\.go$/;
const SERVER_CODE = /^server\/(?!README(\.[^/]+)?\.md$|scripts\/)/;

function isCodeqlJsTsFile(f) {
  if (!/^(packages\/core|apps\/web)\//.test(f)) return false;
  if (CORE_TEST_ONLY.test(f) || WEB_TEST_ONLY.test(f)) return false;
  if (/\.md$/i.test(f)) return false;
  return true;
}

function isCodeqlGoFile(f) {
  if (!SERVER_CODE.test(f)) return false;
  if (SERVER_TEST_GO.test(f)) return false;
  if (/(^|\/)testdata\//.test(f)) return false;
  if (/^server\/internal\/federation\/lab\//.test(f)) return false;
  if (/\.md$/i.test(f)) return false;
  return true;
}

function isCodeqlRustFile(f) {
  if (!/^(crates\/render|crates\/sync|apps\/desktop\/src-tauri)\//.test(f)) return false;
  if (/^crates\/sync\/tests\//.test(f)) return false;
  if (/\.md$/i.test(f)) return false;
  return true;
}

export function planFor(files, { ciFull = false, versionOnlyPackageJsons, lockfileImporters = null } = {}) {
  const effective = effectiveChangedFiles(files, versionOnlyPackageJsons);
  const touched = (re) => effective.some((f) => re.test(f));
  const full = isFullRun(effective, ciFull);
  const area = (re) => full || touched(re);

  // Scoped composite actions under .github/actions/*
  const setupNodePnpm = touched(/^\.github\/actions\/setup-node-pnpm\//);
  const setupRustWasm = touched(/^\.github\/actions\/setup-rust-wasm\//);
  const setupPlaywright = touched(/^\.github\/actions\/setup-playwright\//);
  const setupCargoAudit = touched(/^\.github\/actions\/setup-cargo-audit\//);

  // Scoped scripts & non-CI workflows
  const dockerSmokeScript = touched(/^\.github\/scripts\/docker-smoke\.sh$/);
  const goAffectedScript = touched(/^\.github\/scripts\/go-affected\.sh$/);
  const pagesWorkflow = touched(/^\.github\/workflows\/pages\.yml$/);
  const dockerCacheWorkflow = touched(/^\.github\/workflows\/docker-cache\.yml$/);
  const codeqlConfig = touched(/^\.github\/codeql\//);

  // JS/TS workspace config & pnpm-lock.yaml importer scoping
  const nonLockJsInfra = touched(/^(pnpm-workspace\.yaml|tsconfig\.base\.json|\.npmrc)$/);
  const lockfileChanged = touched(/^pnpm-lock\.yaml$/);
  let jsWorkspaceAll = nonLockJsInfra;
  let lockfileCore = false;
  let lockfileWeb = false;
  let lockfileE2e = false;
  let lockfileBdd = false;
  let lockfileSite = false;

  if (lockfileChanged) {
    if (
      !lockfileImporters ||
      lockfileImporters.size === 0 ||
      lockfileImporters.has(".") ||
      [...lockfileImporters].some((imp) => !KNOWN_LOCKFILE_IMPORTERS.has(imp))
    ) {
      jsWorkspaceAll = true;
    } else {
      lockfileCore = lockfileImporters.has("packages/core");
      lockfileWeb = lockfileImporters.has("apps/web");
      lockfileE2e = lockfileImporters.has("packages/e2e");
      lockfileBdd = lockfileImporters.has("packages/bdd");
      lockfileSite = lockfileImporters.has("apps/site");
    }
  }

  // Core & Web: distinguish runtime/source edits from test-only edits
  const coreFiles = effective.some((f) => /^packages\/core\//.test(f) && !CORE_TEST_ONLY.test(f));
  const coreProd = full || jsWorkspaceAll || lockfileCore || setupNodePnpm || coreFiles;
  const coreTestOnly = effective.some((f) => CORE_TEST_ONLY.test(f));

  const webFiles = effective.some((f) => /^apps\/web\//.test(f) && !WEB_TEST_ONLY.test(f));
  const webProd = full || jsWorkspaceAll || lockfileWeb || setupNodePnpm || webFiles;
  const webTestOnly = effective.some((f) => WEB_TEST_ONLY.test(f));

  // Rust renderer & WASM
  const wasm = area(/^crates\/render\//);
  const renderFonts = area(/^server\/internal\/export\/fonts\//);
  const serverRender = area(/^server\/internal\/render\//);
  const rust = wasm || area(/^proto\//) || serverRender || renderFonts || setupCargoAudit;

  // Go server: separate production server code from pure docs, fixture scripts, and *_test.go
  const serverProd = full || effective.some((f) => SERVER_CODE.test(f) && !SERVER_TEST_GO.test(f));
  const serverTestGo = effective.some((f) => SERVER_TEST_GO.test(f));
  const serverTeamTestGo = effective.some((f) => /^server\/internal\/(team|explore)\/.*_test\.go$/.test(f));
  const go = serverProd || serverTestGo || goAffectedScript;

  const syncCrate = area(/^crates\/sync\//);
  const sync = syncCrate || serverProd || serverTeamTestGo || setupCargoAudit;
  const desktop = area(/^apps\/desktop\/src-tauri\//) || setupCargoAudit;

  // packages/e2e: route each sub-suite to only the suites that execute or import it
  const e2eFiles = effective.filter((f) => /^packages\/e2e\//.test(f));
  let e2eApiOnly = false;
  let e2eBrowserOnly = false;
  let e2eTeamOnly = false;
  let e2eGpuOnly = false;
  let e2eShared = false;
  let e2eFixturesJson = false;
  let e2eTsFiles = false;

  // The BDD layer (packages/bdd) imports these e2e helpers and seeds from this
  // fixture, so edits there must re-run the bdd suite too.
  const BDD_IMPORTS = new Set([
    "packages/e2e/test/harness.ts",
    "packages/e2e/test/browser.ts",
    "packages/e2e/test/e2e/seededCanvas.ts",
    "packages/e2e/test/e2e/locale.ts",
    "packages/e2e/fixtures/demo.paprika.json",
  ]);
  let e2eBddImport = false;

  for (const f of e2eFiles) {
    if (BDD_IMPORTS.has(f)) e2eBddImport = true;
    if (f === "packages/e2e/test/api.test.ts") {
      e2eApiOnly = true;
      e2eTsFiles = true;
    } else if (/^packages\/e2e\/test\/team\//.test(f)) {
      e2eTeamOnly = true;
      e2eTsFiles = true;
    } else if (/^packages\/e2e\/test\/gpu\//.test(f)) {
      e2eGpuOnly = true;
      e2eTsFiles = true;
    } else if (f === "packages/e2e/test/e2e/locale.ts" || f === "packages/e2e/test/e2e/seededCanvas.ts") {
      e2eBrowserOnly = true;
      e2eTeamOnly = true;
      e2eGpuOnly = true;
      e2eTsFiles = true;
    } else if (f === "packages/e2e/test/e2e/support-e2.ts") {
      e2eBrowserOnly = true;
      e2eGpuOnly = true;
      e2eTsFiles = true;
    } else if (f === "packages/e2e/test/browser.ts") {
      e2eBrowserOnly = true;
      e2eTeamOnly = true;
      e2eTsFiles = true;
    } else if (/^packages\/e2e\/test\/(e2e|verify|perf)\//.test(f)) {
      e2eBrowserOnly = true;
      e2eTsFiles = true;
    } else if (/^packages\/e2e\/fixtures\//.test(f)) {
      e2eBrowserOnly = true;
      if (f.endsWith(".paprika.json")) e2eFixturesJson = true;
    } else if (/^packages\/e2e\/scripts\//.test(f)) {
      // Manual helper scripts outside tsconfig.json and test suites.
    } else {
      // harness.ts, package.json, vitest.config.ts, tsconfig.json, or any unknown file
      e2eShared = true;
      e2eTsFiles = true;
    }
  }

  const e2eAllSuites = full || jsWorkspaceAll || lockfileE2e || setupNodePnpm || e2eShared;

  const unit = [];
  if (coreProd || coreTestOnly) {
    const coreAll = full || jsWorkspaceAll || lockfileCore || setupNodePnpm;
    unit.push({ pkg: "@paprika/core", mode: coreAll ? "all" : "changed" });
  }
  if (webProd || webTestOnly || coreProd || wasm || setupRustWasm) {
    unit.push({ pkg: "@paprika/web", mode: "all" });
  }

  const suites = [];
  if (coreProd || webProd || wasm || serverProd || e2eAllSuites || e2eBrowserOnly || setupPlaywright || setupRustWasm) {
    suites.push({ suite: "e2e" });
  }
  if (coreProd || serverProd || e2eAllSuites || e2eApiOnly) {
    suites.push({ suite: "api" });
  }
  // BDD layer: the package itself, the Gherkin specs in qa/, and the e2e
  // helpers/fixtures the specs import.
  const bddFiles = effective.some((f) => /^packages\/bdd\//.test(f) || /^qa\//.test(f));
  const bddTsFiles = effective.some((f) => /^packages\/bdd\//.test(f));
  const bdd =
    full ||
    jsWorkspaceAll ||
    lockfileBdd ||
    setupNodePnpm ||
    setupPlaywright ||
    bddFiles ||
    e2eBddImport;
  if (bdd) suites.push({ suite: "bdd" });

  // The app in team mode, two servers with their sidecars: what the team panel, the Go team service or the sidecar touch.
  const teamBrowser =
    syncCrate ||
    serverProd ||
    webProd ||
    coreProd ||
    e2eAllSuites ||
    e2eTeamOnly ||
    setupPlaywright;

  // DOM × WASM on WebGPU (SwiftShader): only what paints the GPU layer, since a run takes about half an hour.
  const gpuBrowser =
    full ||
    wasm ||
    setupPlaywright ||
    setupRustWasm ||
    setupNodePnpm ||
    touched(/^packages\/core\/src\/(displayList|style)\.ts$/) ||
    touched(/^apps\/web\/src\/(components\/frontends\/canvas\/wasm\/|wasm\/|editor\/wasm-module\.ts$)/) ||
    e2eGpuOnly;

  const ts =
    coreProd ||
    coreTestOnly ||
    webProd ||
    webTestOnly ||
    wasm ||
    e2eTsFiles ||
    e2eAllSuites ||
    bddTsFiles ||
    setupRustWasm;

  const golden =
    coreProd ||
    touched(SERVER_SCRIPTS) ||
    touched(/^server\/(internal\/core\/testdata|contract)\//) ||
    e2eFixturesJson;

  const build = ts || serverProd || unit.length > 0 || suites.length > 0 || golden || teamBrowser || gpuBrowser;

  const codeql = [];
  if (full || codeqlConfig || touched(/^\.github\/(workflows|actions)\//)) {
    codeql.push("actions");
  }
  if (full || codeqlConfig || jsWorkspaceAll || lockfileCore || lockfileWeb || effective.some(isCodeqlJsTsFile)) {
    codeql.push("javascript-typescript");
  }
  if (full || codeqlConfig || effective.some(isCodeqlGoFile)) {
    codeql.push("go");
  }
  if (full || codeqlConfig || effective.some(isCodeqlRustFile)) {
    codeql.push("rust");
  }

  const site =
    coreProd ||
    lockfileSite ||
    pagesWorkflow ||
    area(/^(apps\/site|scripts\/brand)\//);

  const dockerfiles = area(/^(Dockerfile|\.dockerignore|compose(\.team)?\.yaml)$/);
  const docker =
    full ||
    dockerfiles ||
    dockerCacheWorkflow ||
    dockerSmokeScript ||
    jsWorkspaceAll ||
    lockfileCore ||
    lockfileWeb ||
    coreFiles ||
    webFiles ||
    wasm ||
    area(/^proto\//) ||
    serverProd ||
    syncCrate;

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
