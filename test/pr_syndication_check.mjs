// Monthly PR, syndication side: URL intake, the 404 control test, networks and
// the independent-sources report. Throwaway data only; the one "network" used
// is a local http server on a free port.
// Run: node test/pr_syndication_check.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { classifyControl, controlUrl, dedupeKey, judgeSyndication, normalizeSyndicationUrl, parseUrlList, registrableDomain, sameUrl } from "../src/lib/pr/syndication.ts";
import { templateFingerprint } from "../src/lib/pr/template.ts";
import { groupIntoNetworks } from "../src/lib/pr/networks.ts";
import { summarizeSyndication } from "../src/lib/pr/report.ts";
import { assertPublicUrl, checkSyndicationBatch, controlTest, controlTests, isPrivateAddress, makeCheckLink } from "../server/syndication.mjs";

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
assert.equal(c1, controlUrl("https://news.example.com/other"), "one question per folder, asked the same way every time");
assert.notEqual(c1, controlUrl("https://other.example.com/story"));
assert.match(c1, /^https:\/\/news\.example\.com\/ranklens-control-[0-9a-f]{8}-not-a-page$/);
const cDeep = controlUrl("https://news.example.com/press/2026/08/story.html?x=1");
assert.match(cDeep, /^https:\/\/news\.example\.com\/press\/2026\/08\/ranklens-control-[0-9a-f]{8}-not-a-page$/, "the invented page is in the same folder as the syndicated one");
assert.notEqual(cDeep, controlUrl("https://news.example.com/press/2026/09/story.html"), "another folder is another question");
// A trailing slash is part of the page: "/press/story/" is a page IN /press/, so the invented page is beside it, never under it.
assert.equal(controlUrl("https://news.example.com/press/story/"), controlUrl("https://news.example.com/press/story"));
assert.equal(controlUrl("https://news.example.com/press/story/"), controlUrl("https://news.example.com/press/other"));
assert.match(controlUrl("https://news.example.com/press/story/"), /^https:\/\/news\.example\.com\/press\/ranklens-control-/);
assert.match(controlUrl("https://news.example.com/"), /^https:\/\/news\.example\.com\/ranklens-control-/);
assert.match(controlUrl("https://news.example.com/story"), /^https:\/\/news\.example\.com\/ranklens-control-/);
assert.ok(sameUrl("https://www.x.com/a/?q=1#f", "http://x.com/a"));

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
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: soft }).state, "live-unverified", "on a host that 200s everything a link proves the page exists no more than the status does");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: soft }).statusTrusted, false);
assert.match(judgeSyndication({ statusCode: 200, linkPresent: true, control: { ...soft, clientLinkOnControl: true } }).reason, /every page/, "a link the invented page carries too is boilerplate");
const redirecting = cls(200, { finalUrl: "https://news.example.com/", hops: 1 });
const SYN = "https://news.example.com/press/story/";
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: redirecting, finalUrl: "https://news.example.com/", url: SYN }).state, "gone", "the page itself was redirected, to where a page that does not exist ended up");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: redirecting, finalUrl: "https://news.example.com/press/story", url: SYN }).state, "live-unverified", "a trailing-slash redirect is not a move");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: redirecting, finalUrl: SYN, url: SYN }).state, "live-unverified", "the page did not redirect: it is not gone");
// a host that sends unknown sub-paths back to their parent: the invented page "lands on" the article
const toParent = cls(200, { finalUrl: SYN, hops: 1 });
assert.equal(toParent.verdict, "soft-redirect");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: toParent, finalUrl: SYN, url: SYN }).state, "live-unverified", "a live placement is not gone, and is not given a lostAt");
assert.notEqual(judgeSyndication({ statusCode: 200, linkPresent: true, control: toParent, finalUrl: SYN, url: SYN }).state, "gone");
assert.notEqual(judgeSyndication({ statusCode: 200, linkPresent: true, control: { ...toParent, finalUrl: "https://news.example.com/press/story" }, finalUrl: "https://news.example.com/press/story", url: SYN }).state, "gone", "neither when the control landed on the syndicated URL up to a slash");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: true, control: null }).state, "live", "an untested host is judged on the link");
for (const code of [403, 429, 500, null]) {
  const control = cls(code);
  assert.ok(["blocked", "error", "unreachable"].includes(control.verdict));
  const j = judgeSyndication({ statusCode: 200, linkPresent: true, control });
  assert.equal(j.state, code === 429 ? "live" : "live-unverified", `a rate-limited control is inconclusive, while other unavailable controls retain the previous caution`);
  assert.equal(j.statusTrusted, false);
  assert.equal(judgeSyndication({ statusCode: 200, linkPresent: false, control }).state, code === 429 ? "control-inconclusive" : "suspect-soft-404");
}
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: false, control: honest }).state, "link-missing");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: false, control: soft }).state, "suspect-soft-404", "a 200 without the link, on a host that 200s everything, is not a live page");
assert.equal(judgeSyndication({ statusCode: 200, linkPresent: false, control: null }).state, "suspect-soft-404", "untested host: not claimed alive");
assert.equal(judgeSyndication({ statusCode: 404, linkPresent: false, control: soft }).state, "gone");
assert.equal(judgeSyndication({ statusCode: 403, linkPresent: false, control: honest }).state, "blocked");
assert.equal(judgeSyndication({ statusCode: null, linkPresent: false, control: honest }).state, "unreachable");

