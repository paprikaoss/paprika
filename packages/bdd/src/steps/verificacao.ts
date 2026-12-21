// Steps BDD da verificação visual (qa/features/verificacao-visual.feature).
// Rode a CLI real via execFileSync (mesmo harness de cli.ts): server/cmd/
// paprika/verify.go — `verify refs MANIFESTO [--write|--rerender] [--json]`
// (PAP-A-150) e `verify loop` (PAP-A-153, com cenário de captura registrado
// "overview" + referência do frame "login" 390×760 da fixture demo).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Given, Then, When } from "@cucumber/cucumber";
import { PaprikaWorld } from "../world.js";
import { cliDir, fixturePath, harness, runCli, type CliResult } from "./cli.js";

interface VerifyState {
  dir: string;
  manifestPath: string;
  boardPath: string;
  frameId: string;
  width: number;
  height: number;
}

function verifyState(world: PaprikaWorld): VerifyState {
  const state = world.data.verify as VerifyState | undefined;
  assert.ok(state, "nenhum cenário preparou a pasta de verificação");
  return state;
}

/**
 * Lê o relatório JSON de `verify refs --json` ({ok, results: RefStatus[]}).
 * Quando a CLI sai ≠ 0 o runCli concatena stdout+stderr, então o JSON pode ter
 * ruído depois (ou antes) dele: extrai o primeiro objeto JSON balanceado
 * (contando chaves respeitando strings) em vez de dar parse na saída inteira.
 */
function parseReport(output: string): { ok: boolean; results: Array<Record<string, unknown>> } {
  const start = output.indexOf("{");
  if (start < 0) throw new Error(`saída sem JSON: ${output.slice(0, 200)}`);
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < output.length; i++) {
    const ch = output[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(output.slice(start, i + 1)) as {
            ok: boolean;
            results: Array<Record<string, unknown>>;
          };
        } catch (err) {
          throw new Error(`JSON inválido na saída: ${err}`);
        }
      }
    }
  }
  throw new Error(`JSON incompleto na saída: ${output.slice(0, 200)}`);
}

async function runRefs(world: PaprikaWorld, extra: string[]) {
  const state = verifyState(world);
  return runCli(["verify", "refs", state.manifestPath, "--json", ...extra]);
}

Given(
  "que a pasta de verificação tem a prancha {string} e o manifesto do frame {string} {int}×{int}",
  async function (this: PaprikaWorld, prancha: string, frameId: string, width: number, height: number) {
    assert.equal(prancha, "demo", `a prancha ${JSON.stringify(prancha)} não é a fixture demo`);
    const dir = cliDir(this);
    const { repoRoot } = await harness();
    const boardPath = join(dir, "demo.paprika.json");
    copyFileSync(fixturePath(repoRoot), boardPath);
    const manifestPath = join(dir, `${frameId}.manifest.json`);
    const manifest = {
      schemaVersion: 1,
      screen: frameId,
      mode: "light",
      board: "demo.paprika.json",
      frameId,
      width,
      height,
    };
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    this.data.verify = { dir, manifestPath, boardPath, frameId, width, height } satisfies VerifyState;
  },
);

Given("que a referência do frame já foi gravada", async function (this: PaprikaWorld) {
  const result = await runRefs(this, ["--write"]);
  assert.equal(result.status, 0, `verify refs --write falhou (${result.status}): ${result.output}`);
  const report = parseReport(result.output);
  assert.ok(report.ok, `referência não gravada: ${result.output}`);
});

When("o agente roda verify refs no manifesto com --write", async function (this: PaprikaWorld) {
  this.data.verifyWrite = await runRefs(this, ["--write"]);
});

When("o agente roda verify refs no manifesto para conferir", async function (this: PaprikaWorld) {
  this.data.verifyCheck = await runRefs(this, []);
});

Then("a CLI sai com código 0 e o relatório marca {string}", async function (this: PaprikaWorld, chave: string) {
  const result = this.data.verifyWrite as { status: number; output: string } | undefined;
  assert.ok(result, "verify refs --write não foi executado");
  assert.equal(result.status, 0, `CLI saiu ${result.status}: ${result.output}`);
  const report = parseReport(result.output);
  const entry = report.results[0] as Record<string, unknown> | undefined;
  assert.ok(entry, `relatório sem results[0]: ${result.output}`);
  assert.equal(entry[chave], true, `campo ${JSON.stringify(chave)} ausente/falso: ${JSON.stringify(entry)}`);
});

