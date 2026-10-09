// The page watch (server/pageFacts.mjs, pageWatchStore.mjs, pageWatch.mjs): what it reads off a page, what counts as a change,
// weekly and polite, robots.txt obeyed, a change becomes an event with before → after. No network: a fake fetcher.
// Run: node test/page_watch_check.mjs
import assert from "node:assert/strict";
import { extractPageFacts, diffFacts, robotsAllows, decodeEntities } from "../server/pageFacts.mjs";
import { openPageWatchStore } from "../server/pageWatchStore.mjs";
import { createFetcher, createPageWatch, hostOfProject, isDue, pagesToWatch, watchUrl, WATCH_UA, WEEK_MS } from "../server/pageWatch.mjs";
import { projectDomain } from "../src/lib/projectDomain.ts";

let n = 0;
const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
const quiet = { log() {}, warn() {} };

const PAGE = (o = {}) => `<!doctype html><html><head>
<title>${o.title ?? "Ceramic Coating Naples FL | So Fresh"}</title>
<meta name="description" content="${o.meta ?? "Pro ceramic coating &amp; paint correction in Naples."}">
<link rel="canonical" href="${o.canonical ?? "/ceramic-coating/"}">
${o.noindex ? '<meta name="robots" content="noindex,follow">' : ""}
<script type="application/ld+json">${JSON.stringify(o.schema ?? { "@context": "https://schema.org", "@graph": [{ "@type": "LocalBusiness", name: "x" }, { "@type": ["Service", "Product"] }] })}</script>
<script>var junk = "words words words words words";</script>
<style>.a{color:red}</style></head>
<body><header><a href="/">Home</a><a href="/about/">About</a></header>
<main><h1>${o.h1 ?? "Ceramic coating in <em>Naples</em>"}</h1>
<p>${"Real words about coating. ".repeat(o.sentences ?? 40)}</p>
${Array.from({ length: o.links ?? 5 }, (_, i) => `<a href="/service-${i}/">s${i}</a>`).join("")}
<a href="https://other.example/x">out</a><a href="#top">top</a><a href="mailto:a@b.c">mail</a><a href="/ceramic-coating/">self</a>
</main><footer><a href="https://www.sofresh.com/contact/">contact</a></footer></body></html>`;

// --- 1. what is read off a page ------------------------------------------------------------------------------------------------
{
  const f = extractPageFacts(PAGE(), "https://www.sofresh.com/ceramic-coating/");
  assert.equal(f.title, "Ceramic Coating Naples FL | So Fresh");
  assert.equal(f.meta, "Pro ceramic coating & paint correction in Naples.", "entities decoded");
  assert.equal(f.h1, "Ceramic coating in Naples", "tags inside the H1 are dropped");
  assert.equal(f.h1Count, 1);
  assert.equal(f.canonical, "https://www.sofresh.com/ceramic-coating/", "resolved against the page");
  assert.deepEqual(f.schema, ["LocalBusiness", "Product", "Service"], "JSON-LD @type from @graph and arrays, sorted");
  assert.ok(f.words >= 150 && f.words < 180, `words of <main> only, not scripts or the header: ${f.words}`);
  // Distinct internal pages: 5 services + home + about + contact (www counts as the same site); not the page itself, # or mailto or another host.
  assert.equal(f.internalLinks, 8);
  assert.equal(f.noindex, false);
  assert.equal(extractPageFacts(PAGE({ noindex: true }), "https://www.sofresh.com/x/").noindex, true);
  const bare = extractPageFacts("<html><body>just <b>text</b> here</body></html>", "https://a.example/");
  assert.deepEqual([bare.title, bare.meta, bare.h1, bare.canonical, bare.schema, bare.words], [null, null, null, null, [], 3]);
  assert.equal(extractPageFacts("<title>x</title><script type='application/ld+json'>{not json</script>", "https://a.example/").schema.length, 0, "broken JSON-LD lists nothing");
  assert.equal(decodeEntities("&#8217;&amp;&nbsp;&bogus;"), "’& &bogus;");
  ok("title, meta description, H1, canonical, schema types, word count of the main content, internal links and noindex are read");
}
// A hostile page: many unclosed tags must stay fast (linear scanning).
{
  const t = Date.now();
  extractPageFacts(`<html><body>${"<a href=x".repeat(100_000)}${"<h1".repeat(50_000)}</body>`, "https://a.example/");
  extractPageFacts(`<script>${"<a ".repeat(200_000)}`, "https://a.example/");
  assert.ok(Date.now() - t < 3000, `took ${Date.now() - t} ms`);
  ok("a page of unclosed tags is read in linear time");
}

