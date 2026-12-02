// Stage a turnkey backend deployment bundle under deploy/backend/.
//
// The bundle is what you copy to the mini-PC and run with `npm start` — no build,
// no `npm install` needed on the target (as long as it is the same OS + CPU arch as
// this build machine). It contains everything `node dist/index.js` needs at runtime:
//   dist/                compiled server (must stay a sibling of public/ — index.ts
//                        resolves ../public from dist/)
//   public/              dashboard.html + shc-config.json (served at /)
//   node_modules/        runtime deps, so the target needs no install
//   package.json         defines the `start` script
//   package-lock.json    for reference / future `npm ci` on the target
//   backend-config.json  port + Sonos speaker IPs
//
// Runs automatically on every backend build (see backend/package.json). Pass --zip to
// also produce a single-file deploy/shc-backend-bundle.zip (Windows PowerShell).
//
// deploy/ is git-ignored: node_modules is platform-specific and the config files carry
// the Maker API token + speaker IPs — never commit this folder.

import { cpSync, rmSync, existsSync, mkdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const backend = join(repoRoot, "backend");
const outRoot = join(repoRoot, "deploy");
const out = join(outRoot, "backend");
const wantZip = process.argv.includes("--zip");

if (!existsSync(join(backend, "dist", "index.js"))) {
  console.error("[bundle] backend/dist not found — run the backend build first (`npm run build` in backend/).");
  process.exit(1);
}

mkdirSync(out, { recursive: true });

// Fast, always-refreshed artifacts.
for (const dir of ["dist", "public"]) {
  const dst = join(out, dir);
  rmSync(dst, { recursive: true, force: true });
  cpSync(join(backend, dir), dst, { recursive: true });
}

// Hubitat backup scripts (run by a scheduled task on the mini-PC, not by the server).
// Backups land in hub-backup/backups/ on the mini-PC, which deploy:minipc never touches.
const hubBackupDst = join(out, "hub-backup");
rmSync(hubBackupDst, { recursive: true, force: true });
mkdirSync(hubBackupDst, { recursive: true });
for (const f of ["backup-hub.ps1", "install-hub-backup.ps1"]) {
  cpSync(join(here, "minipc", f), join(hubBackupDst, f));
}

// Standalone files — copy if present, warn (don't fail) if a config is missing.
for (const f of ["package.json", "package-lock.json", "backend-config.json"]) {
  const src = join(backend, f);
  if (existsSync(src)) cpSync(src, join(out, f));
  else console.warn(`[bundle] note: ${f} not found in backend/ — skipped`);
}

// node_modules is large and rarely changes, so only recopy it when the lockfile is
// newer than the staged copy. This keeps routine code rebuilds fast.
const srcNM = join(backend, "node_modules");
const dstNM = join(out, "node_modules");
const lock = join(backend, "package-lock.json");
if (!existsSync(srcNM)) {
  console.warn("[bundle] backend/node_modules missing — run `npm install` in backend/ (or `npm ci` on the target).");
} else {
  const stale =
    !existsSync(dstNM) ||
    (existsSync(lock) && statSync(lock).mtimeMs > statSync(dstNM).mtimeMs);
  if (stale) {
    console.log("[bundle] copying node_modules (first run or deps changed)…");
    rmSync(dstNM, { recursive: true, force: true });
    cpSync(srcNM, dstNM, { recursive: true });
  } else {
    console.log("[bundle] node_modules already current — skipped");
  }
}

console.log(`[bundle] staged → ${out}`);

if (wantZip) {
  const zipPath = join(outRoot, "shc-backend-bundle.zip");
  rmSync(zipPath, { force: true });
  // The build machine is Windows; use PowerShell's Compress-Archive. Best-effort:
  // if it fails, the staged folder is still ready to copy.
  const r = spawnSync(
    "powershell",
    ["-NoProfile", "-Command", `Compress-Archive -Path '${out}\\*' -DestinationPath '${zipPath}' -Force`],
    { stdio: "inherit" },
  );
  if (r.status === 0) console.log(`[bundle] zipped → ${zipPath}`);
  else console.warn("[bundle] zip step failed — the deploy/backend folder is still ready to copy.");
}
