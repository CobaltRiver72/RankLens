#!/usr/bin/env node
// Read-only. For a month: the CUSTOM work items (a kind this tool does not know) that have no client line and that a client's report would print, per client, with the
// item id and title, so each can be written in the Work Log (the item's client line). Items of a known kind (a standard plan item, a package item) say what their kind
// says and never stop a build (src/lib/work/kindLines.ts); an internal title is never printed.
//
//   node scripts/missing-client-lines.mjs --month=2026-10
//   node scripts/missing-client-lines.mjs --month=2026-10 --json
//
// "Printed" here is read from the saved Work Log: finished in the month, or planned up to the next month (a superset of what lands on the page). It reads the live app through
// the saved connection (GET only): it builds nothing, writes nothing, sends nothing and spends nothing.
import { pathToFileURL } from "node:url";

/** The listing for `month` from `read(url)` (a GET to the app). */
export async function listMissing({ read, month }) {
  return read(`/api/reports/missing-lines?month=${month}`);
}
export function formatMissing(r) {
  if (!r.total) return `${r.month}: every work item a client would read has a client line or a known kind. Nothing stops a build.\n`;
  const out = [`${r.month}: ${r.total} custom work item${r.total === 1 ? "" : "s"} with no client line, in ${r.clients.length} client${r.clients.length === 1 ? "" : "s"}.\n`];
  for (const c of r.clients) {
    out.push(`${c.name} (${c.items.length})`);
    for (const i of c.items) out.push(`   ${i.id}   [${i.kind}]   ${i.where}   "${i.title}"`);
  }
  return `${out.join("\n")}\n`;
}

async function main() {
  const arg = (name) => process.argv.slice(2).find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  const month = arg("month")?.split("=")[1] ?? (() => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Use --month=yyyy-mm.");
  const { connect } = await import("./reporting-fix9-connection.mjs");
  const result = await listMissing({ read: await connect(), month });
  console.log(arg("json") ? JSON.stringify(result, null, 2) : formatMissing(result));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