// --- 2. what counts as a change --------------------------------------------------------------------------------------------------
{
  const base = extractPageFacts(PAGE(), "https://www.sofresh.com/ceramic-coating/");
  const next = (o) => extractPageFacts(PAGE(o), "https://www.sofresh.com/ceramic-coating/");
  assert.deepEqual(diffFacts(base, next()), [], "the same page is no change");
  assert.deepEqual(diffFacts(base, next({ sentences: 42 })), [], "a small drift in the words is no change");
  assert.deepEqual(diffFacts(base, next({ links: 6 })), [], "one more internal link is no change");
  const t = diffFacts(base, next({ title: "Ceramic Coating Naples | Pro Installers" }), "/ceramic-coating/");
  assert.equal(t.length, 1);
  assert.equal(t[0].field, "title");
  assert.equal(t[0].before, "Ceramic Coating Naples FL | So Fresh");
  assert.equal(t[0].summary, 'Title changed on /ceramic-coating/: Ceramic Coating Naples FL | So Fresh → Ceramic Coating Naples | Pro Installers');
  assert.equal(diffFacts(base, next({ meta: "New description" }))[0].field, "meta");
  assert.equal(diffFacts(base, next({ h1: "Something else" }))[0].field, "h1");
  assert.equal(diffFacts(base, next({ canonical: "/other/" }))[0].field, "canonical");
  assert.equal(diffFacts(base, next({ noindex: true }))[0].field, "noindex");
  const sc = diffFacts(base, next({ schema: { "@type": ["FAQPage", "LocalBusiness", "Product", "Service"] } }));
  assert.match(sc[0].summary, /added FAQPage/);
  const big = diffFacts(base, next({ sentences: 90 }));
  assert.equal(big[0].field, "content");
  assert.match(big[0].summary, /grew/);
  const lk = diffFacts(base, next({ links: 12 }));
  assert.equal(lk[0].field, "internal-links");
  assert.equal(diffFacts(null, base).length, 0);
  ok("a title, meta, H1, canonical, noindex or schema difference, +20% words, or +10%/3 internal links is a change; small drifts are not");
}

// --- 3. robots.txt ------------------------------------------------------------------------------------------------------------------
{
  const robots = `User-agent: *\nDisallow: /private/\nDisallow: /*?sessionid=\nAllow: /private/open/\n\nUser-agent: RankLens-PageWatch\nDisallow: /nowatch/\n`;
  assert.equal(robotsAllows(robots, "/nowatch/x"), false, "its own group wins");
  assert.equal(robotsAllows(robots, "/private/x"), true, "the * group does not apply when there is a group for it");
  const star = `User-agent: *\nDisallow: /private/\nDisallow: /*?sessionid=\nAllow: /private/open/\nDisallow: /exact$\n`;
  assert.equal(robotsAllows(star, "/private/x"), false);
  assert.equal(robotsAllows(star, "/private/open/y"), true, "the longer Allow wins");
  assert.equal(robotsAllows(star, "/a?sessionid=1"), false, "wildcards");
  assert.equal(robotsAllows(star, "/exact"), false);
  assert.equal(robotsAllows(star, "/exact/more"), true, "$ anchors");
  assert.equal(robotsAllows("", "/anything"), true);
  assert.equal(robotsAllows("User-agent: *\nDisallow:\n", "/x"), true, "an empty Disallow allows all");
  assert.equal(robotsAllows("User-agent: *\nDisallow: /\n", "/x"), false);
  const t = Date.now();
  assert.equal(robotsAllows(`User-agent: *\nDisallow: /*a*a*a*a*a*a*a*a*b\n`, `/${"a".repeat(5000)}`), true);
  assert.ok(Date.now() - t < 500, "a hostile pattern does not backtrack");
  ok("robots.txt: its own group, the * group, longest rule wins, wildcards and $, and a hostile pattern is cheap");
}

