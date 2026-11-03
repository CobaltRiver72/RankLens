// The PR / link-article editor's sanitizer (src/lib/html/sanitize.ts), what is read out of its HTML
// (extract.ts) and the blocks built from the client record (blocks.ts): allowed things stay, everything
// else is stripped, the result is idempotent, and links / images / text stay in step.
//
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/pr_editor_sanitize_check.ts
import assert from "node:assert/strict";
import { IFRAME_HOSTS, isCleanHtml, safeEmbedUrl, safeLinkUrl, sanitizeHtml } from "../src/lib/html/sanitize";
import { extractEmbeds, extractImages, extractLinks, htmlToPlain, textToHtml } from "../src/lib/html/extract";
import { aboutBlock, contactBlock, ctaBlock, displayPhone, embedBlock, faqBlock, figureBlock, formatHours, gbpEmbedBlock, gbpEmbedUrl, linkHtml, napBlock, pullQuoteBlock, youtubeEmbedUrl } from "../src/lib/html/blocks";

const ok = (m: string) => console.log("  ok:", m);
const S = sanitizeHtml;
const SHA = "a".repeat(64);

// --- stripped ----------------------------------------------------------------------------------
assert.equal(S('<p>Hi<script>alert(1)</script> there</p>'), "<p>Hi there</p>", "script and its code go");
assert.equal(S("<style>p{color:red}</style><p>x</p>"), "<p>x</p>");
assert.equal(S('<p onclick="x()" style="color:red" id="a">x</p>'), "<p>x</p>", "event handlers, style and id go");
assert.equal(S('<a href="javascript:alert(1)">x</a>'), "x", "a javascript: link loses its tag, keeps its text");
assert.equal(S('<a href="  JaVa\nScript:alert(1)">x</a>'), "x", "disguised javascript:");
assert.equal(S('<a href="jav&#x61;script:alert(1)">x</a>'), "x", "entity-disguised javascript:");
assert.equal(S('<a href="data:text/html;base64,AAA">x</a>'), "x");
assert.equal(S('<a href="/relative">x</a>'), "x", "no relative links");
assert.equal(S('<a href="https://user:pw@evil.example/">x</a>'), "x", "no credentials in a link");
assert.equal(S('<img src="javascript:alert(1)" alt="x">'), "");
assert.equal(S('<img src="data:image/png;base64,AAA" alt="x">'), "", "no data: images");
assert.equal(S('<img src="http://insecure.example/a.png" alt="x">'), "", "no outside pictures");
assert.equal(S('<img src="x" onerror="alert(1)">'), "");
assert.equal(S("<object data='x'></object><embed src='x'><form action='x'><input></form>"), "", "object / embed / form / input");
assert.equal(S("<svg onload='x()'><circle/></svg><p>a</p>"), "<p>a</p>");
assert.equal(S("<!-- hidden --><p>a</p><!DOCTYPE html>"), "<p>a</p>", "comments and doctype");
assert.equal(S("<p>5 < 6 and 7 > 3 & more</p>"), "<p>5 &lt; 6 and 7 &gt; 3 &amp; more</p>", "stray < > & are text");
assert.equal(S("<p>unterminated <a href='https://x.example"), "<p>unterminated &lt;a href='https://x.example</p>", "an unterminated tag is shown as text, never run");
assert.equal(S(undefined), "");
assert.equal(S("<font color=red>old</font> <center>tags</center>"), "old tags", "unknown tags drop, text stays");
assert.equal(S("<b>b</b><i>i</i><strike>s</strike><h1>h</h1><h6>x</h6>"), "<strong>b</strong><em>i</em><s>s</s><h2>h</h2><h4>x</h4>", "old tags are renamed");
assert.equal(S("<p>one<p>two"), "<p>one<p>two</p></p>", "unclosed tags are closed at the end");
assert.equal(S("</div></p><p>x</p>"), "<p>x</p>", "stray closing tags go");
assert.equal(S("<p></p><p>a</p><p><p></p></p><p> </p>"), "<p>a</p><p> </p>", "empty paragraphs go");
ok("scripts, handlers, unsafe URLs and unknown tags are stripped");

// --- links ----------------------------------------------------------------------------------------
assert.equal(S('<a href="https://x.example/a?b=1&c=2" rel="nofollow evil" target="_blank" data-anchor-type="exact" onclick="x">go</a>'), '<a href="https://x.example/a?b=1&amp;c=2" rel="nofollow noopener" target="_blank" data-anchor-type="exact">go</a>', "rel is filtered, a new-tab link gets noopener, the type is kept");
assert.equal(S('<a href="mailto:a@b.example">m</a><a href="tel:+13035551212">t</a>'), '<a href="mailto:a@b.example">m</a><a href="tel:+13035551212">t</a>');
assert.equal(S('<a href="https://x.example" rel="sponsored ugc nofollow">x</a>'), '<a href="https://x.example" rel="nofollow sponsored ugc">x</a>', "rel in one fixed order");
assert.equal(S('<a href="https://x.example" data-anchor-type="bogus" class="evil rl-button">x</a>'), '<a href="https://x.example" class="rl-button">x</a>', "unknown anchor types and classes go");
assert.equal(safeLinkUrl("ftp://x.example"), "");
ok("links: only http(s), mailto, tel; rel and anchor type limited");

