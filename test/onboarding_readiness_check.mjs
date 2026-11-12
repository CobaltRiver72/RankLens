// "Tracking first" readiness (docs/ONBOARDING-PLAN.md Part 1): the 14 items, measured from stored data on a SEEDED vault and stores (fakes of the
// market, AI, Search Console and report stores: the same calls onboardingStatus.mjs makes). One fully set-up client, then each item broken in turn
// so the right item goes missing; "switched on" without a stored result is "waiting for the first result"; no location pages = City keywords not
// needed; Google Analytics is recommended and never blocks; Kalraj's override unlocks without making it ready.
//
// Run: node test/onboarding_readiness_check.mjs
import assert from "node:assert/strict";
import { createOnboardingStatus } from "../server/onboardingStatus.mjs";
import { computeReadiness, ITEM_KEYS } from "../src/lib/onboarding/readiness.ts";
import { OPEN_WORK_KINDS, isLockedWorkKind } from "../src/lib/onboarding/lock.ts";
import { WORK_KINDS } from "../src/lib/work/types.ts";
import { describeState, lockedAgainState, normalizeOnboarding, recordedState, unlockedState } from "../src/lib/onboarding/state.ts";

const NOW = Date.parse("2026-10-23T12:00:00Z");
const clone = (x) => structuredClone(x);

// --- a fully set-up client -------------------------------------------------------------------------------------------------------------
const KW = ["ceramic coating alpharetta", "window tint alpharetta", "ppf alpharetta", "ceramic coating roswell", "window tint roswell"];
const PROJECT = {
  id: "p-ready",
  name: "Ready Detailing",
  gscProperty: "sc-domain:ready.invalid",
  startedOn: "2026-06-29",
  homePoint: { lat: 34, lng: -84, source: "gbp", confirmedAt: 1 },
  rankSchedule: { cadence: "weekly", depth: 20 },
  mapsSchedule: { on: true },
  mapGrid: { scheduled: [{ keyword: "ceramic coating alpharetta", cadence: "weekly" }] },
  gbpTracking: { on: true, since: 1 },
  aiPrompts: [{ id: "a", text: "best ceramic coating in alpharetta", active: true }],
  aiTracking: { on: true, keywords: true, tier: "core", platforms: ["chatgpt"], cadence: "weekly", starredDaily: false, apiPromptLimit: 5 },
  keywordVolumes: { on: true },
  competitorDomains: ["rival.invalid"],
  ga4: { propertyId: "properties/1" },
  createdAt: 1,
  updatedAt: 1,
};
const SERVICES = [
  { id: "s1", projectId: "p-ready", name: "Ceramic Coating", url: "https://ready.invalid/ceramic-coating/", core: true, mainKeyword: "ceramic coating alpharetta" },
  { id: "s2", projectId: "p-ready", name: "Window Tinting", url: "https://ready.invalid/window-tinting/", core: true, mainKeyword: "window tint alpharetta" },
  { id: "s3", projectId: "p-ready", name: "Paint Correction", url: "https://ready.invalid/paint-correction/" },
];
const trk = (q, extra = {}) => ({ id: `p-ready|${q}`, projectId: "p-ready", query: q, status: "active", addedAt: 1, location: "Alpharetta,Georgia,United States", ...extra });
const KEYWORDS = [
  trk("ceramic coating alpharetta", { mapCompetitors: [{ name: "A" }] }),
  trk("window tint alpharetta", { mapCompetitors: [{ name: "B" }] }),
  trk("ppf alpharetta"),
  trk("ceramic coating roswell", { pageUrl: "https://ready.invalid/service-areas/roswell/", tags: ["location"] }),
  trk("window tint roswell", { pageUrl: "https://ready.invalid/service-areas/roswell/", tags: ["location"] }),
];
const SITE_PAGES = [{ id: "sp1", projectId: "p-ready", urlKey: "ready.invalid/service-areas/roswell", url: "https://ready.invalid/service-areas/roswell/", kind: "location" }];

