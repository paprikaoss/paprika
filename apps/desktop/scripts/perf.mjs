#!/usr/bin/env node
/**
 * Desktop app performance benchmark (PAP-A-140, ADR 0017).
 *
 * Measures cold startup (launch -> server ready, launch -> overview HTTP ready),
 * idle process-tree RSS, graceful shutdown (idle & with an in-flight request),
 * and release bundle sizes when present.
 *
 * Usage:
 *   node apps/desktop/scripts/perf.mjs [--mode=auto|shell|sidecar] [--runs=3]
 *     [--bin=/path/to/paprika-desktop] [--bundle-dir=...] [--report=report.json]
 *     [--allow-sidecar-fallback]
 *
 * Emits the same `scenario | budget | measured | limit | status` table and JSON
 * report format as `pnpm test:perf`.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, "../../..");

export const DESKTOP_BUDGETS = {
  startToServerReadyMs: {
    id: "startToServerReadyMs",
    scenario: "desktop-startup",
    label: "launch to [paprika] canvas: ready (median)",
    unit: "ms",
    limit: 1000,
    enforce: true,
    ticket: "PAP-A-140",
  },
  startToOverviewReadyMs: {
    id: "startToOverviewReadyMs",
    scenario: "desktop-startup",
    label: "launch to overview HTTP ready (median)",
    unit: "ms",
    limit: 2000,
    enforce: true,
    ticket: "PAP-A-140",
  },
  memoryIdleRssMiB: {
    id: "memoryIdleRssMiB",
    scenario: "desktop-memory",
    label: "idle RSS across process tree (shell + webview + sidecars)",
    unit: "MiB",
    limit: 512,
    enforce: false,
    ticket: "PAP-A-140",
  },
  shutdownIdleMs: {
    id: "shutdownIdleMs",
    scenario: "desktop-shutdown",
    label: "graceful shutdown while idle (exit 0, WAL checkpointed)",
    unit: "ms",
    limit: 1000,
    enforce: true,
    ticket: "PAP-A-140",
  },
  shutdownInFlightMs: {
    id: "shutdownInFlightMs",
    scenario: "desktop-shutdown",
    label: "graceful shutdown with an HTTP request in flight",
    unit: "ms",
    limit: 5000,
    enforce: true,
    ticket: "PAP-A-140",
  },
};

export function median(xs) {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1] ?? 0;
}

export function evaluateBudget(budget, measured) {
  const exceeded = measured > budget.limit;
  const status = !exceeded ? "ok" : budget.enforce ? "fail" : "known-failing";
  return {
    id: budget.id,
    scenario: budget.scenario,
    label: budget.label,
    unit: budget.unit,
    measured,
    limit: budget.limit,
    enforce: budget.enforce,
    ticket: budget.ticket,
    status,
  };
}

function fmtUnit(value, unit) {
  if (unit === "ms") return `${Math.round(value)} ms`;
  if (unit === "MiB") return `${value.toFixed(1)} MiB`;
  return String(value);
}

export function formatTable(results) {
  const rows = results.map((r) => {
    const status = r.status === "known-failing" ? `known-failing (${r.ticket})` : r.status;
    return [r.scenario, r.label, fmtUnit(r.measured, r.unit), `<= ${fmtUnit(r.limit, r.unit)}`, status];
  });
  const head = ["scenario", "budget", "measured", "limit", "status"];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cells) => cells.map((c, i) => c.padEnd(widths[i])).join(" | ");
  return [line(head), widths.map((w) => "-".repeat(w)).join("-|-"), ...rows.map(line)].join("\n");
}

/**
 * Parses `[paprika-desktop] timing <metric>=<ms>` lines emitted by the Tauri
 * shell when `PAPRIKA_DESKTOP_TIMINGS=1`.
 */
export function parseTimingLines(stderrText) {
  const timings = {};
  const re = /\[paprika-desktop\]\s+timing\s+([a-z0-9_]+)=(\d+)/gi;
  let m;
  while ((m = re.exec(stderrText)) !== null) {
    timings[m[1]] = Number(m[2]);
  }
  return timings;
}

