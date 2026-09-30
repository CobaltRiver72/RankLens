// Monthly PR, syndication side: URL intake, the 404 control test, networks and
// the independent-sources report. Throwaway data only; the one "network" used
// is a local http server on a free port.
// Run: node test/pr_syndication_check.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { classifyControl, controlUrl, dedupeKey, judgeSyndication, normalizeSyndicationUrl, parseUrlList, registrableDomain } from "../src/lib/pr/syndication.ts";
import { templateFingerprint } from "../src/lib/pr/template.ts";
import { groupIntoNetworks } from "../src/lib/pr/networks.ts";
import { summarizeSyndication } from "../src/lib/pr/report.ts";
import { assertPublicUrl, checkSyndicationBatch, controlTest, controlTests, isPrivateAddress } from "../server/syndication.mjs";

// --- URL intake ---------------------------------------------------------------
assert.equal(normalizeSyndicationUrl("HTTPS://News.Example.com/Story?utm_source=x&id=7#top"), "https://news.example.com/Story?id=7");
assert.equal(normalizeSyndicationUrl("example.com/a"), "https://example.com/a", "a bare address gets https");
assert.equal(normalizeSyndicationUrl("<https://example.com/>,"), "https://example.com", "wrapping punctuation and the root slash go");
assert.equal(normalizeSyndicationUrl("hello"), null);
assert.equal(normalizeSyndicationUrl("me@example.com"), null);
assert.equal(normalizeSyndicationUrl("ftp://example.com/x"), null);
assert.equal(normalizeSyndicationUrl("http://localhost/x"), null, "a dotless host is not a syndication site");

const list = parseUrlList(`
  https://a.example.com/one, https://b.example.org/two
  www.a.example.com/one/
  not a url
  https://c.example.net/three?utm_medium=email
`);
assert.deepEqual(list.urls, ["https://a.example.com/one", "https://b.example.org/two", "https://c.example.net/three"]);
assert.equal(list.duplicates, 1, "www and a trailing slash are the same page");
assert.deepEqual(list.rejected.map((r) => r.text), ["not", "a", "url"]);
assert.equal(dedupeKey("http://www.x.com/p/"), dedupeKey("https://x.com/p"));
assert.equal(registrableDomain("https://news.example.co.uk/x"), "example.co.uk");

// --- the control URL and its classification -------------------------------------
const c1 = controlUrl("https://news.example.com/story");
assert.equal(c1, controlUrl("https://news.example.com/other"), "one question per host, asked the same way every time");
assert.notEqual(c1, controlUrl("https://other.example.com/story"));
assert.match(c1, /^https:\/\/news\.example\.com\/ranklens-control-[0-9a-f]{8}-not-a-page$/);

const cls = (statusCode, extra = {}) => classifyControl({ host: "h", controlUrl: c1, statusCode, checkedAt: 1, ...extra });
assert.equal(cls(404).verdict, "honest-404");
assert.equal(cls(410).verdict, "honest-404");
assert.equal(cls(200).verdict, "soft-200");
assert.equal(cls(200, { finalUrl: "https://news.example.com/", hops: 1 }).verdict, "soft-redirect");
assert.equal(cls(200, { finalUrl: c1 + "/", hops: 1 }).verdict, "soft-200", "a redirect that only adds a slash is the same address");
assert.equal(cls(403).verdict, "blocked");
assert.equal(cls(429).verdict, "blocked");
assert.equal(cls(500).verdict, "error");
assert.equal(cls(null).verdict, "unreachable");

// --- what can be said about a URL ------------------------------------------------
const honest = cls(404);
const soft = cls(200);
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: honest }).state, "live");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: honest }).statusTrusted, true);
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: soft }).state, "live", "a link in the page is evidence whatever the host says");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: soft }).statusTrusted, false);
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: false, control: honest }).state, "link-missing");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: false, control: soft }).state, "suspect-soft-404", "a 200 without the link, on a host that 200s everything, is not a live page");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: false, control: null }).state, "suspect-soft-404", "untested host: not claimed alive");
assert.equal(judgeSyndication({ statusCode: 404, linkPresent: false, control: soft }).state, "gone");
assert.equal(judgeSyndication({ statusCode: 403, linkPresent: false, control: honest }).state, "blocked");
assert.equal(judgeSyndication({ statusCode: null, linkPresent: false, control: honest }).state, "unreachable");

