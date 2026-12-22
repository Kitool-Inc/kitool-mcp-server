import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const rootDir = resolve(".");
const pkg = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8"));
const workDir = mkdtempSync(join(tmpdir(), "kitool-mcp-tarball-"));

function runNpm(args, cwd) {
  if (process.env.npm_execpath) {
    return execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
      cwd,
      stdio: "pipe",
      encoding: "utf8",
    });
  }
  const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
  return execFileSync(npmBin, args, {
    cwd,
    stdio: "pipe",
    encoding: "utf8",
  });
}

try {
  // 1. Pack current workspace tarball into isolated temp directory
  const packOut = runNpm(["pack", "--pack-destination", workDir], rootDir).trim();
  const tgzName = packOut.split(/\r?\n/).pop()?.trim();
  if (!tgzName || !tgzName.endsWith(".tgz")) {
    throw new Error(`Unexpected npm pack output: ${packOut}`);
  }
  const tgzPath = join(workDir, tgzName);

  // 2. Create clean consumer directory and install tarball
  const consumerDir = join(workDir, "consumer");
  const initRes = spawnSync(
    process.execPath,
    [
      "-e",
      `require('fs').mkdirSync(${JSON.stringify(consumerDir)}, { recursive: true })`,
    ],
    { stdio: "inherit" },
  );
  if (initRes.status !== 0) {
    throw new Error("Failed to create consumer directory");
  }
  writeFileSync(
    join(consumerDir, "package.json"),
    JSON.stringify({ name: "tarball-smoke", private: true }, null, 2),
  );

  runNpm(["install", "--no-audit", "--no-fund", tgzPath], consumerDir);

  // 3. Verify CLI binary version & library export from the installed package
  const installedBin = join(
    consumerDir,
    "node_modules",
    pkg.name,
    "dist",
    "index.js",
  );
  const verOut = execFileSync(process.execPath, [installedBin, "--version"], {
    encoding: "utf8",
  }).trim();
  if (verOut !== pkg.version) {
    throw new Error(`Installed bin --version (${verOut}) != package.json (${pkg.version})`);
  }

  // 4. Verify ESM library import resolves cleanly from consumer package
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { createKitoolMcpServer } from ${JSON.stringify(pkg.name)}; if (typeof createKitoolMcpServer !== 'function') throw new Error('missing export');`,
    ],
    { cwd: consumerDir, stdio: "inherit" },
  );

  // 5. Run dual-era stdio handshake smoke test against the installed binary
  execFileSync(
    process.execPath,
    [
      join(rootDir, "scripts", "smoke-mcp.mjs"),
      "--command",
      process.execPath,
      "--args",
      installedBin,
    ],
    { cwd: rootDir, stdio: "inherit" },
  );

  console.log(`Tarball install & dual-era startup OK (${tgzName})`);
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
