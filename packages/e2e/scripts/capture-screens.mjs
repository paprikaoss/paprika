#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const args = process.argv.slice(2);
let target = "";
let outDir = "";
let url = "";
let seed = "";
let workspace = "";

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--out" || a === "-o") {
    outDir = args[++i] ?? "";
  } else if (a === "--url") {
    url = args[++i] ?? "";
  } else if (a === "--seed") {
    seed = args[++i] ?? "";
  } else if (a === "--workspace") {
    workspace = args[++i] ?? "";
  } else if (a === "--help" || a === "-h") {
    console.log("Usage: capture-screens.mjs <manifest-or-dir> --out <dir> [--url <server-url>] [--seed <board.paprika.json>] [--workspace <id>]");
    process.exit(0);
  } else if (!a.startsWith("-") && !target) {
    target = a;
  } else {
    console.error(`Unknown argument: ${a}`);
    process.exit(2);
  }
}

if (!target || !outDir) {
  console.error("Usage: capture-screens.mjs <manifest-or-dir> --out <dir> [--url <server-url>] [--seed <board.paprika.json>] [--workspace <id>]");
  process.exit(2);
}

const pkgDir = resolve(import.meta.dirname, "..");
const env = {
  ...process.env,
  PAPRIKA_VERIFY_MANIFESTS: resolve(target),
  PAPRIKA_VERIFY_OUT: resolve(outDir),
  ...(url ? { PAPRIKA_VERIFY_URL: url } : {}),
  ...(seed ? { PAPRIKA_VERIFY_SEED: resolve(seed) } : {}),
  ...(workspace ? { PAPRIKA_VERIFY_WORKSPACE: workspace } : {}),
};

const res = spawnSync("pnpm", ["exec", "vitest", "run", "test/verify/run-capture.test.ts"], {
  cwd: pkgDir,
  env,
  stdio: "inherit",
});
process.exit(res.status ?? 1);