Then("a CLI sai com código 0 e a referência confere", async function (this: PaprikaWorld) {
  const result = this.data.verifyCheck as { status: number; output: string } | undefined;
  assert.ok(result, "verify refs (conferência) não foi executado");
  assert.equal(result.status, 0, `CLI saiu ${result.status}: ${result.output}`);
  const report = parseReport(result.output);
  assert.ok(report.ok, `referência não confere: ${result.output}`);
  const entry = report.results[0] as Record<string, unknown> | undefined;
  assert.equal(entry?.ok, true, `results[0].ok ausente: ${result.output}`);
});

Then("o manifesto registra frameHash e pngHash SHA-256", async function (this: PaprikaWorld) {
  const state = verifyState(this);
  const raw = readFileSync(state.manifestPath, "utf8");
  const manifest = JSON.parse(raw) as { reference?: { frameHash?: string; pngHash?: string } };
  const ref = manifest.reference;
  assert.ok(ref, `manifesto sem referência: ${raw}`);
  assert.match(ref.frameHash ?? "", /^sha256:[0-9a-f]{64}$/, "frameHash não é sha256:64");
  assert.match(ref.pngHash ?? "", /^sha256:[0-9a-f]{64}$/, "pngHash não é sha256:64");
});

Then(
  "o PNG de referência {string} existe com {int}×{int}",
  async function (this: PaprikaWorld, nome: string, width: number, height: number) {
    const state = verifyState(this);
    const pngPath = join(state.dir, nome);
    assert.ok(existsSync(pngPath), `PNG de referência não encontrado: ${pngPath}`);
    const buf = readFileSync(pngPath);
    assert.ok(buf.length > 24, `PNG truncado: ${buf.length} bytes`);
    // IHDR do PNG: largura/altura big-endian nos bytes 16–23.
    assert.equal(buf.readUInt32BE(16), width, "largura do PNG não confere com o manifesto");
    assert.equal(buf.readUInt32BE(20), height, "altura do PNG não confere com o manifesto");
  },
);

When(
  "o agente altera a largura do frame {string} na prancha para {int}",
  async function (this: PaprikaWorld, frameId: string, novaLargura: number) {
    const state = verifyState(this);
    const doc = JSON.parse(readFileSync(state.boardPath, "utf8")) as Record<string, unknown>;
    let altered = false;
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(walk);
        return;
      }
      if (value && typeof value === "object") {
        const obj = value as Record<string, unknown>;
        if (obj.id === frameId) {
          obj.width = novaLargura;
          altered = true;
        }
        Object.values(obj).forEach(walk);
      }
    };
    walk(doc);
    assert.ok(altered, `frame ${JSON.stringify(frameId)} não encontrado na prancha`);
    writeFileSync(state.boardPath, JSON.stringify(doc));
  },
);

Then("a CLI sai com código diferente de 0", async function (this: PaprikaWorld) {
  const result = this.data.verifyCheck as { status: number; output: string } | undefined;
  assert.ok(result, "verify refs (conferência) não foi executado");
  assert.notEqual(result.status, 0, `CLI deveria reprovar, mas saiu 0: ${result.output}`);
});

Then(
  "o relatório aponta que o frame {string} mudou desde a referência",
  async function (this: PaprikaWorld, frameId: string) {
    const result = this.data.verifyCheck as { status: number; output: string } | undefined;
    assert.ok(result, "verify refs (conferência) não foi executado");
    const report = parseReport(result.output);
    const entry = report.results[0] as { issues?: string[] } | undefined;
    const issues = entry?.issues ?? [];
    assert.ok(
      issues.some((i) => i.includes("changed on board") && i.includes(frameId)),
      `issue de frame adulterado ausente: ${JSON.stringify(issues)}`,
    );
  },
);

// ---------------------------------------------------------------- Loop de verificação (verify loop)

interface VerifyLoopSession {
  schemaVersion: number;
  maxRounds: number;
  status: string;
  latestRound: number;
  sessionPath?: string;
  rounds: Array<{
    round: number;
    ok: boolean;
    screens: Array<{
      screen: string;
      mode: string;
      ok: boolean;
      similarity: number;
      diffPath?: string;
    }>;
  }>;
}

async function runCliAsync(args: string[], cwd: string): Promise<CliResult> {
  const { serverBin } = await harness();
  return new Promise<CliResult>((resolve) => {
    execFile(serverBin, args, { cwd, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) {
        resolve({ status: 0, output: stdout });
        return;
      }
      const code = typeof err.code === "number" ? err.code : 1;
      resolve({ status: code, output: `${stdout ?? ""}${stderr ?? ""}` });
    });
  });
}

