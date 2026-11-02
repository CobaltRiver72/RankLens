// A client with two Google listings on one website (Eclipse: Sturgis, the confirmed pin and the saved listing link, and Elkhart,
// 2026-11-02): "you" is Sturgis, Elkhart is the client's own other branch, never a competitor. Run: npx tsx test/gbp_own_listing_check.ts
import assert from "node:assert/strict";
import { cidFromMapsUrl, clientCid } from "../src/lib/client/listingId.ts";
import { collectBusinesses, isOwnFamily, ownCid, selectBusinesses } from "../src/lib/gbp/compare.ts";

assert.equal(cidFromMapsUrl("https://maps.google.com/?cid=13050141203741664319"), "13050141203741664319");
assert.equal(cidFromMapsUrl("https://maps.app.goo.gl/E6SUiGyYiXU3puPWA"), null);
assert.equal(clientCid({ homePoint: { cid: "1" }, business: { hasMap: "https://maps.google.com/?cid=2222222" } }), "1", "the pin's id first");
assert.equal(clientCid({ homePoint: {}, business: { hasMap: "https://maps.google.com/?cid=13050141203741664319" } }), "13050141203741664319", "else the saved listing link's");
console.log("  ✓ the client's listing id: the pin's, else the saved listing link's");

const item = (cid: string, title: string, rank: number, lat: number, lng: number, reviews: number) => ({ type: "maps", rankGroup: rank, cid, title, domain: "eclipseautopros.com", lat, lng, ratingVotes: reviews });
const rival = { type: "maps", rankGroup: 3, cid: "777", title: "Rival Tint", domain: "rival.example", lat: 41.8, lng: -85.4, ratingVotes: 50 };
// Elkhart comes FIRST in the results: the old rule took it.
const checks = [{ keyword: "window tint sturgis", checkedAt: 1, items: [item("9929332833070855033", "Eclipse Elkhart", 1, 41.68, -85.97, 13), item("13050141203741664319", "Eclipse Sturgis", 2, 41.7928, -85.429, 483), rival] }];

const byId = collectBusinesses(checks, { domain: "eclipseautopros.com", cid: "13050141203741664319" });
assert.equal(byId.find((b) => b.isYou)?.reviews, 483, "with the listing id: Sturgis is you");
assert.equal(byId.find((b) => b.cid === "9929332833070855033")?.ownOther, true, "Elkhart is the client's other branch");
const sel = selectBusinesses(byId);
assert.ok(!sel.some((b) => b.cid === "9929332833070855033" && !b.isYou), "and never a competitor");

const byPin = collectBusinesses(checks, { domain: "eclipseautopros.com", lat: 41.7928554, lng: -85.4290076 });
assert.equal(byPin.filter((b) => b.isYou).length, 1, "one you");
assert.equal(byPin.find((b) => b.isYou)?.cid, "13050141203741664319", "no id: the listing nearest the confirmed pin is you");
assert.equal(ownCid(checks, { domain: "eclipseautopros.com", lat: 41.7928554, lng: -85.4290076 }), "13050141203741664319");
assert.ok(isOwnFamily({ cid: "9929332833070855033", domain: "eclipseautopros.com" }, { domain: "eclipseautopros.com", cid: "13050141203741664319" }), "a branch is family: left out of competitor picks");
assert.ok(!isOwnFamily(rival, { domain: "eclipseautopros.com", cid: "13050141203741664319" }));
console.log("  ✓ two listings on one website: the pin's listing is you, the other branch is never you and never a competitor");
console.log("gbp own listing checks passed");
