// The Keyword page's Google history: which stored checks it lists and draws, the computer / phone split, and how a check that did not find the client
// is kept (a "not in the top N" point at the bottom, never dropped). Pure data, nothing spent.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/serp_history_check.ts
import assert from "node:assert/strict";
import type { SerpCheck } from "../src/lib/serp/types";
import { currentSearches, deviceChecks, devicesPresent, failedChecks, historyOf, mapsPoints, notFoundLabel, plotted, positionWords, previousCheck, sinceStart } from "../src/lib/keyword/serpHistory";
import { googleOfCheck } from "../src/views/keyword/derive";
import type { Project } from "../src/lib/db";

const OWN = "shop.example";
const DAY = 86_400_000;
const T0 = Date.parse("2026-09-01T15:00:00Z");

/** A check whose organic results are `domains` in order (rank 1…); the client is in it when `domains` includes OWN. */
function check(id: string, o: { at: number; device?: "desktop" | "mobile"; keyword?: string; domains?: string[]; depth?: number | null; place?: string; error?: string; snippet?: boolean; pack?: number }): SerpCheck {
  const items: SerpCheck["items"] = (o.domains ?? []).map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/` }));
  if (o.snippet) items.push({ type: "featured_snippet", domain: OWN, url: `https://${OWN}/` });
  if (o.pack) items.push({ type: "local_pack", rankGroup: o.pack, domain: OWN, title: "Shop" });
  const row: SerpCheck = { id, projectId: "p1", keyword: o.keyword ?? "window tint alpharetta", locationScope: "local", locationName: o.place ?? "Alpharetta,Georgia,United States", device: o.device ?? "desktop", checkedAt: o.at, items, itemTypes: [...new Set(items.map((i) => i.type))], ...(o.depth === null ? {} : { depth: o.depth ?? 20 }), ...(o.error ? { error: o.error } : {}) };
  return row;
}
const others = (n: number) => Array.from({ length: n }, (_, i) => `rival${i + 1}.example`);
const at = (list: string[], pos: number) => [...list.slice(0, pos - 1), OWN, ...list.slice(pos - 1)];

const rows: SerpCheck[] = [
  check("a", { at: T0, domains: at(others(19), 8) }),
  check("b", { at: T0 + 10 * DAY, domains: at(others(19), 4) }),
  check("c", { at: T0 + 20 * DAY, domains: others(20) }), // looked for in the top 20 and not found
  check("d", { at: T0 + 20 * DAY + 3_600_000, device: "mobile", domains: at(others(19), 11) }),
  check("e", { at: T0 + 30 * DAY, device: "mobile", domains: others(20), depth: 100 }),
  check("f", { at: T0 + 31 * DAY, domains: [], error: "DataForSEO returned no task" }), // failed: nothing came back
  check("g", { at: T0 + 2 * DAY, keyword: "ppf alpharetta", domains: at(others(19), 2) }), // another keyword
  check("h", { at: T0 - 5 * DAY, domains: at(others(9), 6), depth: null }), // from before depth was kept: read 10
  check("i", { at: T0 + 40 * DAY, domains: others(20).slice(0, 5), snippet: true }), // holds the snippet, no organic place
];

const h = historyOf(rows, "Window Tint Alpharetta", OWN);
assert.deepEqual(h.map((c) => c.id), ["i", "e", "d", "c", "b", "a", "h"], "this keyword's checks that answered, newest first; another keyword and the failed one are not here");
assert.equal(failedChecks(rows, "window tint alpharetta"), 1, "the failed check is counted, not listed");
assert.equal(failedChecks(rows, "ppf alpharetta"), 0);
assert.deepEqual(historyOf(rows, "  WINDOW   tint alpharetta ", OWN).map((c) => c.id), h.map((c) => c.id), "the keyword is matched whatever its case and spacing");
console.log("  ✓ the list holds this keyword's checks that answered, newest first (another keyword's and the failed one left out, the failed one counted)");

// device split: a computer line and a phone line, never mixed
assert.deepEqual(devicesPresent(h), ["desktop", "mobile"]);
assert.deepEqual(deviceChecks(h, "desktop").map((c) => c.id), ["h", "a", "b", "c", "i"], "the computer's checks, oldest first");
assert.deepEqual(deviceChecks(h, "mobile").map((c) => c.id), ["d", "e"], "the phone's checks, oldest first");
assert.deepEqual(devicesPresent(historyOf(rows, "ppf alpharetta", OWN)), ["desktop"], "a keyword on one device draws one line");
console.log("  ✓ computer and phone are two series; a one-device keyword has one");

