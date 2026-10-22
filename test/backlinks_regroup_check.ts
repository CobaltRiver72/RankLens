// Backlinks regroup (docs/BACKLINKS-PLAN.md step 4): the group switch's address, the redirects from every old tab=, the Links Show switch
// (Sites / Pages / Links) and the one Show spam (N) rule. Pure parts only: src/lib/backlinks/nav.ts, spamView.ts, navHistory.ts.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlinks_regroup_check.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  OLD_BACKLINK_TABS,
  YOUR_TABS,
  WORK_TABS,
  decodePlace,
  encodePlace,
  linksTableFor,
  placeFor,
  placeFromAddress,
  placeOfOldTab,
  placeOfStored,
  placeToAddress,
  showOf,
  withParam,
} from "../src/lib/backlinks/nav";
import { entryFromUrl, entryOf, movedTab, stepOnLoad, urlFor } from "../src/lib/navHistory";
import { showSpamLabel, splitSpam } from "../src/lib/backlinks/spamView";
import { clientFilterKey } from "../src/store/clientFilters";

const ok = (m: string) => console.log(`  ✓ ${m}`);

// --- places ------------------------------------------------------------------------------------------------------------------------------
{
  const s = encodePlace({ group: "yours", tab: "links", params: { show: "sites" } });
  assert.equal(s, "yours/links?show=sites");
  assert.deepEqual(decodePlace(s), { group: "yours", tab: "links", params: { show: "sites" } });
  assert.equal(encodePlace({ group: "work", tab: "queue", params: { show: undefined } }), "work/queue", "an empty param is left out");
  assert.equal(decodePlace("domains"), null, "an old tab name is not a place");
  assert.equal(decodePlace("nope/links"), null, "an unknown group is not a place");
  assert.equal(decodePlace(null), null);
  assert.deepEqual(decodePlace("competitors/links?competitor=a.com&show=sites")?.params, { competitor: "a.com", show: "sites" });
  assert.equal(placeFor("work", "citations"), "work/citations");
  ok("a place round-trips: group, tab and its params");
}

// --- every old tab lands on its new home --------------------------------------------------------------------------------------------------
{
  const OLD = ["overview", "all", "domains", "spam", "anchors", "compare", "page", "redirects", "sources", "broken", "queue"];
  assert.deepEqual(Object.keys(OLD_BACKLINK_TABS).sort(), [...OLD].sort(), "all eleven old tab values have a redirect");
  const expected: Record<string, string> = {
    overview: "yours/overview",
    all: "yours/links?show=links",
    domains: "yours/links?show=sites",
    spam: "yours/spam",
    anchors: "yours/anchors",
    compare: "competitors/overview",
    page: "yours/pages",
    redirects: "yours/fix",
    broken: "yours/fix",
    sources: "work/citations",
    queue: "work/queue",
  };
  for (const [old, to] of Object.entries(expected)) {
    assert.equal(OLD_BACKLINK_TABS[old], to, `${old} → ${to}`);
    // The address an old link carries, as the app reads it (a reload, a bookmark, a link in a new tab)…
    const e = entryFromUrl(`?client=p1&screen=backlinks&tab=${old}`);
    assert.equal(e?.view, "backlinks");
    assert.equal(e?.tab, to, `address tab=${old} opens ${to}`);
    // …a saved history step from before the regroup…
    assert.equal(entryOf({ rl: { view: "backlinks", projectId: "p1", tab: old, focusedPage: null, payload: null } })?.tab, to, `saved step ${old}`);
    // …and the filter-style stored tab.
    assert.equal(encodePlace(placeOfStored(old)!), to);
    assert.equal(movedTab("backlinks", old).tab, to);
  }
  // Every redirect lands on a tab the new page actually has (competitors' is the slot's, checked by its own group).
  const yours = new Set(YOUR_TABS.map((t) => t.id));
  const work = new Set(WORK_TABS.map((t) => t.id));
  for (const to of Object.values(expected)) {
    const p = decodePlace(to)!;
    if (p.group === "yours") assert.ok(yours.has(p.tab as never), `${to} is a Your links tab`);
    if (p.group === "work") assert.ok(work.has(p.tab as never), `${to} is a Work tab`);
  }
  assert.equal(placeOfOldTab("nope"), null);
  assert.equal(movedTab("ai", "all").tab, "all", "only Backlinks' names are redirected");
  ok("every old tab= (11) opens its new home, from an address, a saved step and a stored tab");
}

