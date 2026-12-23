// BDD steps for visual verification (qa/features/visual-verification.feature).
// Runs the real CLI via execFileSync (same harness as cli.ts): server/cmd/
// paprika/verify.go — `verify refs MANIFEST [--write|--rerender] [--json]`
// (PAP-A-150) and `verify loop` (PAP-A-153, using the registered "overview"
// capture scenario + reference of frame "login" 390x760 from the demo fixture).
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
  assert.ok(state, "no scenario prepared the verification directory");
  return state;
}

/**
 * Parses the JSON report from `verify refs --json` ({ok, results: RefStatus[]}).
 * When the CLI exits non-zero, runCli concatenates stdout+stderr, so the JSON may have
 * trailing (or leading) noise: extract the first balanced JSON object (counting braces
 * while respecting strings) instead of parsing the entire output string.
 */
function parseReport(output: string): { ok: boolean; results: Array<Record<string, unknown>> } {
  const start = output.indexOf("{");
  if (start < 0) throw new Error(`output contains no JSON: ${output.slice(0, 200)}`);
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
          throw new Error(`invalid JSON in output: ${err}`);
        }
      }
    }
  }
  throw new Error(`incomplete JSON in output: ${output.slice(0, 200)}`);
}

async function runRefs(world: PaprikaWorld, extra: string[]) {
  const state = verifyState(world);
  return runCli(["verify", "refs", state.manifestPath, "--json", ...extra]);
}

Given(
  "the verification directory has board {string} and a manifest for frame {string} {int}x{int}",
  async function (this: PaprikaWorld, board: string, frameId: string, width: number, height: number) {
    assert.equal(board, "demo", `board ${JSON.stringify(board)} is not the demo fixture`);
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

Given("the frame reference has already been written", async function (this: PaprikaWorld) {
  const result = await runRefs(this, ["--write"]);
  assert.equal(result.status, 0, `verify refs --write failed (${result.status}): ${result.output}`);
  const report = parseReport(result.output);
  assert.ok(report.ok, `reference not written: ${result.output}`);
});

When("the agent runs verify refs on the manifest with --write", async function (this: PaprikaWorld) {
  this.data.verifyWrite = await runRefs(this, ["--write"]);
});

When("the agent runs verify refs on the manifest to verify", async function (this: PaprikaWorld) {
  this.data.verifyCheck = await runRefs(this, []);
});

Then("the verify CLI exits with code 0 and the report marks {string}", async function (this: PaprikaWorld, key: string) {
  const result = this.data.verifyWrite as { status: number; output: string } | undefined;
  assert.ok(result, "verify refs --write was not executed");
  assert.equal(result.status, 0, `CLI exited ${result.status}: ${result.output}`);
  const report = parseReport(result.output);
  const entry = report.results[0] as Record<string, unknown> | undefined;
  assert.ok(entry, `report missing results[0]: ${result.output}`);
  assert.equal(entry[key], true, `field ${JSON.stringify(key)} missing/false: ${JSON.stringify(entry)}`);
});

Then("the verify CLI exits with code 0 and the reference matches", async function (this: PaprikaWorld) {
  const result = this.data.verifyCheck as { status: number; output: string } | undefined;
  assert.ok(result, "verify refs (check) was not executed");
  assert.equal(result.status, 0, `CLI exited ${result.status}: ${result.output}`);
  const report = parseReport(result.output);
  assert.ok(report.ok, `reference did not match: ${result.output}`);
  const entry = report.results[0] as Record<string, unknown> | undefined;
  assert.equal(entry?.ok, true, `results[0].ok missing: ${result.output}`);
});

Then("the manifest records SHA-256 frameHash and pngHash", async function (this: PaprikaWorld) {
  const state = verifyState(this);
  const raw = readFileSync(state.manifestPath, "utf8");
  const manifest = JSON.parse(raw) as { reference?: { frameHash?: string; pngHash?: string } };
  const ref = manifest.reference;
  assert.ok(ref, `manifest missing reference: ${raw}`);
  assert.match(ref.frameHash ?? "", /^sha256:[0-9a-f]{64}$/, "frameHash is not sha256:64hex");
  assert.match(ref.pngHash ?? "", /^sha256:[0-9a-f]{64}$/, "pngHash is not sha256:64hex");
});

Then(
  "the reference PNG {string} exists with dimensions {int}x{int}",
  async function (this: PaprikaWorld, filename: string, width: number, height: number) {
    const state = verifyState(this);
    const pngPath = join(state.dir, filename);
    assert.ok(existsSync(pngPath), `reference PNG not found: ${pngPath}`);
    const buf = readFileSync(pngPath);
    assert.ok(buf.length > 24, `truncated PNG: ${buf.length} bytes`);
    // PNG IHDR chunk: big-endian width/height at bytes 16-23.
    assert.equal(buf.readUInt32BE(16), width, "PNG width does not match manifest");
    assert.equal(buf.readUInt32BE(20), height, "PNG height does not match manifest");
  },
);

When(
  "the agent changes the width of frame {string} on the board to {int}",
  async function (this: PaprikaWorld, frameId: string, newWidth: number) {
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
          obj.width = newWidth;
          altered = true;
        }
        Object.values(obj).forEach(walk);
      }
    };
    walk(doc);
    assert.ok(altered, `frame ${JSON.stringify(frameId)} not found on board`);
    writeFileSync(state.boardPath, JSON.stringify(doc));
  },
);