// --- template fingerprint ----------------------------------------------------------
// A real page has dozens of structural blocks: enough of them to tell one theme from another.
const blocks = (n, kind) => Array.from({ length: n }, (_, i) => `<div class="${kind}-b${i % 2 ? "x" : "y"}"><ul class="${kind}-l"></ul></div><section class="${kind}-s${i}"></section>`).join("");
const page = (paras, title, cls = "wp-site") => `<html><head><meta name="generator" content="WordPress 6.4.2"><title>${title}</title><script>var x=1</script></head>
<body class="${cls}"><header class="site-header"><nav class="main-nav"><ul class="menu"></ul></nav>${blocks(6, "top")}</header>
<main class="content"><article class="post post-${paras}"><h1>${title}</h1>${"<p>text</p>".repeat(paras)}<div class="share-bar"></div></article>
<aside class="sidebar"><div class="widget"></div><div class="widget"></div><form class="search"></form></aside></main>
<footer class="site-footer"><div class="cols"><ul class="links"></ul></div><div class="copy"></div>${blocks(6, "bot")}</footer></body></html>`;
const a = templateFingerprint(page(3, "Release one"));
const b = templateFingerprint(page(12, "A very different headline"));
assert.ok(a && a === b, "same template, different article: same fingerprint");
const other = templateFingerprint(page(3, "Release one").replace(/site-header|main-nav|site-footer|sidebar/g, "x-$&-y").replace("WordPress", "Ghost"));
assert.notEqual(a, other, "a different skeleton is a different template");
assert.equal(templateFingerprint("<html><body><p>hi</p></body></html>"), "", "too little structure to say");
assert.equal(templateFingerprint(`<html><body><header class="h"><nav></nav></header><main><article></article><aside></aside></main><footer><div></div><ul></ul></footer></body></html>`), "", "a short skeleton is every theme's: it says nothing");
assert.equal(templateFingerprint(""), "");
// hostile pages cost the same as closed ones: no quadratic scan, whatever the tags do
for (const [name, bad] of [
  ["unclosed <script", "<script ".repeat(80_000)],
  ["unclosed <div", "<div ".repeat(130_000)],
  ["unclosed comments", "<!-- ".repeat(130_000)],
  ["unclosed attributes", '<div class="'.repeat(60_000)],
  ["'>' only at the very end", "<a <b <c ".repeat(60_000) + ">"],
  ["a 5 MB page of tags", "<div><p></p></div>".repeat(280_000)],
]) {
  const t0 = performance.now();
  templateFingerprint(`<html><body>${bad}`);
  const ms = performance.now() - t0;
  assert.ok(ms < 1500, `${name}: ${ms.toFixed(0)} ms`);
}
assert.equal(templateFingerprint(page(3, "x") + "<script ".repeat(50_000)), a, "an unclosed script at the end ends the page, it does not change what came before");

