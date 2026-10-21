// The tracking health check (F20): /api/ga4/health, each check OK or what to do; and the phone/computer split (F19).
import assert from "node:assert/strict";
import { makeFixture, START, END } from "./lib/ga4ChannelsFixture.mjs";

const byId = (b) => Object.fromEntries(b.checks.map((c) => [c.id, c]));

// A healthy client: everything OK except what the data cannot prove.
{
  const f = await makeFixture({ extraHost: 1 });
  try {
    const { status, body } = await f.get("/api/ga4/health?client=p-1");
    assert.equal(status, 200);
    const c = byId(body);
    assert.deepEqual(Object.keys(c), ["tag", "keyEvents", "leads", "hosts", "selfReferrals", "profileLink", "sync"]);
    for (const k of Object.keys(c)) assert.equal(c[k].status, "ok", `${k}: ${c[k].detail}`);
    assert.match(c.hosts.detail, /booking\.thirdparty\.com/, "a host that is not the client's is named");
    assert.equal(body.fixes, 0);
  } finally {
    f.close();
  }
}
// Everything wrong at once: each says what to do.
{
  const f = await makeFixture({ stopAfter: "2026-04-05", keyEvents: [], leads: false, profile: false, selfRef: 2, extraHost: 20 });
  try {
    const b = (await f.get("/api/ga4/health?client=p-1")).body;
    const c = byId(b);
    for (const k of ["tag", "keyEvents", "hosts", "selfReferrals", "profileLink"]) {
      assert.equal(c[k].status, "fix", k);
      assert.ok(c[k].todo && c[k].todo.length > 20, `${k} says what to do`);
    }
    assert.match(c.tag.detail, /2026-04-05/, "when the last visit was");
    assert.match(c.keyEvents.todo, /key events/i);
    assert.match(c.hosts.detail, /booking\.thirdparty\.com/);
    assert.match(c.selfReferrals.detail, /precisionx\.com/);
    assert.match(c.profileLink.todo, /https:\/\/precisionx\.com\/\?utm_source=GBP&utm_medium=organic/, "the exact link to use");
    assert.ok(b.fixes >= 5);
  } finally {
    f.close();
  }
}
// Lead events chosen but silent on a busy site.
{
  const f = await makeFixture({ leads: false });
  try {
    const c = byId((await f.get("/api/ga4/health?client=p-1")).body);
    assert.equal(c.leads.status, "fix");
    assert.match(c.leads.todo, /phone number/i);
  } finally {
    f.close();
  }
}
// The profile link is known (the server was told what the profile's website field holds): tagged = OK, untagged = fix with the link.
for (const [website, status] of [["https://precisionx.com/?utm_source=GBP&utm_medium=organic", "ok"], ["https://precisionx.com/", "fix"]]) {
  const f = await makeFixture({ profile: false, profileWebsite: async () => website });
  try {
    const c = byId((await f.get("/api/ga4/health?client=p-1")).body);
    assert.equal(c.profileLink.status, status, website);
    if (status === "fix") assert.ok(c.profileLink.todo.includes("utm_source=GBP"));
  } finally {
    f.close();
  }
}
// The whole portfolio: one line per connected client, the fixes listed.
{
  const f = await makeFixture({});
  try {
    const r = (await f.get("/api/ga4/health")).body;
    assert.deepEqual(r.rows.map((x) => x.client).sort(), ["p-1", "p-2"], "only connected clients");
    const p2 = r.rows.find((x) => x.client === "p-2");
    assert.ok(p2.fixes.find((x) => x.id === "keyEvents"), "the second client has no key events");
    assert.deepEqual((await f.get("/api/ga4/health?client=p-none")).body, { ok: true, client: "p-none", connected: false });
  } finally {
    f.close();
  }
}
// Phone vs computer (F19): GA4 key events by device (leads by device are key events, as for cities).
{
  const f = await makeFixture();
  try {
    const b = (await f.get(`/api/ga4/channels/devices?client=p-1&start=${START}&end=${END}`)).body;
    assert.equal(b.leadsMeans, "keyEvents");
    const by = Object.fromEntries(b.rows.map((r) => [r.device, r]));
    // Every key event in the fixture is on mobile.
    assert.equal(by.desktop.keyEvents, 0);
    assert.ok(by.mobile.keyEvents > 0);
    assert.equal(b.mostLeadsFrom, "mobile");
    assert.equal(b.mobileShareOfLeads, 1);
    assert.ok(Math.abs(b.rows.reduce((t, r) => t + r.share, 0) - 1) < 1e-9);
    assert.equal(by.mobile.leads, by.mobile.keyEvents);
    const gbp = (await f.get(`/api/ga4/channels/devices?client=p-1&start=${START}&end=${END}&channel=profile`)).body;
    assert.deepEqual(gbp.rows.map((r) => r.device), ["mobile"]);
    assert.equal(gbp.channel, "profile");
  } finally {
    f.close();
  }
}
console.log("ga4_health_check: ok");