// --- 4. which pages and which are due --------------------------------------------------------------------------------------------
{
  assert.equal(watchUrl("/ceramic-coating/?utm_source=x&a=1#frag", "sofresh.com"), "https://sofresh.com/ceramic-coating/?a=1");
  assert.equal(watchUrl("https://WWW.sofresh.com/x", "sofresh.com"), "https://www.sofresh.com/x");
  assert.equal(watchUrl("https://competitor.com/x", "sofresh.com"), null, "only the client's own site");
  assert.equal(watchUrl("mailto:x@y.z", "sofresh.com"), null);
  assert.equal(watchUrl("", "sofresh.com"), null);
  const pw = pagesToWatch({ host: "sofresh.com", targetPages: ["/a/", "https://sofresh.com/a", "/b/"], topPages: ["https://sofresh.com/b/", "https://sofresh.com/c/", "https://other.com/z"], max: 3 });
  assert.deepEqual(pw.map((p) => `${p.source}:${new URL(p.url).pathname}`), ["target:/a/", "target:/b/", "top:/c/"], "targets first, no duplicates, own site only, capped");
  for (const p of [{ domain: "https://www.Acme.com/" }, { client: "acme.com" }, { gscProperty: "sc-domain:acme.com" }, { business: { website: "http://acme.com/x" } }, {}, { client: "not a domain" }]) assert.equal(hostOfProject(p), projectDomain(p), JSON.stringify(p));
  const now = Date.now();
  const at = (age, extra = {}) => ({ fetchedAt: now - age, error: null, words: 100, ...extra });
  assert.equal(isDue([], now), true, "never read");
  assert.equal(isDue([at(2 * 86400e3)], now), false, "read two days ago");
  assert.equal(isDue([at(WEEK_MS)], now), true, "a week old");
  assert.equal(isDue([at(30 * 3600e3, { error: "HTTP 500", words: null })], now), true, "a failed read is tried again after a day");
  assert.equal(isDue([at(2 * 3600e3, { error: "HTTP 500", words: null })], now), false);
  const f = (age) => at(age, { error: "HTTP 500", words: null });
  assert.equal(isDue([f(30 * 3600e3), f(60 * 3600e3), f(90 * 3600e3)], now), false, "after three failures it waits for the week");
  assert.equal(isDue([at(30 * 3600e3, { error: "blocked by robots.txt", words: null })], now), false, "a robots ban is not retried daily");
  assert.equal(isDue([at(2 * 3600e3)], now, { force: true }), false, "'check now' still never means twice within hours");
  assert.equal(isDue([at(7 * 3600e3)], now, { force: true }), true);
  ok("only the client's own pages, targets first, capped; due weekly, a failure retried after a day (twice), a robots ban not retried");
}