/**
 * Walks `bundleDir` recursively and collects release artifact sizes in MiB.
 */
export function collectBundleSizes(bundleDir) {
  if (!bundleDir || !existsSync(bundleDir)) return [];
  const exts = new Set([".deb", ".appimage", ".dmg", ".exe", ".msi", ".rpm"]);
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (exts.has(extname(entry.name).toLowerCase())) {
        const sizeBytes = statSync(full).size;
        found.push({
          file: entry.name,
          sizeBytes,
          sizeMiB: Number((sizeBytes / (1024 * 1024)).toFixed(2)),
        });
      }
    }
  };
  walk(bundleDir);
  return found.sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * Samples RSS (in MiB) for `rootPid` and all descendant processes.
 * Uses `/proc` on Linux, `ps` on macOS, and PowerShell `Get-CimInstance` on Windows.
 */
export function sampleProcessTreeRss(rootPid, platform = process.platform) {
  if (!Number.isInteger(rootPid) || rootPid <= 0) {
    return { totalMiB: 0, processes: [] };
  }
  if (platform === "linux") {
    const procs = new Map();
    for (const name of readdirSync("/proc")) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number(name);
      try {
        const status = readFileSync(`/proc/${pid}/status`, "utf8");
        const comm = /^Name:\s*(.+)$/m.exec(status)?.[1]?.trim() ?? "unknown";
        const ppid = Number(/^PPid:\s*(\d+)$/m.exec(status)?.[1] ?? 0);
        const rssKiB = Number(/^VmRSS:\s*(\d+)\s*kB$/m.exec(status)?.[1] ?? 0);
        procs.set(pid, { pid, ppid, comm, rssKiB });
      } catch {
        // Process exited between readdir and readFile.
      }
    }
    return summarizeTree(rootPid, procs);
  }
  if (platform === "darwin") {
    try {
      const out = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], { encoding: "utf8" });
      const procs = new Map();
      for (const line of out.split("\n")) {
        const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
        if (!m) continue;
        const pid = Number(m[1]);
        procs.set(pid, { pid, ppid: Number(m[2]), rssKiB: Number(m[3]), comm: m[4].trim() });
      }
      return summarizeTree(rootPid, procs);
    } catch {
      return { totalMiB: 0, processes: [] };
    }
  }
  if (platform === "win32") {
    try {
      const psCmd =
        "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,Name | ConvertTo-Json -Compress";
      const out = execFileSync("powershell", ["-NoProfile", "-Command", psCmd], { encoding: "utf8" });
      const rows = JSON.parse(out || "[]");
      const list = Array.isArray(rows) ? rows : [rows];
      const procs = new Map();
      for (const r of list) {
        if (!r || typeof r.ProcessId !== "number") continue;
        procs.set(r.ProcessId, {
          pid: r.ProcessId,
          ppid: Number(r.ParentProcessId ?? 0),
          rssKiB: Math.round(Number(r.WorkingSetSize ?? 0) / 1024),
          comm: String(r.Name ?? "unknown"),
        });
      }
      return summarizeTree(rootPid, procs);
    } catch {
      return { totalMiB: 0, processes: [] };
    }
  }
  return { totalMiB: 0, processes: [] };
}

function summarizeTree(rootPid, procs) {
  const included = new Set([rootPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of procs.values()) {
      if (!included.has(p.pid) && included.has(p.ppid)) {
        included.add(p.pid);
        grew = true;
      }
    }
  }
  const processes = [];
  let totalKiB = 0;
  for (const pid of included) {
    const p = procs.get(pid);
    if (!p) continue;
    totalKiB += p.rssKiB;
    processes.push({ pid: p.pid, name: p.comm, rssMiB: Number((p.rssKiB / 1024).toFixed(2)) });
  }
  return {
    totalMiB: Number((totalKiB / 1024).toFixed(2)),
    processes,
  };
}

