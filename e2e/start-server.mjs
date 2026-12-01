#!/usr/bin/env node
/**
 * Playwright webServer command: fresh seeded PGlite dir → (build) → `next start`.
 *   E2E_SKIP_BUILD=1  reuse the existing .next build (it must have been built with the same NEXT_PUBLIC_* env).
 * All other env (PORT, PGLITE_DIR, AUTH_SECRET, CRON_SECRET, VAPID keys, E2E_TIME_OVERRIDE) comes from
 * playwright.config.ts.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const port = process.env.E2E_PORT ?? "3400";
const pgliteDir = process.env.PGLITE_DIR;
if (!pgliteDir || !pgliteDir.includes("e2e")) {
  console.error(`[e2e] refusing to wipe PGLITE_DIR=${pgliteDir} (must be an e2e-only directory)`);
  process.exit(1);
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", env: process.env });
  if (r.status !== 0) {
    console.error(`[e2e] ${cmd} ${args.join(" ")} failed (${r.status})`);
    process.exit(r.status ?? 1);
  }
}

fs.rmSync(path.resolve(root, pgliteDir), { recursive: true, force: true });
run("npx", ["tsx", "scripts/seed.ts"]);
if (process.env.E2E_SKIP_BUILD !== "1") {
  run("npx", ["next", "build"]);
  // Fail fast if a page's static/dynamic class drifted from src/route-policy.json.
  run("node", ["scripts/check-route-policy.mjs"]);
}

// Trust the self-signed cert of the mock push service used by e2e/push.spec.ts (keeping any CA bundle already set).
const caBundle = path.resolve(root, ".data/e2e-ca.pem");
const extra = process.env.NODE_EXTRA_CA_CERTS && fs.existsSync(process.env.NODE_EXTRA_CA_CERTS) ? fs.readFileSync(process.env.NODE_EXTRA_CA_CERTS, "utf8") : "";
fs.writeFileSync(caBundle, `${extra}\n${fs.readFileSync(path.join(root, "e2e/support/push-service.cert.pem"), "utf8")}`);

const server = spawn("npx", ["next", "start", "-p", port], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, NODE_EXTRA_CA_CERTS: caBundle },
});
const stop = () => server.kill("SIGTERM");
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
server.on("exit", (code) => process.exit(code ?? 0));
