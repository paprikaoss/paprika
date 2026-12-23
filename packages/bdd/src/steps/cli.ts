import { After, Given, Then, When } from "@cucumber/cucumber";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PaprikaWorld } from "../world.js";

/**
 * CLI security steps (backup/restore) — run the real Go binary via
 * execFileSync, without a server or browser. The e2e harness is imported
 * dynamically (same pattern as mcp.ts: cucumber loads steps via CJS).
 * Helpers (harness/runCli/cliDir/fixturePath) are exported for the visual
 * verification steps (verificacao.ts), which share the same harness.
 */

// Harness cache (repoRoot/serverBin) — dynamic import is resolved once.
let harnessPromise: Promise<{ repoRoot: string; serverBin: string }> | null = null;
export function harness() {
  harnessPromise ??= import("../../../e2e/test/harness.js");
  return harnessPromise;
}

export interface CliResult {
  status: number;
  output: string;
}

/** Runs the paprika binary and captures status/output without throwing on exit != 0. */
export async function runCli(args: string[]): Promise<CliResult> {
  const { serverBin } = await harness();
  try {
    const out = execFileSync(serverBin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { status: 0, output: out };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { status: e.status ?? 1, output: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

/** Isolated directory per scenario (lazily created, cleaned up in After). */
export function cliDir(world: PaprikaWorld): string {
  if (!world.data.cliDir) {
    world.data.cliDir = mkdtempSync(join(tmpdir(), "paprika-cli-"));
    world.data.db = join(world.data.cliDir, "test.db");
    world.data.backupDir = join(world.data.cliDir, "backups");
    world.data.backupKey = `${world.data.db}.backup-key`;
  }
  return world.data.cliDir;
}

export function fixturePath(root: string): string {
  return join(root, "packages/e2e/fixtures/demo.paprika.json");
}

Given("the test database exists with the document {string} imported", async function (this: PaprikaWorld, name: string) {
  cliDir(this);
  const { repoRoot } = await harness();
  const imp = await runCli(["import", fixturePath(repoRoot), "--db", this.data.db]);
  if (imp.status !== 0) throw new Error(`import failed (${imp.status}): ${imp.output}`);
  const list = await runCli(["list", "--db", this.data.db]);
  if (list.status !== 0) throw new Error(`list failed (${list.status}): ${list.output}`);
  const docs = JSON.parse(list.output) as Array<{ name: string }>;
  if (!docs.some((d) => d.name === name)) {
    throw new Error(`document ${JSON.stringify(name)} not found in database: ${list.output}`);
  }
  this.data.docName = name;
});

Given("a database backup already exists in the destination folder", async function (this: PaprikaWorld) {
  cliDir(this);
  mkdirSync(this.data.backupDir, { recursive: true });
  const r = await runCli(["backup", "--db", this.data.db, "--to", this.data.backupDir]);
  if (r.status !== 0) throw new Error(`backup failed (${r.status}): ${r.output}`);
  const arts = readdirSync(this.data.backupDir).filter((f) => f.endsWith(".paprika-backup"));
  if (arts.length === 0) throw new Error(`no .paprika-backup artifact in ${this.data.backupDir}`);
  this.data.backupFile = join(this.data.backupDir, arts[0]!);
});

Then("a {string} artifact was created in the destination folder", async function (this: PaprikaWorld, suffix: string) {
  const arts = readdirSync(this.data.backupDir).filter((f) => f.endsWith(suffix));
  if (arts.length === 0) {
    throw new Error(`no ${JSON.stringify(suffix)} artifact in ${this.data.backupDir}: ${readdirSync(this.data.backupDir).join(", ")}`);
  }
  this.data.backupFile ??= join(this.data.backupDir, arts[0]!);
});

Then("the backup key exists with 0600 permissions", async function (this: PaprikaWorld) {
  if (!existsSync(this.data.backupKey)) {
    throw new Error(`backup key not created at ${this.data.backupKey}`);
  }
  const mode = statSync(this.data.backupKey).mode & 0o777;
  if (mode !== 0o600) {
    throw new Error(`key permissions are ${mode.toString(8)}, expected 600`);
  }
});

When("I restore the backup into a new database", async function (this: PaprikaWorld) {
  cliDir(this);
  this.data.restoredDb = join(this.data.cliDir, "restored.db");
  this.data.lastRestore = await runCli([
    "restore",
    this.data.backupFile,
    "--db",
    this.data.restoredDb,
    "--key",
    this.data.backupKey,
  ]);
});

Then("the restored database lists the document {string}", async function (this: PaprikaWorld, name: string) {
  if (this.data.lastRestore?.status !== 0) {
    throw new Error(`restore failed (${this.data.lastRestore?.status}): ${this.data.lastRestore?.output}`);
  }
  const list = await runCli(["list", "--db", this.data.restoredDb]);
  if (list.status !== 0) throw new Error(`list on restored database failed: ${list.output}`);
  const docs = JSON.parse(list.output) as Array<{ name: string }>;
  if (!docs.some((d) => d.name === name)) {
    throw new Error(`document ${JSON.stringify(name)} not restored: ${list.output}`);
  }
});

Given("the target database already exists", async function (this: PaprikaWorld) {
  cliDir(this);
  // `list` creates a valid SQLite database at the path — restore must refuse it.
  this.data.existingDb = join(this.data.cliDir, "target.db");
  const r = await runCli(["list", "--db", this.data.existingDb]);
  if (r.status !== 0) throw new Error(`could not create target database: ${r.output}`);
});

When("I restore the backup into the existing database", async function (this: PaprikaWorld) {
  cliDir(this);
  this.data.lastRestore = await runCli([
    "restore",
    this.data.backupFile,
    "--db",
    this.data.existingDb,
    "--key",
    this.data.backupKey,
  ]);
});

When("I restore the backup with an invalid key", async function (this: PaprikaWorld) {
  cliDir(this);
  this.data.badKey = join(this.data.cliDir, "invalid-key.txt");
  writeFileSync(this.data.badKey, "this is not a valid age key\n");
  this.data.badDb = join(this.data.cliDir, "restored-invalid.db");
  this.data.lastRestore = await runCli([
    "restore",
    this.data.backupFile,
    "--db",
    this.data.badDb,
    "--key",
    this.data.badKey,
  ]);
});

Then("the restore fails", async function (this: PaprikaWorld) {
  const r = this.data.lastRestore;
  if (!r) throw new Error("no restore was executed in this scenario");
  if (r.status === 0) {
    throw new Error(`restore should have failed, but exited 0: ${r.output}`);
  }
});

After(async function (this: PaprikaWorld) {
  if (this.data.cliDir) {
    try {
      rmSync(this.data.cliDir, { recursive: true, force: true });
    } catch (err) {
      console.error("[bdd] cli cleanup failed:", err);
    }
  }
});
