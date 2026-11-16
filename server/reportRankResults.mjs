// Indicative rank outcomes use exactly the report's device and eligible keyword location.
import { eligibleChecks } from "../src/lib/rank/checkEligibility.ts";
import { primaryDevice, settingsOf } from "../src/lib/report/settings.ts";
import { googlePosition } from "../src/lib/report/rankings.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
const DAY = 86400000;
const median = (xs) => { const s = [...xs].sort((a,b) => a-b); return s.length % 2 ? s[(s.length-1)/2] : (s[s.length/2-1]+s[s.length/2])/2; };
const key = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const page = (s) => String(s ?? "").replace(/\/$/, "").toLowerCase();
export function reportRankResults(store, project, tracked, work, month) {
  const settings = settingsOf({ settings: project.reportSettings });
  if (!settings.sources.ranks) return {};
  const device = primaryDevice(settings), word = device === "mobile" ? "Phone" : "Computer";
  const end = Math.min(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5,7)), 1)-1, Date.now());
  const notes = {};
  for (const w of work) {
    if (w.projectId !== project.id || w.status !== "done" || !/^\d{4}-\d{2}-\d{2}$/.test(w.doneOn ?? "")) continue;
    const done = Date.parse(w.doneOn + "T00:00:00Z");
    if (done + 28 * DAY > end) continue;
    const keywords = tracked.filter((k) => k.status !== "retired" && (w.subjectKind === "keyword" ? key(k.query) === key(w.subjectValue) : w.subjectKind === "page" ? page(k.pageUrl) === page(w.subjectValue) : true));
    const pairs = [];
    for (const k of keywords) {
      const checks = eligibleChecks(store.history(project.id, k.query, {from:done-28*DAY,to:done+28*DAY-1,device,kind:"organic",items:100,limit:10000}),project,tracked).filter((c) => (c.device ?? "desktop") === device && c.asideAt == null); // FIX 21 item 4: a set-aside check is never read
      const positions = (cs) => cs.map((c) => googlePosition(c.items,projectDomain(project))).filter((n) => n != null);
      const before = positions(checks.filter((c) => c.checkedAt < done));
      const after = positions(checks.filter((c) => c.checkedAt >= done));
      if (before.length && after.length) pairs.push({before:median(before),after:median(after)});
    }
    if (!pairs.length) continue;
    const before = median(pairs.map((p) => p.before)), after = median(pairs.map((p) => p.after));
    const change = median(pairs.map((p) => p.before - p.after));
    notes[w.id] = { verdict: change > 1 ? "improved" : change < -1 ? "declined" : "flat", basis:28, note:`${word} rankings over the 28 days before and after the work: middle position ${before} to ${after}, across ${pairs.length} comparable search${pairs.length === 1 ? "" : "es"}. Indicative only; other changes may have contributed.` };
  }
  return notes;
}
