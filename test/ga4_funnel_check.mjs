// GA-2's routes, /api/ga4/screens/*: funnel (a keyword's ranking pages), pages without leads, before/after a change, the numbers a frozen
// snapshot carries, leads per page. In-process against GA-1's fake Google (real store, real ingest, real API).
// Run: node test/ga4_funnel_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { openGa4Store } from "../server/ga4Store.mjs";
import { createGa4Google } from "../server/ga4Google.mjs";
import { createGa4Ingest } from "../server/ga4Ingest.mjs";
import { createGa4Api } from "../server/ga4Api.mjs";
import { createFakeGa4 } from "./lib/fakeGa4.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ga4-funnel-"));
const quiet = { log() {}, warn() {} };
const NOW = Date.parse("2026-04-15T16:00:00Z");
const fake = createFakeGa4({
  properties: {
    111: { name: "Precision Auto Styling", timeZone: "America/New_York", created: "2026-01-01", keyEvents: ["click_call", "generate_lead"], uri: "https://www.precisionx.com" },
    222: { name: "Other Shop", timeZone: "America/Los_Angeles", created: "2026-03-01", keyEvents: ["form_submit"], uri: "https://www.othershop.com" },
    444: { name: "No Key Events", timeZone: "America/Chicago", created: "2026-01-01", keyEvents: [], uri: "https://www.nokeys.com" },
  },
});
const google = createGa4Google({ getToken: async () => "tok", fetchFn: fake.fetchFn, sleep: async () => {}, log: quiet });
const opened = await openGa4Store(path.join(dir, "ga4.sqlite"));
assert.ok(opened.ok);
const store = opened.store;
const projects = [
  { id: "p-precision", name: "Precision Auto Styling", domain: "precisionx.com", ga4: { propertyId: "111", leadEvents: null } },
  { id: "p-other", name: "Other Shop", domain: "othershop.com", ga4: { propertyId: "222", leadEvents: ["form_submit"] } },
  { id: "p-nokeys", name: "No Key Events", domain: "nokeys.com", ga4: { propertyId: "444", leadEvents: null } },
  { id: "p-none", name: "No Analytics Yet", domain: "nogo.com" },
];
const ingest = createGa4Ingest({ store, google, listClients: async () => projects.filter((p) => p.ga4).map((p) => ({ client: p.id, propertyId: p.ga4.propertyId, leadEvents: p.ga4.leadEvents })), now: () => NOW, pauseMs: 0, log: quiet });
await ingest.runAll();
const sendJson = (res, code, obj) => {
  res.statusCode = code;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(obj));
};
const api = createGa4Api({ store, ingest, google, googleStatus: () => ({ connected: true, analytics: { granted: true } }), readProjects: async () => projects, sendJson, now: () => NOW });
const server = http.createServer(async (req, res) => {
  if (!(await api.handle(req, res, new URL(req.url, "http://x")))) sendJson(res, 404, { ok: false });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const get = async (p) => {
  const r = await fetch(`${base}${p}`);
  return { status: r.status, body: await r.json() };
};
const RANGE = "start=2026-03-18&end=2026-04-14";

// --- funnel: one page, several pages, the same numbers as /pages -----------------------------------------------------------------
{
  const pages = (await get(`/api/ga4/pages?client=p-precision&${RANGE}&channel=google`)).body;
  const ppf = pages.rows.find((r) => r.page === "precisionx.com/ppf");
  const home = pages.rows.find((r) => r.page === "precisionx.com/");
  const one = (await get(`/api/ga4/screens/funnel?client=p-precision&${RANGE}&pages=${encodeURIComponent("https://www.precisionx.com/ppf/?utm_source=GBP")}`)).body;
  assert.equal(one.connected, true);
  assert.equal(one.channel, "google", "visits from Google by default: the funnel sits next to Search Console clicks");
  assert.equal(one.totals.sessions, ppf.sessions, "a URL is joined to the page the same way /pages keys it");
  assert.equal(one.totals.leads, ppf.leads);
  assert.equal(one.totals.leadRate, ppf.leadRate, "one formula");
  const two = (await get(`/api/ga4/screens/funnel?client=p-precision&${RANGE}&pages=${encodeURIComponent("precisionx.com/ppf|https://precisionx.com/")}`)).body;
  assert.equal(two.totals.sessions, ppf.sessions + home.sessions, "several ranking pages add up");
  assert.equal(two.totals.leads, ppf.leads + home.leads);
  assert.equal(two.pages.length, 2);
  assert.ok(two.pages[0].sessions >= two.pages[1].sessions, "biggest first");
  const none = (await get(`/api/ga4/screens/funnel?client=p-precision&${RANGE}&pages=precisionx.com/never-seen`)).body;
  assert.equal(none.totals.sessions, 0);
  assert.equal(none.totals.leadRate, 0, "no visits is a zero rate, not NaN");
  const all = (await get(`/api/ga4/screens/funnel?client=p-precision&${RANGE}&pages=precisionx.com/ppf&channel=all`)).body;
  assert.ok(all.totals.sessions > one.totals.sessions, "channel=all reads every channel");
  assert.equal((await get(`/api/ga4/screens/funnel?client=p-precision&${RANGE}`)).status, 400);
  assert.equal((await get(`/api/ga4/screens/funnel?client=p-precision&${RANGE}&pages=${Array.from({ length: 61 }, (_, i) => `x.com/${i}`).join("|")}`)).status, 400);
  // absent, not empty
  assert.deepEqual((await get(`/api/ga4/screens/funnel?client=p-none&${RANGE}&pages=x.com/a`)).body, { ok: true, client: "p-none", connected: false });
  // clients never mix
  const other = (await get(`/api/ga4/screens/funnel?client=p-other&${RANGE}&pages=precisionx.com/ppf`)).body;
  assert.equal(other.totals.sessions, 0, "another client's page key reads nothing for this client");
  const both = await Promise.all([get(`/api/ga4/screens/funnel?client=p-other&${RANGE}&pages=othershop.com/ppf`), get(`/api/ga4/screens/funnel?client=p-precision&${RANGE}&pages=precisionx.com/ppf`)]);
  assert.equal(both[1].body.totals.sessions, ppf.sessions);
  assert.notEqual(both[0].body.client, both[1].body.client);
}

// --- no-leads: visits and no leads ------------------------------------------------------------------------------------------------
{
  const r = (await get(`/api/ga4/screens/no-leads?client=p-precision&${RANGE}&min=1`)).body;
  assert.equal(r.leadsTracked, true);
  for (const row of r.rows) assert.equal(row.leads, 0);
  const none = (await get(`/api/ga4/screens/no-leads?client=p-nokeys&${RANGE}&min=1`)).body;
  assert.equal(none.leadsTracked, false, "a client with no lead events has no 'clicks but no leads' list");
  assert.equal(none.rows.length, 0);
  const huge = (await get(`/api/ga4/screens/no-leads?client=p-precision&${RANGE}&min=99999999`)).body;
  assert.equal(huge.total, 0);
  assert.deepEqual((await get(`/api/ga4/screens/no-leads?client=p-none&${RANGE}`)).body, { ok: true, client: "p-none", connected: false });
}

// --- focus: Today's Focus in one read ------------------------------------------------------------------------------------------------
{
  const f = (await get(`/api/ga4/screens/focus?client=p-precision&${RANGE}`)).body;
  const sum = (await get(`/api/ga4/summary?client=p-precision&${RANGE}&channel=google&compare=1`)).body;
  assert.equal(f.channel, "google");
  assert.equal(f.totals.sessions, sum.totals.sessions, "the same number as /summary");
  assert.equal(f.totals.leads, sum.totals.leads);
  assert.equal(f.previous.totals.sessions, sum.previous.totals.sessions);
  assert.deepEqual(f.previous.range, sum.previous.range);
  assert.ok(f.topPages.length > 0 && f.topPages.every((r) => r.leads > 0));
  assert.ok(f.topPages.length <= 5);
  assert.equal(f.noLeads.leadsTracked, true);
  assert.equal((await get(`/api/ga4/screens/focus?client=p-nokeys&${RANGE}`)).body.noLeads.leadsTracked, false);
  assert.deepEqual((await get(`/api/ga4/screens/focus?client=p-none&${RANGE}`)).body, { ok: true, client: "p-none", connected: false });
}

// --- change-leads: before / after a change ----------------------------------------------------------------------------------------
{
  const r = (await get("/api/ga4/screens/change-leads?client=p-precision&day=2026-02-20&page=precisionx.com/ppf&days=28,56")).body;
  assert.equal(r.connected, true);
  assert.equal(r.windows.length, 2);
  const w28 = r.windows[0];
  assert.equal(w28.days, 28);
  assert.equal(w28.before.start, "2026-01-23");
  assert.equal(w28.before.end, "2026-02-19");
  assert.equal(w28.after.start, "2026-02-21");
  assert.equal(w28.after.end, "2026-03-20");
  assert.equal(w28.complete, true);
  const direct = (await get("/api/ga4/pages?client=p-precision&start=2026-01-23&end=2026-02-19&channel=google&page=precisionx.com/ppf")).body.rows[0];
  assert.equal(w28.before.sessions, direct.sessions, "the same numbers /pages gives for those days");
  // a change near the end of the stored data: the after window is short, said so
  const recent = (await get("/api/ga4/screens/change-leads?client=p-precision&day=2026-04-04&days=28")).body.windows[0];
  assert.equal(recent.complete, false);
  assert.equal(recent.afterDays, 10);
  assert.ok(recent.perDay.afterVisits > 0, "a short after window is compared per day");
  // a change before Analytics started: the before window says where it starts
  const early = (await get("/api/ga4/screens/change-leads?client=p-precision&day=2026-01-10&days=28")).body.windows[0];
  assert.equal(early.before.startsLater, "2026-01-01");
  // a change after the last stored day: no after window
  const future = (await get("/api/ga4/screens/change-leads?client=p-precision&day=2026-04-14&days=28")).body.windows[0];
  assert.equal(future.after, null);
  assert.equal((await get("/api/ga4/screens/change-leads?client=p-precision&day=nonsense")).status, 400);
  // whole site when no page is named
  const site = (await get("/api/ga4/screens/change-leads?client=p-precision&day=2026-02-20&days=28")).body;
  assert.equal(site.page, null);
  assert.ok(site.windows[0].before.sessions > w28.before.sessions);
  assert.deepEqual((await get("/api/ga4/screens/change-leads?client=p-none&day=2026-02-20")).body, { ok: true, client: "p-none", connected: false });
}

// --- snapshot: what a frozen baseline / monthly summary carries --------------------------------------------------------------------
{
  const m = (await get("/api/ga4/screens/snapshot?client=p-precision&kind=month&month=2026-03")).body;
  assert.equal(m.connected, true);
  assert.equal(m.ga4.period.start, "2026-03-01");
  assert.equal(m.ga4.period.end, "2026-03-31");
  const s = (await get("/api/ga4/summary?client=p-precision&start=2026-03-01&end=2026-03-31&channel=google")).body.totals;
  assert.equal(m.ga4.google.visits, s.sessions, "the month's number is the screens' number");
  assert.equal(m.ga4.google.leads, s.leads);
  assert.equal(m.ga4.google.leadRate, s.leadRate);
  assert.ok(m.ga4.all.visits >= m.ga4.google.visits);
  assert.ok(m.ga4.topPages.length > 0);
  // a start before Analytics existed: no number, and why
  const early = (await get("/api/ga4/screens/snapshot?client=p-precision&kind=start&day=2026-01-10")).body;
  assert.equal(early.ga4, null);
  assert.match(early.gaps[0], /starts on 2026-01-01/);
  // a client whose Analytics starts mid-month has no number for that month
  const part = (await get("/api/ga4/screens/snapshot?client=p-other&kind=month&month=2026-03")).body;
  assert.equal(part.ga4?.period?.start ?? null, "2026-03-01");
  const feb = (await get("/api/ga4/screens/snapshot?client=p-other&kind=month&month=2026-02")).body;
  assert.equal(feb.ga4, null);
  // now: the window ends 3 days back, like the Search Console one
  const now = (await get("/api/ga4/screens/snapshot?client=p-precision&kind=now&day=2026-04-15")).body;
  assert.equal(now.ga4.period.end, "2026-04-12");
  // a window past what is stored
  const future = (await get("/api/ga4/screens/snapshot?client=p-precision&kind=month&month=2026-04")).body;
  assert.equal(future.ga4, null);
  assert.match(future.gaps[0], /end on 2026-04-14/);
  assert.equal((await get("/api/ga4/screens/snapshot?client=p-precision&kind=bogus")).status, 400);
  assert.deepEqual((await get("/api/ga4/screens/snapshot?client=p-none&kind=now&day=2026-04-15")).body, { ok: true, client: "p-none", connected: false });
}

// --- leads-by-page ----------------------------------------------------------------------------------------------------------------
{
  const r = (await get(`/api/ga4/screens/leads-by-page?client=p-precision&${RANGE}`)).body;
  const pg = (await get(`/api/ga4/pages?client=p-precision&${RANGE}&channel=google&order=leads`)).body;
  assert.deepEqual(r.rows.map((x) => [x.page, x.leads]), pg.rows.map((x) => [x.page, x.leads]));
}

server.close();
store.close?.();
console.log("ga4 funnel check: ok");
process.exit(0);
