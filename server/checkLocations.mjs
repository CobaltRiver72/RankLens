// Audit every stored check against its keyword's own location. Never delete a result.
import { checkLocationProblem } from "../src/lib/rank/checkEligibility.ts";
export async function reviewCheckLocations({ store, readTables, serpJobs = null, client = null, dryRun = true }) {
  const t = await readTables(["project", "trackedKeyword"]);
  const projects = new Map((t.project ?? []).map(p => [p.id, p]));
  const byClient = new Map();
  for (const k of t.trackedKeyword ?? []) {
    if (!byClient.has(k.projectId)) byClient.set(k.projectId, []);
    byClient.get(k.projectId).push(k);
  }
  const checks = [];
  for (const r of store.db.prepare("SELECT id, project, keyword, location, asked_location FROM serp_check WHERE suspect IS NULL AND aside_at IS NULL").all()) {
    if (client && r.project !== client) continue;
    const p = projects.get(r.project);
    if (!p) continue;
    const reason = checkLocationProblem({ ...r, askedLocation: JSON.parse(r.asked_location || "null") }, p, byClient.get(r.project) ?? []);
    if (reason) checks.push({ id: r.id, client: r.project, keyword: r.keyword, reason });
  }
  const jobs = [];
  for (const j of serpJobs?.list(client) ?? []) {
    if (j.stoppedReason || !["running", "waiting"].includes(j.status)) continue;
    const p = projects.get(j.client);
    if (!p) continue;
    const wrong = j.entries.find(e => checkLocationProblem({ ...e, askedLocation: e.coordinate ? { locationCoordinate: e.coordinate } : null }, p, byClient.get(j.client) ?? []));
    if (wrong) jobs.push({ id: j.id, reason: "Stopped: a check in this job uses a different location from its keyword." });
  }
  if (!dryRun) {
    for (const c of checks) store.markSuspect(c.id, `Wrong location. ${c.reason}`);
    for (const j of jobs) serpJobs.setAside(j.id, j.reason);
  }
  return { dryRun, checks, jobs, setAside: dryRun ? 0 : checks.length, stopped: dryRun ? 0 : jobs.length, note: "Every result and job stays in history. Nothing was bought or deleted." };
}
