// Backlinks that send visitors (F17): referral host <-> linking domain matching, and /api/ga4/channels/referrals.
import assert from "node:assert/strict";
import { referrerHost, sourceMatchesDomain } from "../src/lib/ga4/referrers.ts";
import { makeFixture, START, END } from "./lib/ga4ChannelsFixture.mjs";

assert.equal(referrerHost("www.Example.com"), "example.com");
assert.equal(referrerHost("m.example.com"), "example.com");
assert.equal(referrerHost("l.facebook.com"), "facebook.com");
assert.equal(referrerHost("https://www.example.com/page?x=1"), "example.com");
assert.equal(referrerHost("google"), "");
assert.equal(referrerHost("(direct)"), "");
assert.equal(referrerHost(""), "");
// A backlink domain that also appears as a referral with www. or m.
assert.equal(sourceMatchesDomain("m.detailersguide.com", "detailersguide.com"), true);
assert.equal(sourceMatchesDomain("www.detailersguide.com", "https://www.detailersguide.com/best"), true);
assert.equal(sourceMatchesDomain("blog.detailersguide.com", "detailersguide.com"), true, "a subdomain of the linking site");
assert.equal(sourceMatchesDomain("notdetailersguide.com", "detailersguide.com"), false, "never a site that merely ends with the same letters");
assert.equal(sourceMatchesDomain("detailersguide.com", "blog.detailersguide.com"), false, "the root does not stand for one of its subdomains");
assert.equal(sourceMatchesDomain("google", "google.com"), false);
assert.equal(sourceMatchesDomain("", "x.com"), false);

const f = await makeFixture();
try {
  const b = (await f.get(`/api/ga4/channels/referrals?client=p-1&start=${START}&end=${END}`)).body;
  const by = Object.fromEntries(b.rows.map((r) => [r.host, r]));
  // detailersguide.com and m.detailersguide.com are ONE site: 28 + 14 visits.
  assert.equal(by["detailersguide.com"].sessions, 28 + 14);
  assert.deepEqual([...by["detailersguide.com"].sources].sort(), ["detailersguide.com", "m.detailersguide.com"]);
  assert.equal(by["detailersguide.com"].firstDay, START);
  assert.equal(by["detailersguide.com"].lastDay, END);
  assert.equal(by["detailersguide.com"].daily.length, 28);
  // A link that went live on 30 Mar: nothing before, visits after.
  assert.equal(by["newlink.example.org"].firstDay, "2026-03-30");
  assert.equal(by["newlink.example.org"].sessions, 16);
  // Search engines, direct and the Business Profile are not "linking sites".
  assert.equal(by["google"], undefined);
  assert.equal(by["gbp"], undefined);
  // AI assistants have their own channel and are not offered as backlinks.
  assert.equal(by["chatgpt.com"], undefined);
  assert.equal((await f.get(`/api/ga4/channels/referrals?client=p-1&start=${START}&end=${END}&daily=0`)).body.rows[0].daily, undefined);
  // The window matters: asked for 1 Apr onward the first day moves.
  const late = (await f.get(`/api/ga4/channels/referrals?client=p-1&start=2026-04-01&end=${END}`)).body;
  assert.equal(late.rows.find((r) => r.host === "newlink.example.org").firstDay, "2026-04-01");
  assert.ok(!JSON.stringify(late).includes("othershop"), "clients never mix");
} finally {
  f.close();
}
console.log("ga4_link_visitors_check: ok");
