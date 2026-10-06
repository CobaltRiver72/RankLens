// Every package the server can import must be in the ROOT package.json: Hostinger installs only the root
// dependencies, never mcp/ or companion/ ones. On 2026-10-06 the server's LinkMap read API imported an MCP tool that
// needs "zod" (declared only in mcp/package.json); on the host the import failed inside the market's start-up and took
// the rank schedule and /api/market down with it. This walks every static and dynamic import reachable from
// server/index.mjs (relative files followed, .ts included) and checks each bare package name.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const declared = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})]);
const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

const IMPORT_RE = /(?:import|export)\s+(?:[^'"`]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
const pkgName = (spec) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);

function resolveFile(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [base, `${base}.mjs`, `${base}.js`, `${base}.ts`, path.join(base, "index.mjs"), path.join(base, "index.ts")]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

const seen = new Set();
const missing = new Map(); // package -> first file importing it
const queue = [path.join(root, "server", "index.mjs")];
while (queue.length) {
  const file = queue.pop();
  if (seen.has(file)) continue;
  seen.add(file);
  // Comments dropped first: a JSDoc type like {import("@modelcontextprotocol/sdk/...").McpServer} is not a real import.
  const src = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  for (const m of src.matchAll(IMPORT_RE)) {
    const spec = m[1] ?? m[2];
    if (!spec) continue;
    if (spec.startsWith(".") || spec.startsWith("/")) {
      const f = resolveFile(file, spec);
      if (f && !f.includes(`${path.sep}node_modules${path.sep}`)) queue.push(f);
      continue;
    }
    if (spec.startsWith("@/")) continue; // the app's Vite alias: browser code, never loaded by the server
    if (spec.startsWith("node:") || builtins.has(spec) || builtins.has(pkgName(spec))) continue;
    const name = pkgName(spec);
    if (!declared.has(name) && !missing.has(name)) missing.set(name, path.relative(root, file));
  }
}

assert.ok(seen.size > 20, `walked ${seen.size} files; expected the server's whole import graph`);
assert.deepEqual(
  [...missing].map(([n, f]) => `${n} (imported by ${f})`),
  [],
  "packages the server imports but the ROOT package.json doesn't declare (Hostinger installs only the root's)",
);
console.log(`  ✓ ${seen.size} server files: every imported package is a root dependency`);
console.log("server deps checks passed");