function world(over = {}) {
  const w = {
    project: clone(PROJECT),
    services: clone(SERVICES),
    keywords: clone(KEYWORDS),
    sitePages: clone(SITE_PAGES),
    // The store keys a check by keyword, the place in lower case, and device (marketStore.lastChecked): the keyword's current place and devices are read from these.
    organic: new Map(KW.map((k) => [`${k}|alpharetta,georgia,united states|desktop`, { at: 1, depth: k.includes("roswell") ? 50 : 20 }])), // city keywords were live-checked at depth 50
    maps: new Map(KW.map((k) => [`${k}|alpharetta,georgia,united states|desktop`, { at: 1, depth: 100 }])),
    volumes: KW.map((k) => ({ keyword: k })),
    scans: [{ keyword: "ceramic coating alpharetta", scans: 2, lastImportedAt: null }],
    profiles: 6,
    aiDone: 40,
    aiKwDone: 12,
    gscTracked: true,
    gscFirst: "2025-12-11",
    baselines: { "p-ready": "2026-06-29" },
    ...over,
  };
  return w;
}

function build(w) {
  const market = {
    lastChecked: (_p, kind) => (kind === "maps" ? w.maps : w.organic),
    volumesOf: () => w.volumes,
    scanKeywords: () => w.scans,
    db: { prepare: () => ({ get: () => ({ n: w.profiles }) }) },
    latestProfiles: () => ({}),
  };
  const ai = { status: () => ({ counts: { done: w.aiDone + w.aiKwDone } }), keywordStatus: () => ({ counts: { done: w.aiKwDone } }) };
  return createOnboardingStatus({
    vault: { read: async () => ({ tables: { project: [w.project], servicePage: w.services, trackedKeyword: w.keywords, sitePage: w.sitePages } }) },
    market: () => market,
    ai: () => ai,
    gsc: () => ({ isTracked: () => w.gscTracked, coverage: () => ({ firstDay: w.gscFirst }), info: () => ({}) }),
    reports: () => ({ baselineDates: () => w.baselines }),
    now: () => NOW,
  });
}
const statusOf = async (w) => build(w).status("p-ready", { fresh: true });
const by = (s, key) => s.items.find((i) => i.key === key);

// --- 1. the fully set-up client is ready --------------------------------------------------------------------------------------------------
{
  const s = await statusOf(world());
  assert.equal(s.items.length, 14, "the plan's 14 items");
  assert.deepEqual(s.items.map((i) => i.key), [...ITEM_KEYS]);
  assert.equal(s.ready, true, `ready; missing: ${JSON.stringify(s.missing)}`);
  assert.equal(s.locked, false);
  assert.equal(s.doneCount, 14);
  for (const i of s.items) assert.equal(i.status, "done", `${i.key}: ${i.detail}`);
  for (const i of s.items) assert.ok(i.label && i.detail && typeof i.n === "number" && i.setup?.view, `${i.key} has a label, a detail and a place to set it up`);
  // costs come from the screens' own helpers and only for switches that are on
  assert.ok(by(s, "rankings").monthlyCost > 0 && by(s, "maps").monthlyCost > 0 && by(s, "grid").monthlyCost > 0 && by(s, "gbp").monthlyCost > 0, "switches that are on carry a monthly cost");
  assert.equal(by(s, "gsc").monthlyCost, undefined, "Search Console is free");
  console.log("  ✓ a set-up client reads Ready, 14 of 14, each item done, with the monthly cost of each switch");
}