// --- template fingerprint ----------------------------------------------------------
const page = (paras, title, cls = "wp-site") => `<html><head><meta name="generator" content="WordPress 6.4.2"><title>${title}</title><script>var x=1</script></head>
<body class="${cls}"><header class="site-header"><nav class="main-nav"><ul class="menu"></ul></nav></header>
<main class="content"><article class="post post-${paras}"><h1>${title}</h1>${"<p>text</p>".repeat(paras)}<div class="share-bar"></div></article>
<aside class="sidebar"><div class="widget"></div><div class="widget"></div><form class="search"></form></aside></main>
<footer class="site-footer"><div class="cols"><ul class="links"></ul></div><div class="copy"></div></footer></body></html>`;
const a = templateFingerprint(page(3, "Release one"));
const b = templateFingerprint(page(12, "A very different headline"));
assert.ok(a && a === b, "same template, different article: same fingerprint");
const other = templateFingerprint(page(3, "Release one").replace(/site-header|main-nav|site-footer|sidebar/g, "x-$&-y").replace("WordPress", "Ghost"));
assert.notEqual(a, other, "a different skeleton is a different template");
assert.equal(templateFingerprint("<html><body><p>hi</p></body></html>"), "", "too little structure to say");
assert.equal(templateFingerprint(""), "");

// --- networks ----------------------------------------------------------------------
const D = (d) => Date.parse(d);
const rows = [
  { id: "s1", url: "https://a-news.example.com/pr", publishedAt: D("2026-08-03"), distributionPartner: "EIN Presswire" },
  { id: "s2", url: "https://b-daily.example.org/pr", publishedAt: D("2026-08-05"), distributionPartner: "ein presswire" },
  { id: "s3", url: "https://c-times.example.net/pr", publishedAt: D("2026-08-09"), distributionPartner: "EIN Presswire" }, // 4 days after s2: chained
  { id: "s4", url: "https://d-wire.example.io/pr", publishedAt: D("2026-08-28"), distributionPartner: "EIN Presswire" }, // weeks later: a separate wave
  { id: "s5", url: "https://e-blog.example.dev/pr", publishedAt: D("2026-08-04"), templateFingerprint: "tpl-A" },
  { id: "s6", url: "https://f-blog.example.app/pr", publishedAt: D("2026-08-06"), templateFingerprint: "tpl-A" },
  { id: "s7", url: "https://g-blog.example.xyz/pr", publishedAt: D("2026-08-30"), templateFingerprint: "tpl-A" }, // same template, a month on: not linked
  { id: "s8", url: "https://independent.example.co/review", publishedAt: D("2026-08-12") },
  { id: "s9", url: "https://news.independent.example.co/again", publishedAt: D("2026-08-20") }, // same registrable domain as s8
  { id: "s10", url: "https://undated.example.tv/pr", distributionPartner: "EIN Presswire" }, // no date: not claimed independent
];
const g = groupIntoNetworks(rows);
const netOf = (id) => g.networkOf[id];
assert.equal(netOf("s1"), netOf("s2"));
assert.equal(netOf("s2"), netOf("s3"), "links chain across the week window");
assert.equal(netOf("s10"), netOf("s1"), "an undated placement of the same partner is not counted as independent");
assert.equal(netOf("s4"), netOf("s1"), "s10 (undated) bridges the later wave too: we cannot tell, so we do not split");
assert.equal(netOf("s5"), netOf("s6"));
assert.notEqual(netOf("s7"), netOf("s5"), "the same template a month later is not the same wave");
assert.equal(netOf("s8"), netOf("s9"), "one site is one source");
assert.equal(g.totalPlacements, 10);
assert.equal(g.independentSources, 4, "partner wave, template pair, the lone template page, the one site");
assert.equal(g.uniqueDomains, 9);
const big = g.networks[0];
assert.equal(big.size, 5);
assert.ok(big.reasons.includes("partner+week") && big.distributionPartner === "EIN Presswire");
assert.equal(g.networks.find((n) => n.members.includes("s8")).reasons.join(), "same-domain");