// --- images ---------------------------------------------------------------------------------------
assert.equal(S(`<img src="/api/files/${SHA}" alt='A "tinted" car' width="300" height="x">`), `<img src="/api/files/${SHA}" alt="A &quot;tinted&quot; car" width="300" data-file="${SHA}">`, "a file-store image keeps its id; bad numbers go");
assert.equal(S('<img src="/api/files/not-a-hash" alt="x">'), "", "only real file ids");
assert.equal(S('<img src="https://cdn.example/a.png" alt="x">'), "", "not even https: the file store only");
ok("images: the file store only");

// --- iframes ---------------------------------------------------------------------------------------
const MAP = "https://www.google.com/maps?cid=12345678901234&output=embed";
const out = S(`<iframe src="${MAP}" width="600" height="360" title="Map" onload="x()" style="x" srcdoc="<script>"></iframe>`);
assert.match(out, /^<iframe src="https:\/\/www\.google\.com\/maps\?cid=12345678901234&amp;output=embed" title="Map" width="600" height="360" loading="lazy" referrerpolicy="no-referrer-when-downgrade" sandbox="[^"]+"><\/iframe>$/, "a Google Maps embed keeps only safe attributes and is sandboxed");
assert.equal(S('<iframe src="https://evil.example/maps"></iframe>'), "", "any other host is dropped");
assert.equal(S('<iframe src="https://www.google.com/search?q=x"></iframe>'), "", "google.com, but not maps");
assert.equal(S('<iframe src="https://www.google.com.evil.example/maps"></iframe>'), "", "look-alike host");
assert.equal(S('<iframe src="http://www.google.com/maps"></iframe>'), "", "https only");
assert.equal(S('<iframe src="javascript:alert(1)"></iframe>'), "");
assert.equal(S('<iframe srcdoc="<script>alert(1)</script>"></iframe>'), "", "srcdoc without a src is dropped");
assert.match(S('<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" allowfullscreen></iframe>'), /^<iframe src="https:\/\/www\.youtube\.com\/embed\/dQw4w9WgXcQ".* allowfullscreen><\/iframe>$/);
assert.equal(S('<iframe src="https://www.youtube.com/watch?v=dQw4w9WgXcQ"></iframe>'), "", "a watch page is not an embed");
assert.equal(safeEmbedUrl("https://www.youtube-nocookie.com/embed/abc123XYZ_-"), "https://www.youtube-nocookie.com/embed/abc123XYZ_-");
assert.deepEqual(extractEmbeds(`<div class="rl-embed" data-kind="gbp"><iframe src="${MAP}"></iframe></div><iframe src="https://evil.example/x"></iframe>`), [MAP], "only allowed embeds are listed");
ok("iframes: Google Maps and YouTube embeds only, other attributes rebuilt");

// the CSP's frame-src is the same list
import { FRAME_HOSTS, directivesFor } from "../server/csp.mjs";
assert.deepEqual([...FRAME_HOSTS].sort(), IFRAME_HOSTS.map((h) => `https://${h.host}`).sort(), "frame-src lists exactly the sanitizer's iframe hosts");
assert.ok(directivesFor({}).some((d: string) => d.startsWith("frame-src ") && d.includes("https://www.google.com")), "the policy carries frame-src");
ok("CSP frame-src matches the sanitizer's iframe hosts");

// --- classes and blocks -------------------------------------------------------------------------------
assert.equal(S('<div class="rl-block rl-nap evil" data-block="nap" data-x="1"><p class="x">a</p></div>'), '<div class="rl-block rl-nap" data-block="nap"><p>a</p></div>');
assert.equal(S('<span class="rl-credit">c</span><span class="evil">d</span>'), '<span class="rl-credit">c</span>d', "a span with no allowed class is dropped, its text stays");
assert.equal(S('<table><tr><td colspan="2" onclick="x">a</td><th rowspan="99" colspan="1">b</th></tr></table>'), '<table><tr><td colspan="2">a</td><th>b</th></tr></table>');
ok("classes, data attributes and table spans are limited");