// where the client stood, and the not-found handling
const by = Object.fromEntries(h.map((c) => [c.id, c]));
assert.equal(by.a.position, 8);
assert.equal(by.b.position, 4);
assert.equal(by.d.position, 11);
assert.equal(by.c.position, null, "looked for in the top 20 and not found: a position of null, not a missing point");
assert.equal(plotted(by.c), null);
assert.equal(by.i.position, null, "a snippet with no organic place");
assert.equal(by.i.snippet, true);
assert.equal(plotted(by.i), 1, "a featured snippet is drawn at #1");
assert.equal(positionWords(by.c), "Not in the top 20");
assert.equal(positionWords(by.e), "Not in the top 100");
assert.equal(positionWords(by.a), "#8");
assert.equal(positionWords(by.i), "Featured snippet");
assert.equal(by.h.depth, 10, "a check from before depth was kept read 10");
assert.equal(by.e.depth, 100);
assert.equal(historyOf(rows, "window tint alpharetta", null)[0].position, null, "no website to match: nothing is claimed");
console.log("  ✓ a check that did not find the client keeps its place in the history: position null, 'Not in the top N' with its own depth");

// the label at the bottom of the chart
assert.equal(notFoundLabel(h.filter((c) => c.device === "desktop")), "Not in the top 20", "one not-found check: its depth");
assert.equal(notFoundLabel(h), "Not found", "a top-20 and a top-100 check both lost it: the label does not pick one depth (each point's tooltip says its own)");
assert.equal(notFoundLabel(h.filter((c) => ["c", "e"].includes(c.id))), "Not found");
assert.equal(notFoundLabel(h.filter((c) => ["a", "b"].includes(c.id))), null, "nothing lost: no strip");
console.log("  ✓ the bottom label: 'Not in the top N' when they share a depth, 'Not found' when they do not, none when nothing was lost");

// range
const start = T0 + 25 * DAY;
assert.deepEqual(sinceStart(h, start).map((c) => c.id), ["i", "e"]);
assert.equal(sinceStart(h, null).length, h.length);

// previous check of the same search (keyword, place, device)
assert.equal(previousCheck(h, by.b)?.id, "a");
assert.equal(previousCheck(h, by.e)?.id, "d", "the phone's check before, never the computer's");
assert.equal(previousCheck(h, by.h), null, "the first check has none");
const movedPlace = check("j", { at: T0 + 50 * DAY, domains: at(others(19), 3), place: "Roswell,Georgia,United States" });
const h2 = historyOf([...rows, movedPlace], "window tint alpharetta", OWN);
assert.equal(previousCheck(h2, h2[0]), null, "another place is another search");

// Check again: each device's newest search, as it was last run
const cur = currentSearches([...rows, movedPlace], "window tint alpharetta");
assert.deepEqual(cur.map((c) => c.id).sort(), ["e", "j"], "the newest good check per device (a failed one is never re-run from); the old place is not revived");
assert.deepEqual(currentSearches(rows, "window tint alpharetta", ["desktop"]).map((c) => c.id), ["i"], "a keyword checked on a computer only re-runs the computer's search");
assert.deepEqual(currentSearches(rows, "window tint alpharetta", ["mobile"]).map((c) => c.id), ["e"]);
assert.deepEqual(currentSearches(rows.filter((r) => r.device === "desktop"), "window tint alpharetta", ["mobile"]).map((c) => c.id), ["i"], "set to a phone but only a computer check stored: that check, not nothing");
assert.deepEqual(currentSearches(rows, "no such keyword"), []);
console.log("  ✓ Check again re-runs each device's newest search (place and depth as last run), never an old place or another keyword");

// Maps: found checks only
const id = { domain: OWN, names: ["Shop"], cid: null };
const maps = mapsPoints(
  [
    { id: "m2", checkedAt: T0 + 5 * DAY, depth: 100, location: "Alpharetta", items: [{ type: "maps", rankGroup: 1, domain: "rival.example" }, { type: "maps", rankGroup: 2, domain: OWN }] },
    { id: "m1", checkedAt: T0, depth: 100, location: "Alpharetta", items: [{ type: "maps", rankGroup: 1, domain: "rival.example" }] },
  ],
  id,
);
assert.deepEqual(maps.map((m) => [m.id, m.position]), [["m2", 2]], "a map check that did not find the client is left out (the legend says so)");

// the check read the way "Google results now" reads the latest
const project = { id: "p1", name: "Shop", domain: OWN, createdAt: 1, updatedAt: 1 } as unknown as Project;
const g = googleOfCheck(project, by.b.row, by.a.row);
assert.equal(g.position, 4);
assert.equal(g.previous, 8, "the move since the check before");
assert.equal(g.device, "desktop");
assert.equal(g.check?.depth, 20);
const gp = googleOfCheck(project, check("k", { at: T0, domains: at(others(19), 3), pack: 2 }), null);
assert.equal(gp.pack, 2, "the 3-pack position");
assert.equal(gp.packShown, true);
assert.equal(gp.previous, undefined, "a first check has no move");
assert.equal(googleOfCheck(project, by.c.row, null).position, null, "not found stays not found");
console.log("  ✓ an older check is read the way the latest is: position, move since the check before, 3-pack");

console.log("serp history checks passed");
