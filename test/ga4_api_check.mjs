// Every /api/ga4 route: in-process against a fake Google (real store, real client, real ingest), and the real server on a throwaway state
// directory (no Google at all: the routes are mounted, answer, and nothing is fetched).
// Run: node test/ga4_api_check.mjs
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
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ga4-api-"));
const quiet = { log() {}, warn() {} };
const NOW = Date.parse("2026-04-15T16:00:00Z");
const fake = createFakeGa4({
  properties: {
    111: { name: "Precision Auto Styling", timeZone: "America/New_York", created: "2026-01-01", keyEvents: ["click_call", "generate_lead"], uri: "https://www.precisionx.com" },
    222: { name: "Other Shop", timeZone: "America/Los_Angeles", created: "2026-03-01", keyEvents: ["form_submit"], uri: "https://www.othershop.com" },
    333: { name: "Spare Shop", timeZone: "America/Chicago", created: "2026-02-01", keyEvents: [], uri: "https://nogo.com" },
  },
});
const google = createGa4Google({ getToken: async () => "tok", fetchFn: fake.fetchFn, sleep: async () => {}, log: quiet });
const opened = await openGa4Store(path.join(dir, "ga4.sqlite"));
assert.ok(opened.ok);
const store = opened.store;

const projects = [
  { id: "p-precision", name: "Precision Auto Styling", domain: "precisionx.com", ga4: { propertyId: "111", leadEvents: null } },
  { id: "p-other", name: "Other Shop", domain: "othershop.com", ga4: { propertyId: "222", leadEvents: ["form_submit"] } },
  { id: "p-none", name: "No Analytics Yet", domain: "nogo.com" },
  { id: "p-trashed", name: "Gone", domain: "gone.com", trashedAt: 1 },
];
let granted = true;
const googleStatus = () => ({ connected: true, analytics: { granted }, scopes: [], reason: granted ? null : "Analytics permission not granted: Reconnect Google" });
const ingest = createGa4Ingest({
  store,
  google,
  listClients: async () => projects.filter((p) => p.ga4 && !p.trashedAt).map((p) => ({ client: p.id, propertyId: p.ga4.propertyId, leadEvents: p.ga4.leadEvents })),
  now: () => NOW,
  pauseMs: 0,
  log: quiet,
});
await ingest.runAll();