// --- idempotent ---------------------------------------------------------------------------------------
const nasty = [
  "<p>Hi<script>x</script></p>",
  '<a href="https://x.example/?a=1&b=2" rel="nofollow" target=_blank>x &amp; y &copy; &bogus; & z</a>',
  `<figure class="rl-img" data-size="half" data-align="left"><img src="/api/files/${SHA}" alt="a" data-source="Jo"><figcaption>c <span class="rl-credit">Photo: Jo</span></figcaption></figure>`,
  `<iframe src="${MAP}" allowfullscreen></iframe>`,
  "<ul><li>a<li>b</ul><table><tr><td>x</table>",
  "<<p>>a<<<b>>",
  "<p a='1' a='2' b=\"x'y\">q</p>",
  "<div".repeat(200) + ">" + "</div>".repeat(200),
  "<p>" + "<b>".repeat(100) + "deep",
];
for (const html of nasty) {
  const once = S(html);
  assert.equal(S(once), once, `idempotent: ${html.slice(0, 40)}`);
  assert.equal(isCleanHtml(once), true);
}
assert.equal(isCleanHtml("<p onclick='x'>a</p>"), false, "dirty html is not clean");
assert.equal(isCleanHtml(undefined), true, "no html is clean");
assert.ok(S("<b>".repeat(5000)).length < 100000, "deep nesting is capped");
ok("sanitizing clean html changes nothing (idempotent), deep nesting is capped");

// --- hostile sizes: linear, not quadratic ------------------------------------------------------------------
for (const [label, piece] of [["unclosed <a", "<a href='https://x.example'>"], ["scripts", "<script>x</script>"], ["lone <", "<"], ["bare &", "&"], ["open <p", "<p>"], ["iframes", "<iframe src='https://evil.example'>"]] as const) {
  const big = piece.repeat(Math.ceil(2_000_000 / piece.length));
  const t0 = Date.now();
  S(big);
  assert.ok(Date.now() - t0 < 5000, `${label}: 2 MB sanitized in ${Date.now() - t0} ms`);
}
ok("2 MB of hostile markup is sanitized in seconds");

// --- html -> text / links / images ------------------------------------------------------------------------
const doc = [
  "<h2>Big news</h2>",
  '<p>We now offer <a href="https://client.example/ppf" data-anchor-type="exact">paint protection film</a> and <a href="https://other.example/x" rel="nofollow" target="_blank">a partner</a>.</p>',
  "<ul><li>One</li><li>Two</li></ul><ol><li>First</li><li>Second</li></ol>",
  "<blockquote><p>“We love it.”</p></blockquote>",
  "<table><tr><th>Pkg</th><th>Price</th></tr><tr><td>Basic</td><td>$100</td></tr></table>",
  `<figure class="rl-img" data-size="half" data-align="right"><img src="/api/files/${SHA}" alt="The bay" data-source="Sam" data-license="CC0"><figcaption>Our new bay <span class="rl-credit">Photo: Sam · Licence: CC0</span></figcaption></figure>`,
  `<div class="rl-embed" data-kind="gbp"><iframe src="${MAP}" title="m"></iframe></div>`,
  "<p>Line one<br>Line two &amp; three</p>",
].join("");
const text = htmlToPlain(doc);
assert.match(text, /^Big news\n\nWe now offer paint protection film and a partner\./);
assert.match(text, /• One\n• Two/);
assert.match(text, /1\. First\n2\. Second/);
assert.match(text, /Pkg \| Price\nBasic \| \$100/);
assert.match(text, /Line one\nLine two & three/);
assert.equal(htmlToPlain("<p>before</p><table><tr><th>A</th><th></th></tr><tr><td><p>x</p></td><td>y</td></tr></table><p>after</p>"), "before\n\nA |\nx | y\n\nafter", "a table row starts on its own line and keeps what came before it");
assert.equal(text.includes("Photo: Sam") || text.includes("<"), text.includes("Photo: Sam") && !text.includes("<"), "no markup in the text");
assert.ok(!/iframe|https:\/\/www\.google/.test(text), "embeds are not in the text");
assert.deepEqual(extractLinks(doc), [
  { url: "https://client.example/ppf", anchor: "paint protection film", anchorType: "exact" },
  { url: "https://other.example/x", anchor: "a partner", rel: "nofollow", newTab: true },
]);
assert.deepEqual(extractImages(doc), [{ src: `/api/files/${SHA}`, sha256: SHA, alt: "The bay", caption: "Our new bay", source: "Sam", license: "CC0", size: "half", align: "right" }]);
assert.deepEqual(extractLinks("<p>no links</p>"), []);
assert.deepEqual(extractLinks('<p><a href="javascript:x">bad</a></p>'), [], "an unsafe link is not a link");
assert.equal(textToHtml("One\nstill one\n\nTwo & <b>"), "<p>One<br>still one</p><p>Two &amp; &lt;b&gt;</p>", "old plain text opens as paragraphs");
assert.equal(htmlToPlain(textToHtml("One\n\nTwo")), "One\n\nTwo", "text -> html -> text is stable");
ok("html -> plain text, links and images read back in step");