Given(
  "que a pasta de verificação tem o manifesto da tela {string} com referência do frame {string} {int}×{int}",
  async function (this: PaprikaWorld, screen: string, frameId: string, width: number, height: number) {
    const dir = cliDir(this);
    const { repoRoot } = await harness();
    const boardPath = join(dir, "demo.paprika.json");
    copyFileSync(fixturePath(repoRoot), boardPath);
    const manifestPath = join(dir, `${screen}.manifest.json`);
    const manifest = {
      schemaVersion: 1,
      screen,
      mode: "light",
      board: "demo.paprika.json",
      frameId,
      width,
      height,
    };
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    this.data.verify = { dir, manifestPath, boardPath, frameId, width, height } satisfies VerifyState;

    const writeRes = await runRefs(this, ["--write"]);
    assert.equal(writeRes.status, 0, `verify refs --write falhou (${writeRes.status}): ${writeRes.output}`);
    const report = parseReport(writeRes.output);
    assert.ok(report.ok, `referência não foi gravada: ${writeRes.output}`);
  },
);

When(
  "o agente roda o loop de verificação com gerador nula-operação e no máximo {int} rodadas",
  async function (this: PaprikaWorld, maxRounds: number) {
    const state = verifyState(this);
    const { repoRoot } = await harness();
    const outDir = join(state.dir, "loop-out");
    const genLog = join(state.dir, "generator-rounds.log");
    const genCmd = `printf '%s\\n' "$PAPRIKA_VERIFY_ROUND" >> "${genLog}"`;

    this.data.verifyLoopOutDir = outDir;
    this.data.verifyLoopGenLog = genLog;
    this.data.verifyLoopResult = await runCliAsync(
      [
        "verify",
        "loop",
        state.manifestPath,
        "--out",
        outDir,
        "--max-rounds",
        String(maxRounds),
        "--generator-cmd",
        genCmd,
        "--seed",
        state.boardPath,
        "--json",
      ],
      repoRoot,
    );
  },
);

Then(
  "a sessão para com decisão registrada e no máximo {int} rodadas",
  async function (this: PaprikaWorld, maxRounds: number) {
    const result = this.data.verifyLoopResult as CliResult | undefined;
    const outDir = this.data.verifyLoopOutDir as string | undefined;
    const genLog = this.data.verifyLoopGenLog as string | undefined;
    assert.ok(result && outDir && genLog, "verify loop não foi executado");

    // Quando esgota as rodadas sem aprovação, a CLI sai != 0 aguardando decisão humana.
    assert.notEqual(result.status, 0, `verify loop deveria encerrar aguardando humano, mas saiu 0: ${result.output}`);

    const sessionPath = join(outDir, "session.json");
    assert.ok(existsSync(sessionPath), `session.json não criado em ${sessionPath}: ${result.output}`);
    const session = JSON.parse(readFileSync(sessionPath, "utf8")) as VerifyLoopSession;

    assert.equal(session.status, "needs_human", `status esperado needs_human, obtido ${session.status}`);
    assert.equal(session.maxRounds, maxRounds);
    assert.equal(session.rounds.length, maxRounds, `esperava ${maxRounds} rodadas, obtive ${session.rounds.length}`);
    assert.ok(session.rounds.length <= maxRounds);

    for (let i = 0; i < maxRounds; i++) {
      const round = session.rounds[i]!;
      assert.equal(round.round, i + 1);
      assert.equal(round.ok, false);
      assert.ok(round.screens.length >= 1, `rodada ${i + 1} sem telas no relatório`);
      const screen = round.screens[0]!;
      assert.equal(screen.ok, false);
      assert.ok(screen.similarity < 0.95, `similaridade inesperadamente alta: ${screen.similarity}`);
      assert.ok(screen.diffPath && existsSync(screen.diffPath), `diff PNG ausente na rodada ${i + 1}`);
    }

    // O gerador roda entre rodadas reprovadas (para 3 rodadas: antes da rodada 2 e da 3).
    assert.ok(existsSync(genLog), "gerador não foi acionado entre as rodadas reprovadas");
    const invokedRounds = readFileSync(genLog, "utf8").trim().split(/\r?\n/).filter(Boolean);
    assert.deepEqual(invokedRounds, ["2", "3"]);
  },
);