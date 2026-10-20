// server/changeLog.mjs against stand-in stores: the merge, the filters, the page, the result so far from the daily series, the scan's share of the
// grid, and the route (server/learnApi.mjs). Nothing is read from a real store.
// Run: node test/change_log_server_check.mjs
import assert from "node:assert/strict";
import { createChangeLog } from "../server/changeLog.mjs";
import { createLearnApi } from "../server/learnApi.mjs";
import { setOwnerZone } from "../src/lib/ui/format.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const T = (iso) => Date.parse(iso);
const NOW = T("2026-10-15T21:29:00Z");
const P = "p1";

const day = (d, v) => ({ day: d, value: v, n: 1 });
// Daily readings from `from` to `to` at one value (the change on 1 Oct: 28 days before, 13 since).
const span = (from, to, v) => {
  const out = [];
  for (let t = T(`${from}T00:00:00Z`); t <= T(`${to}T00:00:00Z`); t += 86_400_000) out.push(day(new Date(t).toISOString().slice(0, 10), v));
  return out;
};
const SERIES = {
  rank: [...span("2026-09-03", "2026-09-30", 14), ...span("2026-10-02", "2026-10-14", 9)],
  clicks: [...span("2026-09-03", "2026-09-30", 10), ...span("2026-10-02", "2026-10-14", 30)],
  coverage: [day("2026-09-22", 20), day("2026-09-28", 20), day("2026-10-14", 45)],
};
const asked = [];
const learn = {
  projectOf: async (id) => (id === P ? { id: P, name: "Acme" } : null),
  tables: async () => ({
    annotation: [{ id: "a1", projectId: P, date: "2026-10-01", kind: "title", label: "Title changed", url: "https://acme.com/naples/", createdAt: T("2026-10-01T17:00:00Z") }, { id: "a2", projectId: P, date: "2026-10-14", kind: "gbp", label: "New photos", createdAt: T("2026-10-14T17:00:00Z") }],
    workItem: [],
    linkPlanItem: [],
    snapshot: [],
    backlinkImport: [],
    trackedKeyword: [],
  }),
  series: async (client, metric, scope) => {
    asked.push(`${metric}|${scope.kind}|${scope.value ?? ""}`);
    return { points: SERIES[metric] ?? [] };
  },
};
const activity = { read: async () => [{ at: T("2026-10-15T20:00:00Z"), n: 0, actor: "claude", table: "issue", key: "i1", projectId: P, status: "inserted", before: null, after: { id: "i1", title: "Missing H1", projectId: P } }] };
const market = {
  checksBetween: (client, o) => (o.kind === "organic" ? [{ id: "c1", keyword: "ppf naples", location: "Naples", device: "desktop", depth: 20, checkedAt: T("2026-10-15T14:00:00Z"), source: "schedule" }] : []),
  scansOf: () => [{ id: "s1", keyword: "ppf naples", startedAt: T("2026-10-12T16:00:00Z"), finishedAt: T("2026-10-12T16:04:00Z"), costUsd: 0.12, status: "done", source: "manual", size: 3 }],
  scanPoints: () => ({ points: [{ rank: 1 }, { rank: 2 }, { rank: 3 }, { rank: 8 }, { rank: null }, { rank: 2 }, { rank: 15 }, { rank: 3 }, { rank: 1 }] }),
  currentImports: () => [],
  events: () => [],
};
const spend = { runs: () => [{ id: "r1", startedAt: T("2026-10-15T14:00:05Z"), endedAt: T("2026-10-15T14:01:00Z"), feature: "google-check", source: "schedule", label: "Scheduled pass", balanceBefore: 10, balanceAfter: 9.99, charged: 0.01, calls: 1 }] };

setOwnerZone("America/Los_Angeles");
const cl = createChangeLog({ learn, activity, market: () => market, watch: () => null, patches: () => null, spend: () => spend, zone: () => "America/Los_Angeles", now: () => NOW });

const out = await cl.read(P, { limit: 50 });
assert.equal(out.project.name, "Acme");
assert.equal(out.zone, "America/Los_Angeles");
assert.equal(out.entries.length, 5, "the issue Claude added, the SERP check pass, the scan, and the two logged changes");
for (let i = 1; i < out.entries.length; i++) assert.ok(out.entries[i - 1].at >= out.entries[i].at, "newest first");
ok("one client's Log from every store, newest first");