// --- 2. each item broken in turn ---------------------------------------------------------------------------------------------------------
const BREAKS = [
  ["gsc", "Search Console not connected", (w) => (w.project.gscProperty = undefined), "missing"],
  ["gsc", "Search Console connected but no day stored", (w) => (w.gscFirst = null), "waiting_first_data"],
  ["start", "no start date", (w) => ((w.project.startedOn = undefined), (w.project.startedAt = undefined)), "missing"],
  ["start", "start date but no baseline yet", (w) => (w.baselines = {}), "waiting_first_data"],
  ["pin", "pin suggested, not confirmed", (w) => (w.project.homePoint.confirmedAt = undefined), "missing"],
  ["services", "no Core service", (w) => w.services.forEach((s) => (s.core = false)), "missing"],
  ["services", "a Core service without a main keyword", (w) => (w.services[0].mainKeyword = undefined), "missing"],
  ["rankings", "schedule off", (w) => (w.project.rankSchedule = { cadence: "off" }), "missing"],
  ["rankings", "a tracked keyword has no first check", (w) => w.organic.delete("ppf alpharetta|alpharetta,georgia,united states|desktop"), "waiting_first_data"],
  ["rankings", "the main keyword is not tracked", (w) => (w.keywords = w.keywords.filter((k) => k.query !== "window tint alpharetta")), "missing"],
  ["maps", "Maps off", (w) => (w.project.mapsSchedule = { on: false }), "missing"],
  ["maps", "Maps on, no result stored", (w) => w.maps.clear(), "waiting_first_data"],
  ["maps", "a tracked keyword has no Maps result yet (407, 2026-11-02)", (w) => w.maps.delete("ppf alpharetta|alpharetta,georgia,united states|desktop"), "waiting_first_data"],
  ["cities", "location pages, no city keywords", (w) => (w.keywords = w.keywords.filter((k) => !k.tags?.includes("location"))), "missing"],
  ["cities", "city keywords filed but none tracked", (w) => w.keywords.forEach((k) => k.tags?.includes("location") && (k.status = "retired")), "missing"],
  ["cities", "city keywords tracked but never live-checked at depth 50", (w) => w.keywords.filter((k) => k.tags?.includes("location")).forEach((k) => w.organic.set(`${k.query}|alpharetta,georgia,united states|desktop`, { at: 1, depth: 20 })), "missing"],
  ["competitors", "no website competitors", (w) => (w.project.competitorDomains = []), "missing"],
  ["competitors", "no map competitors on a main keyword", (w) => (w.keywords[1].mapCompetitors = []), "missing"],
  ["grid", "nothing scheduled on the grid", (w) => (w.project.mapGrid = {}), "missing"],
  ["grid", "scheduled, no scan stored", (w) => (w.scans = []), "waiting_first_data"],
  ["gbp", "Business Profile tracking off", (w) => (w.project.gbpTracking = { on: false }), "missing"],
  ["gbp", "on, nothing read yet", (w) => (w.profiles = 0), "waiting_first_data"],
  ["ai", "no prompts", (w) => (w.project.aiPrompts = []), "missing"],
  ["ai", "AI tracking off", (w) => (w.project.aiTracking = { ...w.project.aiTracking, on: false }), "missing"],
  ["ai", "AI on, no answers yet", (w) => ((w.aiDone = 0), (w.aiKwDone = 12)), "waiting_first_data"],
  ["aiKeywords", "AI per keyword off", (w) => (w.project.aiTracking = { ...w.project.aiTracking, keywords: false }), "missing"],
  ["aiKeywords", "AI per keyword on, no answers yet", (w) => (w.aiKwDone = 0), "waiting_first_data"],
  ["demand", "volumes off and none stored", (w) => ((w.project.keywordVolumes = { on: false }), (w.volumes = [])), "missing"],
  ["demand", "volumes for only some tracked keywords", (w) => (w.volumes = w.volumes.slice(0, 2)), "waiting_first_data"],
];
for (const [key, what, mutate, want] of BREAKS) {
  const w = world();
  mutate(w);
  const s = await statusOf(w);
  const it = by(s, key);
  assert.equal(it.status, want, `${what}: ${key} should be ${want}, was ${it.status} (${it.detail})`);
  assert.equal(s.ready, false, `${what}: not ready`);
  assert.ok(s.missing.some((m) => m.key === key), `${what}: ${key} is in missing[]`);
  assert.ok(s.message.startsWith("Tracking isn't ready for Ready Detailing: missing "), s.message);
  assert.ok(s.message.includes(it.label), `${what}: the message names ${it.label}`);
  assert.equal(s.locked, true, `${what}: locked`);
  const others = s.items.filter((i) => i.key !== key && i.status !== "done");
  // breaking one item must not break unrelated ones (a keyword losing a check also changes demand/cities only where they depend on it)
  assert.ok(others.length <= 2, `${what}: only related items change (${others.map((i) => i.key)})`);
}
console.log(`  ✓ ${BREAKS.length} broken setups each name the right item as missing or waiting for its first result`);

