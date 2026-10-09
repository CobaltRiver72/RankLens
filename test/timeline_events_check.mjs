// The timeline's events (src/lib/timeline/events.ts) and the series behind the chart (server/learnData.mjs), on throwaway stores.
// Run: node test/timeline_events_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildEvents, eventsAround, inScope, markersByDay, scopeContext } from "../src/lib/timeline/events.ts";
import { CHANGE_KINDS, changeLabel, parseKeywords } from "../src/lib/timeline/changeKinds.ts";
import { createLearnData } from "../server/learnData.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { openAiStore } from "../server/aiStore.mjs";
import { openPageWatchStore } from "../server/pageWatchStore.mjs";

let n = 0;
const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
const DAY = 86_400_000;
const T = (d) => Date.parse(`${d}T12:00:00Z`);

// --- 1. what a logged change says ---------------------------------------------------------------------------------------------
{
  assert.equal(CHANGE_KINDS.length, 8);
  assert.equal(changeLabel({ kind: "title", url: "https://sofresh.com/ceramic-coating/", note: "new title for ceramic coating" }), "Title changed on /ceramic-coating/: new title for ceramic coating");
  assert.equal(changeLabel({ kind: "gbp" }), "Google Business Profile changed");
  assert.deepEqual(parseKeywords("a b, A  B;c\n, ,d"), ["a b", "c", "d"], "split, trimmed, de-duplicated");
  ok("a logged change reads as a plain line; keywords are split and de-duplicated");
}

