// The channel cards' own logic, without a browser: the visits-per-linking-site lookup (www./m./subdomain, "since it went live"), the Link Plan
// wording, and matching GA4 cities to the client's list.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/ga4_channels_ui_check.ts
import assert from "node:assert/strict";
import { buildLinkVisitors, sinceLive } from "../src/views/ga4channels/linkVisitors.tsx";
import { clientCityNames } from "../src/views/ga4channels/CityVisits.tsx";
import type { Ga4ReferralRow } from "../src/lib/ga4/channelsClient.ts";

const row = (host: string, sources: string[], daily: Array<[string, number]>): Ga4ReferralRow => ({
  host,
  sources,
  channel: "referral",
  sessions: daily.reduce((t, [, n]) => t + n, 0),
  engaged: 0,
  engSeconds: 0,
  keyEvents: 0,
  leads: 1,
  stayed: 0,
  leadRate: 0,
  avgSeconds: 0,
  firstDay: daily[0]?.[0] ?? null,
  lastDay: daily.length ? daily[daily.length - 1][0] : null,
  daily,
});
const lv = buildLinkVisitors(
  [row("detailersguide.com", ["detailersguide.com", "m.detailersguide.com"], [["2026-03-20", 2], ["2026-04-02", 3]]), row("blog.example.org", ["blog.example.org"], [["2026-04-10", 1]])],
  { start: "2026-03-01", end: "2026-04-14" },
);
// A backlink domain that also shows as a referral with www. or m.
assert.equal(lv.of("www.detailersguide.com").visits, 5);
assert.equal(lv.of("https://m.detailersguide.com/x").visits, 5);
assert.equal(lv.of("example.org").visits, 1, "a subdomain of the linking site counts");
assert.equal(lv.of("detailersguidex.com").visits, 0, "never a different site");
assert.equal(lv.of(null).visits, 0);
assert.deepEqual([lv.of("detailersguide.com").firstDay, lv.of("detailersguide.com").lastDay], ["2026-03-20", "2026-04-02"]);
assert.equal(lv.since("detailersguide.com", "2026-04-01").visits, 3);
assert.equal(lv.since("detailersguide.com", "2026-04-01").coveredFromSince, true);
assert.equal(lv.since("detailersguide.com", "2026-02-01").coveredFromSince, false, "the range starts after the link went live");

// Link Plan wording.
const sent = sinceLive({ liveAt: "2026-04-01", liveUrl: "https://www.detailersguide.com/best/" }, lv);
assert.equal(sent.text, "3 visits");
assert.equal(sent.visits, 3);
const none = sinceLive({ liveAt: "2026-04-05", vendorDomain: "detailersguide.com" }, lv);
assert.equal(none.text, "None yet");
assert.match(none.title, /Most links are for ranking/);
assert.equal(sinceLive({ vendorDomain: "detailersguide.com" }, lv).text, "", "not live: nothing to say");
assert.equal(sinceLive({ liveAt: "2026-04-01" }, lv).text, "", "no linking site known");
assert.match(sinceLive({ liveAt: "2026-02-01", liveUrl: "https://detailersguide.com/a" }, lv).text, /\+$/, "a count that may be short says so");

// Cities.
assert.deepEqual(clientCityNames({ localPlaces: [{ name: "Alpharetta", region: "GA", source: "address", addedAt: 1 }], cities: ["Roswell, GA", "alpharetta"] }), ["Alpharetta", "Roswell"]);
assert.deepEqual(clientCityNames({}), []);
console.log("ga4_channels_ui_check: ok");