// without the undated bridge, the later wave stands alone
const g2 = groupIntoNetworks(rows.filter((r) => r.id !== "s10"));
assert.notEqual(g2.networkOf.s4, g2.networkOf.s1, "without an undated row, weeks apart is two waves");
assert.equal(g2.independentSources, 5);
assert.equal(groupIntoNetworks(rows, { windowDays: 30 }).networkOf.s7, groupIntoNetworks(rows, { windowDays: 30 }).networkOf.s5, "the window is configurable");
assert.deepEqual(groupIntoNetworks([]), { networks: [], networkOf: {}, totalPlacements: 0, independentSources: 0, uniqueDomains: 0 });
assert.deepEqual(groupIntoNetworks(rows).networkOf, groupIntoNetworks([...rows].reverse()).networkOf, "input order does not matter");

// --- the report -------------------------------------------------------------------
const withState = rows.map((r, i) => ({ ...r, state: i < 3 ? "live" : i === 3 ? "gone" : i === 4 ? "link-missing" : i === 7 ? "live" : "suspect-soft-404", rel: i === 1 ? "nofollow" : "dofollow", controlVerdict: i === 5 ? "soft-200" : "honest-404" }));
const sum = summarizeSyndication(withState);
assert.equal(sum.totalPlacements, 10);
assert.equal(sum.live, 4);
assert.equal(sum.liveDofollow, 3, "the nofollow one is not counted as a dofollow link");
assert.equal(sum.gone, 1);
assert.equal(sum.linkMissing, 1);
assert.equal(sum.unverified, 4);
assert.equal(sum.independentLive, 2, "the EIN wave and the one site: two independent sources from four live links");
assert.equal(sum.independentSources, 4);
assert.deepEqual(sum.unreliableHosts, ["example.app"]);
assert.match(sum.headline, /10 placements, 4 live, from 2 independent sources\./);

// --- the server side ---------------------------------------------------------------
assert.ok(isPrivateAddress("127.0.0.1") && isPrivateAddress("10.1.2.3") && isPrivateAddress("192.168.0.9") && isPrivateAddress("169.254.169.254") && isPrivateAddress("172.20.0.1") && isPrivateAddress("::1") && isPrivateAddress("fd00::1") && isPrivateAddress("::ffff:10.0.0.1") && isPrivateAddress("100.64.0.1"));
assert.ok(!isPrivateAddress("93.184.216.34") && !isPrivateAddress("172.32.0.1") && !isPrivateAddress("2606:4700::1111"));
const pubLookup = async () => [{ address: "93.184.216.34" }];
await assert.rejects(assertPublicUrl("http://169.254.169.254/latest", { lookup: pubLookup }), /private/);
await assert.rejects(assertPublicUrl("http://localhost:8080/", { lookup: pubLookup }), /private/);
await assert.rejects(assertPublicUrl("http://[::1]/", { lookup: pubLookup }), /private/);
await assert.rejects(assertPublicUrl("file:///etc/passwd", { lookup: pubLookup }), /http/);
await assert.rejects(assertPublicUrl("http://sneaky.example.com/", { lookup: async () => [{ address: "93.184.216.34" }, { address: "10.0.0.5" }] }), /private/, "one private answer is enough to refuse");
await assert.doesNotReject(assertPublicUrl("https://news.example.com/x", { lookup: pubLookup }));

