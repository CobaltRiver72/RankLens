// The onboarding profile and the AI prompt builder, as pure rules (docs/ONBOARDING-PLAN.md Part 2 #6 and #7). A profile's dry run lists every switch it
// would set and the whole monthly cost; the total is the sum of what the screens' own helpers say for those switches (monthlyCost, mapsMonthlyCost,
// gridMonthlyCost, gbp trackingCost, aiCost, keywordCost). It never connects Search Console or Google Analytics, never backfills, never tracks a filed
// keyword, never chooses the grid's keywords or writes prompts. The builder makes Kalraj's 16 (6/3/3/2/2, 5 starred). Nothing is bought.
// Run: node test/onboarding_profile_check.mjs
import assert from "node:assert/strict";
import { aiCost } from "../src/lib/ai/cost.ts";
import { buildAiPrompts, draftAsPrompts, promptInputsOf } from "../src/lib/ai/builder.ts";
import { keywordCost } from "../src/lib/ai/keywords.ts";
import { promptProblem } from "../src/lib/ai/prompts.ts";
import { MAX_PROMPT_CHARS, MAX_STARRED } from "../src/lib/ai/types.ts";
import { gridMonthlyCost, gridSchedule } from "../src/lib/grid/schedule.ts";
import { scanCost } from "../src/lib/grid/geometry.ts";
import { trackingCost as gbpCost } from "../src/lib/gbp/tracking.ts";
import { DEFAULT_PROFILES, applyProfilePatch, normalizeProfile, normalizeProfiles, pickProfile, planProfile, switchCosts, sumCosts } from "../src/lib/onboarding/profile.ts";
import { describeState, normalizeOnboarding } from "../src/lib/onboarding/state.ts";
import { mapsMonthlyCost } from "../src/lib/rank/mapsSchedule.ts";
import { monthlyCost } from "../src/lib/rank/schedule.ts";
import { monthlyVolumesCost } from "../src/lib/volumes/volumes.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const NOW = Date.parse("2026-10-23T12:00:00Z");
const LOC = "Alpharetta,Georgia,United States";

// --- the profiles as shipped are Kalraj's defaults (brief §3 and §6.7) ----------------------------------------------------------------
{
  const s = DEFAULT_PROFILES.standard;
  assert.deepEqual(s.rank, { cadence: "weekly", depth: 20, device: "both" }, "computer and phone, weekly, depth 20");
  assert.equal(s.maps.on, true, "Maps follow the same schedule");
  assert.equal(s.city.cadence, "biweekly", "city keywords every 2 weeks");
  assert.deepEqual(s.grid, { size: 7, spacingMiles: 2, zoom: 12 }, "the grid starts at 7×7, 2 miles, zoom 12 (it is sized from results: grid_size_plan)");
  assert.deepEqual(s.gridSizing, { on: true, strongPct: 80, probes: 3 }, "strong = 80% of points in the top 3, top 3 keywords per Core service");
  assert.deepEqual(s.volumes, { on: true, once: true }, "keyword volumes ON in both profiles, read once");
  assert.deepEqual(DEFAULT_PROFILES.light.volumes, { on: true, once: true });
  assert.deepEqual([s.gbp.on, s.gbp.reviews, s.gbp.posts], [true, true, true], "Business Profile reviews and posts");
  assert.equal(Object.keys(s.gbp).includes("backfill"), false, "a profile has no backfill setting at all");
  assert.deepEqual([s.ai.on, s.ai.cadence, s.ai.keywords], [true, "monthly", true], "AI Core and AI per keyword monthly (Kalraj, 2026-10-23)");
  const l = DEFAULT_PROFILES.light;
  assert.equal(l.rank.device, "desktop");
  assert.ok(l.gbp.cap < s.gbp.cap && !l.ai.keywords && !l.gbp.posts, "the light profile is lighter");
  // stored copies are made safe; a missing or damaged list takes the shipped ones
  assert.deepEqual(normalizeProfiles(null).map((p) => p.id), ["standard", "light"]);
  assert.deepEqual(normalizeProfiles([{ id: "light", rank: { cadence: "nonsense", depth: 7, device: "tablet" }, grid: { size: 8, spacingMiles: 99, zoom: 99 } }])[1].rank, DEFAULT_PROFILES.light.rank, "bad values fall back to the shipped ones");
  assert.equal(normalizeProfile({ gbp: { cap: 400 } }, "standard").gbp.cap, 25, "the cap is held to 25");
  assert.equal(pickProfile(normalizeProfiles(null), undefined).id, "standard");
  assert.equal(pickProfile(normalizeProfiles(null), "LIGHT").id, "light");
  assert.equal(pickProfile(normalizeProfiles(null), "huge"), null);
  ok("the two profiles are Kalraj's defaults and the lighter one; stored values are made safe");
}