// --- 3. City keywords: not needed without location pages; Google Analytics never blocks --------------------------------------------------
{
  const w = world({ sitePages: [] });
  w.keywords = w.keywords.filter((k) => !k.tags?.includes("location"));
  const s = await statusOf(w);
  assert.equal(by(s, "cities").status, "not_needed");
  assert.equal(s.ready, true, "no location pages: city keywords are not needed");
  assert.equal(s.doneCount, 14, "not_needed counts as satisfied");
  const w2 = world();
  w2.project.ga4 = undefined;
  const s2 = await statusOf(w2);
  assert.equal(by(s2, "ga4").status, "missing");
  assert.equal(by(s2, "ga4").required, false);
  assert.equal(s2.ready, true, "Google Analytics is recommended, not required");
  assert.equal(s2.doneCount, 13);
  assert.equal(s2.locked, false);
  console.log("  ✓ City keywords are not needed without location pages; Google Analytics is recommended and never blocks");
}

// --- 4. a retired (filed, not tracked) keyword is not tracking ------------------------------------------------------------------------------
{
  const w = world();
  w.keywords.push(trk("brand new filed keyword", { status: "retired" }));
  const s = await statusOf(w);
  assert.equal(s.ready, true, "a filed keyword with no check does not hold up readiness: filing never tracks");
  console.log("  ✓ a filed keyword (not tracked) does not count against rankings");
}

// --- 5. the override: unlocks, never makes it ready; a reason is required; the lock re-arms -----------------------------------------------
{
  const w = world();
  w.project.gscProperty = undefined; // not ready
  assert.equal((await statusOf(w)).locked, true);
  assert.throws(() => unlockedState(w.project.onboarding, { by: "Kalraj", reason: "  ", missing: [], now: NOW }), /reason is required/);
  w.project.onboarding = unlockedState(undefined, { by: "Kalraj", reason: "June release mid-flight", missing: ["Search Console"], now: NOW });
  const s = await statusOf(w);
  assert.equal(s.ready, false, "an unlock does not make tracking ready");
  assert.equal(s.unlocked, true);
  assert.equal(s.locked, false, "unlocked: the lock is off");
  assert.deepEqual(s.override, { by: "Kalraj", at: NOW, reason: "June release mid-flight", missingAtUnlock: ["Search Console"] });
  const lock = await build(w).lock("p-ready");
  assert.equal(lock.locked, false);
  assert.equal(lock.unlocked, true);
  // "Lock again"
  w.project.onboarding = lockedAgainState(w.project.onboarding, { by: "Kalraj", now: NOW + 1 });
  assert.equal((await statusOf(w)).locked, true);
  assert.equal(normalizeOnboarding(w.project.onboarding).overrideLog.length, 2, "an unlock and a lock are both kept");
  // an override without a reason (hand-edited) does not count
  w.project.onboarding = { override: { by: "Kalraj", at: 1, reason: "", missingAtUnlock: [] } };
  assert.equal((await statusOf(w)).locked, true, "no reason, no unlock");
  console.log("  ✓ Unlock anyway needs a reason, lifts the lock without making tracking ready, and Lock again re-arms it");
}

