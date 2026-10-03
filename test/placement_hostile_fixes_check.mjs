// Round 7, Session D re-review (2026-10-01): three defects found measuring the page reader
// against hostile 2-5 MB pages and odd text.
//   1. scanAnchors was QUADRATIC on a page of unclosed <a …> tags (5 MB of '<a href="x">' ran past
//      40 s; the 60 s worker limit would have turned it into "unreachable" every week);
//   2. an İ (U+0130, Turkish) before a link moved every offset (toLowerCase makes it two characters),
//      so the link was cut out of the page and the check said "lost": a FALSE LOST flag;
//   3. guards.ts readable() was quadratic on '<' with no '>' after it, on the server's event loop,
//      on every vault write (100,000 '<' took 10 s; 200,000 took 40 s).
// Run: node test/placement_hostile_fixes_check.mjs
import assert from "node:assert/strict";
import { performCheck } from "../server/placementWorker.mjs";
import { scanAnchors, metaTags } from "../src/lib/placement/checkPlacement.ts";
import { mainBlock, mainText, pageTitle } from "../src/lib/placement/diff.ts";
import { lowerKeepLength } from "../src/lib/placement/lowerHtml.ts";
import { dropTags, readable, guardViolations } from "../src/lib/placement/guards.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const MB5 = 5 * 1024 * 1024;
const rep = (s, bytes = MB5) => s.repeat(Math.ceil(bytes / s.length)).slice(0, bytes);
const timed = (fn) => {
  const t = process.hrtime.bigint();
  const v = fn();
  return { v, ms: Number(process.hrtime.bigint() - t) / 1e6 };
};
const C = "https://client.example/ppf/";
const link = `<a href="${C}">Best client</a>`;

// 1. unclosed anchors, 5 MB: linear now.
for (const [name, html] of [
  ["<a href> never closed", rep('<a href="x">')],
  ["<a x> (no href) never closed", rep("<a x>")],
  ["client links never closed", rep(`<a href="${C}">`)],
]) {
  const { ms } = timed(() => scanAnchors(html));
  assert.ok(ms < 6000, `${name}: ${Math.round(ms)} ms`); // was > 40,000 ms
}
ok("5 MB of unclosed <a …> tags is scanned in seconds, not minutes (was > 40 s)");

// ...and the whole check, as the worker runs it, on the same pages.
{
  const html = rep('<a href="x">') + link;
  const page = { status: 200, url: "https://pub.example/post", headers: { get: () => null }, text: async () => html, cancel() {} };
  const fetchImpl = async (u, init = {}) => (init.method === "HEAD" ? { ...page, text: async () => "" } : page);
  const t = Date.now();
  const r = await performCheck({ url: page.url, domain: "client.example", targetPage: C, anchorText: "Best client", wantVersion: true, noLive: true, now: Date.now(), live: { item: { id: "i", projectId: "p", liveUrl: page.url }, kit: null, sent: null } }, fetchImpl);
  assert.ok(Date.now() - t < 10_000, "the whole check on a hostile 5 MB page stays well inside the worker's 60 s limit");
  assert.ok(r.result.outcome !== undefined);
}
ok("the whole check (fetch, scan, live version, gzip) on a hostile 5 MB page finishes in seconds");

// the answers did not change for ordinary pages
{
  const a = scanAnchors(`<p>Hi <a class="x" href="https://a.example/?q=1&amp;r=2" rel="nofollow">A &amp; B</a> and <A HREF='/b'>b <img alt="pic"></A><a name=top>no href</a></p>`);
  assert.deepEqual(a.map((x) => [x.href, x.rel, x.text]), [["https://a.example/?q=1&r=2", "nofollow", "A & B"], ["/b", "", "b"]]);
}
ok("scanAnchors still reads hrefs, rels, text and skips anchors without an href");