// --- the address: &group= &tab= and the tab's own choices -------------------------------------------------------------------------------------
{
  const url = urlFor({ projectId: "p1", view: "backlinks", tab: "yours/links?show=sites" });
  const q = new URLSearchParams(url);
  assert.equal(q.get("screen"), "backlinks");
  assert.equal(q.get("group"), "yours");
  assert.equal(q.get("tab"), "links");
  assert.equal(q.get("show"), "sites");
  assert.equal(entryFromUrl(url)?.tab, "yours/links?show=sites", "the address round-trips");
  const c = urlFor({ projectId: "p1", view: "backlinks", tab: "competitors/links?competitor=acme.com" });
  assert.equal(new URLSearchParams(c).get("competitor"), "acme.com");
  assert.equal(entryFromUrl(c)?.tab, "competitors/links?competitor=acme.com", "the competitor picker survives a new tab");
  // A group with no tab opens the group's first tab; the same address minus group still works.
  assert.equal(entryFromUrl("?screen=backlinks&group=work")?.tab, "work/queue");
  assert.equal(entryFromUrl("?screen=backlinks&group=yours")?.tab, "yours/overview");
  assert.equal(entryFromUrl("?screen=backlinks")?.tab, null, "no tab: the screen opens on its own first place");
  // Moving on to another screen takes the backlinks keys out of the address and keeps others'.
  const away = urlFor({ projectId: "p1", view: "ai", tab: "prompts" }, "?code=abc&group=yours&show=sites&competitor=x");
  const aq = new URLSearchParams(away);
  assert.equal(aq.get("code"), "abc");
  assert.equal(aq.get("group"), null);
  assert.equal(aq.get("show"), null);
  assert.equal(aq.get("competitor"), null);
  assert.equal(aq.get("tab"), "prompts");
  // The step restored on load.
  assert.equal(stepOnLoad(null, () => true, "?screen=backlinks&client=p1&tab=domains")?.tab, "yours/links?show=sites");
  assert.deepEqual(placeToAddress("work/queue"), { group: "work", tab: "queue" });
  assert.equal(placeToAddress("domains"), null);
  assert.equal(placeFromAddress((k) => ({ group: "yours", tab: "pages" } as Record<string, string>)[k] ?? null), "yours/pages");
  ok("group, tab, Show and competitor are in the address; other keys are kept; a group alone opens its first tab");
}

// --- Links: the Sites / Pages / Links switch --------------------------------------------------------------------------------------------------
{
  const here = decodePlace("yours/links")!;
  assert.equal(showOf(here), "sites", "Links opens on Sites");
  assert.equal(showOf(decodePlace("yours/links?show=pages")!), "pages");
  assert.equal(showOf(decodePlace("yours/links?show=links")!), "links");
  assert.equal(showOf(decodePlace("yours/links?show=junk")!), "sites", "a stray value is Sites");
  assert.equal(withParam(here, "show", "links"), "yours/links?show=links", "choosing Links writes it into the place");
  assert.equal(withParam(decodePlace("yours/links?show=links")!, "show", "sites"), "yours/links?show=sites");
  assert.equal(linksTableFor("sites"), "sites", "Sites = the linking-sites table (old Domains)");
  assert.equal(linksTableFor("pages"), "page", "Pages = one row per linking page (old All links, One per page)");
  assert.equal(linksTableFor("links"), "none", "Links = every link (old All links, Every link)");
  // The saved filters, views and columns stay under the keys the old tabs used (so they keep working).
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  assert.ok(read("src/views/backlinks/Domains.tsx").includes('"backlinksDomains"'), "Sites keep the Domains tab's saved filters");
  assert.ok(read("src/views/backlinks/Domains.tsx").includes('"backlinksSpam"'), "the Spam tab keeps its own");
  assert.ok(read("src/views/backlinks/AllLinks.tsx").includes('"backlinksLinks"'), "Pages and Links keep All links' saved filters");
  assert.equal(clientFilterKey("backlinksLinks", "p1"), "backlinksLinks@p1", "still kept per client");
  assert.equal(clientFilterKey("backlinksDomains", "p1"), "backlinksDomains@p1");
  ok("Links: Show switch (default Sites, in the place), each Show draws the table it replaced, saved filter keys unchanged");
}

// --- Show spam (N): one rule ----------------------------------------------------------------------------------------------------------------
{
  const rows = [
    { id: "a", why: undefined },
    { id: "b", why: "ahrefs" as const },
    { id: "c", why: "override" as const },
    { id: "d", why: undefined },
    { id: "e", why: "verdict" as const },
  ];
  const off = splitSpam(rows, (r) => r.why, false);
  assert.deepEqual(off.rows.map((r) => r.id), ["a", "d"], "off (the default): spam is left out");
  assert.equal(off.spam, 3, "…and counted");
  const on = splitSpam(rows, (r) => r.why, true);
  assert.deepEqual(on.rows.map((r) => r.id), ["a", "b", "c", "d", "e"], "on: every row stays, in order");
  assert.equal(on.spam, 3, "the count is the same either way");
  assert.deepEqual(splitSpam([], () => undefined, false), { rows: [], spam: 0 });
  assert.equal(showSpamLabel(0), "Show spam (0)");
  assert.equal(showSpamLabel(1234), "Show spam (1,234)");
  ok("Show spam (N): off leaves spam out and counts it; on keeps every row; the label is one string");
}

// --- the words: no Hide / Include spam left on the page --------------------------------------------------------------------------------------------
{
  const base = new URL("../src/views/", import.meta.url);
  const files = ["Backlinks.tsx", ...readdirSync(new URL("backlinks/", base), { recursive: true }).map((f) => `backlinks/${f}`).filter((f) => /\.tsx?$/.test(f))];
  for (const f of files) {
    const text = readFileSync(new URL(f, base), "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    assert.ok(!/["'`>]\s*(Hide|Include) spam|label="(Hide|Include) spam/i.test(text), `${f}: no "Hide spam" / "Include spam" wording`);
  }
  const shell = readFileSync(new URL("Backlinks.tsx", base), "utf8");
  for (const word of ["Your links", "Competitors", "Work"]) assert.ok(readFileSync(new URL("../src/lib/backlinks/nav.ts", import.meta.url), "utf8").includes(`label: "${word}"`), `the switch says ${word}`);
  assert.ok(shell.includes("<Settings") || shell.includes("Settings\n") || shell.includes("SettingsIcon"), "the header has Settings");
  ok("one wording: Show spam (N), no Hide/Include; the switch names the three groups");
}

console.log("backlinks_regroup_check: all passed");