function parseArgs(argv) {
  const opts = {
    mode: "auto",
    runs: 3,
    bin: process.env.PAPRIKA_DESKTOP_BIN || "",
    bundleDir: join(repoRoot, "apps/desktop/src-tauri/target/release/bundle"),
    report: process.env.PAPRIKA_DESKTOP_PERF_REPORT || "",
    allowSidecarFallback: false,
  };
  for (const arg of argv) {
    if (arg.startsWith("--mode=")) opts.mode = arg.slice("--mode=".length);
    else if (arg.startsWith("--runs=")) opts.runs = Math.max(1, Number(arg.slice("--runs=".length)) || 3);
    else if (arg.startsWith("--bin=")) opts.bin = arg.slice("--bin=".length);
    else if (arg.startsWith("--bundle-dir=")) opts.bundleDir = arg.slice("--bundle-dir=".length);
    else if (arg.startsWith("--report=")) opts.report = arg.slice("--report=".length);
    else if (arg === "--allow-sidecar-fallback") opts.allowSidecarFallback = true;
  }
  return opts;
}

function findDesktopBinary(explicitBin) {
  const ext = process.platform === "win32" ? ".exe" : "";
  const candidates = [
    explicitBin,
    join(repoRoot, `apps/desktop/src-tauri/target/release/paprika-desktop${ext}`),
    process.platform === "linux" ? "/usr/bin/paprika-desktop" : "",
    process.platform === "darwin" ? "/Applications/Paprika.app/Contents/MacOS/paprika-desktop" : "",
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

function findSidecarBinary() {
  const ext = process.platform === "win32" ? ".exe" : "";
  const candidates = [
    process.env.PAPRIKA_SERVER_BIN || "",
    join(repoRoot, `server/bin/paprika${ext}`),
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

function hasCommand(cmd) {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function waitForHttpOk(url, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // Server still warming up.
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for HTTP 200 on ${url}`);
}

async function runSidecarIteration(serverBin, webDir, { inFlight = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "paprika-desktop-perf-run-"));
  const db = join(dir, "paprika.db");
  const token = randomBytes(32).toString("hex");
  const windowSecret = randomBytes(16).toString("hex");
  const ext = process.platform === "win32" ? ".exe" : "";
  const renderBin = join(repoRoot, `server/bin/paprika-render${ext}`);
  const env = {
    ...process.env,
    PAPRIKA_INSTALL: "desktop",
    ...(existsSync(renderBin) ? { PAPRIKA_RENDER: renderBin } : {}),
  };
  const args = [
    "serve",
    "--exit-on-stdin-close",
    "--token-stdin",
    "--login",
    "--desktop-stdin",
    "--db",
    db,
    "--port",
    "0",
    "--host",
    "127.0.0.1",
    ...(existsSync(webDir) ? ["--web", webDir] : []),
  ];

  const t0 = performance.now();
  const proc = spawn(serverBin, args, { cwd: dir, env, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  let readyMs = 0;

  try {
    proc.stdin.write(`${token}\n${JSON.stringify({ window: windowSecret, keychain: "none", key: "" })}\n`);
    const url = await new Promise((resolveUrl, rejectUrl) => {
      let resolved = false;
      const timer = setTimeout(() => rejectUrl(new Error(`sidecar did not report canvas URL:\n${stderr}`)), 15_000);
      proc.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
        if (resolved) return;
        const m = /\[paprika\]\s+canvas:\s+(http:\/\/[^\s]+)/.exec(stderr);
        if (m) {
          resolved = true;
          readyMs = performance.now() - t0;
          clearTimeout(timer);
          resolveUrl(m[1]);
        }
      });
      proc.once("exit", (code) => {
        clearTimeout(timer);
        rejectUrl(new Error(`sidecar exited early (${code}):\n${stderr}`));
      });
    });

    await waitForHttpOk(`${url}/`);
    await waitForHttpOk(`${url}/api/health`);
    const overviewReadyMs = performance.now() - t0;

    // Brief settle so RSS reflects steady idle state.
    await new Promise((r) => setTimeout(r, 150));
    const mem = sampleProcessTreeRss(proc.pid);

    let inFlightPromise = null;
    if (inFlight) {
      // Establish the HTTP request before closing stdin so the server genuinely
      // drains an active connection through http.Server.Shutdown.
      const dispatched = new Promise((resolveSent) => {
        const req = http.get(`${url}/api/health`, (res) => {
          res.resume();
          res.once("end", () => undefined);
        });
        req.once("socket", (sock) => {
          if (sock.connecting) sock.once("connect", resolveSent);
          else resolveSent();
        });
        inFlightPromise = new Promise((resolveDone, rejectDone) => {
          req.once("response", (res) => {
            res.resume();
            res.once("end", () => resolveDone(res.statusCode === 200));
          });
          req.once("error", rejectDone);
        });
      });
      await dispatched;
    }
    const stopStart = performance.now();
    const exited = new Promise((resolveExit) => proc.once("exit", (code, sig) => resolveExit({ code, sig })));
    proc.stdin.end();
    const { code } = await exited;
    const shutdownMs = performance.now() - stopStart;
    if (inFlightPromise) {
      const ok = await inFlightPromise;
      if (!ok) throw new Error("in-flight request failed during graceful shutdown");
    }
    if (code !== 0) {
      throw new Error(`sidecar exited with code ${code} on shutdown\n${stderr}`);
    }
    const walLeftover = existsSync(`${db}-wal`);
    return { readyMs, overviewReadyMs, mem, shutdownMs, walLeftover };
  } finally {
    if (proc.exitCode === null) proc.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runShellIteration(desktopBin) {
  const dir = mkdtempSync(join(tmpdir(), "paprika-desktop-shell-perf-"));
  const useXvfb = process.platform === "linux" && !process.env.DISPLAY && hasCommand("xvfb-run");
  const cmd = useXvfb ? "xvfb-run" : desktopBin;
  const args = useXvfb ? ["-a", desktopBin] : [];
  const env = {
    ...process.env,
    PAPRIKA_DESKTOP_TIMINGS: "1",
    XDG_DATA_HOME: join(dir, "data"),
    XDG_CONFIG_HOME: join(dir, "config"),
    ...(useXvfb ? { WEBKIT_DISABLE_DMABUF_RENDERER: "1", LIBGL_ALWAYS_SOFTWARE: "1" } : {}),
  };
  const t0 = performance.now();
  const proc = spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  let readyMs = 0;

  try {
    const url = await new Promise((resolveUrl, rejectUrl) => {
      let resolved = false;
      const timer = setTimeout(() => rejectUrl(new Error(`desktop shell did not report canvas URL:\n${stderr}`)), 25_000);
      proc.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
        if (resolved) return;
        const m = /\[paprika\]\s+canvas:\s+(http:\/\/[^\s]+)/.exec(stderr);
        if (m) {
          resolved = true;
          readyMs = performance.now() - t0;
          clearTimeout(timer);
          resolveUrl(m[1]);
        }
      });
      proc.once("exit", (code) => {
        clearTimeout(timer);
        rejectUrl(new Error(`desktop shell exited early (${code}):\n${stderr}`));
      });
    });

    await waitForHttpOk(`${url}/`);
    await waitForHttpOk(`${url}/api/health`);
    const overviewReadyMs = performance.now() - t0;

    // Wait briefly for webview idle processes to settle.
    await new Promise((r) => setTimeout(r, 800));
    const mem = sampleProcessTreeRss(proc.pid);

    const stopStart = performance.now();
    const exited = new Promise((resolveExit) => proc.once("exit", (code, sig) => resolveExit({ code, sig })));
    proc.kill("SIGTERM");
    await exited;
    const shutdownMs = performance.now() - stopStart;

    const timings = parseTimingLines(stderr);
    const dbWal = join(dir, "data", "org.paprikaspice.desktop", "paprika.db-wal");
    return {
      readyMs: timings.server_ready_ms ?? readyMs,
      overviewReadyMs,
      mem,
      shutdownMs: timings.shutdown_ms ?? shutdownMs,
      walLeftover: existsSync(dbWal),
      timings,
    };
  } finally {
    if (proc.exitCode === null) proc.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function runCli(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const desktopBin = findDesktopBinary(opts.bin);
  const sidecarBin = findSidecarBinary();
  const webDir = join(repoRoot, "apps/web/dist/client");

  let mode = opts.mode;
  if (mode === "auto") {
    if (desktopBin) mode = "shell";
    else if (opts.allowSidecarFallback && sidecarBin) mode = "sidecar";
    else {
      console.error(
        "Desktop binary not found. Build it with `pnpm desktop:package` (or pass `--bin=/path/to/paprika-desktop`), or run sidecar lifecycle benchmarks with `--mode=sidecar`.",
      );
      process.exitCode = 2;
      return;
    }
  }
  if (mode === "shell" && !desktopBin) {
    console.error("Desktop binary not found for --mode=shell. Pass `--bin=/path/to/paprika-desktop` or run `pnpm desktop:package`.");
    process.exitCode = 2;
    return;
  }
  if (mode === "sidecar" && !sidecarBin) {
    console.error("Go server binary not found at server/bin/paprika. Run `pnpm go:build` first.");
    process.exitCode = 2;
    return;
  }

  const startReady = [];
  const overviewReady = [];
  const memoryMiB = [];
  const shutdownIdle = [];
  const shutdownInFlight = [];
  const memBreakdowns = [];
  let walLeftovers = 0;

  for (let i = 0; i < opts.runs; i++) {
    const res = mode === "shell" ? await runShellIteration(desktopBin) : await runSidecarIteration(sidecarBin, webDir, { inFlight: false });
    startReady.push(res.readyMs);
    overviewReady.push(res.overviewReadyMs);
    memoryMiB.push(res.mem.totalMiB);
    memBreakdowns.push(res.mem);
    shutdownIdle.push(res.shutdownMs);
    if (res.walLeftover) walLeftovers++;
  }

  if (mode === "sidecar") {
    const inFlightRes = await runSidecarIteration(sidecarBin, webDir, { inFlight: true });
    shutdownInFlight.push(inFlightRes.shutdownMs);
    if (inFlightRes.walLeftover) walLeftovers++;
  }

  const results = [
    evaluateBudget(DESKTOP_BUDGETS.startToServerReadyMs, median(startReady)),
    evaluateBudget(DESKTOP_BUDGETS.startToOverviewReadyMs, median(overviewReady)),
    evaluateBudget(DESKTOP_BUDGETS.memoryIdleRssMiB, median(memoryMiB)),
    evaluateBudget(DESKTOP_BUDGETS.shutdownIdleMs, median(shutdownIdle)),
  ];
  if (shutdownInFlight.length > 0) {
    results.push(evaluateBudget(DESKTOP_BUDGETS.shutdownInFlightMs, median(shutdownInFlight)));
  }

  const bundles = collectBundleSizes(opts.bundleDir);
  const reportFile =
    opts.report || join(mkdtempSync(join(tmpdir(), "paprika-desktop-perf-")), "report.json");
  mkdirSync(dirname(reportFile), { recursive: true });
  writeFileSync(
    reportFile,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        mode,
        platform: process.platform,
        arch: process.arch,
        runs: opts.runs,
        walLeftovers,
        samples: { startReady, overviewReady, memoryMiB, shutdownIdle, shutdownInFlight },
        memoryBreakdown: memBreakdowns[memBreakdowns.length - 1] ?? null,
        bundles,
        results,
      },
      null,
      2,
    ),
  );

  console.log(`\n[desktop-perf] mode=${mode} runs=${opts.runs} platform=${process.platform}/${process.arch}\n`);
  console.log(formatTable(results));
  if (bundles.length > 0) {
    console.log("\nbundles:");
    for (const b of bundles) console.log(`  ${b.file}: ${b.sizeMiB.toFixed(2)} MiB`);
  }
  console.log(`\nreport: ${reportFile}\n`);

  if (walLeftovers > 0) {
    console.error(`FAIL: ${walLeftovers} run(s) left paprika.db-wal uncheckpointed after shutdown.`);
    process.exitCode = 1;
    return;
  }
  const failed = results.filter((r) => r.status === "fail");
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
