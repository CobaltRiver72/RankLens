// Analytics alerts (server/ga4Alerts.mjs): every rule at its edge, in plain words, and the client with a half-stored history gets none.
// Run: node test/ga4_alerts_check.mjs
import assert from "node:assert/strict";
import { ga4AlertsFor, createGa4Alerts } from "../server/ga4Alerts.mjs";

const NOW = Date.parse("2026-04-15T12:00:00Z");
const days = (n, f) => Array.from({ length: n }, (_, i) => ({ day: `d${i}`, ...f(i, n) }));
const base = { leadEvents: ["click_call"], foreign: { host: null, sessions: 0, total: 1000 }, complete: true, permission: { granted: true }, lastPass: { ok: true, lastOkAt: NOW - 3_600_000 }, now: NOW };
const kinds = (d) => ga4AlertsFor({ ...base, ...d }).map((a) => a.kind);

// tracking-stopped: under 10% of the 28-day median for the last 2 days, on a client that had 20+ a day
const steady = (last2, level = 40) => days(40, (i, n) => ({ sessions: i >= n - 2 ? last2[i - (n - 2)] : level, leads: 1 }));
assert.deepEqual(kinds({ daily: steady([3, 2]) }), ["tracking-stopped"]);
assert.deepEqual(kinds({ daily: steady([3, 3]) }), ["tracking-stopped"], "3 is under 10% of 40");
assert.deepEqual(kinds({ daily: steady([3, 4]) }), [], "4 is exactly 10%: not under");
assert.deepEqual(kinds({ daily: steady([3, 40]) }), [], "one good day is not a stop");
assert.deepEqual(kinds({ daily: steady([2, 2], 20) }), [], "2 is exactly 10% of 20: not under");
assert.deepEqual(kinds({ daily: steady([0, 0], 19) }), [], "a client that had under 20 a day never alerts");
assert.deepEqual(kinds({ daily: steady([1, 1], 20) }), ["tracking-stopped"]);
const tracking = ga4AlertsFor({ ...base, daily: steady([3, 2]) })[0];
assert.equal(tracking.severity, "high");
assert.match(tracking.detail, /tag may have come off/);
assert.match(tracking.detail, /about 40 a day/);

// leads-stopped: 0 leads for 7 days, where the 28 days before had 5+
const leads = (lastWeek, before) => days(40, (i, n) => ({ sessions: 30, leads: i >= n - 7 ? lastWeek : before }));
assert.deepEqual(kinds({ daily: leads(0, 1) }), ["leads-stopped"]);
assert.deepEqual(kinds({ daily: leads(1, 1) }), [], "any lead in the week clears it");
assert.deepEqual(kinds({ daily: days(40, (i) => ({ sessions: 30, leads: i >= 5 && i < 10 ? 1 : 0 })).map((d, i) => ({ ...d, leads: i >= 33 - 28 && i < 33 - 28 + 5 ? 1 : 0 })) }), ["leads-stopped"], "exactly 5 before is enough");
assert.deepEqual(kinds({ daily: days(40, (i) => ({ sessions: 30, leads: i === 10 ? 4 : 0 })) }), [], "4 before is not enough");
assert.deepEqual(kinds({ daily: leads(0, 1), leadEvents: [] }), [], "no lead events chosen, no lead alert");
assert.match(ga4AlertsFor({ ...base, daily: leads(0, 1) })[0].detail, /form or a call button may have broken/);

// new-host: another host sends more than 5% of the visits
assert.deepEqual(kinds({ daily: steady([40, 40]), foreign: { host: "book.x.com", sessions: 51, total: 1000 } }), ["new-host"]);
assert.deepEqual(kinds({ daily: steady([40, 40]), foreign: { host: "book.x.com", sessions: 50, total: 1000 } }), []);
assert.match(ga4AlertsFor({ ...base, daily: steady([40, 40]), foreign: { host: "book.x.com", sessions: 200, total: 1000 } })[0].title, /20%/);

// permission and sync
assert.deepEqual(kinds({ daily: [], lastPass: { ok: false, code: "no-permission", error: "x" } }), ["permission-lost"]);
assert.deepEqual(kinds({ daily: [], permission: { granted: false } }), ["permission-lost"]);
assert.match(ga4AlertsFor({ ...base, daily: [], permission: { granted: false } })[0].detail, /Reconnect Google/);
assert.match(ga4AlertsFor({ ...base, daily: [], lastPass: { ok: false, code: "no-permission" } })[0].detail, /Viewer/);
assert.deepEqual(kinds({ daily: [], lastPass: { ok: false, code: "busy", error: "Google had a problem" } }), ["sync-failing"]);
assert.deepEqual(kinds({ daily: [], lastPass: { ok: true, lastOkAt: NOW - 25 * 3_600_000 } }), ["sync-failing"]);
assert.deepEqual(kinds({ daily: [], lastPass: { ok: true, lastOkAt: NOW - 23 * 3_600_000 } }), []);
assert.deepEqual(kinds({ daily: [], lastPass: null }), []);

// a history still being fetched gets no data alerts (a half-stored baseline would read as a stop)
assert.deepEqual(kinds({ daily: steady([0, 0]), complete: false }), []);
assert.deepEqual(kinds({ daily: steady([0, 0]).slice(0, 20) }), [], "under 35 days");

// the orchestration: reads through the store functions, cached, one client's alerts never carry another's
{
  let reads = 0;
  const store = {
    coverage: (c) => ({ lastPass: { ok: true, lastOkAt: NOW - 1000 }, fetchedThrough: "2026-04-14", firstDay: "2026-01-01", fetchedFrom: "2026-01-01", daysFetched: 104 }),
    info: () => ({ keyEvents: ["click_call"], hosts: ["x.com"] }),
    dailyForAlerts: (c, a, b) => (c === "p-a" ? days(40, (i, n) => ({ day: `d${i}`, sessions: i >= n - 2 ? 1 : 50, leads: 1 })) : days(40, () => ({ day: "d", sessions: 50, leads: 1 }))),
    hosts: () => [{ host: "x.com", ownHost: true, sessions: 500 }],
  };
  const a = createGa4Alerts({
    read: async (fn, ...args) => (reads++, store[fn](...args)),
    listClients: async () => [{ client: "p-a", name: "Alpha", propertyId: "1", project: { ga4: {} } }, { client: "p-b", name: "Beta", propertyId: "2", project: { ga4: {} } }],
    analyticsGranted: () => true,
    now: () => NOW,
  });
  const r = await a.all();
  assert.deepEqual(r.alerts.map((x) => [x.client, x.kind]), [["p-a", "tracking-stopped"]]);
  assert.equal(r.alerts[0].clientName, "Alpha");
  const before = reads;
  await a.all();
  assert.equal(reads, before, "cached for 30 minutes");
  a.invalidate();
  await a.all();
  assert.ok(reads > before);
}
console.log("ga4_alerts_check: ok");