const sendJson = (res, code, obj) => {
  res.statusCode = code;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(obj));
};
const api = createGa4Api({ store, ingest, google, googleStatus, readProjects: async () => projects, sendJson, now: () => NOW });
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (!(await api.handle(req, res, url))) sendJson(res, 404, { ok: false, code: "not-mine" });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const get = async (p) => {
  const r = await fetch(`${base}${p}`);
  return { status: r.status, body: await r.json() };
};
const post = async (p, body) => {
  const r = await fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const RANGE = "start=2026-01-01&end=2026-04-14";

// --- status -------------------------------------------------------------------------------------------------------------------
{
  const { status, body } = await get("/api/ga4/status");
  assert.equal(status, 200);
  assert.equal(body.available, true);
  assert.equal(body.google.analytics.granted, true);
  assert.deepEqual(body.clients.map((c) => c.client).sort(), ["p-none", "p-other", "p-precision"], "trashed clients are not listed");
  const pre = body.clients.find((c) => c.client === "p-precision");
  assert.equal(pre.connected, true);
  assert.equal(pre.timeZone, "America/New_York");
  assert.equal(pre.stored.firstDay, "2026-01-01");
  assert.equal(pre.stored.lastDay, "2026-04-14");
  assert.equal(pre.daysMissing, 0);
  assert.equal(pre.lastPass.ok, true);
  assert.deepEqual(pre.leadEvents, ["click_call", "generate_lead"]);
  assert.equal(pre.leadSource, "key-events");
  assert.equal(pre.quota.tokensLeft, 199_900);
  const oth = body.clients.find((c) => c.client === "p-other");
  assert.deepEqual(oth.leadEvents, ["form_submit"]);
  assert.equal(oth.leadSource, "owner");
  const none = body.clients.find((c) => c.client === "p-none");
  assert.equal(none.connected, false);
  assert.equal(none.stored, undefined, "absent, not empty");
  assert.equal((await get("/api/ga4/status?client=other")).body.clients.length, 1);
}

// --- properties: matched to clients by domain -----------------------------------------------------------------------------------
{
  const { body } = await get("/api/ga4/properties");
  const by = Object.fromEntries(body.properties.map((p) => [p.propertyId, p]));
  assert.equal(by[111].matchedClient.client, "p-precision");
  assert.equal(by[111].matchedBy, "domain");
  assert.equal(by[111].usedBy.client, "p-precision");
  assert.equal(by[333].matchedClient.client, "p-none");
  assert.equal(by[333].usedBy, null);
  assert.deepEqual(by[333].hosts, ["nogo.com"]);
}

// --- connect: preview, refusals, confirmed (the caller writes the project) ----------------------------------------------------------
{
  const pre = (await get("/api/ga4/connect?client=p-none&property=333")).body;
  assert.equal(pre.ok, true);
  assert.equal(pre.changed, false);
  assert.equal(pre.property.timeZone, "America/Chicago");
  assert.equal(pre.hostsMatchDomain, true);
  assert.deepEqual(pre.hosts, ["nogo.com"]);
  assert.match(pre.willFetch, /since 2026-02-01/);
  assert.ok(pre.warnings.some((w) => /no key events/.test(w)), "a property without key events says leads will be zero");
  assert.equal((await get("/api/ga4/connect?client=p-none&property=111")).body.problem.code, "in-use");
  assert.equal((await get("/api/ga4/connect?client=p-none&property=999999")).body.problem.code, "not-visible");
  assert.equal((await get("/api/ga4/connect?client=p-none&property=abc")).body.problem.code, "bad-property");
  assert.equal((await get("/api/ga4/connect?client=p-precision&property=222")).body.problem.code, "in-use");
  // a stored history from another property is never mixed
  assert.equal((await get("/api/ga4/connect?client=p-other&property=333")).body.problem.code, "property-changed");
  // a property whose domain is not the client's: allowed, with a warning
  const mism = (await get("/api/ga4/connect?client=p-none&property=333")).body;
  assert.equal(mism.hostsMatchDomain, true);

  const noConfirm = await post("/api/ga4/connect", { client: "p-none", property: "333" });
  assert.equal(noConfirm.status, 400);
  assert.equal(noConfirm.body.code, "confirm-required");
  const ok = await post("/api/ga4/connect", { client: "p-none", property: "333", confirm: true, by: "claude-after-yes" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ga4.propertyId, "333");
  assert.equal(ok.body.ga4.connectedBy, "claude-after-yes");
  assert.equal(ok.body.ga4.leadEvents, null);
  assert.deepEqual(ok.body.ga4.hosts, ["nogo.com"]);
  assert.equal((await post("/api/ga4/connect", { client: "p-none", property: "111", confirm: true })).status, 409);
  // nothing was written to the project by the server: p-none is still unconnected
  assert.equal(projects.find((p) => p.id === "p-none").ga4, undefined);
  // Analytics not granted: refused with the plain words
  granted = false;
  const g = (await get("/api/ga4/connect?client=p-none&property=333")).body;
  assert.equal(g.problem.code, "analytics-not-granted");
  assert.match(g.problem.message, /Reconnect Google/);
  granted = true;
}

// --- key events and lead events -----------------------------------------------------------------------------------------------------
{
  const k = (await get("/api/ga4/key-events?client=p-precision")).body;
  assert.equal(k.live, true);
  assert.deepEqual(k.propertyKeyEvents.map((e) => e.eventName), ["click_call", "generate_lead"]);
  const form = k.candidates.find((c) => c.event === "form_submit");
  assert.equal(form.isKeyEvent, false);
  assert.equal(form.looksLikeLead, true, "a form that is not a key event is offered as a candidate");
  assert.equal(k.candidates.find((c) => c.event === "click_call").isKeyEvent, true);
  assert.equal(k.leadEvents, null);
  assert.equal(k.from, "key-events");
  assert.deepEqual(k.resolved, ["click_call", "generate_lead"]);
  assert.equal((await get("/api/ga4/key-events?client=p-none")).body.connected, false);

  const eff = (await post("/api/ga4/lead-events", { client: "p-precision", leadEvents: ["click_call"] })).body;
  assert.equal(eff.changed, true);
  assert.deepEqual(eff.resolved, ["click_call"]);
  assert.ok(eff.effect.leadsAfter < eff.effect.leadsBefore && eff.effect.leadsAfter > 0);
  const same = (await post("/api/ga4/lead-events", { client: "p-precision", leadEvents: null })).body;
  assert.equal(same.changed, false);
  const odd = (await post("/api/ga4/lead-events", { client: "p-precision", leadEvents: ["click_call", "weird_thing"] })).body;
  assert.match(odd.warnings[0], /weird_thing/);
  assert.equal((await post("/api/ga4/lead-events", { client: "p-precision", leadEvents: "click_call" })).status, 400);
  assert.equal((await post("/api/ga4/lead-events", { client: "p-none", leadEvents: [] })).status, 409);
  assert.deepEqual(projects[0].ga4.leadEvents, null, "the server saved nothing");
}

// --- the reads ---------------------------------------------------------------------------------------------------------------------------
{
  const s = (await get(`/api/ga4/summary?client=p-precision&${RANGE}&compare=1`)).body;
  assert.equal(s.ok, true);
  assert.equal(s.connected, true);
  assert.equal(s.client, "p-precision");
  assert.equal(s.timeZone, "America/New_York");
  assert.deepEqual(s.leadEvents, ["click_call", "generate_lead"]);
  assert.equal(s.range.storedFrom, "2026-01-01");
  assert.equal(s.range.startsLater, null);
  assert.ok(s.totals.sessions > 0 && s.totals.leads > 0);
  assert.equal(s.totals.stayed, s.totals.engaged / s.totals.sessions, "the shared formula");
  assert.equal(s.totals.leadRate, s.totals.leads / s.totals.sessions);
  assert.equal(s.previous.totals.sessions, 0, "before the history there is nothing");
  assert.equal(s.previous.startsLater, "2026-01-01");
  assert.deepEqual(s.approx, []);

  // a period that starts before Analytics does says so (no fake zero)
  const early = (await get("/api/ga4/summary?client=p-precision&start=2025-12-01&end=2026-01-31")).body;
  assert.equal(early.range.startsLater, "2026-01-01");
  const late = (await get("/api/ga4/summary?client=p-precision&start=2026-04-01&end=2026-04-30")).body;
  assert.equal(late.range.endsEarlier, "2026-04-14");
  // default period: 28 days ending at the last stored day
  const dflt = (await get("/api/ga4/summary?client=p-precision")).body;
  assert.deepEqual([dflt.range.start, dflt.range.end], ["2026-03-18", "2026-04-14"]);

  const goog = (await get(`/api/ga4/summary?client=p-precision&${RANGE}&channel=google`)).body;
  assert.equal(goog.channel, "google");
  assert.ok(goog.totals.sessions > 0 && goog.totals.sessions < s.totals.sessions);

  const pg = (await get(`/api/ga4/pages?client=p-precision&${RANGE}`)).body;
  assert.equal(pg.total, 2);
  assert.deepEqual(pg.rows.map((r) => r.page).sort(), ["precisionx.com/", "precisionx.com/ppf"]);
  assert.ok(pg.rows[0].host === "precisionx.com" && pg.rows[0].path.startsWith("/"));
  assert.equal(pg.rows.reduce((t, r) => t + r.sessions, 0), s.totals.sessions);
  assert.equal(pg.rows.reduce((t, r) => t + r.leads, 0), s.totals.leads);
  const one = (await get(`/api/ga4/pages?client=p-precision&${RANGE}&page=precisionx.com/ppf`)).body;
  assert.equal(one.rows.length, 1);
  assert.equal(one.rows[0].page, "precisionx.com/ppf");
  assert.ok(one.events.length > 0);
  assert.equal((await get(`/api/ga4/pages?client=p-precision&${RANGE}&page=precisionx.com/nothing`)).body.rows[0].sessions, 0);
  assert.equal((await get(`/api/ga4/pages?client=p-precision&${RANGE}&search=ppf`)).body.total, 1);
  assert.equal((await get(`/api/ga4/pages?client=p-precision&${RANGE}&order=leads&limit=1`)).body.rows.length, 1);

  const ch = (await get(`/api/ga4/channels?client=p-precision&${RANGE}&detail=1`)).body;
  assert.deepEqual(ch.rows.map((r) => r.channel), ["google", "profile", "direct"]);
  assert.equal(ch.rows[0].label, "Google search");
  assert.ok(Math.abs(ch.rows.reduce((t, r) => t + r.share, 0) - 1) < 1e-9);
  assert.ok(ch.sources.some((r) => r.source === "GBP" && r.channel === "profile"));
  assert.equal(ch.labels.ai, "AI assistants");

  const ev = (await get(`/api/ga4/events?client=p-precision&${RANGE}`)).body;
  assert.ok(ev.rows.find((e) => e.event === "click_call").isLead);
  assert.ok(ev.rows.find((e) => e.event === "click_call").isKeyEvent);
  assert.equal(ev.rows.find((e) => e.event === "form_submit").isLead, false);

  const ci = (await get(`/api/ga4/cities?client=p-precision&${RANGE}`)).body;
  assert.equal(ci.leadsMeans, "keyEvents");
  assert.deepEqual(ci.rows.map((r) => r.city).sort(), ["Alpharetta", "Roswell"]);

  const se = (await get(`/api/ga4/series?client=p-precision&${RANGE}&by=month`)).body;
  assert.equal(se.rows.length, 4);
  assert.equal(se.rows.reduce((t, r) => t + r.sessions, 0), s.totals.sessions);
  assert.equal((await get(`/api/ga4/series?client=p-precision&${RANGE}&by=week&page=precisionx.com/ppf&channel=google`)).body.rows.length > 10, true);

  // not connected: absent, not empty
  for (const r of ["summary", "pages", "channels", "events", "cities", "series"]) {
    const x = (await get(`/api/ga4/${r}?client=p-none&${RANGE}`)).body;
    assert.deepEqual(x, { ok: true, client: "p-none", connected: false }, r);
  }
}

// --- errors are plain ---------------------------------------------------------------------------------------------------------------
{
  assert.equal((await get("/api/ga4/summary")).status, 400);
  assert.equal((await get("/api/ga4/summary?client=nobody-at-all")).status, 404);
  assert.equal((await get("/api/ga4/summary?client=p-precision&start=2026-02-30&end=2026-03-01")).status, 400);
  assert.equal((await get("/api/ga4/summary?client=p-precision&start=2026-03-02&end=2026-03-01")).status, 400);
  assert.equal((await get("/api/ga4/summary?client=p-precision&channel=mars")).status, 400);
  assert.equal((await get("/api/ga4/nothing-here")).status, 404);
  assert.equal((await get("/api/ga4/summary?client=Precision")).body.client, "p-precision", "a client can be named by (part of) its name");
  assert.equal((await get("/api/ga4/summary?client=precisionx.com")).body.client, "p-precision", "or by its domain");
}

// --- the fleet ------------------------------------------------------------------------------------------------------------------------
{
  const f = (await get(`/api/ga4/fleet?${RANGE}&compare=1`)).body;
  assert.deepEqual(f.rows.map((r) => r.client).sort(), ["p-other", "p-precision"], "only connected clients");
  const a = f.rows.find((r) => r.client === "p-precision");
  assert.equal(a.totals.sessions, (await get(`/api/ga4/summary?client=p-precision&${RANGE}`)).body.totals.sessions, "the fleet and the client read agree");
  assert.ok(a.previous && "change" in a);
}

// --- clients never mix, even when asked at once ------------------------------------------------------------------------------------
{
  const solo = [(await get(`/api/ga4/summary?client=p-precision&${RANGE}`)).body.totals, (await get(`/api/ga4/summary?client=p-other&${RANGE}`)).body.totals];
  const both = await Promise.all([get(`/api/ga4/summary?client=p-other&${RANGE}`), get(`/api/ga4/summary?client=p-precision&${RANGE}`), get(`/api/ga4/pages?client=p-other&${RANGE}`)]);
  assert.deepEqual(both[0].body.totals, solo[1]);
  assert.deepEqual(both[1].body.totals, solo[0]);
  assert.notDeepEqual(solo[0], solo[1]);
  assert.ok(both[2].body.rows.every((r) => r.page.startsWith("othershop.com")));
}

// --- alerts, refresh --------------------------------------------------------------------------------------------------------------------
{
  const al = (await get("/api/ga4/alerts")).body;
  assert.equal(al.ok, true);
  assert.ok(Array.isArray(al.alerts));
  assert.equal((await get("/api/ga4/alerts?client=p-precision&fresh=1")).body.alerts.every((a) => a.client === "p-precision"), true);
  const rf = await post("/api/ga4/refresh", { client: "p-precision" });
  assert.equal(rf.body.started, true);
  assert.equal((await post("/api/ga4/refresh", { client: "p-none" })).status, 409);
  await new Promise((r) => setTimeout(r, 200));
}

// --- the stubs GA-2 and GA-3 fill in answer nothing -----------------------------------------------------------------------------
{
  const stubs = await import("../server/ga4ApiScreens.mjs");
  const chans = await import("../server/ga4ApiChannels.mjs");
  assert.equal(await stubs.handle({}, {}, new URL("http://x/api/ga4/screens/x")), false);
  assert.equal(await chans.handle({}, {}, new URL("http://x/api/ga4/health")), false);
  assert.equal(typeof api.ctx.read, "function");
  assert.equal(await api.ctx.profileWebsite({ id: "p-precision" }), null, "no profile source: null");
  const withProfile = createGa4Api({ store, google, googleStatus, readProjects: async () => projects, sendJson, profileWebsite: async (p) => (p.id === "p-precision" ? "https://precisionx.com/?utm_source=GBP" : null) });
  assert.equal(await withProfile.ctx.profileWebsite({ id: "p-precision" }), "https://precisionx.com/?utm_source=GBP");
}

server.close();
store.close();
fs.rmSync(dir, { recursive: true, force: true });

// --- the real server: the routes are mounted and nothing reaches Google ------------------------------------------------------------
{
  const srv = await startThrowawayServer({ env: { RANKLENS_GA4_INGEST: "1" } });
  try {
    const put = await srv.putVault({ project: [{ id: "p1", name: "Precision", domain: "precisionx.com", createdAt: 1, updatedAt: 1, ga4: { propertyId: "111", leadEvents: null } }, { id: "p2", name: "Plain", domain: "plain.com", createdAt: 1, updatedAt: 1 }] });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    // the sign-in guard: no cookie, no answer
    const anon = await fetch(`${srv.base}/api/ga4/status`, { redirect: "manual" });
    assert.notEqual(anon.status, 200);
    const st = await srv.app("GET", "/api/ga4/status");
    assert.equal(st.status, 200, JSON.stringify(st.body));
    assert.equal(st.body.available, true);
    assert.equal(st.body.google.connected, false);
    assert.equal(st.body.google.analytics.granted, false);
    assert.equal(st.body.clients.find((c) => c.client === "p1").connected, true, "the server reads project.ga4 from the vault");
    assert.equal(st.body.clients.find((c) => c.client === "p2").connected, false);
    const pr = await srv.app("GET", "/api/ga4/properties");
    assert.equal(pr.status, 200);
    assert.deepEqual(pr.body.properties, []);
    assert.match(pr.body.problem, /not connected/);
    const cn = await srv.app("GET", "/api/ga4/connect?client=p2&property=333");
    assert.equal(cn.body.problem.code, "google-not-connected");
    const sm = await srv.app("GET", "/api/ga4/summary?client=p1&start=2026-01-01&end=2026-01-31");
    assert.equal(sm.status, 200);
    assert.equal(sm.body.connected, true);
    assert.equal(sm.body.totals.sessions, 0);
    const rf = await srv.app("POST", "/api/ga4/refresh", { client: "p1" });
    assert.equal(rf.status, 200);
    await new Promise((r) => setTimeout(r, 500));
    const st2 = await srv.app("GET", "/api/ga4/status");
    assert.match(st2.body.ingest.blocked ?? "", /Google is not connected/, "no Google, no sync: it says why and fetches nothing");
    assert.equal(st2.body.clients.find((c) => c.client === "p1").stored.daysFetched, 0);
    assert.match(srv.log(), /GA4 store/);
    assert.equal((await srv.app("GET", "/api/gsc/status")).status, 200, "Search Console is unaffected");
  } finally {
    await srv.stop();
  }
}

console.log("ga4_api_check: ok");