// 2. İ before the link: the link is still found, with its own text.
{
  const html = "İ".repeat(2000) + `<html><head><title>İstanbul rehberi</title><meta name="robots" content="index"></head><body><article><p>Merhaba İstanbul ${link} tamam.</p></article></body></html>`;
  const a = scanAnchors(html);
  assert.equal(a.length, 1);
  assert.equal(a[0].href, C);
  assert.equal(a[0].text, "Best client");
  assert.equal(html.slice(a[0].start, a[0].end), link, "its offsets index the page itself");
  assert.equal(pageTitle(html), "İstanbul rehberi");
  assert.ok(mainText(html).includes("Merhaba İstanbul Best client tamam."));
  assert.equal(metaTags(html)[0].content, "index");
  const page = { status: 200, url: "https://pub.example/post", headers: { get: () => null }, text: async () => html, cancel() {} };
  const r = await performCheck({ url: page.url, domain: "client.example", targetPage: C, anchorText: "Best client", now: Date.now() }, async (u, init = {}) => (init.method === "HEAD" ? { ...page, text: async () => "" } : page));
  assert.equal(r.result.found, true, "a page full of İ is not 'lost'");
  assert.equal(r.result.anchor, "Best client");
  // a robots nofollow after the İs is still seen
  const nf = "İ".repeat(50) + `<meta name="robots" content="nofollow">` + link;
  assert.equal(metaTags(nf).some((m) => /nofollow/.test(m.content ?? "")), true);
  // and the helper is the only one-to-one lowercasing: same length, same letters
  assert.equal(lowerKeepLength("İSTANBUL <A HREF>").length, "İSTANBUL <A HREF>".length);
  assert.equal(lowerKeepLength("İSTANBUL <A HREF>"), "istanbul <a href>");
}
ok("a page with İ (Turkish) before the link: found, right anchor, right offsets, title, text and meta");

// 3. readable(): linear; dropTags reads tags the way a browser does; a stray '<' no longer eats the agency's name.
{
  const old = (t) =>
    t.replace(/<(?=[A-Za-z/!?])[^>]*>/g, (tag) => {
      const vals = [...tag.matchAll(/=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
      return vals.length ? ` ${vals.join(" ")} ` : "";
    });
  const samples = ["", "plain", "a<b", "a>b", "<<a href=x>>", 'x <a href="y" title=\'z\' data=w>t</a> end', "<<<", "Shop<b></b>Positioner", "<img alt='Shop Positioner'>", "a < b > c < d", "<p class=a>one</p><p>two</p>", "<!-- c --> t", "<a", "<a href=x", "x<y>z<w", "5 < 6 and 7 > 3", "<>", "< Shop<b></b>Positioner", "<<Shop<b></b>Positioner", "a</b>b<!-- x -->c<?php y?>d"];
  for (const s of samples) assert.equal(dropTags(s), old(s), JSON.stringify(s));
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const alphabet = ["<", ">", "<", ">", "a", " ", "=", '"', "'", "x", "&amp;", "/"];
  for (let n = 0; n < 5000; n++) {
    let s = "";
    for (let k = rnd() * 40; k > 0; k--) s += alphabet[Math.floor(rnd() * alphabet.length)];
    assert.equal(dropTags(s), old(s), JSON.stringify(s));
  }
  for (const [name, text] of [["'<' x 5 MB", rep("<")], ["'<a ' x 5 MB", rep("<a ")], ["'<' then '=\"' x 1 MB", "<" + rep('="', 1024 * 1024)]]) {
    const { ms } = timed(() => readable(text));
    assert.ok(ms < 3000, `${name}: ${Math.round(ms)} ms`); // was minutes
  }
  // the rules still catch the agency name hidden in markup, behind a lot of text
  for (const sneaky of ["< Shop<b></b>Positioner", "x < Shop<i></i> Positioner", "Shop<!-- c -->Positioner", "shop&shy;positioner", "Shop<</b>Positioner", "Shop< x>Positioner", "Shop<1>Positioner", "Shop<> Positioner", "https://shop%E2%80%8Bpositioner.com", "shop%C2%ADpositioner", "Shop — Positioner", "Shop·Positioner", "Shop/Positioner", "Shoр Positioner", "ｓｈｏｐ positioner"]) {
    assert.equal(guardViolations({}, { prRelease: [{ id: "r1", projectId: "p", status: "draft", body: sneaky }] })[0]?.code, "agency-name", sneaky);
  }
  assert.equal(guardViolations({}, { prRelease: [{ id: "r1", projectId: "p", status: "draft", body: "dis<>avow" }] })[0]?.code, "disavow");
  for (const fine of ["shopping positions", "5 < 6 and 7 > 3", "a shop, then a positive"]) assert.equal(guardViolations({}, { prRelease: [{ id: "r1", projectId: "p", status: "draft", body: fine }] }).length, 0, fine);
  const hidden = rep("<", 1024 * 1024) + " Shop<b></b>Positioner";
  const { v, ms } = timed(() => guardViolations({}, { prRelease: [{ id: "r1", projectId: "p", status: "draft", body: hidden }] }));
  assert.ok(ms < 5000, `${Math.round(ms)} ms`);
  assert.equal(v[0]?.code, "agency-name");
}
ok("readable() (every vault write's rule check) is linear on 5 MB of '<' and gives the same text as before");

console.log("placement hostile-page fixes: passed");
