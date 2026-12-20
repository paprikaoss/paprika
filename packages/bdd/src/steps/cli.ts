import { After, Given, Then, When } from "@cucumber/cucumber";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PaprikaWorld } from "../world.js";

/**
 * Steps da CLI de segurança (backup/restore) — rodam o binário Go real via
 * execFileSync, sem servidor nem browser. O harness de e2e é importado
 * dinamicamente (mesmo padrão de mcp.ts: cucumber carrega steps via CJS).
 * Os helpers (harness/runCli/cliDir/fixturePath) são exportados para os
 * steps de verificação visual (verificacao.ts), que usam o mesmo harness.
 */

// Cache do harness (repoRoot/serverBin) — o import dinâmico é resolvido uma vez.
let harnessPromise: Promise<{ repoRoot: string; serverBin: string }> | null = null;
export function harness() {
  harnessPromise ??= import("../../../e2e/test/harness.js");
  return harnessPromise;
}

export interface CliResult {
  status: number;
  output: string;
}

/** Roda o binário paprika e captura status/saída sem lançar em exit != 0. */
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

/** Diretório isolado por cenário (criado preguiçosamente, removido no After). */
export function cliDir(world: PaprikaWorld): string {
  if (!world.data.cliDir) {
    world.data.cliDir = mkdtempSync(join(tmpdir(), "paprika-cli-"));
    world.data.db = join(world.data.cliDir, "teste.db");
    world.data.backupDir = join(world.data.cliDir, "backups");
    world.data.backupKey = `${world.data.db}.backup-key`;
  }
  return world.data.cliDir;
}

export function fixturePath(root: string): string {
  return join(root, "packages/e2e/fixtures/demo.paprika.json");
}

Given("que o banco de testes existe com o documento {string} importado", async function (this: PaprikaWorld, nome: string) {
  cliDir(this);
  const { repoRoot } = await harness();
  const imp = await runCli(["import", fixturePath(repoRoot), "--db", this.data.db]);
  if (imp.status !== 0) throw new Error(`import falhou (${imp.status}): ${imp.output}`);
  const list = await runCli(["list", "--db", this.data.db]);
  if (list.status !== 0) throw new Error(`list falhou (${list.status}): ${list.output}`);
  const docs = JSON.parse(list.output) as Array<{ name: string }>;
  if (!docs.some((d) => d.name === nome)) {
    throw new Error(`documento ${JSON.stringify(nome)} não encontrado no banco: ${list.output}`);
  }
  this.data.docName = nome;
});

Given("já existe um backup do banco na pasta de destino", async function (this: PaprikaWorld) {
  cliDir(this);
  mkdirSync(this.data.backupDir, { recursive: true });
  const r = await runCli(["backup", "--db", this.data.db, "--to", this.data.backupDir]);
  if (r.status !== 0) throw new Error(`backup falhou (${r.status}): ${r.output}`);
  const arts = readdirSync(this.data.backupDir).filter((f) => f.endsWith(".paprika-backup"));
  if (arts.length === 0) throw new Error(`nenhum artefato .paprika-backup em ${this.data.backupDir}`);
  this.data.backupFile = join(this.data.backupDir, arts[0]!);
});

Then("um artefato {string} foi criado na pasta de destino", async function (this: PaprikaWorld, sufixo: string) {
  const arts = readdirSync(this.data.backupDir).filter((f) => f.endsWith(sufixo));
  if (arts.length === 0) {
    throw new Error(`nenhum artefato ${JSON.stringify(sufixo)} em ${this.data.backupDir}: ${readdirSync(this.data.backupDir).join(", ")}`);
  }
  this.data.backupFile ??= join(this.data.backupDir, arts[0]!);
});

Then("a chave de backup existe com permissão 0600", async function (this: PaprikaWorld) {
  if (!existsSync(this.data.backupKey)) {
    throw new Error(`chave de backup não criada em ${this.data.backupKey}`);
  }
  const mode = statSync(this.data.backupKey).mode & 0o777;
  if (mode !== 0o600) {
    throw new Error(`permissão da chave é ${mode.toString(8)}, esperada 600`);
  }
});

When("restauro o backup em um banco novo", async function (this: PaprikaWorld) {
  cliDir(this);
  this.data.restoredDb = join(this.data.cliDir, "restaurado.db");
  this.data.lastRestore = await runCli([
    "restore",
    this.data.backupFile,
    "--db",
    this.data.restoredDb,
    "--key",
    this.data.backupKey,
  ]);
});

Then("o banco restaurado lista o documento {string}", async function (this: PaprikaWorld, nome: string) {
  if (this.data.lastRestore?.status !== 0) {
    throw new Error(`restore falhou (${this.data.lastRestore?.status}): ${this.data.lastRestore?.output}`);
  }
  const list = await runCli(["list", "--db", this.data.restoredDb]);
  if (list.status !== 0) throw new Error(`list no banco restaurado falhou: ${list.output}`);
  const docs = JSON.parse(list.output) as Array<{ name: string }>;
  if (!docs.some((d) => d.name === nome)) {
    throw new Error(`documento ${JSON.stringify(nome)} não restaurado: ${list.output}`);
  }
});

Given("que o banco de destino já existe", async function (this: PaprikaWorld) {
  cliDir(this);
  // `list` cria um banco SQLite válido no caminho — o restore deve recusar.
  this.data.existingDb = join(this.data.cliDir, "destino.db");
  const r = await runCli(["list", "--db", this.data.existingDb]);
  if (r.status !== 0) throw new Error(`não foi possível criar o banco de destino: ${r.output}`);
});

When("restauro o backup no banco existente", async function (this: PaprikaWorld) {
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

When("restauro o backup com uma chave inválida", async function (this: PaprikaWorld) {
  cliDir(this);
  this.data.badKey = join(this.data.cliDir, "chave-invalida.txt");
  writeFileSync(this.data.badKey, "isto não é uma chave age válida\n");
  this.data.badDb = join(this.data.cliDir, "restaurado-invalido.db");
  this.data.lastRestore = await runCli([
    "restore",
    this.data.backupFile,
    "--db",
    this.data.badDb,
    "--key",
    this.data.badKey,
  ]);
});

Then("o restore falha", async function (this: PaprikaWorld) {
  const r = this.data.lastRestore;
  if (!r) throw new Error("nenhum restore foi executado neste cenário");
  if (r.status === 0) {
    throw new Error(`restore deveria ter falhado, mas saiu 0: ${r.output}`);
  }
});

After(async function (this: PaprikaWorld) {
  if (this.data.cliDir) {
    try {
      rmSync(this.data.cliDir, { recursive: true, force: true });
    } catch (err) {
      console.error("[bdd] cleanup cli falhou:", err);
    }
  }
});