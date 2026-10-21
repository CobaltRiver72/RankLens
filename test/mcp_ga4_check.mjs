// Claude's Analytics tools (mcp/tools/ga4.mjs) through a real MCP client on a throwaway server with a seeded GA4 store. A stand-in Google
// token (no OAuth client behind it) makes the server say "Google is connected" without any network call. Checks: the tools exist, the numbers are
// the shared rules' (and the same as the API's), a client with no Analytics says so, connect_ga4_property and set_lead_events are previews
// unless the owner's yes is in the call, and nothing writes the project without it.
// Run: node test/mcp_ga4_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { stayedRate, leadRate } from "../src/lib/ga4/numbers.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const DAYS = 40;
const last = Math.floor(Date.now() / 86_400_000) - 3;
const first = last - DAYS + 1;
const isoOf = (d) => new Date(d * 86_400_000).toISOString().slice(0, 10);
const SCOPES = ["https://www.googleapis.com/auth/webmasters.readonly", "https://www.googleapis.com/auth/analytics.readonly"];

const srv = await startThrowawayServer({
  password: PASSWORD,
  env: { RANKLENS_GA4_INGEST: "0" },
  async beforeStart(stateDir) {
    const { openGa4Store } = await import("../server/ga4Store.mjs");
    const o = await openGa4Store(path.join(stateDir, "ga4", "ga4.sqlite"));
    assert.ok(o.ok, o.reason);
    const s = o.store;
    s.upsertClient("alpha", { propertyId: "111", name: "Alpha Detail", timeZone: "America/New_York", hosts: ["alpha.invalid"], keyEvents: ["click_call"], createdDay: first });
    const traffic = [];
    const events = [];
    const cities = [];
    for (let d = first; d <= last; d++) {
      for (const [page, source, medium, n] of [["alpha.invalid/ppf", "google", "organic", 10], ["alpha.invalid/ppf", "GBP", "organic", 4], ["alpha.invalid/", "chatgpt.com", "referral", 2], ["alpha.invalid/", "(direct)", "(none)", 3]]) {
        traffic.push({ day: d, page, source, medium, device: "mobile", sessions: n, engaged: Math.floor(n / 2), engSec: n * 20, keyEvents: source === "google" ? 1 : 0 });
        if (source === "google") events.push({ day: d, page, source, medium, event: "click_call", count: 2 }, { day: d, page, source, medium, event: "form_submit", count: 1 });
        if (source === "GBP") events.push({ day: d, page, source, medium, event: "click_call", count: 1 });
      }
      cities.push({ day: d, city: "Alpharetta", region: "Georgia", country: "United States", source: "google", medium: "organic", sessions: 6, engaged: 3, keyEvents: 1 });
    }
    s.replaceDays("alpha", first, last, { traffic, events, cities, hosts: [{ day: first, host: "www.alpha.invalid", sessions: 1 }] }, null, last);
    s.setPassState("alpha", { ok: true, daysWritten: DAYS });
    s.close();
    fs.mkdirSync(path.join(stateDir, "companion"), { recursive: true });
    // A login that holds Search Console only: Analytics NOT granted.
    fs.writeFileSync(path.join(stateDir, "companion", "gsc-token.json"), JSON.stringify({ refreshToken: "stand-in", obtainedAt: Date.now() }));
  },
});
try {
  const mk = (id, name, extra = {}) => ({ id, name, client: `${id}.invalid`, domain: `${id}.invalid`, createdAt: 1, updatedAt: 1, ...extra });
  const A = mk("alpha", "Alpha Detail", { ga4: { propertyId: "111", name: "Alpha site", leadEvents: null } });
  const B = mk("bravo", "Bravo Tint");
  const empty = { trackedKeyword: [], linkPlanItem: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [] };
  assert.equal((await srv.putVault({ project: [A, B], ...empty })).status, 200);

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "ga4-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 600)}`);
    return expectError ? text : JSON.parse(text);
  };
  const projectRow = async () => (await srv.app("GET", "/__vault/tables?names=project")).body.tables.project.find((p) => p.id === "alpha");

  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["ga4_status", "ga4_properties", "connect_ga4_property", "set_lead_events", "ga4_summary", "ga4_pages", "ga4_channels", "ga4_leads", "ga4_cities", "ga4_sync_now"]) assert.ok(tools.includes(n), n);
  ok("all ten Analytics tools are registered");

  // --- ga4_status
  const st = await call("ga4_status");
  assert.equal(st.google.connected, true);
  assert.equal(st.google.analyticsPermissionGranted, false, "a login without the Analytics permission says so");
  assert.match(st.note, /Analytics permission not granted/);
  const by = Object.fromEntries(st.clients.map((c) => [c.project, c]));
  assert.equal(by["Alpha Detail"].state, "ok", JSON.stringify(by["Alpha Detail"]));
  assert.equal(by["Alpha Detail"].storedFrom, isoOf(first));
  assert.equal(by["Alpha Detail"].storedThrough, isoOf(last));
  assert.equal(by["Alpha Detail"].daysStored, DAYS);
  assert.deepEqual(by["Alpha Detail"].leadEvents, ["click_call"]);
  assert.equal(by["Alpha Detail"].leadEventsChosenBy, "the property's key events");
  assert.equal(by["Bravo Tint"].state, "not connected");
  assert.equal(by["Bravo Tint"].property, null);
  assert.equal(st.clients.at(-1).state, "not connected", "worst first");
  assert.equal((await call("ga4_status", { project: "bravo.invalid" })).clients.length, 1);
  ok("ga4_status: Google permission, each client's state, stored range, lead events; a client with no GA4 is 'not connected'");

  // --- the numbers: the shared rules, and the API's own answer
  const sum = await call("ga4_summary", { project: "Alpha Detail", start: isoOf(first), end: isoOf(last) });
  const visits = 19 * DAYS;
  assert.equal(sum.totals.visits, visits);
  assert.equal(sum.totals.stayed, Math.round(stayedRate(9 * DAYS, visits) * 1000) / 1000, "engaged 5+2+1+1 of 19 visits a day");
  // leads = key events (click_call) = google 2 + GBP 1 per day
  assert.equal(sum.totals.leads, 3 * DAYS);
  assert.equal(sum.totals.leadRate, Math.round(leadRate(3 * DAYS, visits) * 1000) / 1000);
  assert.match(sum.source, /Google Analytics store/);
  assert.equal(sum.leads.chosenBy, "the property's key events");
  assert.ok(sum.previousPeriod, "compare is on by default");
  assert.equal(sum.previousPeriod.analyticsStartsLater, isoOf(first), "no fake zero before Analytics starts");
  const api = (await srv.app("GET", `/api/ga4/summary?client=alpha&start=${isoOf(first)}&end=${isoOf(last)}`)).body;
  assert.equal(api.totals.sessions, sum.totals.visits, "Claude and the screens read the same number");
  assert.equal(api.totals.stayed, stayedRate(api.totals.engaged, api.totals.sessions));
  const google = await call("ga4_summary", { project: "Alpha Detail", start: isoOf(first), end: isoOf(last), channel: "google", compare: false });
  assert.equal(google.totals.visits, 10 * DAYS);
  assert.equal(google.channel, "Google search");
  assert.equal(google.previousPeriod, undefined);
  ok("ga4_summary: visits, stayed, leads, lead rate are the shared rules' and the API's numbers; channel filter; no fake zero before Analytics starts");

  // --- not connected: never a zero
  for (const [tool, args] of [["ga4_summary", {}], ["ga4_pages", {}], ["ga4_channels", {}], ["ga4_leads", {}], ["ga4_cities", {}]]) {
    const r = await call(tool, { project: "Bravo Tint", ...args });
    assert.equal(r.connected, false, tool);
    assert.match(r.note, /not connected to Google Analytics/, tool);
    assert.equal(r.totals, undefined, tool);
  }
  ok("a client with no Analytics says so on every read: no numbers, no zeros");

  // --- pages, channels, leads, cities
  const pages = await call("ga4_pages", { project: "Alpha Detail", start: isoOf(first), end: isoOf(last), channel: "google" });
  assert.deepEqual(pages.pages.map((p) => p.page), ["alpha.invalid/ppf"]);
  assert.equal(pages.pages[0].visits, 10 * DAYS);
  const onePage = await call("ga4_pages", { project: "Alpha Detail", start: isoOf(first), end: isoOf(last), page: "alpha.invalid/ppf" });
  assert.equal(onePage.pages[0].visits, 14 * DAYS);
  assert.ok(onePage.events.find((e) => e.event === "click_call"));
  const chans = await call("ga4_channels", { project: "Alpha Detail", start: isoOf(first), end: isoOf(last), detail: true });
  assert.deepEqual(chans.channels.map((c) => c.channel), ["Google search", "Business Profile", "AI assistants", "Direct"]);
  assert.equal(chans.channels.find((c) => c.channel === "AI assistants").visits, 2 * DAYS);
  assert.ok(chans.sources.some((s) => s.source === "GBP" && s.channel === "Business Profile"));
  const leads = await call("ga4_leads", { project: "Alpha Detail", start: isoOf(first), end: isoOf(last) });
  assert.equal(leads.leads.total, 3 * DAYS);
  assert.equal(leads.byChannel.find((c) => c.channel === "Google search").leads, 2 * DAYS);
  assert.equal(leads.byEvent.find((e) => e.event === "form_submit").countsAsLead, false, "a form that is not a lead event is listed but not counted");
  assert.equal(leads.topPagesByLeads[0].page, "alpha.invalid/ppf");
  const cities = await call("ga4_cities", { project: "Alpha Detail", start: isoOf(first), end: isoOf(last) });
  assert.equal(cities.cities[0].city, "Alpharetta");
  assert.equal(cities.cities[0].visits, 6 * DAYS);
  assert.match(cities.note, /key-event count/);
  ok("ga4_pages, ga4_channels, ga4_leads, ga4_cities");

  // --- ga4_properties with no Analytics permission: nothing is asked of Google
  const props = await call("ga4_properties");
  assert.deepEqual(props.properties, []);
  assert.match(props.problem, /Reconnect Google|not connected/i);
  ok("ga4_properties: with the permission missing it says so and asks Google nothing");

  // --- connect_ga4_property: a preview unless the owner's yes is in the call; and it never connects here
  const cand = await call("connect_ga4_property", { project: "Bravo Tint" });
  assert.match(cand.note, /Nothing was changed/);
  assert.deepEqual(cand.candidates, []);
  const prev = await call("connect_ga4_property", { project: "Bravo Tint", property: "333444555" });
  assert.equal(prev.changed, false);
  assert.equal(prev.ok, false);
  assert.equal(prev.problem.code, "analytics-not-granted");
  assert.match(prev.note, /Cannot connect/);
  const refused = await call("connect_ga4_property", { project: "Bravo Tint", property: "333444555", confirm: true }, true);
  assert.match(refused, /Analytics permission not granted/);
  const bravo = (await srv.app("GET", "/__vault/tables?names=project")).body.tables.project.find((p) => p.id === "bravo");
  assert.equal(bravo.ga4, undefined, "nothing was written to the client");
  ok("connect_ga4_property: preview by default, refused (and nothing written) when Google cannot do it, even with confirm");

  // --- set_lead_events: a preview unless confirmed; then every number follows
  const dry = await call("set_lead_events", { project: "Alpha Detail", leadEvents: ["click_call", "form_submit"] });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.equal(dry.changes[0].effect.leadsAfter > dry.changes[0].effect.leadsBefore, true);
  assert.equal((await projectRow()).ga4.leadEvents, null, "no yes, no change");
  assert.equal((await call("set_lead_events", { project: "Alpha Detail", leadEvents: ["click_call", "form_submit"], dryRun: true, confirm: true })).wrote, false, "dryRun wins");
  assert.match(await call("set_lead_events", { project: "Bravo Tint", leadEvents: ["click_call"], confirm: true }, true), /not connected to Google Analytics/);
  const done = await call("set_lead_events", { project: "Alpha Detail", leadEvents: ["click_call", "form_submit"], confirm: true });
  assert.equal(done.wrote, true);
  assert.deepEqual((await projectRow()).ga4.leadEvents, ["click_call", "form_submit"]);
  assert.equal((await projectRow()).ga4.propertyId, "111", "the rest of the connection is untouched");
  await new Promise((r) => setTimeout(r, 1700)); // the server reuses its project list for a moment
  const after = await call("ga4_summary", { project: "Alpha Detail", start: isoOf(first), end: isoOf(last), compare: false });
  assert.equal(after.totals.leads, 4 * DAYS, "click_call 3 + form_submit 1 a day, over every past day");
  assert.equal(after.leads.chosenBy, "the owner");
  assert.deepEqual(after.leads.events, ["click_call", "form_submit"]);
  const back = await call("set_lead_events", { project: "Alpha Detail", leadEvents: null, confirm: true });
  assert.equal(back.wrote, true);
  assert.equal((await projectRow()).ga4.leadEvents, null);
  await new Promise((r) => setTimeout(r, 1700));
  assert.equal((await call("ga4_summary", { project: "Alpha Detail", start: isoOf(first), end: isoOf(last), compare: false })).totals.leads, 3 * DAYS);
  ok("set_lead_events: preview by default, writes only with confirm, every past number follows, null goes back to the key events");

  // --- ga4_sync_now
  const d1 = await call("ga4_sync_now", { project: "Alpha Detail", dryRun: true }, true).catch((e) => e);
  assert.match(String(d1), /Google Analytics is not available|Analytics/);
  assert.match(await call("ga4_sync_now", { project: "Bravo Tint" }, true), /not connected to Google Analytics/);
  ok("ga4_sync_now: refused for a client with no property and while the Analytics permission is missing");
  console.log("mcp_ga4_check: passed");
} finally {
  await srv.stop();
}
