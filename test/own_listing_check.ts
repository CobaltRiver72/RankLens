// The client's own Google listing read from the daily Google Maps checks (src/lib/client/ownListing.ts): its category and opening
// hours, found by the confirmed listing id, the website or the name; every category nearby businesses use, most common first.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/own_listing_check.ts
import assert from "node:assert/strict";
import { categoriesSeen, compareHours, hoursFromListing, ownListingOf } from "../src/lib/client/ownListing";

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
assert.equal(own.category, "Window tinting service", "the category shown most often");
assert.deepEqual(own.categoryShown, { times: 1, of: 2 });
assert.equal(own.title, "NVS Customs - Window Tinting");
assert.equal(own.hours?.[6].closed, true);
assert.equal(ownListingOf(checks, { domain: "other.example", names: ["Nobody"], cid: null }), null);
assert.deepEqual(categoriesSeen(checks), ["Window tinting service", "Auto window tinting service", "Old category"]);
ok("the client's own listing from the newest check it is in; the categories nearby businesses use, most common first");
assert.deepEqual(own.additionalCategories, ["Old category"], "another category it was shown as goes with the additional ones");
const withExtra = ownListingOf([{ checkedAt: 3, items: [{ type: "maps", rankGroup: 1, title: "NVS", domain: "nvscustoms.com", category: "Window tinting service", additionalCategories: ["Paint protection film service", ""] }] }], { domain: "nvscustoms.com", names: [], cid: null })!;
assert.deepEqual(withExtra.additionalCategories, ["Paint protection film service"]);
// Google shows the category that fits the search: NVS is "Window tinting service" on tint searches, "Car detailing service" on PPF ones.
const nvs = (k: number, cat: string) => ({ checkedAt: k, items: [{ type: "maps", rankGroup: 1, title: "NVS Customs - Window Tinting", domain: "nvscustoms.com", category: cat, additionalCategories: ["Auto window tinting service", cat === "Window tinting service" ? "Car detailing service" : "Window tinting service"] }] });
const mixed = ownListingOf([nvs(1, "Window tinting service"), nvs(2, "Window tinting service"), nvs(3, "Window tinting service"), nvs(9, "Car detailing service")], { domain: "nvscustoms.com", names: [], cid: null })!;
assert.equal(mixed.category, "Window tinting service", "the newest check (a PPF search) does not decide it");
assert.deepEqual(mixed.categoryShown, { times: 3, of: 4 });
assert.deepEqual(mixed.additionalCategories, ["Car detailing service", "Auto window tinting service"]);
ok("the listing's additional categories come with it; the primary is the one Google shows most often (3 of 4), not the newest check's");

// Filling from Google never replaces saved hours silently.
const none = compareHours([], h);
assert.equal(none.empty, true);
assert.equal(none.differs, false, "nothing saved: filling replaces nothing, no warning");
const same = compareHours(h, h);
assert.equal(same.differs, false);
assert.equal(same.empty, false);
const saved = h.map((d) => (d.day === "Saturday" ? { day: "Saturday" as const, opens: "09:00", closes: "17:00" } : d.day === "Sunday" ? { day: "Sunday" as const, opens: "10:00", closes: "12:00" } : d));
const diff = compareHours(saved, h);
assert.equal(diff.differs, true);
assert.deepEqual(diff.differentDays, ["Saturday", "Sunday"]);
assert.deepEqual(diff.days[5], { day: "Saturday", saved: "09:00–17:00", google: "10:00–14:00", same: false });
assert.deepEqual(diff.days[6], { day: "Sunday", saved: "10:00–12:00", google: "Closed", same: false });
const partly = compareHours([{ day: "Monday", opens: "09:00", closes: "17:00" }], h);
assert.equal(partly.differs, true, "a day saved here and missing there differs too");
assert.equal(partly.days[1].saved, "—");
ok("saved hours against Google's, day by day: nothing saved fills quietly; any day that differs is flagged (Saturday 9–5 here, 10–2 on Google)");
console.log("own listing checks passed");