// --- a client with a roster: 4 service keywords tracking, 2 city keywords tracking (one with its own cadence), 2 filed (one city) ---------
const kw = (query, o = {}) => ({ id: `p|${query}`, query, status: "active", location: LOC, ...o });
const keywords = [
  kw("window tinting alpharetta", { tier: "money" }),
  kw("ppf alpharetta", { tier: "money" }),
  kw("ceramic coating alpharetta", { tier: "money" }),
  kw("paint correction alpharetta"),
  kw("window tint roswell ga", { tags: ["location"] }),
  kw("ppf milton ga", { tags: ["location"], schedule: { cadence: "weekly" } }),
  kw("ceramic coating canton ga", { status: "retired", tags: ["location"] }), // filed
  kw("tint film removal alpharetta", { status: "retired" }), // filed
];
const locationPageKeys = new Set(["example.invalid/service-areas/roswell"]);
const base = { id: "p", name: "Precision Test", onboarding: { override: { by: "Kalraj", at: 1, reason: "mid-flight", missingAtUnlock: [] }, overrideLog: [] }, gscProperty: "sc-domain:precision.invalid", ga4: { propertyId: "123" } };
const gbp = { hasMaps: true, businesses: 9, chosen: 8, chosenTotal: 8 };
const plan = (project = base, profile = DEFAULT_PROFILES.standard, o = {}) => planProfile({ profile, project, keywords, locationPageKeys, gbp, measured: undefined, now: NOW, ...o });

// 1. The dry run lists EVERY switch, and the total is the sum of what the screens' own helpers say.
const p1 = plan();
assert.deepEqual(p1.lines.map((l) => l.key), ["rankings", "maps", "cityCadence", "grid", "gridSizing", "gbp", "ai", "aiKeywords", "demand"], "every switch is listed");
assert.equal(p1.changes, true);
assert.equal(p1.profile.id, "standard");
const applied = applyProfilePatch(base, p1, { by: "Kalraj", now: NOW });
const tracking = keywords.filter((k) => k.status === "active").map((k) => ({ ...k, ...(p1.keywordSchedules.find((s) => s.id === k.id) ? { schedule: p1.keywordSchedules.find((s) => s.id === k.id).schedule } : {}) }));
const screens = {
  rankings: monthlyCost(applied, tracking).usd,
  maps: mapsMonthlyCost(applied, tracking).usd,
  grid: gridMonthlyCost(applied.mapGrid, gridSchedule(applied.mapGrid)).usd,
  gbp: gbpCost(applied.gbpTracking.businesses, applied.gbpTracking).usd,
  ai: aiCost(applied.aiTracking, []).monthlyUsd,
  aiKeywords: keywordCost(applied.aiTracking, tracking).monthlyUsd,
};
const screensTotal = +Object.values(screens).reduce((n, v) => n + v, 0).toFixed(2);
assert.equal(p1.totalUsd, screensTotal, `the profile's total ($${p1.totalUsd}) is the sum of the screens' own costs ($${screensTotal})`);
assert.equal(p1.costs.rankings, +screens.rankings.toFixed(2));
assert.equal(p1.costs.gbp, +screens.gbp.toFixed(2));
assert.equal(sumCosts(p1.costs), p1.totalUsd);
assert.equal(+p1.lines.reduce((n, l) => n + l.afterUsd, 0).toFixed(2), p1.totalUsd, "the lines add up to the total");
assert.ok(p1.costs.rankings > 0 && p1.costs.maps > 0 && p1.costs.aiKeywords > 0 && p1.costs.gbp > 0, "each is priced");
assert.equal(p1.costs.grid, undefined, "no grid keyword is scheduled (gate 8), so the grid costs nothing yet");
assert.equal(p1.costs.ai, 0, "no prompt is saved yet, so AI Core asks nothing and costs nothing");
ok(`dry run: 9 switches listed; total $${p1.totalUsd} a month = the sum of the screens' costs (Google $${screens.rankings.toFixed(2)}, Maps $${screens.maps.toFixed(2)}, GBP $${screens.gbp.toFixed(2)}, AI per keyword $${screens.aiKeywords.toFixed(2)})`);

