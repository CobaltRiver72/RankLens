#!/usr/bin/env node
// Offline. Draws every exported draft (<client>-<month>-draft.report.json from export-month-drafts.mjs) again with THIS code and writes the same files the export writes
// (.html, .txt, consistency.json) into another folder, so report_check.py, consistency_check.py and story_check.py can be run on what a rebuild would produce.
//   node scripts/replay-drafts.mjs --in=/abs/export-folder --out=/abs/new-folder
// It reads files and writes files; no network, no live data. (The page is drawn from the stored report: the live build also re-reads evidence and edits, so a replay is close to a rebuild, not the same.)
import fs from "node:fs";
import path from "node:path";
import { renderReportHtml } from "../src/lib/report/monthly.ts";
import { consistencyOf } from "../src/lib/report/consistency.ts";
import { draftText } from "./export-month-drafts.mjs";

const arg = (n) => process.argv.slice(2).find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const inDir = arg("in"), outDir = arg("out");
if (!inDir || !outDir || !path.isAbsolute(inDir) || !path.isAbsolute(outDir)) throw new Error("Use --in=/absolute/folder --out=/absolute/folder");
fs.mkdirSync(outDir, { recursive: true });
const clients = [];
for (const f of fs.readdirSync(inDir).filter((x) => x.endsWith(".report.json")).sort()) {
  const base = f.replace(/\.report\.json$/, "");
  const report = JSON.parse(fs.readFileSync(path.join(inDir, f), "utf8"));
  let html, gate;
  try { html = renderReportHtml(report); gate = consistencyOf(report, html); } catch (e) { console.log(`${base}: could not be drawn (${e?.message ?? e})`); continue; }
  report.consistency = gate;
  fs.writeFileSync(path.join(outDir, `${base}.html`), html);
  fs.writeFileSync(path.join(outDir, `${base}.txt`), draftText(report, html));
  clients.push({ name: report.client?.name ?? base, file: base, findings: gate.findings, notes: gate.notes ?? [], count: gate.findings.length });
}
fs.writeFileSync(path.join(outDir, "consistency.json"), JSON.stringify({ drafts: clients.length, withFindings: clients.filter((c) => c.count).length, findings: clients.reduce((n, c) => n + c.count, 0), clients }, null, 2));
console.log(`Replayed ${clients.length} drafts: ${clients.reduce((n, c) => n + c.count, 0)} gate findings in ${clients.filter((c) => c.count).length}.`);
for (const c of clients.filter((c) => c.count)) console.log(`  ${c.name}: ${c.count}\n${c.findings.map((f) => `     - ${f.where}: ${f.what.slice(0, 200)}`).join("\n")}`);
