// Business Profile visits (F15): the tagged-link rules, and /api/ga4/channels/profile.
// Run: TSX not needed: node test/ga4_profile_check.mjs
import assert from "node:assert/strict";
import { isBusinessProfileUrl } from "../src/lib/ga4/channels.ts";
import { makeFixture, START, END, PREV_START } from "./lib/ga4ChannelsFixture.mjs";

// UTM detection on a profile website link, tagged and untagged.
for (const u of [
  "https://precisionx.com/?utm_source=GBP&utm_medium=organic",
  "https://precisionx.com/?utm_source=google&utm_medium=gbp",
  "https://precisionx.com/?utm_medium=organic&utm_source=GMB",
  "https://precisionx.com/?utm_campaign=google%20business%20profile",
  "https://precisionx.com/?utm_source=google+my+business",
  "https://precisionx.com/ppf?utm_source=maps&utm_medium=organic#top",
]) assert.equal(isBusinessProfileUrl(u), true, u);
for (const u of [
  "https://precisionx.com",
  "https://precisionx.com/",
  "https://precisionx.com/?utm_source=facebook",
  "https://precisionx.com/?ref=gbp",
  "https://precisionx.com/gbp/?x=1",
  "https://precisionx.com/?utm_source=newsletter&utm_medium=email",
]) assert.equal(isBusinessProfileUrl(u), false, u);

const f = await makeFixture();
try {
  const q = `client=p-1&start=${START}&end=${END}`;
  const { status, body } = await f.get(`/api/ga4/channels/profile?${q}`);
  assert.equal(status, 200);
  assert.equal(body.connected, true);
  // 2 tagged sessions a day over 28 days, 1 lead (click_call) a day.
  assert.equal(body.totals.sessions, 56);
  assert.equal(body.totals.leads, 28);
  assert.equal(body.totals.leadRate, 0.5, "the shared lead-rate formula");
  assert.equal(body.previous.range.start, PREV_START);
  assert.equal(body.previous.totals.sessions, 56);
  assert.equal(body.change.sessions, 0);
  assert.equal(body.taggedVisitsSeen, true);
  assert.equal(body.suggestedLink, "https://precisionx.com/?utm_source=GBP&utm_medium=organic");
  assert.equal(body.pages[0].page, "precisionx.com/");
  assert.equal(body.pages.length, 1);
  assert.ok(body.sources.every((s) => s.channel === "profile"));
  // Clients never mix: the other client's GBP visits (40 a day) are not here, and vice versa.
  const other = (await f.get(`/api/ga4/channels/profile?client=p-2&start=${START}&end=${END}`)).body;
  assert.equal(other.totals.sessions, 40 * 28);
  assert.equal(other.suggestedLink, "https://othershop.com/?utm_source=GBP&utm_medium=organic");
  // A client with no Analytics: absent, not empty.
  const none = (await f.get(`/api/ga4/channels/profile?client=p-none`)).body;
  assert.deepEqual(none, { ok: true, client: "p-none", connected: false });
  // Bad input says so plainly.
  const bad = await f.get(`/api/ga4/channels/profile?client=nobody`);
  assert.equal(bad.status, 404);
  assert.equal((await f.get(`/api/ga4/channels/profile?client=p-1&start=2026-04-01&end=2026-03-01`)).status, 400);
} finally {
  f.close();
}

// No tagged visits at all: the screen says the link is probably untagged and shows the exact link.
const g = await makeFixture({ profile: false });
try {
  const b = (await g.get(`/api/ga4/channels/profile?client=p-1&start=${START}&end=${END}`)).body;
  assert.equal(b.totals.sessions, 0);
  assert.equal(b.taggedVisitsSeen, false);
  assert.ok(b.suggestedLink.includes("utm_source=GBP"));
  assert.deepEqual(b.pages, []);
} finally {
  g.close();
}
console.log("ga4_profile_check: ok");