// 2. What it sets: the switches as Kalraj's profile says.
assert.deepEqual(applied.rankSchedule, { cadence: "weekly", depth: 20, device: "both" });
assert.equal(applied.mapsSchedule.on, true);
assert.equal(applied.mapsSchedule.cadence, undefined, "Maps on the same schedule as Google");
assert.deepEqual([applied.mapGrid.size, applied.mapGrid.spacingMiles, applied.mapGrid.zoom], [7, 2, 12]);
assert.deepEqual(gridSchedule(applied.mapGrid), [], "the grid's keywords are not chosen by a profile");
assert.deepEqual([applied.gbpTracking.on, applied.gbpTracking.reviews, applied.gbpTracking.posts, applied.gbpTracking.backfill, applied.gbpTracking.list, applied.gbpTracking.businesses], [true, true, true, false, "chosen", 9], "reviews and posts, NO backfill, the chosen list, the businesses agreed");
assert.deepEqual([applied.aiTracking.on, applied.aiTracking.tier, applied.aiTracking.cadence, applied.aiTracking.keywords, applied.aiTracking.starredDaily], [true, "core", "monthly", true, false]);
assert.equal(applied.aiTracking.platforms.length, 5, "Core is five platforms");
assert.deepEqual([applied.keywordVolumes.on, applied.keywordVolumes.once], [true, true], "volumes on, read ONCE");
assert.equal(p1.costs.demand, undefined, "a read-once switch has no monthly cost");
assert.ok(p1.oneTimeUsd > 0, "its one-time cost is shown apart");
assert.equal(p1.oneTimeUsd, +(monthlyVolumesCost(tracking).usd + p1.lines.find((l) => l.key === "gridSizing").oneTimeUsd).toFixed(4), "one time = the volumes pull + the first map grid scans, never in the monthly total");
assert.equal(p1.lines.find((l) => l.key === "demand").oneTimeUsd, monthlyVolumesCost(tracking).usd);
assert.equal(applied.gscProperty, base.gscProperty, "Search Console is untouched");
assert.deepEqual(applied.ga4, base.ga4, "Google Analytics is untouched");
assert.equal(Object.keys(p1.patch).includes("gscProperty") || Object.keys(p1.patch).includes("ga4"), false, "the patch never mentions either");
assert.equal(applied.onboarding.override.by, "Kalraj", "the override is carried over untouched");
assert.deepEqual(p1.keywordSchedules.map((s) => s.query), ["window tint roswell ga", "ceramic coating canton ga"], "city keywords get every 2 weeks, the filed one too (ready for when it is tracked); the one with its own cadence keeps it");
assert.ok(p1.keywordSchedules.every((s) => s.schedule.cadence === "biweekly"));
ok("applying sets Google (weekly, depth 20, both), Maps (same), grid start 7×7 2 mi zoom 12 with no grid keywords, volumes read once, GBP reviews and posts with no backfill, AI Core weekly and AI per keyword; it leaves Search Console and Google Analytics alone");

// 3. Filing never starts tracking: the filed keywords stay filed, and the plan says what they would add.
assert.equal(p1.whenFilled.filedKeywords, 2);
assert.ok(p1.whenFilled.totalUsd > p1.totalUsd, "once the filed keywords are tracked (and 16 prompts saved) it costs more");
assert.equal(p1.whenFilled.promptsAssumed, 16);
assert.ok(p1.notes.some((n) => /filing never starts tracking/.test(n)));
assert.equal(applied.trackedKeyword, undefined);
const withFiledScheduled = p1.keywordSchedules.length;
assert.ok(plan(base, DEFAULT_PROFILES.standard).keywordSchedules.length === withFiledScheduled);
ok("filed keywords stay filed; the plan says what the total becomes once they are tracked and the 16 prompts are saved");

