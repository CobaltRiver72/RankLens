// Prints the DRY RUN of moving the hard-coded roster list (server/reportEligibility.mjs REPORT_CLASSIFICATIONS) onto the project rows as
// project.reportingClassification. It changes NOTHING: it only reads the projects and prints what the move would write, per client.
//
//   node scripts/classification-dry-run.mjs                  reads the projects the MCP reads (the live vault: read only)
//   node scripts/classification-dry-run.mjs --file p.json    reads a JSON array of project rows instead (no network)
//
// The same plan is on the server at GET /api/reports/classification. Applying it is a second, separate step in the app (preview, then apply with the
// review token), and only after Kalraj says yes. This script never applies anything.
import fs from "node:fs";
import { CLIENT_KINDS, classificationPlan, reportEligibility } from "../server/reportEligibility.mjs";

const fileAt = process.argv.indexOf("--file");
let projects;
if (fileAt > 0) projects = JSON.parse(fs.readFileSync(process.argv[fileAt + 1], "utf8"));
else projects = (await (await import("../mcp/toolkit.mjs")).allProjects()).filter((p) => p && !p.trashedAt && !p.deletedAt);

const plan = classificationPlan(projects);
const pad = (s, n) => String(s ?? "").padEnd(n).slice(0, n);
console.log("DRY RUN: nothing is written.\n");
console.log(`${pad("client", 34)} ${pad("status it becomes", 18)} ${pad("today", 10)} reason kept`);
for (const x of plan) {
  const p = projects.find((q) => q.id === x.id);
  const today = !p ? "-" : reportEligibility(p).included ? "reported" : "left out";
  const becomes = x.missing ? "(not found)" : x.after.kind ? CLIENT_KINDS[x.after.kind] : "Left out";
  const note = x.missing ? "no such project: skipped" : x.before ? `already set (${x.before.status}); unchanged` : x.after.reason;
  console.log(`${pad(x.name ?? x.id, 34)} ${pad(becomes, 18)} ${pad(today, 10)} ${note}`);
}
const writes = plan.filter((x) => x.change).length;
console.log(`\n${writes} project row${writes === 1 ? "" : "s"} would change; ${plan.length - writes} left as they are. Nothing is deleted. Who is reported today does not change: the roster list already decides it; this only records it on the rows.`);
console.log("To apply (Kalraj's yes first): POST /api/reports/classification with dryRun true, then again with the reviewToken it returns.");