// --- 6. phase and gates: what onboarding_set records, and that it can never touch the override ----------------------------------------------
{
  const unlocked = unlockedState(undefined, { by: "Kalraj", reason: "because", missing: [], now: NOW });
  const next = recordedState(unlocked, { phase: 4, status: "waiting_for_kalraj", note: "table shown", gate: { n: 4, decision: "approved the keyword table", by: "Kalraj", costUsd: 1.05 } }, NOW + 5);
  assert.equal(next.phase, 4);
  assert.equal(next.phases["4"].status, "waiting_for_kalraj");
  assert.equal(next.gates["4"].by, "Kalraj");
  assert.deepEqual(next.override, unlocked.override, "recording a phase keeps the override exactly");
  assert.throws(() => recordedState(undefined, { phase: 13 }, NOW), /0 to 12/);
  assert.throws(() => recordedState(undefined, { gate: { n: 4, decision: "ok", by: "Claude" } }, NOW), /not Claude/);
  assert.throws(() => recordedState(undefined, { gate: { n: 11, decision: "ok", by: "Kalraj" } }, NOW), /1 to 10/);
  assert.throws(() => recordedState(undefined, { status: "done" }, NOW), /needs a phase/);
  const d = describeState(next);
  assert.equal(d.phases.length, 13);
  assert.equal(d.gates.length, 10);
  assert.equal(d.gates.find((g) => g.n === 4).decided, true);
  assert.equal(d.gates.find((g) => g.n === 5).decided, false);
  // and it shows in the status the API gives
  const w = world();
  w.project.onboarding = next;
  const s = await statusOf(w);
  assert.equal(s.phase, 4);
  assert.equal(s.gates.find((g) => g.n === 4).decision, "approved the keyword table");
  console.log("  ✓ phase and gate decisions are recorded and read back; a gate is never decided by Claude; the override is carried untouched");
}

// --- 7. the work-kind split ----------------------------------------------------------------------------------------------------------
{
  const locked = WORK_KINDS.filter((k) => isLockedWorkKind(k.key)).map((k) => k.key);
  const open = WORK_KINDS.filter((k) => !isLockedWorkKind(k.key)).map((k) => k.key);
  for (const k of ["entity", "schema", "title-meta", "new-page", "blog", "gmb-post", "gmb-categories", "outreach", "guest-post", "link-purchase", "pr", "citation", "citations-campaign"]) assert.ok(locked.includes(k), `${k} is locked`);
  for (const k of ["indexing", "redirect", "speed", "sitemap", "canonical", "monthly-report", "client-call", "audit", "force-index", "disavow"]) assert.ok(open.includes(k), `${k} stays open`);
  for (const k of OPEN_WORK_KINDS) assert.ok(WORK_KINDS.some((x) => x.key === k), `${k} is a real work kind`);
  assert.equal(isLockedWorkKind("a-kind-added-later"), true, "a new kind is locked until it is placed");
  console.log(`  ✓ work kinds: ${locked.length} locked (site, Business Profile, links), ${open.length} open (fixes, reports, calls, audits)`);
}

// --- 8. it is fast for the whole portfolio ----------------------------------------------------------------------------------------------------
{
  const w = world();
  const many = Array.from({ length: 40 }, (_, i) => ({ ...clone(PROJECT), id: `p-${i}`, name: `Client ${i}` }));
  const market = {
    lastChecked: () => w.organic,
    volumesOf: () => w.volumes,
    scanKeywords: () => w.scans,
    db: { prepare: () => ({ get: () => ({ n: 3 }) }) },
    latestProfiles: () => ({}),
  };
  let reads = 0;
  const ob = createOnboardingStatus({
    vault: { read: async () => (reads++, { tables: { project: many, servicePage: [], trackedKeyword: [], sitePage: [] } }) },
    market: () => market,
    ai: () => ({ status: () => ({ counts: { done: 3 } }), keywordStatus: () => ({ counts: { done: 1 } }) }),
    gsc: () => ({ isTracked: () => true, coverage: () => ({ firstDay: "2026-01-01" }) }),
    reports: () => ({ baselineDates: () => ({}) }),
    now: () => NOW,
  });
  const t0 = Date.now();
  const rows = await ob.summary({ fresh: true });
  const dt = Date.now() - t0;
  assert.equal(rows.length, 40);
  assert.equal(reads, 1, "one vault read for the whole portfolio");
  assert.ok(rows.every((r) => r.ready === false && r.total === 14 && r.doneCount >= 0 && Array.isArray(r.missing)));
  await ob.summary();
  assert.equal(reads, 1, "the second summary is served from memory");
  assert.ok(dt < 2000, `40 clients in ${dt} ms`);
  console.log(`  ✓ 40 clients read in ${dt} ms with one vault read, then served from memory`);
}