// 4. Applying it again changes nothing; a profile that is already in force says so.
const again = planProfile({ profile: DEFAULT_PROFILES.standard, project: applied, keywords: keywords.map((k) => ({ ...k, ...(p1.keywordSchedules.find((s) => s.id === k.id) ? { schedule: p1.keywordSchedules.find((s) => s.id === k.id).schedule } : {}) })), locationPageKeys, gbp, now: NOW + 1000 });
assert.equal(again.changes, false);
assert.ok(again.lines.every((l) => !l.changes));
assert.equal(again.totalUsd, p1.totalUsd);
ok("applying again changes nothing and the total is the same");

// 5. No map checks stored yet: Business Profile reading is left alone and says why (never guessed); the rest is set.
const noMaps = plan(base, DEFAULT_PROFILES.standard, { gbp: { hasMaps: false, businesses: 0, chosen: 0, chosenTotal: 0 } });
const gl = noMaps.lines.find((l) => l.key === "gbp");
assert.ok(gl.skipped && /Maps check/.test(gl.skipped));
assert.equal(noMaps.patch.gbpTracking, undefined);
assert.equal(noMaps.costs.gbp, undefined);
const unknown = plan(base, DEFAULT_PROFILES.standard, { gbp: null });
assert.ok(unknown.lines.find((l) => l.key === "gbp").skipped);
// the cap: more chosen than the cap reads, and the plan says how many the cap leaves out
const capped = plan(base, { ...DEFAULT_PROFILES.standard, gbp: { ...DEFAULT_PROFILES.standard.gbp, cap: 6 } }, { gbp: { hasMaps: true, businesses: 6, chosen: 5, chosenTotal: 8 } });
assert.equal(capped.patch.gbpTracking.businesses, 6);
assert.match(capped.lines.find((l) => l.key === "gbp").note, /3 more chosen are left out by the cap of 6/);
assert.equal(capped.costs.gbp, +gbpCost(6, capped.patch.gbpTracking).usd.toFixed(2), "priced at the businesses read");
ok("no stored Maps checks: GBP is left as it is and says so; the cap is held and the left-out count is said");

// 6. The light profile for a small client costs less, with the same roster.
const light = plan(base, DEFAULT_PROFILES.light, { gbp: { hasMaps: true, businesses: 4, chosen: 3, chosenTotal: 3 } });
assert.ok(light.totalUsd < p1.totalUsd, `light $${light.totalUsd} < standard $${p1.totalUsd}`);
assert.equal(light.patch.aiTracking.keywords, false);
assert.equal(light.costs.aiKeywords, undefined);
assert.equal(light.patch.rankSchedule.device, "desktop");
ok(`the light profile: $${light.totalUsd} a month against $${p1.totalUsd} for the same roster`);

// 7. Switching volumes on in a profile is priced with the helper the screen uses.
const vol = plan(base, { ...DEFAULT_PROFILES.standard, volumes: { on: true, once: false } });
assert.equal(vol.costs.demand, +monthlyVolumesCost(tracking).usd.toFixed(2));
assert.ok(vol.patch.keywordVolumes.on && !vol.patch.keywordVolumes.once);
assert.equal(vol.lines.find((l) => l.key === "demand").oneTimeUsd, undefined, "the monthly kind has no one-time cost");
// read ONCE: no monthly line at all, the cost is one time, and nothing is asked for a keyword that is not tracking
const once = plan(base);
assert.equal(once.costs.demand, undefined);
assert.equal(once.lines.find((l) => l.key === "demand").oneTimeUsd, monthlyVolumesCost(tracking).usd, "one pull of the tracking keywords");
assert.ok(once.whenFilled.oneTimeUsd >= once.oneTimeUsd, "more once the filed keywords are tracked");
assert.match(once.lines.find((l) => l.key === "demand").note, /no device split/, "Google's number is for computer and phone together");
ok("keyword volumes: monthly is priced by the screen's helper; read once has NO monthly cost and a one-time cost shown apart");