// --- 2. events from every source -----------------------------------------------------------------------------------------------
const P = "p1";
const src = {
  projectId: P,
  annotations: [
    { id: "a1", projectId: P, date: "2026-09-10", kind: "title", label: "Title changed on /ceramic-coating/: new", url: "https://sofresh.com/ceramic-coating/", keywords: ["ceramic coating naples"], note: "n", source: "log-a-change" },
    { id: "a2", projectId: P, date: "2026-09-20", kind: "algorithm-update", label: "Possible Google update" },
    { id: "a3", projectId: "other", date: "2026-09-10", kind: "note", label: "someone else's" },
  ],
  workItems: [
    { id: "w1", projectId: P, kind: "internal-links", title: "Add internal links to PPF", status: "done", subjectKind: "page", subjectValue: "https://sofresh.com/paint-protection-film/", doneOn: "2026-09-15" },
    { id: "w2", projectId: P, kind: "content", title: "Not done", status: "planned", doneOn: "2026-09-16" },
  ],
  linkItems: [{ id: "l1", projectId: P, targetPage: "https://sofresh.com/window-tinting/", vendorDomain: "blog.example", status: "lost", liveAt: "2026-08-20", lostAt: T("2026-09-25"), anchorText: "window tint" }],
  googleUpdates: [{ name: "September 2026 spam update", date: "2026-09-20", endDate: "2026-09-27", sourceUrl: "https://status.search.google.com/x" }],
  pageChanges: [{ id: "pwc1", url: "https://sofresh.com/ceramic-coating/", at: T("2026-09-12"), day: "2026-09-12", field: "h1", kind: "content", before: "a", after: "b", summary: "H1 changed on /ceramic-coating/: a → b" }],
  gbpEvents: [
    { id: "g1", kind: "gbp_category", at: T("2026-09-05"), day: "2026-09-05", summary: "SFSC changed its main category", who: "SFSC", detail: { you: true } },
    { id: "g2", kind: "gbp_category", at: T("2026-09-06"), day: "2026-09-06", summary: "A competitor changed its category", who: "Rival", detail: { you: false } },
  ],
};
const events = buildEvents(src);
{
  assert.deepEqual(events.map((e) => e.id), ["gb|g1", "an|a1", "pw|pwc1", "wk|w1", "lk|l1|live", "an|a2", "gu|September 2026 spam update", "lk|l1|lost"].sort((a, b) => events.findIndex((e) => e.id === a) - events.findIndex((e) => e.id === b)), "sorted by day");
  const byId = Object.fromEntries(events.map((e) => [e.id, e]));
  assert.equal(events.length, 8, "another client's note, undone work and a competitor's profile change are left out; the Google update is once");
  assert.equal(byId["an|a1"].source, "logged");
  assert.deepEqual(byId["an|a1"].subject, { kind: "page", value: "https://sofresh.com/ceramic-coating/" });
  assert.equal(byId["pw|pwc1"].before, "a");
  assert.equal(byId["pw|pwc1"].source, "page-watch");
  assert.equal(byId["wk|w1"].day, "2026-09-15");
  assert.equal(byId["lk|l1|live"].tone, "up");
  assert.equal(byId["lk|l1|lost"].tone, "down");
  assert.equal(byId["lk|l1|lost"].day, "2026-09-25");
  assert.equal(byId["gb|g1"].source, "gbp");
  assert.equal(events.filter((e) => e.source === "google-update").length, 2, "the fleet's September update, and the logged 'Possible Google update' on another day");
  ok("links live and lost, page changes, work done, your own profile changes, Google updates and logged changes each become an event");
}
// A Google update that is both in the list and logged by hand is one marker.
{
  const both = buildEvents({ projectId: P, annotations: [{ id: "x", projectId: P, date: "2026-09-20", kind: "algorithm-update", label: "September 2026 spam update" }], googleUpdates: [{ name: "September 2026 spam update", date: "2026-09-20" }] });
  assert.equal(both.length, 1);
  ok("the same Google update, listed and logged, is one marker");
}
// --- 3. scope ------------------------------------------------------------------------------------------------------------------
{
  const ctx = scopeContext([
    { query: "Ceramic Coating Naples", pageUrl: "https://www.sofresh.com/ceramic-coating/" },
    { query: "window tinting naples", pageUrl: "https://sofresh.com/window-tinting" },
    { query: "retired one", pageUrl: "https://sofresh.com/x/", status: "retired" },
  ]);
  const inP = (scope) => events.filter((e) => inScope(e, scope, ctx)).map((e) => e.id);
  assert.equal(inP({ kind: "site" }).length, 8);
  const page = inP({ kind: "page", value: "https://sofresh.com/ceramic-coating" });
  assert.ok(page.includes("an|a1") && page.includes("pw|pwc1"), "events on that page (any spelling of its address)");
  assert.ok(page.includes("gu|September 2026 spam update") && page.includes("gb|g1"), "site-wide events are in every scope");
  assert.ok(!page.includes("wk|w1") && !page.includes("lk|l1|live"), "another page's work and links are not");
  const kw = inP({ kind: "keyword", value: "ceramic coating naples" });
  assert.ok(kw.includes("an|a1") && kw.includes("pw|pwc1"), "a keyword sees its own page's events and those that name it");
  assert.ok(!inP({ kind: "keyword", value: "window tinting naples" }).includes("an|a1"));
  const around = eventsAround(events, "2026-09-15", 7, "wk|w1").map((e) => e.id);
  assert.ok(around.includes("an|a1") && around.includes("pw|pwc1") && !around.includes("wk|w1") && !around.includes("gb|g1"));
  const markers = markersByDay(events);
  assert.equal(markers.find((m) => m.day === "2026-09-20").events.length, 2);
  assert.equal(markers.find((m) => m.day === "2026-09-20").source, "google-update");
  assert.equal(markers.find((m) => m.day === "2026-09-10").source, "logged");
  ok("scopes: a page sees its own events and the site-wide ones; a keyword sees its page's; one marker a day, coloured by what you did");
}

