// The one spam rule engine (src/lib/spam/*; docs/BACKLINKS-PLAN.md §3.1, §4.4): the same verdict for the app and the server/MCP, the same
// reasons and words everywhere, and your own links' "Looks like spam" suggestions: derived, not hidden, Confirm spam becomes your mark,
// Not spam is dismissed (stored apart, never suggested again). Competitors: every rule still hides.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/spam_engine_check.ts
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { buildSpamContext, competitorSpamReason, competitorSpamReasons, markReason, spamVerdict, SPAM_REASON_LABEL, SPAM_REASON_SHORT, type SpamDomainInput } from "../src/lib/spam/engine";
import { ownSpamResult } from "../src/lib/spam/own";
import { REASON_LABEL, quarantineReason } from "../src/lib/backlinks/quarantine";
import { quarantineReason as mcpQuarantineReason } from "../mcp/anchors.mjs";
import { splitSpam } from "../src/lib/backlinks/spamView";
import { confirmSuggestion, dismissSuggestion, dismissedSet, reopenSuggestion } from "../src/lib/backlinks/spamReview";
import { db } from "../src/lib/db";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}

const T = (site: string) => `Before finding SEOExpress.org, running ${site} felt like shooting arrows in the dark without guidance`;
const SALES = "Buy cheap backlinks and guest posts from our high-DR link building agency today";
const d = (domain: string, anchor: string, target = "client.example", extra: Partial<SpamDomainInput> = {}): SpamDomainInput => ({ domain, competitors: [{ domain: target, anchors: [{ anchor }] }], ...extra });
const domains = [
  d("real.example", "Client Detailing"),
  d("net-a.example", T("client.example")),
  d("net-b.example", T("www.client.example")),
  d("net-c.example", T("client.example")),
  d("seo-backlinks-pro.shop", "x"),
  d("pachecker.shop", "y"),
  d("sales.example", SALES),
  d("flagged.example", "naples", "client.example", { spam: 80 }),
  d("ahrefs-said.example", "z"),
  d("toxic.example", "z"),
  d("marked.example", "z"),
  d("cleared.shop", "seo-cleared", "client.example"),
  d("seo-farm.shop", "dismissed"),
];
const ctxOf = (dismissed: string[] = []) =>
  buildSpamContext(domains, { flags: new Map([["marked.example", "spam"], ["cleared.shop", "clean"]]), toxic: ["toxic.example"], ahrefsSpam: ["ahrefs-said.example"], dismissed });

// --- one engine, two sides -------------------------------------------------------------------------------------------------------------------
const comp = Object.fromEntries(domains.map((x) => [x.domain, spamVerdict(x, ctxOf(), "competitor")]));
const own = Object.fromEntries(domains.map((x) => [x.domain, spamVerdict(x, ctxOf(["seo-farm.shop"]), "own")]));
eq(comp["net-a.example"], { reason: "network", tier: "spam" }, "competitor: a template network is spam (hides)");
eq(own["net-a.example"], { reason: "network", tier: "suggested" }, "own: the same site is only SUGGESTED");
eq([comp["marked.example"].reason, own["marked.example"].reason], ["override", "override"], "your mark is the same reason on both sides");
eq([comp["toxic.example"].tier, own["toxic.example"].tier, comp["ahrefs-said.example"].tier, own["ahrefs-said.example"].tier], ["spam", "spam", "spam", "spam"], "your verdict and the API's flag hide on both sides");
eq([comp["cleared.shop"].reason, own["cleared.shop"].reason], [null, null], "your 'not spam' mark beats every rule, both sides");
eq([comp["seo-farm.shop"].tier, own["seo-farm.shop"].tier], ["spam", null], "a dismissed suggestion is never suggested again (own); the competitor side has no dismissals");
eq(
  Object.fromEntries(domains.map((x) => [x.domain, own[x.domain].reason])),
  Object.fromEntries(domains.map((x) => [x.domain, x.domain === "cleared.shop" || x.domain === "seo-farm.shop" || x.domain === "real.example" ? null : comp[x.domain].reason])),
  "the same reason for the same site on both sides (only what is done with it differs)",
);
assert(competitorSpamReason(domains[1], ctxOf()) === "network", "competitorSpamReason is the engine's competitor verdict");
eq([...competitorSpamReasons(domains, { flags: new Map([["marked.example", "spam"], ["cleared.shop", "clean"]]), toxic: ["toxic.example"], ahrefsSpam: ["ahrefs-said.example"] })].sort(), [...Object.entries(comp).filter(([, v]) => v.reason).map(([k, v]) => [k, v.reason])].sort(), "competitorSpamReasons (the call the app hook, the server and the MCP make) = the verdicts, one by one");

// --- the same words everywhere ---------------------------------------------------------------------------------------------------------------
for (const r of ["override", "verdict", "ahrefs"] as const) {
  assert(REASON_LABEL[r].toLowerCase() === SPAM_REASON_LABEL[r].toLowerCase(), `the own-links hover for "${r}" is the engine's sentence`);
  assert(!!SPAM_REASON_SHORT[r], `"${r}" has its short words`);
}
eq(["override", "verdict", "ahrefs", "source", "network", "seo-spam"].map((r) => r in SPAM_REASON_LABEL && r in SPAM_REASON_SHORT), [true, true, true, true, true, true], "every reason has its sentence and its short form");
for (const i of [{ flag: "clean" as const, verdict: "toxic", spamLinks: 3 }, { flag: "spam" as const }, { verdict: "toxic" }, { spamLinks: 2 }, {}]) {
  eq([quarantineReason(i), mcpQuarantineReason(i), markReason(i)], [quarantineReason(i), quarantineReason(i), quarantineReason(i)], `the app's quarantine, the MCP's and the engine's mark rule agree on ${JSON.stringify(i)}`);
}
// The app, the server and the MCP call the one module (no second copy of the rule).
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
for (const f of ["src/lib/market/useCompetitorSpam.ts", "mcp/tools/competitorBacklinks.mjs", "server/competitorLinks.mjs", "mcp/anchors.mjs", "src/lib/backlinks/quarantine.ts"]) assert(/lib\/spam\/(engine|own)/.test(read(f)), `${f} takes the rule from src/lib/spam`);
assert(!/market\/spam/.test(read("server/competitorSpam.mjs").replace(/\/\/.*$/gm, "")), "the server no longer reads the old rule file");
assert(!/SEO_SALES|THROWAWAY_TLD|SITE_CHECKER/.test(read("mcp/tools/competitorBacklinks.mjs") + read("mcp/anchors.mjs") + read("server/competitorSpam.mjs")), "no copy of the text rules outside src/lib/spam");

