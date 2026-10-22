// Where other screens send you in Backlinks → Competitors (Competitors page "See their backlinks", a keyword's "Open in Backlinks"): the place
// string, and the address it becomes (&group=competitors&tab=…&competitor=…) and back. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/competitors_place_check.ts
import assert from "node:assert/strict";
import { competitorsPlace } from "../src/views/backlinks/competitors/place.ts";
import { decodePlace } from "../src/lib/backlinks/nav.ts";
import { entryFromUrl, urlFor } from "../src/lib/navHistory.ts";

assert.equal(competitorsPlace("links", "Rival-One.invalid"), "competitors/links?competitor=rival-one.invalid", "a competitor's Links");
assert.equal(competitorsPlace("links", "https://www.rival-one.invalid/ceramic/"), "competitors/links?competitor=rival-one.invalid", "a URL becomes the bare domain");
assert.equal(competitorsPlace("gap"), "competitors/gap", "no competitor: all of them");
assert.equal(competitorsPlace("gap", "all"), "competitors/gap");
assert.deepEqual(decodePlace(competitorsPlace("spam", "a.com")), { group: "competitors", tab: "spam", params: { competitor: "a.com" } });

// The address a step writes, and the step an address names.
const href = urlFor({ projectId: "p1", view: "backlinks", tab: competitorsPlace("links", "a.com") }, "");
const q = new URLSearchParams(href);
assert.equal(q.get("screen"), "backlinks");
assert.equal(q.get("group"), "competitors");
assert.equal(q.get("tab"), "links");
assert.equal(q.get("competitor"), "a.com");
const back = entryFromUrl(href);
assert.equal(back?.tab, "competitors/links?competitor=a.com", "an address opened in a new tab lands on the same place");
console.log("competitors place check: ok");