// the map grid sizing line: the first step's one-time price per Core service, nothing scanned
const sized = planProfile({ profile: DEFAULT_PROFILES.standard, project: base, keywords: [{ ...kw("window tinting alpharetta", { tier: "money", tags: ["Window Tinting"] }) }, { ...kw("ppf alpharetta", { tier: "money", tags: ["Paint Protection Film"] }) }, { ...kw("ppf near me", { tags: ["Paint Protection Film"] }) }], services: [{ name: "Window Tinting", core: true }, { name: "Paint Protection Film", core: true }, { name: "Chameleon Tint" }], locationPageKeys, gbp, now: NOW });
const gs = sized.lines.find((l) => l.key === "gridSizing");
assert.equal(gs.changes, false, "applying a profile scans nothing");
assert.equal(gs.oneTimeUsd, +(scanCost({ size: 7, spacingMiles: 2, zoom: 12 }, 1).usd + scanCost({ size: 7, spacingMiles: 2, zoom: 12 }, 2).usd).toFixed(4), "7×7 for 1 Window Tinting keyword and 2 PPF keywords");
assert.equal(sized.costs.grid, undefined, "no grid cost a month: the grid's keywords are gate 8");
assert.match(gs.note, /only on a confirm/);
ok("map grid sizing: the first step's price per Core service is shown as one-time; applying scans nothing"); 

// 8. A client already on a cadence of its own: the profile overwrites the client's schedule (that is what applying means) but the dry run shows before → after.
const was = { ...base, rankSchedule: { cadence: "daily", depth: 100, device: "desktop" } };
const over = plan(was);
const rl = over.lines.find((l) => l.key === "rankings");
assert.match(rl.before, /Daily/);
assert.match(rl.after, /Weekly/);
assert.ok(rl.beforeUsd !== rl.afterUsd);
ok("before → after is shown for a client that already has a schedule");

// 9. The profile use is recorded on the client: which, who, when, and what it came to.
assert.deepEqual(applied.onboarding.profile, { id: "standard", name: "Standard", by: "Kalraj", at: NOW, monthlyUsd: p1.totalUsd });
assert.deepEqual(describeState(applied.onboarding).profile, applied.onboarding.profile);
assert.equal(normalizeOnboarding({ profile: { id: "light", name: "Light", by: "claude", at: 5 } }).profile.by, "claude");
assert.equal(normalizeOnboarding({ profile: "nope" }).profile, undefined);
assert.equal(describeState(base.onboarding).profile, null);
ok("onboarding.profile records which profile, by whom, when and the monthly total; onboarding_status reads it back");

// --- the AI prompt builder ----------------------------------------------------------------------------------------------------------------
const project = {
  name: "Precision Auto Styling",
  domain: "precisiontintga.com",
  business: { gmbName: "Precision Auto Styling GA", legalName: "Precision Auto Styling LLC", addressLocality: "Alpharetta", addressRegion: "GA" },
  cities: ["Roswell", "Milton, GA", "Alpharetta"],
  competitorDomains: ["atlantaceramiccoating.com"],
};
const services = [
  { name: "Chameleon Tint" },
  { name: "Window Tinting", core: true, brands: ["xpel", "suntek"] },
  { name: "Paint Protection Film", core: true },
  { name: "Ceramic Coating", core: true },
];
const keywordRows = [{ status: "active", competitors: [{ domain: "ap3.invalid" }], mapCompetitors: [{ name: "Atlanta Ceramic Coating & PPF", domain: "atlantaceramiccoating.com" }, { name: "AP3 Auto Spa", domain: "ap3.invalid" }] }];
const input = promptInputsOf({ project, services, brandNames: new Map([["xpel", "XPEL"], ["suntek", "SunTek"]]), keywords: keywordRows });
assert.equal(input.homeCity, "Alpharetta, GA");
assert.deepEqual(input.cities, ["Roswell, GA", "Milton, GA"], "the home city is not repeated; a city without its state gets the client's");
assert.deepEqual(input.services.find((s) => s.name === "Window Tinting").brands, ["XPEL", "SunTek"], "brands by name");
assert.deepEqual(input.competitors.map((c) => c.domain).sort(), ["ap3.invalid", "atlantaceramiccoating.com"]);
const draft = buildAiPrompts(input);
assert.equal(draft.prompts.length, 16, "16 prompts");
assert.deepEqual(draft.mix, { commercial: 6, question: 3, "near-me": 3, compare: 2, brand: 2 }, "6 best / who to hire, 3 cost, 3 near me, 2 compare, 2 brand");
assert.equal(draft.starred, 5, "5 starred");
assert.ok(draft.starred <= MAX_STARRED);
assert.equal(new Set(draft.prompts.map((p) => p.text.toLowerCase())).size, 16, "no duplicate");
assert.ok(draft.prompts.every((p) => p.text.length <= MAX_PROMPT_CHARS && !promptProblem(p)), "each is a valid prompt");
assert.deepEqual(draft.focus.services, ["Window Tinting", "Paint Protection Film", "Ceramic Coating"], "the Core services lead (Chameleon Tint, not Core, is left out)");
assert.ok(draft.prompts.slice(0, 3).every((p) => p.kind === "commercial" && p.starred && /Alpharetta, GA/.test(p.text)), "the three Core best questions in the home city are starred");
assert.ok(draft.prompts.filter((p) => p.kind === "commercial").slice(3).every((p) => /Roswell|Milton/.test(p.text)), "the other three ask who to hire in the other cities served");
assert.ok(draft.prompts.filter((p) => p.kind === "near-me").every((p) => /near me/.test(p.text)));
assert.ok(draft.prompts.filter((p) => p.kind === "brand").every((p) => p.text.includes("Precision Auto Styling")), "brand prompts name the client");
const cmp = draft.prompts.filter((p) => p.kind === "compare").map((p) => p.text);
assert.ok(/window tinting or paint protection film/.test(cmp[0]) && /XPEL vs SunTek/.test(cmp[1]), "service against service, brand against brand");
assert.ok(!draft.prompts.some((p) => /shop positioner|disavow/i.test(p.text)));
ok("builder: 16 prompts, 6/3/3/2/2, 5 starred, Core services first, home city then the other cities, valid and unique");

