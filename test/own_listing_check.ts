// The client's own Google listing read from the daily Google Maps checks (src/lib/client/ownListing.ts): its category and opening
// hours, found by the confirmed listing id, the website or the name; every category nearby businesses use, most common first.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/own_listing_check.ts
import assert from "node:assert/strict";
import { categoriesSeen, hoursFromListing, ownListingOf } from "../src/lib/client/ownListing";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const week = { mon: [[540, 1020]], tue: [[540, 1020]], wed: [[540, 1020]], thu: [[540, 1020]], fri: [[540, 1020]], sat: [[600, 840]], sun: [] };
const h = hoursFromListing(week)!;
assert.deepEqual(h[0], { day: "Monday", opens: "09:00", closes: "17:00" });
assert.deepEqual(h[5], { day: "Saturday", opens: "10:00", closes: "14:00" });
assert.deepEqual(h[6], { day: "Sunday", closed: true });
assert.equal(hoursFromListing(null), null);
assert.equal(hoursFromListing({ foo: [] } as never), null, "nothing a day name: unreadable, not seven closed days");
ok("Google's hours as the Client page's rows: 9–5 on weekdays, Saturday short, Sunday closed");

const checks = [
  { checkedAt: 1, items: [{ type: "maps", rankGroup: 1, title: "Old Name", domain: "nvscustoms.com", category: "Old category" }] },
  {
    checkedAt: 2,
    items: [
      { type: "maps", rankGroup: 1, title: "Coastal Glass Tinting", domain: "coastalglasstinting.com", category: "Window tinting service" },
      { type: "maps", rankGroup: 2, title: "NVS Customs - Window Tinting", domain: "nvscustoms.com", category: "Window tinting service", workHours: week },
      { type: "maps", rankGroup: 3, title: "Tint World", domain: "tintworld.com", category: "Auto window tinting service" },
    ],
  },
];
const own = ownListingOf(checks, { domain: "nvscustoms.com", names: ["NVS Customs - Window Tinting"], cid: null })!;
assert.equal(own.category, "Window tinting service", "the newest check wins");
assert.equal(own.title, "NVS Customs - Window Tinting");
assert.equal(own.hours?.[6].closed, true);
assert.equal(ownListingOf(checks, { domain: "other.example", names: ["Nobody"], cid: null }), null);
assert.deepEqual(categoriesSeen(checks), ["Window tinting service", "Auto window tinting service", "Old category"]);
ok("the client's own listing from the newest check it is in; the categories nearby businesses use, most common first");
console.log("own listing checks passed");