const title = out.entries.find((e) => e.id === "rec|annotation|a1");
assert.equal(title.who, "you");
assert.equal(title.kind, "site");
const rank = title.result.find((r) => r.measure === "rank");
assert.equal(rank.tone, "up", "the rank got better after the title change");
assert.equal(rank.before, 14);
assert.equal(rank.after, 9);
assert.match(rank.text, /Average rank 14 → 9: Better after the change \(so far: 14 of 28 days, against the 28 days before\)/);
assert.equal(title.result.find((r) => r.measure === "clicks").tone, "up");
assert.deepEqual(title.subject, { kind: "page", value: "https://acme.com/naples/" });
assert.equal(title.chart.day, "2026-10-01");
const photos = out.entries.find((e) => e.id === "rec|annotation|a2");
assert.equal(photos.kind, "gbp");
assert.ok(photos.result.some((r) => r.measure === "coverage"), "a Business Profile change is read against map coverage");
assert.equal(photos.result.find((r) => r.measure === "rank").tone, "soon", "a day-old change is too soon");
const pass = out.entries.find((e) => e.id.startsWith("chk|"));
assert.equal(pass.result, undefined, "a reading has no result of its own");
assert.deepEqual(pass.cost, { usd: 0.01, balanceBefore: 10, balanceAfter: 9.99 });
assert.equal(out.entries.some((e) => e.kind === "spend"), false, "its spend is on the check");
const scan = out.entries.find((e) => e.id === "scan|s1");
assert.match(scan.detail, /in the top 3 at 67% of the points/, "the scan says how much of the grid it won");
ok("the result so far comes from the daily series; a scan shows its grid; a pass shows its cost");

// each (scope, measure) is read once for a whole page
assert.equal(new Set(asked).size, asked.length, "no series read twice in one request");
ok("a series is read once per page");

// filters and pages
const claudeOnly = await cl.read(P, { who: "claude" });
assert.equal(claudeOnly.entries.length, 1);
assert.equal(claudeOnly.entries[0].title, "Added issue: Missing H1");
assert.equal(claudeOnly.counts.who.you, 3, "the counts ignore the who filter, so the chips can say what each would give");
const gbp = await cl.read(P, { kind: "gbp" });
assert.equal(gbp.entries.length, 1);
const ranged = await cl.read(P, { from: "2026-10-14", to: "2026-10-14" });
assert.equal(ranged.entries.length, 1);
assert.equal(ranged.entries[0].id, "rec|annotation|a2");
const small = await cl.read(P, { limit: 2 });
assert.equal(small.entries.length, 2);
assert.ok(small.next);
const rest = await cl.read(P, { limit: 10, cursor: small.next });
assert.equal(small.entries.length + rest.entries.length, 5);
assert.equal(rest.next, undefined);
const noResults = await cl.read(P, { results: false });
assert.equal(noResults.entries.every((e) => e.result === undefined), true);
assert.equal(await cl.read("nobody", {}), null);
const words = await cl.read(P, { q: "photos" });
assert.equal(words.entries.length, 1);
ok("filters by who, kind, dates and words; pages by cursor; no such client is null");

// the route
const sent = [];
const api = createLearnApi({ learn: {}, changeLog: cl, sendJson: (res, code, body) => (sent.push([code, body]), true) });
const req = (qs) => ({ method: "GET" });
const call = async (qs) => {
  sent.length = 0;
  const handled = await api(req(), {}, new URL(`http://x/api/learn/changelog${qs}`));
  return [handled, sent[0]];
};
let [handled, r] = await call(`?client=${P}&limit=3`);
assert.equal(handled, true);
assert.equal(r[0], 200);
assert.equal(r[1].entries.length, 3);
[, r] = await call("");
assert.equal(r[0], 400);
[, r] = await call(`?client=${P}&kind=nonsense`);
assert.equal(r[0], 400);
[, r] = await call(`?client=${P}&who=nobody`);
assert.equal(r[0], 400);
[, r] = await call(`?client=${P}&from=yesterday`);
assert.equal(r[0], 400);
[, r] = await call(`?client=zzz`);
assert.equal(r[0], 404);
[, r] = await call(`?client=${P}&kind=checks&who=schedule&from=2026-10-15&to=2026-10-15`);
assert.equal(r[1].entries.length, 1);
const down = createLearnApi({ learn: {}, changeLog: null, sendJson: (res, code, body) => (sent.push([code, body]), true) });
sent.length = 0;
await down({ method: "GET" }, {}, new URL(`http://x/api/learn/changelog?client=${P}`));
assert.equal(sent[0][0], 503, "starting up: a sentence, not a crash");
ok("the route: bad input is refused with a sentence, a missing client is a 404, a store still starting is a 503");

console.log("change_log_server_check: all passed");