// --- 5. the watch end to end (fake fetcher) ----------------------------------------------------------------------------------------
const opened = await openPageWatchStore(":memory:");
assert.ok(opened.ok);
const store = opened.store;
let clock = Date.parse("2026-10-05T10:00:00Z");
const site = new Map(); // url → { status, html, finalUrl }
const fetched = [];
const fetchPage = async (url) => {
  fetched.push({ url, at: clock });
  const r = site.get(url) ?? { status: 404 };
  return r.status === 200 ? { status: 200, finalUrl: r.finalUrl ?? url, html: r.html } : r.blocked ? { status: null, blocked: true, error: "blocked by robots.txt" } : { status: r.status, finalUrl: url, error: `HTTP ${r.status}` };
};
const U = (p) => `https://sofresh.com${p}`;
const changesOf = (o = {}) => store.changes("c1", { to: clock + 1, ...o }); // the test's clock runs ahead of the real one
site.set(U("/ceramic-coating/"), { status: 200, html: PAGE() });
site.set(U("/window-tinting/"), { status: 200, html: PAGE({ title: "Window Tinting Naples" }) });
site.set(U("/top-page/"), { status: 200, html: PAGE() });
const projects = async () => [{ id: "c1", name: "SFSC", host: "sofresh.com", targetPages: ["/ceramic-coating/", "/window-tinting/", "/nope/"], topPages: async () => [U("/top-page/")] }];
const watch = createPageWatch({ store, projects, fetchPage, gapMs: 0, now: () => clock, log: quiet });
{
  const r1 = await watch.runOnce();
  assert.equal(r1.read, 3);
  assert.equal(r1.failed, 1, "/nope/ answered 404");
  assert.equal(r1.changes, 0, "the first read of a page is its baseline: nothing changed yet");
  const first = store.lastGood("c1", U("/ceramic-coating/"));
  assert.equal(first.baseline, true);
  assert.equal(first.source, "target");
  assert.equal(store.lastGood("c1", U("/top-page/")).source, "top");
  // The same week again: nothing is fetched.
  const before = fetched.length;
  clock += 2 * 86400e3;
  const r2 = await watch.runOnce();
  // Only /nope/ (its read failed, so it is tried again after a day): the three that were read are not fetched twice in a week.
  assert.equal(r2.pagesDue, 1, "one request per page per week");
  assert.deepEqual(fetched.slice(before).map((f) => new URL(f.url).pathname), ["/nope/"]);
  ok("the first read is a baseline with no event; a page is not fetched twice in a week");
}
{
  // A week on: the title changed, the H1 changed, the top page did not.
  site.set(U("/ceramic-coating/"), { status: 200, html: PAGE({ title: "Ceramic Coating Naples | Pro Installers", h1: "New headline" }) });
  clock += 6 * 86400e3;
  const r = await watch.runOnce();
  assert.equal(r.read, 3);
  assert.equal(r.changes, 2);
  const ch = changesOf();
  assert.deepEqual(ch.map((c) => c.field).sort(), ["h1", "title"]);
  const t = ch.find((c) => c.field === "title");
  assert.equal(t.kind, "title");
  assert.equal(t.before, "Ceramic Coating Naples FL | So Fresh");
  assert.equal(t.after, "Ceramic Coating Naples | Pro Installers");
  assert.equal(t.day, "2026-10-13");
  assert.equal(t.id, `pw|c1|${U("/ceramic-coating/")}|title|2026-10-13`);
  assert.equal(ch.find((c) => c.field === "h1").kind, "content");
  assert.equal(changesOf({ url: U("/top-page/") }).length, 0);
  // A manual re-run the same day does not store the change twice.
  assert.equal(store.addChanges(ch.map((c) => ({ ...c }))), 0, "the same change is stored once");
  assert.equal(store.pages("c1").find((p) => p.url === U("/ceramic-coating/")).changes, 2);
  ok("a title and an H1 change a week later become two events with before → after, each stored once");
}
{
  // Gone (two 404s in a row, once), redirect, robots.
  site.set(U("/window-tinting/"), { status: 404 });
  clock += 8 * 86400e3;
  let r = await watch.runOnce();
  assert.equal(changesOf().filter((c) => c.field === "gone").length, 0, "one 404 is not 'gone'");
  clock += 25 * 3600e3; // a failed read is tried again after a day
  r = await watch.runOnce();
  const gone = changesOf().filter((c) => c.field === "gone");
  assert.equal(gone.length, 1, "two 404s in a row after a good read: the page is gone");
  assert.equal(gone[0].kind, "technical");
  clock += 25 * 3600e3;
  await watch.runOnce();
  assert.equal(changesOf().filter((c) => c.field === "gone").length, 1, "said once");
  site.set(U("/top-page/"), { status: 200, html: PAGE(), finalUrl: U("/new-top-page/") });
  clock += 8 * 86400e3;
  await watch.runOnce();
  const red = changesOf().find((c) => c.field === "redirect");
  assert.ok(red, "a page that now redirects");
  assert.match(red.summary, /now redirects on \/top-page\/: to \/new-top-page\//);
  ok("a page that answers 404 twice is 'gone' once; a page that starts redirecting is a change");
}
{
  // robots.txt: through the real fetcher with a fake network.
  const calls = [];
  const net = async (url, opts) => {
    calls.push({ url, ua: opts.headers["user-agent"] });
    const body = url.endsWith("/robots.txt") ? "User-agent: *\nDisallow: /private/\n" : "<html><title>Hello</title><body>hi there</body></html>";
    return { ok: true, status: 200, url, headers: { get: (h) => (h === "content-type" ? "text/html; charset=utf-8" : null) }, text: async () => body, cancel() {} };
  };
  let t = 1_000_000;
  const f = createFetcher({ fetch: net, now: () => t });
  const blocked = await f("https://sofresh.com/private/page/");
  assert.equal(blocked.blocked, true);
  assert.ok(!calls.some((c) => c.url.includes("/private/page")), "a disallowed page is never requested");
  const okp = await f("https://sofresh.com/public/");
  assert.equal(okp.status, 200);
  assert.match(okp.html, /Hello/);
  assert.equal(calls.filter((c) => c.url.endsWith("/robots.txt")).length, 1, "robots.txt is read once per site per 12 hours");
  assert.ok(calls.every((c) => c.ua === WATCH_UA), "a browser's User-Agent with the tool's name at the end");
  assert.match(WATCH_UA, /^Mozilla\/5\.0 .*Chrome\/.* RankLens-PageWatch\/1\.0$/);
  t += 13 * 3600e3;
  await f("https://sofresh.com/public/");
  assert.equal(calls.filter((c) => c.url.endsWith("/robots.txt")).length, 2);
  // Not a web page, and an error status.
  const pdf = createFetcher({ fetch: async (u) => ({ ok: true, status: 200, url: u, headers: { get: () => (u.endsWith("robots.txt") ? "text/plain" : "application/pdf") }, text: async () => "", cancel() {} }) });
  assert.match((await pdf("https://sofresh.com/x.pdf")).error, /not a web page/);
  const down = createFetcher({ fetch: async () => { throw new Error("connect ECONNREFUSED"); } });
  assert.match((await down("https://sofresh.com/x")).error, /ECONNREFUSED/);
  // Blocked pages are recorded as blocked, not retried daily.
  site.set(U("/blocked/"), { blocked: true });
  const w2 = createPageWatch({ store, projects: async () => [{ id: "c2", host: "sofresh.com", targetPages: ["/blocked/"], topPages: async () => [] }], fetchPage, gapMs: 0, now: () => clock, log: quiet });
  await w2.runOnce();
  assert.equal(store.lastAttempt("c2", U("/blocked/")).error, "blocked by robots.txt");
  clock += 30 * 3600e3;
  assert.equal((await w2.runOnce()).pagesDue, 0);
  ok("robots.txt is read once per site per 12 hours and obeyed; the User-Agent is a browser's with the tool's name; a ban is recorded and not retried");
}
{
  // Politeness: a gap between two requests to the same site, and a small batch per tick.
  const slow = [];
  const w = createPageWatch({ store: (await openPageWatchStore(":memory:")).store, projects: async () => [{ id: "c3", host: "sofresh.com", targetPages: ["/1/", "/2/", "/3/"], topPages: async () => [] }], fetchPage: async (u) => (slow.push(Date.now()), { status: 200, finalUrl: u, html: PAGE() }), gapMs: 120, perTick: 2, now: () => clock, log: quiet });
  const r = await w.runOnce();
  assert.equal(r.read, 2, "two pages per tick");
  assert.equal(r.skipped, 1, "the third waits for the next tick");
  assert.ok(slow[1] - slow[0] >= 110, `a gap between two requests to one site: ${slow[1] - slow[0]} ms`);
  assert.equal(w.status().lastRun.read, 2);
  ok("a gap between requests to one site and a small batch per tick; the rest wait");
}
console.log(`page_watch_check: ${n} passed`);
process.exit(0);