// --- 9. the pure rule on its own ------------------------------------------------------------------------------------------------------------
{
  const r = computeReadiness({
    gsc: { property: false, tracked: false, firstDay: null },
    start: { day: "", baseline: false },
    pin: { confirmed: false, suggested: false },
    services: [],
    keywords: [],
    rank: { on: false },
    maps: { on: false, results: 0 },
    cities: { locationPages: 0, filed: 0, tracked: 0, trackedChecked: 0, qualified: 0 },
    competitorDomains: 0,
    grid: { scheduled: 0, scans: 0 },
    gbp: { on: false, reads: 0 },
    ai: { prompts: 0, on: false, answers: 0 },
    aiKeywords: { on: false, answers: 0 },
    volumes: { on: false },
    ga4: false,
  });
  assert.equal(r.ready, false);
  assert.equal(r.missing.length, 12, "an empty client misses the 12 required items (cities not needed, Google Analytics recommended)");
  assert.equal(r.doneCount, 1, "only City keywords (not needed) counts");
  console.log("  ✓ an empty client misses 12 required items; City keywords are not needed and Google Analytics does not block");
}

// --- 4. Google Maps lists no businesses for a grid keyword: an answer, not a wait (src/lib/grid/noResults.ts) -----------------------------------
{
  const T = Date.parse("2026-10-20T12:00:00Z");
  // The ONE scheduled keyword has no businesses on Maps: nothing will ever arrive by waiting, so a person is told to pick another keyword.
  const only = await statusOf(world({ scans: [{ keyword: "ceramic coating alpharetta", scans: 0, lastImportedAt: null, lastNoResultsAt: T }] }));
  assert.equal(by(only, "grid").status, "missing");
  assert.match(by(only, "grid").detail, /^Pick a grid keyword that shows on Maps: Google Maps lists no businesses for "ceramic coating alpharetta" \(checked 20 Oct\)/);
  assert.equal(only.ready, false);
  // One of two scheduled keywords has no businesses, the other is scanned: done, with the answer said (no "still waiting" for it).
  const two = world({ scans: [{ keyword: "ceramic coating alpharetta", scans: 0, lastImportedAt: null, lastNoResultsAt: T }, { keyword: "window tint alpharetta", scans: 1, lastImportedAt: null }] });
  two.project.mapGrid = { scheduled: [{ keyword: "ceramic coating alpharetta", cadence: "weekly" }, { keyword: "window tint alpharetta", cadence: "weekly" }] };
  const mixed = await statusOf(two);
  assert.equal(by(mixed, "grid").status, "done", by(mixed, "grid").detail);
  assert.match(by(mixed, "grid").detail, /No Maps results for "ceramic coating alpharetta" \(checked 20 Oct\); not scanned again for 90 days\./);
  // One with no businesses, the other not scanned yet: still waiting, but only for the other one.
  const wait = world({ scans: [{ keyword: "ceramic coating alpharetta", scans: 0, lastImportedAt: null, lastNoResultsAt: T }] });
  wait.project.mapGrid = { scheduled: [{ keyword: "ceramic coating alpharetta", cadence: "weekly" }, { keyword: "window tint alpharetta", cadence: "weekly" }] };
  const w2 = await statusOf(wait);
  assert.equal(by(w2, "grid").status, "waiting_first_data");
  assert.match(by(w2, "grid").detail, /0 of 2 scheduled keywords have a scan \(1 with no Maps results\); window tint alpharetta still waiting/);
  console.log("  ✓ grid: every scheduled keyword empty on Maps = pick another keyword (not a wait); some empty = answered, said in words; the rest still wait");
}

console.log("onboarding readiness checks passed");
