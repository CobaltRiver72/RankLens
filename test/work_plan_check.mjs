// Draft a monthly Work Plan (src/lib/work/plan.ts), pure.
// Run: node test/work_plan_check.mjs
import assert from "node:assert/strict";
import { draftPlan, needsPage } from "../src/lib/work/plan.ts";
import { WORK_KIND_BY_KEY } from "../src/lib/work/types.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const base = { month: "2026-10", today: "2026-09-30", periodLabel: "2026-09-03 to 2026-09-30 vs the 28 days before", pagesNow: [], pagesPrev: [], queriesNow: [], issues: [], work: [] };
const P = (page, clicks, impressions = clicks * 20, position = 5) => ({ page, clicks, impressions, position });
const C = "https://c.example";

// --- pages losing traffic -------------------------------------------------------------
{
  const r = draftPlan({
    ...base,
    pagesPrev: [P(`${C}/ceramic-coating/`, 112, 2000, 4.2), P(`${C}/ppf/`, 100), P(`${C}/small/`, 12), P(`${C}/mild/`, 100)],
    pagesNow: [P(`${C}/ceramic-coating/`, 69, 1500, 5.8), P(`${C}/ppf/`, 100), P(`${C}/small/`, 2), P(`${C}/mild/`, 90)],
  });
  const d = r.drafts.find((x) => x.signal === "page-decline");
  assert.ok(d);
  assert.equal(r.drafts.filter((x) => x.signal === "page-decline").length, 1, "only the page that lost 25%+ with enough clicks before: not the small, the mild or the steady one");
  assert.equal(d.title, "Refresh /ceramic-coating/");
  assert.match(d.reason, /Clicks down 38\.4% \(112 → 69\)/);
  assert.match(d.reason, /position 4\.2 → 5\.8/);
  assert.equal(d.subjectKind, "page");
  assert.equal(d.plannedFor, "2026-10");
  assert.match(d.evidence, /Search Console, 2026-09-03 to 2026-09-30 vs the 28 days before/);
  assert.equal(d.priority, "medium");
  assert.ok(WORK_KIND_BY_KEY.has(d.kind), "every draft is a real work kind");
  const big = draftPlan({ ...base, pagesPrev: [P(`${C}/a/`, 200)], pagesNow: [P(`${C}/a/`, 80)] });
  assert.equal(big.drafts[0].priority, "high", "down 60%");
  ok("a page that lost 25%+ of at least 30 clicks, with the numbers; steady, small and mild changes are left alone");
}