// --- 4. the series behind the chart, from real throwaway stores -------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "learn-"));
const market = (await openMarketStore(path.join(dir, "m.sqlite"))).store;
const ai = (await openAiStore(path.join(dir, "ai.sqlite"))).store;
const watch = (await openPageWatchStore(path.join(dir, "w.sqlite"))).store;
{
  const project = { id: P, name: "So Fresh So Clean", client: "sofresh.com", gscProperty: "sc-domain:sofresh.com", startedOn: "2026-09-01" };
  const tk = (q, page) => ({ id: `${P}|${q}`, projectId: P, query: q, status: "active", pageUrl: page });
  const tables = { project: [project], trackedKeyword: [tk("ceramic coating naples", "https://sofresh.com/ceramic-coating/"), tk("window tinting naples", "https://sofresh.com/window-tinting/")], annotation: src.annotations, workItem: src.workItems, linkPlanItem: src.linkItems, googleUpdate: [] };
  const vault = { read: async (names) => ({ tables: Object.fromEntries(names.map((nm) => [nm, tables[nm] ?? []])) }) };
  // Rank checks: ceramic coating at 9 for a week, then 4; window tinting not found (21).
  for (let d = 0; d < 14; d++) {
    const at = T("2026-09-01") + d * DAY;
    market.addCheck({ id: `c1-${d}`, projectId: P, keyword: "ceramic coating naples", locationName: "Naples", device: "desktop", depth: 20, checkedAt: at, items: [{ type: "organic", rankGroup: d < 7 ? 9 : 4, domain: "sofresh.com", url: "https://sofresh.com/ceramic-coating/", title: "t" }] }, "schedule");
    market.addCheck({ id: `c2-${d}`, projectId: P, keyword: "window tinting naples", locationName: "Naples", device: "desktop", depth: 20, checkedAt: at, items: [{ type: "organic", rankGroup: 1, domain: "rival.com", url: "https://rival.com/x", title: "t" }] }, "schedule");
  }
  // Map scans for ceramic coating: two scans, 3x3 grid, the client in the top 3 at 2 then 6 of 9 points.
  const scan = (id, at, top3) => {
    market.createScan({ id, client: P, keyword: "ceramic coating naples", center: { lat: 1, lng: 2 }, size: 3, spacing: 1, zoom: 13, device: "desktop", startedAt: at, source: "manual" });
    market.addGridPoints(id, Array.from({ length: 9 }, (_, i) => ({ row: Math.floor(i / 3), col: i % 3, lat: 1, lng: 2, rank: i < top3 ? 2 : 15, top: [] })), []);
    market.finishScan(id, { status: "done", finishedAt: at + 1000 });
  };
  scan("s1", T("2026-09-02"), 2);
  scan("s2", T("2026-09-09"), 6);
  // AI: two cycles; the first names the client in 1 of 4 answers, the second in 3 of 4.
  const run = (id, at, hit) => {
    ai.addRuns([{ id, client: P, promptId: `pr-${id}`, promptText: "best ceramic coating", platform: "chatgpt", sample: 1, kind: "cycle", cycleAt: at }], at);
    ai.markPosted(id, { taskId: `t-${id}`, endpoint: "e" }, at);
    ai.complete(id, { analysis: { mentioned: hit, rank: hit ? 1 : null, cited: false, citedUrls: [], competitors: [], named: [], snippet: "s" }, parsed: { text: "x", sources: [], fanOut: [] } }, at + 1000);
  };
  [1, 0, 0, 0].forEach((h, i) => run(`a${i}`, T("2026-09-03"), !!h));
  [1, 1, 1, 0].forEach((h, i) => run(`b${i}`, T("2026-09-10"), !!h));
  // Page watch + a GBP event of the client's own profile.
  watch.addChanges([{ id: "pwc1", client: P, url: "https://sofresh.com/ceramic-coating/", at: T("2026-09-12"), field: "h1", kind: "content", before: "a", after: "b", summary: "H1 changed on /ceramic-coating/: a → b" }]);
  market.addEvents([{ id: "g1", project: P, keyword: "·", kind: "gbp_category", severity: "high", at: T("2026-09-05"), day: "2026-09-05", who: "SFSC", summary: "SFSC changed its main category", detail: { you: true } }]);
  const gscRows = Array.from({ length: 14 }, (_, d) => ({ date: new Date(T("2026-09-01") + d * DAY).toISOString().slice(0, 10), clicks: 10 + d, impressions: 100, position: 8 - d / 4 }));
  const gscCalls = [];
  const gsc = { tracked: (s) => s === "sc-domain:sofresh.com", read: async (fn, site, from, to, filter) => (gscCalls.push({ fn, filter }), filter.page && !filter.page.endsWith("/") ? [] : gscRows.filter((r) => r.date >= from && r.date <= to)) };
  const learn = createLearnData({ vault, market, ai, watch, gsc, now: () => T("2026-10-01") });

  const ev = await learn.events(P, { from: "2026-09-01", to: "2026-09-30" });
  assert.equal(ev.startedOn, "2026-09-01");
  assert.ok(ev.events.some((e) => e.id === "pw|pwc1"), "the page watch's change is an event");
  assert.ok(ev.events.some((e) => e.id === "gb|g1"), "so is your own profile change");
  assert.ok(ev.keywordPages.some((k) => k.keyword === "ceramic coating naples"));
  assert.equal(await learn.events("nope"), null);

  const rank = await learn.series(P, "rank", { kind: "keyword", value: "ceramic coating naples" }, { from: "2026-09-01", to: "2026-09-30" });
  assert.equal(rank.points.length, 14);
  assert.equal(rank.points[0].value, 9);
  assert.equal(rank.points[13].value, 4);
  assert.equal(rank.better, "lower");
  const rankPage = await learn.series(P, "rank", { kind: "page", value: "https://sofresh.com/window-tinting/" }, { from: "2026-09-01", to: "2026-09-30" });
  assert.equal(rankPage.points[0].value, 21, "not in the top 20 reads as just past it, so falling out still counts as a fall");
  const rankSite = await learn.series(P, "rank", { kind: "site" }, { from: "2026-09-01", to: "2026-09-30" });
  assert.equal(rankSite.points[0].value, 15, "the site's line is the mean of its keywords' positions that day: (9 + 21) / 2");
  ok("rank checks: a keyword's daily position, a page's keywords, the site's mean; not found is just past the depth");

  const cov = await learn.series(P, "coverage", { kind: "keyword", value: "ceramic coating naples" }, { from: "2026-09-01", to: "2026-09-30" });
  assert.deepEqual(cov.points.map((p) => [p.day, p.value]), [["2026-09-02", 22], ["2026-09-09", 67]]);
  ok("map coverage: the share of grid points in the top 3, per scan");

  const named = await learn.series(P, "ai", { kind: "site" }, { from: "2026-09-01", to: "2026-09-30" });
  assert.deepEqual(named.points.map((p) => [p.day, p.value]), [["2026-09-03", 25], ["2026-09-10", 75]]);
  ok("AI named-in: the share of a cycle's answers that name the client");

  const clicks = await learn.series(P, "clicks", { kind: "site" }, { from: "2026-09-01", to: "2026-09-14" });
  assert.equal(clicks.points[0].value, 10);
  const pos = await learn.series(P, "gsc-position", { kind: "keyword", value: "ceramic coating naples" }, { from: "2026-09-01", to: "2026-09-14" });
  assert.equal(pos.points[0].value, 8);
  const pg = await learn.series(P, "clicks", { kind: "page", value: "https://sofresh.com/ceramic-coating" }, { from: "2026-09-01", to: "2026-09-14" });
  assert.equal(pg.points.length, 14, "a page is read under the spelling the store has it");
  const off = await learn.series(P, "clicks", { kind: "site" }, { from: "2026-09-01", to: "2026-09-14" });
  assert.ok(off.points.length);
  const noGsc = createLearnData({ vault, market, ai, watch, gsc: null });
  assert.match((await noGsc.series(P, "clicks", { kind: "site" }, { from: "2026-09-01", to: "2026-09-14" })).note, /not connected/);
  assert.equal(await learn.series(P, "bogus", { kind: "site" }, { from: "a", to: "b" }), null);
  ok("clicks and Search Console position by site, page (any spelling) and keyword; without Search Console it says so");
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(`timeline_events_check: ${n} passed`);
process.exit(0);