// --- networks ----------------------------------------------------------------------
const D = (d) => Date.parse(d);
const rows = [
  // one distributor: ONE network, whatever the dates (its pickups trickle in for weeks)
  { id: "s1", url: "https://a-news.example.com/pr", publishedAt: D("2026-08-03"), distributionPartner: "EIN Presswire" },
  { id: "s2", url: "https://b-daily.example.org/pr", publishedAt: D("2026-08-05"), distributionPartner: "ein presswire" },
  { id: "s3", url: "https://c-times.example.net/pr", distributionPartner: "EIN Presswire" }, // no date at all
  { id: "s4", url: "https://d-wire.example.io/pr", publishedAt: D("2026-09-28"), distributionPartner: "EIN Presswire" }, // two months on: still the same distributor
  // organic pickups: no partner expected; only the same template in the same week joins them
  { id: "s5", url: "https://e-blog.example.dev/pr", publishedAt: D("2026-08-04"), templateFingerprint: "tpl-A", organic: true },
  { id: "s6", url: "https://f-blog.example.app/pr", publishedAt: D("2026-08-06"), templateFingerprint: "tpl-A", organic: true },
  { id: "s7", url: "https://g-blog.example.xyz/pr", publishedAt: D("2026-08-30"), templateFingerprint: "tpl-A", organic: true }, // same template, weeks later: not linked
  { id: "s8", url: "https://independent.example.co/review", publishedAt: D("2026-08-12"), organic: true },
  { id: "s9", url: "https://news.independent.example.co/again", publishedAt: D("2026-08-20"), organic: true }, // same registrable domain as s8
];
const g = groupIntoNetworks(rows);
const netOf = (id) => g.networkOf[id];
assert.equal(netOf("s1"), netOf("s2"));
assert.equal(netOf("s2"), netOf("s3"), "an undated placement of the same partner is in the network");
assert.equal(netOf("s3"), netOf("s4"), "the same partner is one network whatever the dates");
assert.equal(netOf("s5"), netOf("s6"));
assert.notEqual(netOf("s7"), netOf("s5"), "the same template weeks later is not the same wave");
assert.equal(netOf("s8"), netOf("s9"), "one site is one source");
assert.equal(g.totalPlacements, 9);
assert.equal(g.independentSources, 4, "the distributor, the template pair, the lone template page, the one site");
assert.equal(g.uniqueDomains, 8);
assert.equal(g.unassigned, 0);
const big = g.networks[0];
assert.equal(big.size, 4);
assert.ok(big.reasons.includes("same-partner") && big.distributionPartner === "EIN Presswire");
assert.equal(g.networks.find((n) => n.members.includes("s8")).reasons.join(), "same-domain");
assert.deepEqual(g.networks.find((n) => n.members.includes("s5")).reasons, ["template+week"]);

// Organic is what says "independent": a row with neither a partner nor organic is of unknown origin.
const unknown = groupIntoNetworks([
  { id: "u1", url: "https://one.example.com/a" },
  { id: "u2", url: "https://two.example.org/b" },
  { id: "u3", url: "https://three.example.net/c", organic: true },
  { id: "u4", url: "https://four.example.io/d", organic: true },
]);
assert.equal(unknown.networkOf.u1, unknown.networkOf.u2, "no partner and not organic: one source until someone says where they came from");
assert.notEqual(unknown.networkOf.u3, unknown.networkOf.u4, "organic pickups are independent of each other");
assert.equal(unknown.independentSources, 3);
assert.equal(unknown.unassigned, 2);
assert.deepEqual(unknown.networks.find((n) => n.members.includes("u1")).reasons, ["partner-unknown"]);