// Three throwaway hosts on one local server: honest (404), soft (200 for anything), redirecting (to "/").
// (fetch cannot set a Host header, so the host travels as the first path segment.)
const server = http.createServer((req, res) => {
  const m = /^\/__h\/([^/]+)(\/.*)?$/.exec(req.url) || [];
  const host = m[1];
  req.url = m[2] || "/";
  const known = req.url === "/real-story" || req.url === "/" || req.url === "/gone-story-ok";
  const isControl = req.url.startsWith("/ranklens-control-");
  if (host === "honest.test") {
    if (req.url === "/real-story") return res.writeHead(200, { "content-type": "text/html" }).end('<a href="https://client.example/ppf">PPF</a>');
    return res.writeHead(404).end("nope");
  }
  if (host === "soft.test") return res.writeHead(200, { "content-type": "text/html" }).end(known && !isControl ? '<p>page</p>' : "<p>Sorry, we could not find that, but here is our home page</p>");
  if (host === "redirect.test") {
    if (req.url === "/") return res.writeHead(200).end("home");
    return res.writeHead(302, { location: "/" }).end();
  }
  res.writeHead(500).end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
// Every host name maps to the local server; the SSRF guard is swapped for a no-op (tests only).
const localFetch = (u, init) => {
  const x = new URL(u);
  return fetch(`http://127.0.0.1:${port}/__h/${x.host}${x.pathname}${x.search}`, init);
};
const noGuard = async () => {};
try {
  const opts = { fetchImpl: localFetch, guard: noGuard };
  assert.equal((await controlTest("https://honest.test/real-story", opts)).verdict, "honest-404");
  assert.equal((await controlTest("https://soft.test/real-story", opts)).verdict, "soft-200");
  const red = await controlTest("https://redirect.test/real-story", opts);
  assert.equal(red.verdict, "soft-redirect");
  assert.match(red.finalUrl, /redirect\.test\/$/);
  assert.equal((await controlTest("https://down.invalid/x", { fetchImpl: async () => { throw new Error("ECONNREFUSED"); }, guard: noGuard })).verdict, "unreachable");
  const guarded = await controlTest("http://169.254.169.254/x", { fetchImpl: async () => { throw new Error("must not be fetched"); } });
  assert.equal(guarded.verdict, "unreachable");
  assert.match(guarded.note, /private address refused/);

  // One control test per host, however many URLs share it.
  let controlFetches = 0;
  const counting = (u, init) => {
    if (/ranklens-control/.test(u)) controlFetches++;
    return localFetch(u, init);
  };
  const urls = ["https://honest.test/real-story", "https://honest.test/another", "https://soft.test/real-story", "https://soft.test/x", "https://redirect.test/x"];
  const map = await controlTests(urls, { fetchImpl: counting, guard: noGuard });
  assert.equal(map.size, 3);
  assert.equal(controlFetches, 3, "three hosts, three control tests");

  // The batch: control + page check together. checkLink is the injected page check.
  const checkLink = async (url) => {
    const r = await localFetch(url, { method: "GET" });
    const html = await r.text();
    return { statusCode: r.status, found: /client\.example/.test(html), rel: "dofollow", anchor: "PPF", linkUrl: "https://client.example/ppf", checkedAt: 5 };
  };
  const rowsOut = await checkSyndicationBatch(["https://honest.test/real-story", "https://honest.test/missing", "https://soft.test/anything", "https://dead.invalid/x"], {
    clientDomain: "client.example",
    checkLink: (u, ...rest) => (u.startsWith("https://dead.invalid") ? Promise.reject(new Error("boom")) : checkLink(u, ...rest)),
    fetchImpl: localFetch,
    guard: noGuard,
  });
  const by = (u) => rowsOut.find((r) => r.url === u);
  assert.equal(by("https://honest.test/real-story").state, "live");
  assert.equal(by("https://honest.test/real-story").control.verdict, "honest-404");
  assert.equal(by("https://honest.test/real-story").target, "https://client.example/ppf");
  assert.equal(by("https://honest.test/missing").state, "gone");
  assert.equal(by("https://soft.test/anything").state, "suspect-soft-404", "a 200 with no link on a host that 200s everything");
  assert.equal(by("https://dead.invalid/x").state, "unreachable");
  assert.equal(by("https://dead.invalid/x").error, "boom", "one failing URL does not stop the batch");
  await assert.rejects(checkSyndicationBatch([], { clientDomain: "x" }), /checkLink/);
} finally {
  server.close();
}

console.log("pr syndication checks passed");