// --- your links: suggested, not hidden --------------------------------------------------------------------------------------------------------
const L = (domain: string, anchor: string, extra: Record<string, unknown> = {}) => ({ sourceDomainKey: domain, anchor, ...extra });
const links = [
  L("real.example", "Client Detailing"),
  L("net-a.example", T("client.example")),
  L("net-b.example", T("client.example")),
  L("net-c.example", T("client.example")),
  L("seo-backlinks-pro.shop", "x"),
  L("pachecker.shop", "y"),
  L("sales.example", SALES),
  L("api.example", "q", { isSpam: true }),
  L("api.example", "q2"),
  L("toxic.example", "t", { verdict: "toxic" }),
  L("marked.example", "m"),
  L("seo-cleared.shop", "c"),
  L("seo-farm.shop", "dismissed"),
];
const flags = new Map<string, "spam" | "clean">([["marked.example", "spam"], ["seo-cleared.shop", "clean"]]);
const res = ownSpamResult(links, { clientDomain: "client.example", flags, dismissed: ["seo-farm.shop"] });
eq([...res.suggested].sort(), [["net-a.example", "network"], ["net-b.example", "network"], ["net-c.example", "network"], ["pachecker.shop", "seo-spam"], ["sales.example", "seo-spam"], ["seo-backlinks-pro.shop", "seo-spam"]].sort(), "suggestions: a template network, a site-checker name, an SEO-sales anchor, a throwaway name");
eq([...res.marked].sort(), [["api.example", "ahrefs"], ["marked.example", "override"], ["toxic.example", "verdict"]].sort(), "the marks and the API flag are the same three reasons as ever");
assert(![...res.suggested.keys()].some((k) => res.marked.has(k)), "a marked site is never also suggested");
// The lists: a suggestion is NOT hidden by Show spam being off.
const rows = links.map((l) => ({ ...l, spamReason: res.marked.get(l.sourceDomainKey), suggestedSpam: res.suggested.get(l.sourceDomainKey) }));
const off = splitSpam(rows, (r) => r.spamReason, false);
assert(off.rows.length === links.length - 4 && off.spam === 4, "Show spam off: only the 4 links of marked sites leave the list (api ×2, toxic, marked); suggested links stay");
assert(off.rows.filter((r) => r.suggestedSpam).length === 6, "…all 6 suggested links among them, each carrying its reason for the chip");
eq(ownSpamResult(links, { clientDomain: "client.example", flags, dismissed: [] }).suggested.has("seo-farm.shop"), true, "without the dismissal it would be suggested (the rule is the engine's)");
eq(ownSpamResult([L("a.example", "ok")], { clientDomain: "client.example" }).suggested.size, 0, "nothing suggested on ordinary links");
eq(ownSpamResult(links, { clientDomain: "client.example", flags, dismissed: ["seo-farm.shop"], verdictOf: (k) => (k === "real.example" ? "toxic" : null) }).marked.get("real.example"), "verdict", "a verdict from the caller's own lookup marks the site too");

// --- Confirm spam and Not spam, stored apart and sticking ------------------------------------------------------------------------------------
await db.open();
await confirmSuggestion("Seo-Confirm.shop", "seo-spam");
const flag = await db.domainFlag.get("seo-confirm.shop");
assert(flag?.flag === "spam" && /Looks like spam/.test(flag.note ?? ""), "Confirm spam writes YOUR MARK (domainFlag spam, lower-cased key), saying where it came from");
assert((await db.spamReview.count()) === 0, "…and nothing in the suggestions store");
await dismissSuggestion("PaChecker.shop", "seo-spam");
const review = await db.spamReview.get("pachecker.shop");
assert(review?.status === "dismissed" && review.reason === "seo-spam", "Not spam writes a dismissal (spamReview), with the reason it had");
assert(!(await db.domainFlag.get("pachecker.shop")), "…and writes NO global mark: the API's flag and your own judgement are untouched");
eq([...(await dismissedSet())], ["pachecker.shop"], "dismissedSet is what the next read feeds the engine");
const after = ownSpamResult(links, { clientDomain: "client.example", flags: new Map([...flags, ["seo-confirm.shop", "spam" as const]]), dismissed: await dismissedSet() });
assert(!after.suggested.has("pachecker.shop") && after.suggested.has("sales.example"), "after a reload (a fresh read): the dismissed site stays out of the suggestions, the others stay in");
await dismissSuggestion("pachecker.shop");
assert((await db.spamReview.count()) === 1, "answering twice is one answer per site");
await reopenSuggestion("pachecker.shop");
assert((await dismissedSet()).size === 0 && (await db.spamReview.count()) === 1, "taking Not spam back reopens it: the row stays (nothing is deleted)");

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nspam engine checks passed");