// --- striking distance and low CTR ---------------------------------------------------
{
  const r = draftPlan({
    ...base,
    queriesNow: [
      { query: "ppf naples", clicks: 10, impressions: 400, position: 6.2, page: `${C}/ppf/` },
      { query: "paint protection film cost", clicks: 5, impressions: 250, position: 9.1, page: `${C}/ppf/` },
      { query: "so fresh detailers", clicks: 90, impressions: 500, position: 5, page: `${C}/`, branded: true },
      { query: "tiny", clicks: 0, impressions: 40, position: 8, page: `${C}/ppf/` },
      { query: "ceramic coating cost", clicks: 0, impressions: 150, position: 11 },
      { query: "window tint naples", clicks: 12, impressions: 1000, position: 3.1, page: `${C}/tint/` },
    ],
  });
  const s = r.drafts.find((x) => x.signal === "striking-distance" && x.subjectKind === "page");
  assert.match(s.title, /Push 2 keywords to page 1 on \/ppf\//);
  assert.match(s.reason, /2 keywords at positions 4–15 with 650 impressions: "ppf naples" at 6\.2 \(400 impressions\), also "paint protection film cost" at 9\.1/);
  assert.equal(r.drafts.filter((x) => x.signal === "striking-distance").some((x) => /so fresh/.test(x.reason)), false, "a brand search is not striking distance");
  const orphan = r.drafts.find((x) => x.subjectKind === "keyword");
  assert.equal(orphan.priority, "low");
  assert.equal(orphan.kind, "blog");
  const ctr = r.drafts.find((x) => x.signal === "low-ctr");
  assert.match(ctr.reason, /averages position 3\.1 but only 1\.2% click \(a rough rule of thumb is about 10% at that position\)/);
  assert.equal(ctr.kind, "title-meta");
  ok("striking-distance keywords grouped by their page (brand searches and tiny volumes left out), and good rankings that don't get clicked");
}

// --- a keyword whose page wasn't looked up is not an orphan --------------------------------
{
  const q = { query: "ppf naples", clicks: 10, impressions: 400, position: 6.2 };
  assert.equal(needsPage(q), true);
  assert.equal(needsPage({ ...q, position: 2, impressions: 200 }), false, "position 2 with 200 impressions: too small for either signal");
  assert.equal(needsPage({ ...q, position: 2, impressions: 400 }), true, "ranking well with 300+ impressions: the click-through rate matters, and that needs the page");
  assert.equal(needsPage({ ...q, branded: true }), false);
  assert.equal(needsPage({ ...q, position: 20 }), false);
  const unknown = draftPlan({ ...base, queriesNow: [{ ...q, lookedUp: false }] });
  assert.equal(unknown.drafts.some((d) => d.subjectKind === "keyword"), false, "no 'write new content' when we never asked which page ranks");
  const asked = draftPlan({ ...base, queriesNow: [{ ...q, lookedUp: true }] });
  assert.equal(asked.drafts.some((d) => d.subjectKind === "keyword"), true, "asked, and no page ranks: that is a real orphan");
  ok("only keywords whose ranking page was actually looked up can be 'content for a keyword with no page'");
}

// --- issues, alerts, the monthly report ----------------------------------------------
{
  const r = draftPlan({
    ...base,
    issues: [
      { id: "i1", title: "Homepage has two H1s", severity: "high", status: "open", url: `${C}/`, category: "headings" },
      { id: "i2", title: "Already being fixed", severity: "critical", status: "open", linkedWorkItemIds: ["w9"] },
      { id: "i3", title: "Minor", severity: "low", status: "open" },
      { id: "i4", title: "Fixed already", severity: "high", status: "fixed" },
      { id: "i5", title: "Sitemap lists 404s", severity: "medium", status: "verified", category: "sitemap" },
    ],
    alerts: [
      { kind: "traffic-drop", severity: "high", title: "Clicks down 31% on the previous 4 weeks", detail: "1,204 → 830" },
      { kind: "sync-stale", title: "No new data for a week" },
    ],
  });
  const i = r.drafts.filter((x) => x.signal === "issue");
  assert.deepEqual(i.map((x) => x.title).sort(), ["Fix: Homepage has two H1s", "Fix: Sitemap lists 404s"], "linked, low and fixed issues are not proposed");
  assert.equal(i.find((x) => /H1/.test(x.title)).kind, "headings");
  assert.equal(i.find((x) => /H1/.test(x.title)).priority, "high");
  assert.equal(i.find((x) => /H1/.test(x.title)).issueId, "i1");
  const a = r.drafts.filter((x) => x.signal === "alert");
  assert.equal(a.length, 1, "a stale sync isn't SEO work");
  assert.match(a[0].reason, /1,204 → 830/);
  assert.equal(r.drafts.filter((x) => x.signal === "recurring").length, 1);
  assert.ok(r.drafts.every((x) => WORK_KIND_BY_KEY.has(x.kind)), "every kind is real");
  ok("open issues with no work item (not low, fixed or already linked), drop alerts, and the recurring monthly report");
}

// --- never duplicates what is there ----------------------------------------------------
{
  const input = { ...base, pagesPrev: [P(`${C}/a/`, 100), P(`${C}/b/`, 100), P(`${C}/c/`, 100)], pagesNow: [P(`${C}/a/`, 40), P(`${C}/b/`, 40), P(`${C}/c/`, 40)] };
  const first = draftPlan(input);
  assert.equal(first.drafts.filter((x) => x.signal === "page-decline").length, 3);
  const r = draftPlan({
    ...input,
    work: [
      { id: "w1", kind: "copy", title: "Refresh A", status: "planned", subjectKind: "page", subjectValue: `${C}/a` }, // no trailing slash: same page
      { id: "w2", kind: "copy", title: "Done B", status: "done", subjectKind: "page", subjectValue: `${C}/b/`, doneOn: "2026-09-10" },
      { id: "w3", kind: "monthly-report", title: "Report", status: "planned", subjectKind: "site", plannedFor: "2026-10" },
    ],
  });
  const refreshes = r.drafts.filter((x) => x.signal === "page-decline");
  assert.deepEqual(refreshes.map((x) => x.subjectValue), [`${C}/c/`]);
  assert.ok(r.skipped.some((s) => /already planned/.test(s.why) && /Refresh \/a\//.test(s.title)));
  assert.ok(r.skipped.some((s) => /was done on 2026-09-10/.test(s.why) && /Refresh \/b\//.test(s.title)), "work done 20 days ago is given time to show");
  assert.ok(r.skipped.some((s) => /Monthly SEO report/.test(s.title) && /already planned/.test(s.why)));
  assert.equal(r.drafts.some((x) => x.signal === "recurring"), false);
  const old = draftPlan({ ...input, work: [{ id: "w2", kind: "copy", title: "Done B", status: "done", subjectKind: "page", subjectValue: `${C}/b/`, doneOn: "2026-06-01" }] });
  assert.ok(old.drafts.some((x) => x.subjectValue === `${C}/b/`), "work done long ago doesn't block a new refresh");
  // the same dedupeKey is never proposed twice
  const keyed = draftPlan({ ...input, work: [{ id: "w4", kind: "copy", title: "x", status: "dropped", subjectKind: "page", subjectValue: "https://other.example/", dedupeKey: first.drafts.find((x) => x.subjectValue === `${C}/a/`).dedupeKey }] });
  assert.ok(keyed.skipped.some((s) => /Already on the plan/.test(s.why)));
  ok("what is already planned, was just done, or was already drafted is skipped with the reason; old work doesn't block");
}

// --- limits, budget, empty -------------------------------------------------------------
{
  const pagesPrev = Array.from({ length: 5 }, (_, i) => P(`${C}/p${i}/`, 100 + i));
  const pagesNow = Array.from({ length: 5 }, (_, i) => P(`${C}/p${i}/`, 30));
  const issues = Array.from({ length: 5 }, (_, i) => ({ id: `i${i}`, title: `Issue ${i}`, severity: "high", status: "open" }));
  const r = draftPlan({ ...base, pagesPrev, pagesNow, issues, maxItems: 4 });
  assert.equal(r.drafts.length, 4);
  assert.ok(r.skipped.some((s) => /Over the limit of 4/.test(s.why)));
  assert.ok(r.drafts.every((x) => x.priority === "high"), "the cut keeps the highest priority");
  const b = draftPlan({ ...base, linkBudget: { amount: 1200, committed: 0, currency: "USD" } });
  assert.ok(b.notes.some((n) => /link budget is USD 1200 with 0 committed/.test(n)));
  const e = draftPlan({ ...base });
  assert.ok(e.notes.some((n) => /No Search Console rows were read/.test(n)));
  assert.deepEqual(e.drafts.map((x) => x.signal), ["recurring"], "with no data, only the recurring report");
  assert.deepEqual(e.read, { pages: 0, queries: 0, openIssues: 0, alerts: 0 });
  ok("a cap that keeps the most important, a link-budget note, and an honest empty draft");
}

// Draft keys: plain for short ASCII text, tagged when a slug would lose what tells two apart.
{
  const longA = `https://c.example/${"a".repeat(70)}/one/`;
  const longB = `https://c.example/${"a".repeat(70)}/two/`;
  const d = draftPlan({
    month: "2026-11", today: "2026-10-02", periodLabel: "x",
    pagesNow: [{ page: longA, clicks: 10, impressions: 500, position: 5 }, { page: longB, clicks: 10, impressions: 500, position: 5 }],
    pagesPrev: [{ page: longA, clicks: 80, impressions: 600, position: 4 }, { page: longB, clicks: 80, impressions: 600, position: 4 }],
    queriesNow: [], issues: [], work: [], alerts: [],
  });
  const keys = d.drafts.filter((x) => x.kind !== "report").map((x) => x.dedupeKey);
  assert.equal(new Set(keys).size, keys.length, "two long URLs sharing their first 60 characters get two keys");
  assert.ok(keys.filter((k) => k.includes(":decline:")).length === 2, keys.join(" "));
  ok("draft keys never collide for long URLs");
}

console.log("work plan checks passed");
