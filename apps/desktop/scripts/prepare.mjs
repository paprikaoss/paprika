import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const tauri = resolve(here, "../src-tauri");

const tools = {
  go: process.env.GO || "go",
  rustc: process.env.RUSTC || "rustc",
  cargo: process.env.CARGO || "cargo",
};
const run = (cmd, args, options) => execFileSync(cmd, args, options);

const hostTriple = run(tools.rustc, ["--print", "host-tuple"], { encoding: "utf8" }).trim();
const triple = process.env.TAURI_TARGET_TRIPLE || hostTriple;
const cross = triple !== hostTriple;
const goTargets = {
  "x86_64-unknown-linux-gnu": ["linux", "amd64"],
  "aarch64-unknown-linux-gnu": ["linux", "arm64"],
  "x86_64-apple-darwin": ["darwin", "amd64"],
  "aarch64-apple-darwin": ["darwin", "arm64"],
  "x86_64-pc-windows-msvc": ["windows", "amd64"],
  "aarch64-pc-windows-msvc": ["windows", "arm64"],
};
const target = goTargets[triple];
if (!target) throw new Error(`no Go target for ${triple}`);
const [goos, goarch] = target;
const ext = goos === "windows" ? ".exe" : "";
const binDir = join(tauri, "binaries");
mkdirSync(binDir, { recursive: true });

const sidecarOut = (name) => join(binDir, `${name}-${triple}${ext}`);

const version = process.env.PAPRIKA_VERSION || "0.0.0-desktop";
const paprikaOut = sidecarOut("paprika");
run(
  tools.go,
  [
    "build",
    "-tags",
    "nodynamic",
    "-buildvcs=false",
    "-trimpath",
    `-ldflags=-s -w -X github.com/paprikaoss/paprika/server/internal/server.Version=${version}`,
    "-o",
    paprikaOut,
    "./cmd/paprika",
  ],
  { cwd: join(repo, "server"), stdio: "inherit", env: { ...process.env, CGO_ENABLED: "0", GOOS: goos, GOARCH: goarch } },
);

function buildRustSidecar({ crateDir, binName, extraArgs = [] }) {
  const args = ["build", "--locked", "--release", ...extraArgs, "--bin", binName];
  if (cross) args.push("--target", triple);
  run(tools.cargo, args, { cwd: join(repo, crateDir), stdio: "inherit" });
  const built = join(repo, crateDir, "target", ...(cross ? [triple] : []), "release", `${binName}${ext}`);
  if (!existsSync(built)) {
    throw new Error(`expected built sidecar at ${built}`);
  }
  const dst = sidecarOut(binName);
  copyFileSync(built, dst);
  if (goos !== "windows") {
    chmodSync(dst, 0o755);
  }
  return dst;
}

const renderOut = buildRustSidecar({
  crateDir: "crates/render",
  binName: "paprika-render",
  extraArgs: ["--features", "server"],
});

const syncOut = buildRustSidecar({
  crateDir: "crates/sync",
  binName: "paprika-sync",
});

if (!existsSync(join(repo, "apps/web/dist/client"))) {
  throw new Error("apps/web/dist/client is missing: run pnpm build first");
}

console.log(`sidecars:\n  ${paprikaOut}\n  ${renderOut}\n  ${syncOut}`);
