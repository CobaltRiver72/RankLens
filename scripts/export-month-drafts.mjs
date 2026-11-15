#!/usr/bin/env node
// Read-only. For a month, writes every active client's monthly DRAFT into a folder you name, so the outside checkers can read the same pages:
//
//   <client>-2026-10-draft.html   the page as the app serves it (self-contained)               -> report_check.py reads *.html
//   <client>-2026-10-draft.txt    the printed text, one line per block (a table cell, a tile's  -> consistency_check.py reads *-draft.txt
//                                 label and its number are each a line); the owner's headline lines
//                                 are put first, because the page prints them only when edited
//   <client>-2026-10-draft.report.json  the stored report data (what the page is drawn from), so the builder can draw the same page again offline and test a fix on real data
//   consistency.json              what the build-time gate (src/lib/report/consistency.ts) finds, per client
//
//   node scripts/export-month-drafts.mjs --month=2026-10 --out=/absolute/folder
//   python3 report_check.py       /absolute/folder
//   python3 consistency_check.py  /absolute/folder
//
// FIX 17 stage 1 (2026-11-13). It reads the live app through the saved connection (the same one the other reporting scripts use) and only ever asks (GET): it
// builds nothing, approves nothing, sends nothing and spends nothing. It writes only into the folder you name. An approved report is left out (a draft is what
// still changes); a client with no draft is listed as "none".
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CONSISTENCY_VERSION, consistencyOf, printedLines } from "../src/lib/report/consistency.ts";

export const slug = (name) => String(name ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "client";

/** The .txt a checker reads: the headline lines, a blank line, then the printed page. */
export function draftText(report, html) {
  const head = (report?.headline ?? []).map((l) => String(l));
  return `${head.length ? `Headline (the owner's lines; the page prints them only when edited)\n${head.join("\n")}\n\n` : ""}${printedLines(html).join("\n")}\n`;
}

/**
 * Write the drafts of `month` into `outDir`. `read(url)` is a GET to the app. Returns the same object that is written to consistency.json.
 * @param {{ read: (url: string) => Promise<any>, month: string, outDir: string, write?: (file: string, data: string) => Promise<void> }} o
 */
export async function exportMonth({ read, month, outDir, write = (file, data) => fs.writeFile(file, data, "utf8") }) {
  const list = await read(`/api/reports?month=${month}`);
  const rows = [...list.reports].sort((a, b) => a.name.localeCompare(b.name));
  const counts = new Map();
  for (const r of rows) counts.set(slug(r.name), (counts.get(slug(r.name)) ?? 0) + 1);
  const clients = [];
  for (const r of rows) {
    const base = { client: r.client, name: r.name, status: r.status };
    if (r.status !== "draft") { clients.push({ ...base, file: null, findings: [], count: 0 }); continue; }
    const one = (await read(`/api/reports/one?client=${encodeURIComponent(r.client)}&month=${month}`)).report;
    if (!one?.html) { clients.push({ ...base, status: "none", file: null, findings: [], count: 0 }); continue; }
    const name = `${slug(r.name)}${counts.get(slug(r.name)) > 1 ? `-${slug(r.client)}` : ""}-${month}-draft`;
    const gate = consistencyOf(one.report, one.html);
    await write(path.join(outDir, `${name}.html`), one.html);
    await write(path.join(outDir, `${name}.txt`), draftText(one.report, one.html));
    await write(path.join(outDir, `${name}.report.json`), `${JSON.stringify(one.report)}\n`);
    clients.push({ ...base, file: name, builtAt: one.builtAt ?? null, findings: gate.findings, count: gate.findings.length });
  }
  const drafts = clients.filter((c) => c.file);
  const out = {
    month,
    gateVersion: CONSISTENCY_VERSION,
    drafts: drafts.length,
    withFindings: drafts.filter((c) => c.count).length,
    findings: drafts.reduce((n, c) => n + c.count, 0),
    clients,
  };
  await write(path.join(outDir, "consistency.json"), `${JSON.stringify(out, null, 2)}\n`);
  return out;
}

async function main() {
  const arg = (name) => process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const month = arg("month") ?? (() => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  const out = arg("out");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Use --month=yyyy-mm.");
  if (!out || !path.isAbsolute(out)) throw new Error("Use --out=/absolute/folder (the folder the drafts are written to).");
  const resolved = path.resolve(out);
  if (resolved === os.homedir() || resolved === path.parse(resolved).root) throw new Error("--out can't be your home folder or the disk root: pick a folder for the drafts.");
  await fs.mkdir(resolved, { recursive: true });
  const { connect } = await import("./reporting-fix9-connection.mjs");
  const result = await exportMonth({ read: await connect(), month, outDir: resolved });
  console.log(`Exported ${result.drafts} draft${result.drafts === 1 ? "" : "s"} for ${month} into ${resolved}.`);
  console.log(`The gate finds ${result.findings} disagreement${result.findings === 1 ? "" : "s"} in ${result.withFindings} of them (consistency.json).`);
  for (const c of result.clients.filter((c) => c.count)) console.log(`  ${c.name}: ${c.count}\n${c.findings.map((f) => `     - ${f.where}: ${f.what}`).join("\n")}`);
  const skipped = result.clients.filter((c) => !c.file);
  if (skipped.length) console.log(`Not exported (${skipped.length}): ${skipped.map((c) => `${c.name} (${c.status})`).join(", ")}.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