// --- blocks from the client record ------------------------------------------------------------------------
const client = {
  name: "Acme Tint",
  client: "acmetint.example",
  homePoint: { cid: "9876543210123" },
  business: {
    gmbName: "Acme Tint & Detail",
    streetAddress: "12 Main St",
    addressLocality: "Denver",
    addressRegion: "CO",
    postalCode: "80202",
    telephone: "+13038565983",
    website: "https://acmetint.example",
    email: "hi@acmetint.example",
    gbpDescription: "We tint windows.\n\nWe protect paint.",
    hours: [
      { day: "Monday", opens: "08:00", closes: "17:00" },
      { day: "Tuesday", opens: "08:00", closes: "17:00" },
      { day: "Wednesday", opens: "08:00", closes: "17:00" },
      { day: "Saturday", closed: true },
    ],
  },
  owner: { firstName: "Sam", lastName: "Lee", role: "owner" as const, email: "sam@acmetint.example" },
};
const nap = napBlock(client)!;
assert.equal(isCleanHtml(nap), true, "a block is already clean");
assert.match(nap, /<strong>Acme Tint &amp; Detail<\/strong>/, "the Google name, escaped");
assert.match(nap, /12 Main St, Denver, CO 80202/);
assert.match(nap, /<a href="tel:\+13038565983">\(303\) 856-5983<\/a>/);
assert.match(nap, /Hours: Mon–Wed 8:00 AM–5:00 PM; Sat closed/);
assert.equal(napBlock({}), null, "no name, no block");
assert.equal(formatHours(undefined), "");
assert.equal(displayPhone("+13038565983"), "(303) 856-5983");
assert.match(aboutBlock(client)!, /<h3>About Acme Tint &amp; Detail<\/h3><p>We tint windows\.<\/p><p>We protect paint\.<\/p>/);
assert.equal(aboutBlock({ name: "X" }), null, "no description on the record, no block");
assert.match(contactBlock(client)!, /<strong>Sam Lee<\/strong>, Owner, Acme Tint &amp; Detail/);
assert.match(contactBlock(client)!, /mailto:sam@acmetint\.example/);
assert.equal(contactBlock({}), null);
assert.equal(gbpEmbedBlock(client)!.includes("cid=9876543210123&amp;output=embed"), true, "the map uses the client's own listing id");
assert.equal(gbpEmbedBlock({ business: { hasMap: "https://maps.google.com/?cid=555555555" } })!.includes("cid=555555555"), true, "or the saved listing link's");
assert.equal(gbpEmbedBlock({ name: "x" }), null, "no listing id, no map");
assert.equal(gbpEmbedUrl("abc"), null);
assert.equal(youtubeEmbedUrl("https://youtu.be/dQw4w9WgXcQ?t=3"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
assert.equal(youtubeEmbedUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
assert.equal(youtubeEmbedUrl("https://evil.example/watch?v=dQw4w9WgXcQ"), null);
assert.equal(embedBlock("youtube", "https://evil.example/embed/x", "t"), null);
assert.match(ctaBlock("Book now", "https://acmetint.example/book")!, /href="https:\/\/acmetint\.example\/book" class="rl-button"/);
assert.equal(ctaBlock("x", "javascript:alert(1)"), null);
assert.match(pullQuoteBlock("We love it", "Sam Lee", "Owner"), /<blockquote class="rl-pullquote" data-block="pullquote"><p>“We love it”<\/p><footer class="rl-attrib">— Sam Lee, Owner<\/footer><\/blockquote>/);
assert.match(faqBlock([{ q: "How long?", a: "Two hours." }, { q: "", a: "dropped" }]), /<h3>How long\?<\/h3><p>Two hours\.<\/p>/);
assert.equal(figureBlock({ sha256: SHA, alt: "" }), null, "a picture without alt text is refused");
const fig = figureBlock({ sha256: SHA, alt: "Bay", caption: "Our bay", source: "Sam", size: "half" })!;
assert.deepEqual(extractImages(fig), [{ src: `/api/files/${SHA}`, sha256: SHA, alt: "Bay", caption: "Our bay", source: "Sam", size: "half", align: "center" }], "a built figure reads back the same");
assert.equal(linkHtml({ url: "https://x.example", anchor: "go", rel: "nofollow", newTab: true, anchorType: "branded" }), '<a href="https://x.example" rel="nofollow noopener" target="_blank" data-anchor-type="branded">go</a>');
assert.equal(linkHtml({ url: "javascript:x", anchor: "go" }), null);
ok("blocks come from the client record, are clean, and read back");

console.log("pr_editor_sanitize_check: all passed");