Then("the verify CLI exits with a non-zero code", async function (this: PaprikaWorld) {
  const result = this.data.verifyCheck as { status: number; output: string } | undefined;
  assert.ok(result, "verify refs (check) was not executed");
  assert.notEqual(result.status, 0, `CLI should have failed, but exited 0: ${result.output}`);
});

Then(
  "the report indicates that frame {string} changed since the reference was rendered",
  async function (this: PaprikaWorld, frameId: string) {
    const result = this.data.verifyCheck as { status: number; output: string } | undefined;
    assert.ok(result, "verify refs (check) was not executed");
    const report = parseReport(result.output);
    const entry = report.results[0] as { issues?: string[] } | undefined;
    const issues = entry?.issues ?? [];
    assert.ok(
      issues.some((i) => i.includes("changed on board") && i.includes(frameId)),
      `altered-frame issue missing: ${JSON.stringify(issues)}`,
    );
  },
);

// ---------------------------------------------------------------- Verification loop (verify loop)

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
  "the verification directory has a manifest for screen {string} with reference from frame {string} {int}x{int}",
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
    assert.equal(writeRes.status, 0, `verify refs --write failed (${writeRes.status}): ${writeRes.output}`);
    const report = parseReport(writeRes.output);
    assert.ok(report.ok, `reference was not written: ${writeRes.output}`);
  },
);

When(
  "the agent runs the verification loop with a no-op generator and at most {int} rounds",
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
  "the verification session stops with a recorded decision and at most {int} rounds",
  async function (this: PaprikaWorld, maxRounds: number) {
    const result = this.data.verifyLoopResult as CliResult | undefined;
    const outDir = this.data.verifyLoopOutDir as string | undefined;
    const genLog = this.data.verifyLoopGenLog as string | undefined;
    assert.ok(result && outDir && genLog, "verify loop was not executed");

    // When all rounds are exhausted without passing, the CLI exits non-zero awaiting a human decision.
    assert.notEqual(result.status, 0, `verify loop should stop awaiting human decision, but exited 0: ${result.output}`);

    const sessionPath = join(outDir, "session.json");
    assert.ok(existsSync(sessionPath), `session.json not created at ${sessionPath}: ${result.output}`);
    const session = JSON.parse(readFileSync(sessionPath, "utf8")) as VerifyLoopSession;

    assert.equal(session.status, "needs_human", `expected status needs_human, got ${session.status}`);
    assert.equal(session.maxRounds, maxRounds);
    assert.equal(session.rounds.length, maxRounds, `expected ${maxRounds} rounds, got ${session.rounds.length}`);
    assert.ok(session.rounds.length <= maxRounds);

    for (let i = 0; i < maxRounds; i++) {
      const round = session.rounds[i]!;
      assert.equal(round.round, i + 1);
      assert.equal(round.ok, false);
      assert.ok(round.screens.length >= 1, `round ${i + 1} missing screens in report`);
      const screen = round.screens[0]!;
      assert.equal(screen.ok, false);
      assert.ok(screen.similarity < 0.95, `unexpectedly high similarity: ${screen.similarity}`);
      assert.ok(screen.diffPath && existsSync(screen.diffPath), `diff PNG missing in round ${i + 1}`);
    }

    // The generator runs between failed rounds (for 3 rounds: before round 2 and round 3).
    assert.ok(existsSync(genLog), "generator was not invoked between failed rounds");
    const invokedRounds = readFileSync(genLog, "utf8").trim().split(/\r?\n/).filter(Boolean);
    assert.deepEqual(invokedRounds, ["2", "3"]);
  },
);
