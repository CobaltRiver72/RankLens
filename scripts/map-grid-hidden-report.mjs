// For one month: which clients would have which map grids left out of their monthly report, and which would show, from the stored scans.
// READ-ONLY: it signs in and only reads (the client list and each client's stored grid scans). It builds, saves, approves and sends nothing.
//
// Run (from the repo folder, with the same RANKLENS_URL / RANKLENS_PASSWORD the MCP uses; without them it reads the saved connection in ~/.claude.json):
//   TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx scripts/map-grid-hidden-report.mjs 2026-10
//   TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx scripts/map-grid-hidden-report.mjs 2026-10 --client soflo   (only clients whose name contains "soflo")
// The month is YYYY-MM (default: last month).
import fs from "node:fs/promises";
import os from "node:os";
import { fromGridApi, hiddenGridsOf, pickGridKeywords } from "../src/lib/report/local.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--client");
const only = at >= 0 ? String(args[at + 1] ?? "").toLowerCase() : "";
const given = args.find((a, i) => /^\d{4}-\d{2}$/.test(a) && i !== at + 1);
const now = new Date();
const month = given ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error(`The month must look like 2026-10 (got "${month}").`);

let env = process.env;
if (!env.RANKLENS_URL || !env.RANKLENS_PASSWORD) {
  const config = JSON.parse(await fs.readFile(os.homedir() + "/.claude.json", "utf8"));
  const find = (v) => {
    if (v && typeof v === "object") {
      if (v.env?.RANKLENS_URL && v.env?.RANKLENS_PASSWORD) return v.env;
      for (const x of Object.values(v)) {
        const got = find(x);
        if (got) return got;
      }
    }
  };
  env = find(config);
}
if (!env?.RANKLENS_URL) throw new Error("No RankLens connection: set RANKLENS_URL and RANKLENS_PASSWORD.");
const base = env.RANKLENS_URL.replace(/\/$/, "");
const login = await fetch(base + "/auth/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: env.RANKLENS_PASSWORD }), redirect: "manual" });
const cookie = login.headers.getSetCookie().find((c) => c.startsWith("rl_session="))?.split(";")[0];
if (!cookie) throw new Error("Could not sign in.");
const get = async (url) => {
  const r = await fetch(base + url, { headers: { cookie }, signal: AbortSignal.timeout(60_000) });
  const body = await r.json().catch(() => null);
  if (!r.ok || body?.ok === false) throw new Error(`${url}: ${r.status} ${body?.message ?? ""}`);
  return body;
};

const projects = (await get("/__vault/tables?names=project")).tables.project.filter((p) => !only || String(p.name).toLowerCase().includes(only)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
const label = new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
console.log(`Map grids left out of the ${label} reports (read-only, from stored scans)\n`);
let withHidden = 0;
let wholeSection = 0;
for (const p of projects) {
  let scans;
  try {
    scans = fromGridApi(await get(`/api/market/grid/scans?client=${encodeURIComponent(p.id)}&limit=1000`));
  } catch (e) {
    console.log(`${p.name}: could not read its scans (${e.message})\n`);
    continue;
  }
  const picked = pickGridKeywords(scans, month, [], 999);
  if (!picked.length) continue;
  const hidden = hiddenGridsOf(scans, month);
  if (!hidden.length) continue;
  withHidden++;
  const out = new Set(hidden.map((h) => h.keyword.trim().toLowerCase().replace(/\s+/g, " ")));
  const shown = picked.filter((s) => !out.has(s.keyword.trim().toLowerCase().replace(/\s+/g, " ")));
  if (!shown.length) wholeSection++;
  console.log(`${p.name}: ${shown.length ? `${hidden.length} grid${hidden.length === 1 ? "" : "s"} left out, ${shown.length} still shown` : "EVERY grid left out: no map section"}`);
  for (const h of hidden) console.log(h.sameDay ? `  hidden: "${h.keyword}": the ${h.scannedOn} scan (${h.scanId}) found the shop nowhere, the same day as scans proven wrong` : `  hidden: "${h.keyword}": the ${h.scannedOn} scan (${h.scanId}) found the shop nowhere; the ${h.laterOn} scan (${h.laterId}) found it`);
  for (const s of shown) console.log(`  shown:  "${s.keyword}": ${new Date(s.finishedAt ?? s.startedAt).toISOString().slice(0, 10)}, top 3 at ${s.metrics?.shareTop3 ?? "?"}% of spots, found at ${s.metrics?.foundAt ?? "?"}%`);
  console.log("");
}
console.log(`${projects.length} client${projects.length === 1 ? "" : "s"} checked: ${withHidden} with a grid left out, ${wholeSection} with no map section at all.`);