assert.equal(groupIntoNetworks(rows, { windowDays: 30 }).networkOf.s7, groupIntoNetworks(rows, { windowDays: 30 }).networkOf.s5, "the template window is configurable");
assert.deepEqual(groupIntoNetworks([]), { networks: [], networkOf: {}, totalPlacements: 0, independentSources: 0, uniqueDomains: 0, unassigned: 0 });
assert.deepEqual(groupIntoNetworks(rows).networkOf, groupIntoNetworks([...rows].reverse()).networkOf, "input order does not matter");
// an undated organic pair on one template is joined (we cannot tell they are apart)
assert.equal(groupIntoNetworks([{ id: "t1", url: "https://p.example.com/", templateFingerprint: "x", organic: true }, { id: "t2", url: "https://q.example.org/", templateFingerprint: "x", organic: true, publishedAt: D("2026-08-01") }]).independentSources, 1);

// --- the report -------------------------------------------------------------------
const withState = rows.map((r, i) => ({
  ...r,
  state: ["live", "live", "live", "gone", "live", "link-missing", "suspect-soft-404", "live", "live-unverified"][i],
  rel: i === 1 ? "nofollow" : "dofollow",
  controlVerdict: i === 8 ? "soft-200" : "honest-404",
}));
const sum = summarizeSyndication(withState);
assert.equal(sum.totalPlacements, 9);
assert.equal(sum.live, 5);
assert.equal(sum.liveUnverified, 1, "live on a host that 200s everything: its own count, not live");
assert.equal(sum.liveDofollow, 4, "the nofollow one is not counted as a dofollow link");
assert.equal(sum.gone, 1);
assert.equal(sum.linkMissing, 1);
assert.equal(sum.unverified, 1);
assert.equal(sum.independentLive, 3, "the distributor, the template pair, and the site whose page is live: the unverifiable one doesn't add a source");
assert.equal(sum.independentSources, 4);
assert.deepEqual(sum.unreliableHosts, ["example.co"]);
assert.match(sum.headline, /9 placements, 5 live, from 3 independent sources\. \(1 more can't be verified\.\)/);
assert.ok(sum.warnings.some((w) => /can't be verified|aren't counted as live|not counted as live/.test(w)));
const unk = summarizeSyndication([{ id: "u1", url: "https://one.example.com/a", state: "live" }, { id: "u2", url: "https://two.example.org/b", state: "live" }]);
assert.equal(unk.independentLive, 1, "two live placements of unknown origin are one source");
assert.equal(unk.unassignedPlacements, 2);
assert.ok(unk.warnings.some((w) => /no distribution partner/.test(w) && /organic: true/.test(w)), "the report warns instead of counting every domain as independent");

// --- the server side ---------------------------------------------------------------
const PRIVATE = [
  "127.0.0.1", "10.1.2.3", "192.168.0.9", "169.254.169.254", "172.20.0.1", "100.64.0.1", "0.0.0.0", "198.18.0.1", "224.0.0.1", "192.0.2.5",
  "::", "::1", "fd00::1", "fe80::1", "ff02::1", "::ffff:10.0.0.1", "fec0::1",
  // IPv4 tucked inside IPv6, in every spelling the URL parser can hand us
  "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:169.254.169.254", "0:0:0:0:0:ffff:7f00:1", "::ffff:0:7f00:1",
  "::7f00:1", "::127.0.0.1", "::a9fe:a9fe", "::8.8.8.8",
  "64:ff9b::7f00:1", "64:ff9b::127.0.0.1", "64:ff9b::a9fe:a9fe", "64:ff9b:1::1",
  "2002:7f00:1::", "2002:a9fe:a9fe::1", "2002:0a00:0001::", "2002:c0a8:0101::",
  "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001:db8::1", "100::1",
];
for (const ip of PRIVATE) assert.ok(isPrivateAddress(ip), `${ip} must be refused`);
const PUBLIC = ["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700::1111", "2a00:1450:4001::200e", "::ffff:8.8.8.8", "::ffff:808:808", "64:ff9b::808:808", "2002:808:808::1"];
for (const ip of PUBLIC) assert.ok(!isPrivateAddress(ip), `${ip} is a public address`);
const pubLookup = async () => [{ address: "93.184.216.34" }];
// The same addresses as they reach the guard: inside a URL (the parser rewrites ::ffff:127.0.0.1 to ::ffff:7f00:1).
for (const u of [
  "http://169.254.169.254/latest", "http://localhost:8080/", "http://localhost./", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/", "http://[::ffff:a9fe:a9fe]/",
  "http://[::7f00:1]/", "http://[64:ff9b::7f00:1]/", "http://[64:ff9b::a9fe:a9fe]/", "http://[2002:7f00:1::]/", "http://[2002:a9fe:a9fe::]/", "http://[2001::1]/",
  "http://2130706433/", "http://0x7f000001/", "http://127.1/", "http://[fe80::1]/", "http://[fd00::1]/",
]) await assert.rejects(assertPublicUrl(u, { lookup: pubLookup }), /private/, `${u} must be refused`);
await assert.rejects(assertPublicUrl("file:///etc/passwd", { lookup: pubLookup }), /http/);
await assert.rejects(assertPublicUrl("http://sneaky.example.com/", { lookup: async () => [{ address: "93.184.216.34" }, { address: "10.0.0.5" }] }), /private/, "one private answer is enough to refuse");
await assert.rejects(assertPublicUrl("http://sneaky.example.com/", { lookup: async () => [{ address: "::ffff:7f00:1" }] }), /private/, "a mapped answer from DNS is refused too");
await assert.doesNotReject(assertPublicUrl("https://news.example.com/x", { lookup: pubLookup }));
await assert.doesNotReject(assertPublicUrl("http://[2606:4700::1111]/", { lookup: pubLookup }));

// Hosts on one local server: honest (404), soft (200 for anything), redirecting (to "/"), and a soft host
// whose every page — the invented one too — carries a link to the client.
// (fetch cannot set a Host header, so the host travels as the first path segment.)
const server = http.createServer((req, res) => {
  const m = /^\/__h\/([^/]+)(\/.*)?$/.exec(req.url) || [];
  const host = m[1];
  req.url = m[2] || "/";
  const known = req.url === "/real-story" || req.url === "/" || req.url === "/gone-story-ok";
  const isControl = /\/ranklens-control-/.test(req.url);
  if (host === "honest.test") {
    if (req.url === "/real-story") return res.writeHead(200, { "content-type": "text/html" }).end('<a href="https://client.example/ppf">PPF</a>');
    return res.writeHead(404).end("nope");
  }
  if (host === "soft.test") return res.writeHead(200, { "content-type": "text/html" }).end(known && !isControl ? "<p>page</p>" : "<p>Sorry, we could not find that, but here is our home page</p>");
  if (host === "sidebar.test") return res.writeHead(200, { "content-type": "text/html" }).end('<p>anything</p><aside><a href="https://client.example/ppf">Latest release</a></aside>');
  if (host === "redirect.test") {
    if (req.url === "/") return res.writeHead(200).end("home");
    return res.writeHead(302, { location: "/" }).end();
  }
  if (host === "folder.test") {
    // honest at the root, but everything under /news/ answers 200
    if (req.url.startsWith("/news/")) return res.writeHead(200).end("catch-all");
    return res.writeHead(404).end("nope");
  }
  res.writeHead(500).end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
// Every host name maps to the local server; the SSRF guard is swapped for a no-op (tests only).
const seen = [];
const localFetch = (u, init) => {
  const x = new URL(u);
  seen.push(u);
  return fetch(`http://127.0.0.1:${port}/__h/${x.host}${x.pathname}${x.search}`, init);
};
const noGuard = async () => {};
try {
  const opts = { fetchImpl: localFetch, guard: noGuard, clientDomain: "client.example" };
  assert.equal((await controlTest("https://honest.test/real-story", opts)).verdict, "honest-404");
  assert.equal((await controlTest("https://soft.test/real-story", opts)).verdict, "soft-200");
  assert.equal((await controlTest("https://soft.test/real-story", opts)).clientLinkOnControl, false);
  const side = await controlTest("https://sidebar.test/story", opts);
  assert.equal(side.verdict, "soft-200");
  assert.equal(side.clientLinkOnControl, true, "the invented page carries the client link: it is on every page");
  const red = await controlTest("https://redirect.test/real-story", opts);
  assert.equal(red.verdict, "soft-redirect");
  assert.match(red.finalUrl, /redirect\.test\/$/);
  assert.equal((await controlTest("https://folder.test/about", opts)).verdict, "honest-404", "the root says 404");
  assert.equal((await controlTest("https://folder.test/news/story", opts)).verdict, "soft-200", "but the folder the article is in answers 200 to anything");
  assert.equal((await controlTest("https://down.invalid/x", { fetchImpl: async () => { throw new Error("ECONNREFUSED"); }, guard: noGuard })).verdict, "unreachable");
  const guarded = await controlTest("http://169.254.169.254/x", { fetchImpl: async () => { throw new Error("must not be fetched"); } });
  assert.equal(guarded.verdict, "unreachable");
  assert.match(guarded.note, /private address refused/);
  const mapped = await controlTest("http://[::ffff:7f00:1]/x", { fetchImpl: async () => { throw new Error("must not be fetched"); } });
  assert.match(mapped.note, /private address refused/, "the default guard refuses the mapped form");
  // RANKLENS_ALLOW_PRIVATE_FETCH turns the placement monitor's guard off; it must not turn this one off, in any entry point
  process.env.RANKLENS_ALLOW_PRIVATE_FETCH = "1";
  try {
    let fetched = 0;
    const spy = async () => { fetched++; return new Response("", { status: 404 }); };
    assert.match((await controlTest("http://169.254.169.254/x", { fetchImpl: spy })).note, /private address refused/);
    assert.equal((await controlTests(["http://169.254.169.254/x", "http://[::ffff:7f00:1]/y"], { fetchImpl: spy })).size, 2);
    const batch = await checkSyndicationBatch(["http://10.0.0.5/story"], { clientDomain: "client.example", checkLink: async () => ({ statusCode: 200, found: true, checkedAt: 1 }), fetchImpl: spy });
    assert.equal(batch[0].control.verdict, "unreachable", "the batch's control test refused the private address too");
    assert.equal(fetched, 0, "nothing private was fetched with the environment switch on");
  } finally {
    delete process.env.RANKLENS_ALLOW_PRIVATE_FETCH;
  }

  // One control test per host FOLDER, however many URLs share it.
  seen.length = 0;
  const urls = ["https://honest.test/real-story", "https://honest.test/another", "https://soft.test/real-story", "https://soft.test/x", "https://redirect.test/x", "https://folder.test/news/a", "https://folder.test/news/b", "https://folder.test/about"];
  const map = await controlTests(urls, { fetchImpl: localFetch, guard: noGuard });
  assert.equal(map.size, 5, "honest, soft, redirect, folder/news and folder/ are five questions");
  assert.equal(seen.filter((u) => /ranklens-control/.test(u)).length, 5);
  // A cache carries answers between chunks: nothing is asked twice.
  seen.length = 0;
  const cache = new Map();
  await controlTests(urls.slice(0, 4), { fetchImpl: localFetch, guard: noGuard, cache });
  await controlTests(urls.slice(0, 4), { fetchImpl: localFetch, guard: noGuard, cache });
  assert.equal(seen.length, 2, "two folders, each asked once across both calls");

  // The batch: control + page check together. checkLink is the injected page check.
  const checkLink = async (url) => {
    const r = await localFetch(url, { method: "GET" });
    const html = await r.text();
    return { statusCode: r.status, found: /client\.example/.test(html), rel: "dofollow", anchor: "PPF", linkUrl: "https://client.example/ppf", checkedAt: 5 };
  };
  const rowsOut = await checkSyndicationBatch(["https://honest.test/real-story", "https://honest.test/missing", "https://soft.test/anything", "https://sidebar.test/story", "https://dead.invalid/x"], {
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
  assert.equal(by("https://sidebar.test/story").state, "live-unverified", "a link that is on every page of a host proves nothing");
  assert.equal(by("https://sidebar.test/story").control.clientLinkOnControl, true);
  assert.equal(by("https://dead.invalid/x").state, "unreachable");
  assert.equal(by("https://dead.invalid/x").error, "boom", "one failing URL does not stop the batch");
  await assert.rejects(checkSyndicationBatch([], { clientDomain: "x" }), /checkLink/);

  // A syndicated URL that redirects to where the invented page redirected is gone.
  const redirected = await checkSyndicationBatch(["https://redirect.test/old-story"], {
    clientDomain: "client.example",
    checkLink: async () => ({ statusCode: 200, found: true, finalUrl: "https://redirect.test/", rel: "dofollow", checkedAt: 6 }),
    fetchImpl: localFetch,
    guard: noGuard,
  });
  assert.equal(redirected[0].state, "gone");

  // After the deadline nothing new starts: the rows say so.
  seen.length = 0;
  const late = await checkSyndicationBatch(["https://honest.test/real-story", "https://soft.test/x"], { clientDomain: "client.example", checkLink, fetchImpl: localFetch, guard: noGuard, deadlineAt: Date.now() - 1 });
  assert.deepEqual(late.map((r) => r.skipped), [true, true]);
  assert.equal(seen.length, 0, "a spent deadline fetches nothing");

  // makeCheckLink: every fetch goes through the guard (each hop), the client's own links are followed once per batch.
  const clientFetches = [];
  const fakePlace = async (url, domain, o) => {
    // what checkPlacement does, in miniature: fetch the page, then follow its links to the client (HEAD)
    const page = await o.fetchImpl(url, { redirect: "follow" });
    const html = await page.text();
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    for (const h of hrefs) await o.fetchImpl(h, { method: "HEAD", redirect: "follow" });
    return { statusCode: page.status, found: hrefs.length > 0, checkedAt: 1 };
  };
  const hopFetch = async (u, init) => {
    if (u.includes("client.example")) {
      clientFetches.push(u);
      return new Response("", { status: 200 });
    }
    if (u === "https://hop.test/a") return new Response("", { status: 302, headers: { location: "http://169.254.169.254/steal" } });
    return new Response('<a href="https://client.example/ppf">x</a>', { status: 200 });
  };
  const refused = [];
  const guardSpy = async (u) => {
    refused.push(u);
    if (/169\.254/.test(u)) throw new Error("private address refused");
  };
  const cl = makeCheckLink(fakePlace, { fetchImpl: hopFetch, guard: guardSpy });
  for (const u of ["https://p1.test/x", "https://p2.test/x", "https://p3.test/x"]) await cl(u, "client.example", {});
  assert.equal(clientFetches.length, 1, "the client's link was followed once for three pages");
  const hop = await cl("https://hop.test/a", "client.example", {}).catch((e) => e);
  assert.match(String(hop?.message ?? hop), /private address refused/, "a redirect hop into a private address is refused");
  assert.ok(refused.includes("http://169.254.169.254/steal"), "the guard saw the redirect target, not just the first URL");
} finally {
  server.close();
}

console.log("pr syndication checks passed");
