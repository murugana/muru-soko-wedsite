#!/usr/bin/env node
/**
 * Defense in depth for caching: after `next build`, compare how Next.js actually classified each page
 * (static = prerendered, dynamic = per request) with src/route-policy.json. Exits non-zero on any mismatch
 * or unclassified page, which fails the build (and so the Vercel deploy) and CI.
 *
 * API routes and other route handlers (/api/*, /calendar/*) are excluded: they always run per request.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));

let routesManifest, prerender;
try {
  routesManifest = read(".next/app-path-routes-manifest.json");
  prerender = read(".next/prerender-manifest.json");
} catch {
  console.error("[route-policy] No build output found — run `next build` first.");
  process.exit(1);
}
const policy = read("src/route-policy.json");

const IGNORE = new Set(["/_global-error"]);
const pages = new Set(
  Object.entries(routesManifest)
    .filter(([file, route]) => (file.endsWith("/page") || route === "/manifest.webmanifest") && !IGNORE.has(route))
    .map(([, route]) => route),
);
const isStatic = (route) => Object.prototype.hasOwnProperty.call(prerender.routes, route);

const expectStatic = new Set(policy.static);
const expectDynamic = new Set(policy.dynamic);
const problems = [];

for (const route of [...pages].sort()) {
  const actual = isStatic(route) ? "static" : "dynamic";
  if (expectStatic.has(route) && actual !== "static")
    problems.push(`${route}: expected STATIC but the build made it dynamic (it now reads cookies, headers or uncached data).`);
  else if (expectDynamic.has(route) && actual !== "dynamic")
    problems.push(`${route}: expected DYNAMIC but the build pre-rendered it — personal data would be frozen at build time.`);
  else if (!expectStatic.has(route) && !expectDynamic.has(route))
    problems.push(`${route}: new page (built as ${actual}). Add it to "static" or "dynamic" in src/route-policy.json.`);
}
for (const route of [...expectStatic, ...expectDynamic]) {
  if (!pages.has(route)) problems.push(`${route}: listed in src/route-policy.json but no longer exists — remove it.`);
}

if (problems.length) {
  console.error("[route-policy] Page caching does not match src/route-policy.json:\n  - " + problems.join("\n  - "));
  process.exit(1);
}
console.log(`[route-policy] OK — ${expectStatic.size} static, ${expectDynamic.size} dynamic pages as declared.`);