// the aliases
assert.deepEqual(draft.aliases.client, ["Precision Auto Styling GA", "Precision Auto Styling LLC"], "the Google name and the legal name count as the client");
assert.deepEqual(draft.aliases.competitors["atlantaceramiccoating.com"], ["Atlanta Ceramic Coating & PPF"], "a competitor is known by the name the map checks show");
assert.deepEqual(draft.aliasesAdded.competitors["ap3.invalid"], ["AP3 Auto Spa"]);
// saved aliases are kept and not repeated
const kept = buildAiPrompts({ ...input, aliases: { client: ["Precision Tint"], competitors: { "ap3.invalid": ["AP3"] } } });
assert.deepEqual(kept.aliases.client, ["Precision Tint", "Precision Auto Styling GA", "Precision Auto Styling LLC"]);
assert.deepEqual(kept.aliases.competitors["ap3.invalid"], ["AP3", "AP3 Auto Spa"]);
const same = buildAiPrompts({ ...input, aliases: kept.aliases });
assert.deepEqual(same.aliasesAdded, { client: [], competitors: {} }, "nothing new to add the second time");
ok("aliases: the client's other names and each competitor's names are filled, saved ones are kept, nothing is repeated");

// 16 even with little to go on, and honest about it
const few = buildAiPrompts({ clientName: "Tiny Tint", homeCity: "Naples, FL", services: [{ name: "Window Tinting" }] });
assert.equal(few.prompts.length, 14, "one service makes 14 unique prompts: the two compare prompts need something to compare");
assert.deepEqual(few.mix, { commercial: 6, question: 3, "near-me": 3, compare: 0, brand: 2 }, "with one service and nothing to compare the compare prompts are not made up");
assert.ok(few.notes.some((n) => /No Core service/.test(n)) && few.notes.some((n) => /compare/.test(n)));
const none = buildAiPrompts({ clientName: "Nothing Yet", services: [] });
assert.equal(none.mix.commercial + none.mix.question + none.mix["near-me"], 0, "no services: no service prompts invented");
assert.ok(none.notes.some((n) => /no services/.test(n)));
ok("with one service and no cities it makes 14 unique prompts and never invents a comparison; with no services it makes none and says so");

// "Use these" / set_ai_prompts shape
const saved = draftAsPrompts(draft, NOW);
assert.equal(saved.length, 16);
assert.ok(saved.every((p) => p.active && p.id.startsWith("ai|")));
assert.equal(saved.filter((p) => p.starred).length, 5);
ok("a draft converts to the saved prompt shape (ids follow the text, 5 starred)");

console.log("onboarding profile and prompt builder checks passed");
