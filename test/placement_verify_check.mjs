// Round 7, Session D: the placement check (moved to shared code, unchanged),
// live versions and their diff against Sent, the link context, and the alerts
// the weekly re-check raises. Pure: no network.
// Run: node test/placement_verify_check.mjs
import assert from "node:assert/strict";
import * as market from "../mcp/tools/marketplace.mjs";
import * as shared from "../src/lib/placement/checkPlacement.ts";
import {
  buildLiveVersion,
  containment,
  diffFlags,
  diffVersions,
  itemAfterCheck,
  newLiveAt,
  jaccard,
  linkContext,
  mainBlock,
  mainText,
  placementAlerts,
  resultSignature,
  sentLinks,
  shingles,
  versionLinks,
} from "../src/lib/placement/diff.ts";

const ok = (m) => console.log(`  ✓ ${m}`);

// 1. checkPlacement lives in shared code; the MCP module re-exports the same functions.
{
  for (const n of ["checkPlacement", "anchorMatch", "extractLinks", "decodeEntities"]) assert.equal(market[n], shared[n], `${n} is the shared one`);
  // The extraction the old tests relied on, unchanged.
  const links = shared.extractLinks('<p>See <a class="x" href="https://c.example/a?x=1&amp;y=2" rel="nofollow">the <b>best</b> film</a> and <a href=/b>two</a></p>');
  assert.deepEqual(links, [
    { href: "https://c.example/a?x=1&y=2", rel: "nofollow", text: "the best film" },
    { href: "/b", rel: "", text: "two" },
  ]);
  ok("checkPlacement and its helpers are shared code; MCP re-exports them");
}

// 2. A page, the way a blog post really looks: chrome around an article.
const CLIENT = "sfsc.example";
const page = (anchor, href, extra = "") => `<!doctype html><html><head><title>Why ceramic coating lasts &amp; lasts | Blog</title><script>var a="<a href='https://evil.example/x'>no</a>"</script></head>
<body><header><a href="/">Home</a><nav><a href="/about">About</a></nav></header>
<article><h1>Why ceramic coating lasts</h1>
<p>Most people wash their car weekly. A good coating changes that. For a detailer who cares, <a href="${href}" rel="noopener">${anchor}</a>, is the place to start, and it shows.</p>
<p>Wax wears off in weeks. Ceramic coating protects paint for years when it is applied properly by someone trained.${extra}</p>
</article><footer><a href="https://twitter.com/blog">Follow</a></footer></body></html>`;

// 3. The article block, the text, the links (exact), the context.
{
  const html = page("So Fresh So Clean", "https://sfsc.example/ceramic/?utm=x");
  const block = mainBlock(html);
  assert.ok(block.includes("Why ceramic coating lasts"));
  assert.ok(!block.includes("Follow") && !block.includes("About") && !block.includes("evil.example"), "no header, nav, footer or script");
  const text = mainText(html);
  assert.match(text, /^Why ceramic coating lasts\nMost people wash their car weekly\./);
  const links = versionLinks(html, "https://blog.example/post");
  assert.deepEqual(links.map((l) => [l.href, l.anchor, l.rel]), [["https://sfsc.example/ceramic/?utm=x", "So Fresh So Clean", "dofollow"]]);

  const tag = shared.scanAnchors(html).find((a) => a.href.includes("sfsc"));
  const ctx = linkContext(html, tag, { rel: "dofollow", abs: "https://sfsc.example/ceramic/?utm=x", resolvedUrl: "https://sfsc.example/ceramic/" });
  assert.equal(ctx.anchor, "So Fresh So Clean");
  assert.equal(ctx.sentence, "For a detailer who cares, So Fresh So Clean, is the place to start, and it shows.");
  assert.equal(ctx.href, "https://sfsc.example/ceramic/?utm=x");
  assert.equal(ctx.resolvedUrl, "https://sfsc.example/ceramic/");
  assert.equal(ctx.rel, "dofollow");
  ok("article block, text, links and link context");
}

// 4. The diff against Sent (acceptance 4: a changed anchor shows the diff).
{
  const kit = {
    id: "k1",
    projectId: "p1",
    copyText: "Why ceramic coating lasts\nMost people wash their car weekly. A good coating changes that. For a detailer who cares, So Fresh So Clean, is the place to start, and it shows.\nWax wears off in weeks. Ceramic coating protects paint for years when it is applied properly by someone trained.",
    link: { anchorText: "So Fresh So Clean", targetUrl: "https://sfsc.example/ceramic/" },
    extraLinks: [{ url: "https://www.iihs.org/", anchor: "IIHS" }],
  };
  const item = { id: "l1", projectId: "p1", liveUrl: "https://blog.example/post" };
  const fake = (html) => ({ result: {}, html, pageUrl: "https://blog.example/post", matches: [], best: null });
  const diffOf = (html, extraLinks = kit.extraLinks) => buildLiveVersion({ item, kit: { ...kit, extraLinks }, detailed: fake(html), clientDomain: CLIENT, now: 1000 }).diff;

  // The same, plus the extra link the kit carried.
  const same = page("So Fresh So Clean", "https://sfsc.example/ceramic/", ' See <a href="https://www.iihs.org/">IIHS</a>.');
  let d = diffOf(same);
  assert.equal(d.anchorChanged, false);
  assert.equal(d.targetChanged, false);
  assert.equal(d.linksAdded, undefined);
  assert.equal(d.linksRemoved, undefined);
  assert.ok(d.copySimilarity >= 0.9, `copy mostly intact: ${d.copySimilarity}`);
  assert.deepEqual(diffFlags(d), []);

  // Anchor changed, same target.
  d = diffOf(page("click here", "https://sfsc.example/ceramic/", ' See <a href="https://www.iihs.org/">IIHS</a>.'));
  assert.equal(d.anchorChanged, true);
  assert.equal(d.targetChanged, false);
  assert.deepEqual(diffFlags(d), ["anchor changed"]);

  // Target changed: the link now goes to the homepage.
  d = diffOf(page("So Fresh So Clean", "https://sfsc.example/", ' See <a href="https://www.iihs.org/">IIHS</a>.'));
  assert.equal(d.targetChanged, true);
  assert.equal(d.anchorChanged, false);
  assert.deepEqual(diffFlags(d), ["target changed"]);

  // A link added (a casino) and a link removed (the IIHS one), exactly.
  d = diffOf(page("So Fresh So Clean", "https://sfsc.example/ceramic/", ' Also <a href="https://casino.example/">best casino</a>.'));
  assert.deepEqual(d.linksAdded.map((l) => l.href), ["https://casino.example/"]);
  assert.deepEqual(d.linksRemoved.map((l) => l.href), ["https://www.iihs.org/"]);
  assert.deepEqual(diffFlags(d), ["1 link added", "1 link removed"]);

  // The placement link itself gone: it is the removed one.
  d = diffOf(page("", "", "").replace(/<a [^>]*><\/a>/, "just ours"));
  assert.equal(d.linksRemoved[0].href, "https://sfsc.example/ceramic/");
  assert.equal(d.anchorChanged, undefined, "nothing to compare");

  // Copy rewritten: a different article around the same link.
  const rewritten = `<html><body><article><p>Buy cheap widgets today from our partners, <a href="https://sfsc.example/ceramic/">So Fresh So Clean</a>. Nothing about cars is said in this paragraph at all, honestly, none whatsoever.</p></article></body></html>`;
  d = diffOf(rewritten);
  assert.ok(d.copySimilarity < 0.3, `rewritten: ${d.copySimilarity}`);
  assert.match(diffFlags(d).join(), /copy rewritten/);

  // A normal WordPress page: author, category, tag, related-post and share links. None of them is "added".
  const wp = page("So Fresh So Clean", "https://sfsc.example/ceramic/", ' See <a href="https://www.iihs.org/">IIHS</a>.').replace("</article>", `<p class="meta">By <a href="https://blog.example/author/jess/">Jess</a> in <a href="https://blog.example/category/detailing/">Detailing</a>, tagged <a href="/tag/ceramic/">ceramic</a> <a href="https://www.blog.example/2024/05/older-post/">Older post</a></p><div class="share"><a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a> <a href="https://twitter.com/intent/tweet?text=x">Tweet</a> <a href="https://www.linkedin.com/shareArticle?mini=true&url=x">Post</a> <a href="https://wa.me/?text=x">WhatsApp</a></div></article>`);
  d = diffOf(wp);
  assert.equal(d.linksAdded, undefined, "the publisher's own links and share buttons are not added links");
  assert.equal(d.linksRemoved, undefined);
  assert.deepEqual(versionLinks(wp, "https://blog.example/post").map((l) => l.href).sort(), ["https://sfsc.example/ceramic/", "https://www.iihs.org/"], "only what the writer put in");
  assert.ok(versionLinks(wp, "https://blog.example/post", new Map(), 60, "facebook.com").some((l) => l.href.includes("facebook.com")), "a link to the client is kept even if it looks like a share link");
  // A real extra link (a casino) is still caught.
  assert.deepEqual(diffOf(wp.replace("</article>", '<p><a href="https://casino.example/">best casino</a></p></article>')).linksAdded.map((l) => l.href), ["https://casino.example/"]);

  // Nothing to compare with: no diff, but the version and context are still kept.
  const v = buildLiveVersion({ item, detailed: fake(same), clientDomain: CLIENT, now: 5, actor: "monitor" });
  assert.equal(v.diff, undefined);
  assert.equal(v.kind, "live");
  assert.equal(v.id, "pv|live|l1|5");
  assert.equal(v.title, "Why ceramic coating lasts & lasts | Blog");
  assert.equal(v.updatedBy, "monitor");

  // Against a stored Sent version rather than the kit.
  const sent = { id: "pv-sent", kitId: "k1", copyText: kit.copyText, links: sentLinks(kit) };
  const v2 = buildLiveVersion({ item, kit, sent, detailed: fake(page("click here", "https://sfsc.example/ceramic/")), clientDomain: CLIENT, now: 7 });
  assert.equal(v2.kitId, "k1");
  assert.equal(v2.diff.anchorChanged, true);
  ok("diff: anchor changed, target changed, link added/removed, copy rewritten — and nothing flagged when nothing changed");
}

// 5. Shingles: Jaccard for "similar text" across the vault, containment for "how much of the copy is left".
{
  const a = shingles("one two three four five six seven eight nine ten");
  assert.equal(a.size, 6);
  assert.equal(jaccard(a, a), 1);
  assert.equal(jaccard(a, shingles("completely different words in another order entirely here now")), 0);
  const b = shingles("one two three four five six seven eight nine ten eleven twelve");
  assert.ok(jaccard(a, b) > 0.5 && jaccard(a, b) < 1);
  assert.equal(containment(a, b), 1, "all of a is in b");
  assert.equal(shingles("").size, 0);
  ok("5-word shingles");
}

// 6. The alerts (acceptance 8's judgement; the run itself is placement_monitor_check.mjs).
{
  const good = { checkedAt: 1, statusCode: 200, found: true, outcome: "verified", rel: "dofollow", anchor: "ceramic coating", linkUrl: "https://sfsc.example/ceramic/", pointsToTarget: true };
  const now = 10 * 86_400_000;
  const a = (next, extra = {}) => placementAlerts({ prev: good, next: { checkedAt: now, statusCode: 200, ...next }, statusBefore: "verified", now, ...extra });
  const kinds = (x) => x.map((y) => `${y.kind}:${y.severity}`);

  assert.deepEqual(a({ ...good }), [], "nothing changed, nothing raised");
  assert.deepEqual(kinds(a({ found: false, outcome: "lost" })), ["link-lost:high"]);
  assert.deepEqual(kinds(a({ found: false, outcome: "lost", statusCode: 404 })), ["link-lost:high"]);
  assert.match(a({ found: false, outcome: "lost", statusCode: 404 })[0].title, /page is gone \(404\)/);
  assert.deepEqual(kinds(a({ ...good, rel: "nofollow", outcome: "lost" })), ["link-nofollow:high"]);
  assert.deepEqual(kinds(a({ ...good, rel: "sponsored", outcome: "lost" })), ["link-nofollow:high"]);
  assert.deepEqual(kinds(a({ ...good, outcome: "wrong-target", pointsToTarget: false, linkUrl: "https://sfsc.example/", resolvedUrl: "https://sfsc.example/" }, { plannedTarget: "https://sfsc.example/ceramic/" })), ["link-moved:high"]);
  const moved = a({ ...good, outcome: "wrong-target", pointsToTarget: false, linkUrl: "https://sfsc.example/" }, { plannedTarget: "https://sfsc.example/ceramic/" })[0];
  assert.match(moved.detail, /sfsc\.example, not sfsc\.example\/ceramic/);
  const an = a({ ...good, anchor: "click here" });
  assert.deepEqual(kinds(an), ["anchor-changed:medium"]);
  assert.match(an[0].detail, /ceramic coating.*click here/);

  // Anchor-changed is an event: carried for 14 days while the anchor stays, then gone.
  const carried = placementAlerts({ prev: { ...good, anchor: "click here" }, next: { ...good, checkedAt: now + 86_400_000, anchor: "click here" }, statusBefore: "verified", existing: an, now: now + 86_400_000 });
  assert.deepEqual(kinds(carried), ["anchor-changed:medium"]);
  assert.deepEqual(placementAlerts({ prev: { ...good, anchor: "click here" }, next: { ...good, anchor: "click here" }, statusBefore: "verified", existing: an, now: now + 15 * 86_400_000 }), [], "after 14 days");

  // A lost link stays raised, with the date it was first missed, until it is back.
  const lost = a({ found: false, outcome: "lost" });
  const still = placementAlerts({ prev: { ...good, found: false, outcome: "lost" }, next: { checkedAt: now + 7 * 86_400_000, statusCode: 200, found: false, outcome: "lost" }, statusBefore: "lost", existing: lost, now: now + 7 * 86_400_000 });
  assert.equal(still[0].since, now, "since the first miss");
  const back = placementAlerts({ prev: { ...good, found: false, outcome: "lost" }, next: { ...good, checkedAt: now + 14 * 86_400_000 }, statusBefore: "lost", existing: still, now: now + 14 * 86_400_000 });
  assert.deepEqual(kinds(back), ["link-restored:good"], "the loss alert ends, good news for two weeks");

  // Claimed live by the vendor but never verified and not on the page.
  assert.deepEqual(kinds(placementAlerts({ prev: undefined, next: { checkedAt: now, statusCode: 200, found: false, outcome: "lost" }, statusBefore: "live", now })), ["link-lost:medium"]);

  // Unreachable concludes nothing; three weeks running is raised low, and existing alerts are kept.
  const unreachable = { checkedAt: now, statusCode: null, found: false, outcome: "unreachable", error: "fetch failed: timeout" };
  assert.deepEqual(placementAlerts({ prev: good, next: unreachable, statusBefore: "verified", unreachableStreak: 2, now }), []);
  assert.deepEqual(kinds(placementAlerts({ prev: good, next: unreachable, statusBefore: "verified", unreachableStreak: 3, now })), ["page-unreachable:low"]);
  assert.deepEqual(kinds(placementAlerts({ prev: good, next: unreachable, statusBefore: "verified", existing: lost, unreachableStreak: 1, now })), ["link-lost:high"]);
  ok("alerts: lost, page gone, nofollow, moved, anchor changed, restored, unreachable streak");
}

// 7. What counts as "the result changed" (snapshots only then), and the plan item after a check.
{
  const c = { checkedAt: 1, statusCode: 200, found: true, outcome: "verified", rel: "dofollow", anchor: "Ceramic  Coating!", linkUrl: "https://www.sfsc.example/ceramic", resolvedUrl: "https://sfsc.example/ceramic/" };
  assert.equal(resultSignature(c), resultSignature({ ...c, checkedAt: 99, anchor: "ceramic coating", resolvedUrl: "https://sfsc.example/ceramic?x=1" }), "same result, however spelled");
  assert.notEqual(resultSignature(c), resultSignature({ ...c, rel: "nofollow" }));
  assert.notEqual(resultSignature(c), resultSignature({ ...c, anchor: "click here" }));
  assert.notEqual(resultSignature(c), resultSignature({ ...c, resolvedUrl: "https://sfsc.example/" }));
  assert.notEqual(resultSignature(c), resultSignature({ ...c, found: false, outcome: "lost" }));
  assert.equal(resultSignature({ ...c, outcome: "unreachable" }), null);
  assert.equal(resultSignature(undefined), null);

  const item = { id: "l1", projectId: "p1", status: "verified", verifiedAt: 5, createdAt: 1, updatedAt: 1 };
  assert.equal(itemAfterCheck(item, { checkedAt: 9, statusCode: null, found: false, outcome: "unreachable" }, { now: 9 }), null, "unreachable changes nothing");
  const lost = itemAfterCheck(item, { checkedAt: 9, statusCode: 200, found: false, outcome: "lost" }, { now: 10, actor: "monitor" });
  assert.equal(lost.status, "lost");
  assert.equal(lost.lostAt, 9, "the day it was first found missing");
  assert.equal(lost.updatedBy, "monitor");
  const stillLost = itemAfterCheck(lost, { checkedAt: 99, statusCode: 200, found: false, outcome: "lost" }, { now: 99 });
  assert.equal(stillLost.lostAt, 9, "kept while it stays lost");
  const back = itemAfterCheck(stillLost, { checkedAt: 120, statusCode: 200, found: true, outcome: "verified", rel: "dofollow" }, { now: 120 });
  assert.equal(back.status, "verified");
  assert.equal(back.verifiedAt, 5, "verifiedAt is the first day it was verified; a re-check does not move it");
  assert.ok(!("lostAt" in back), "cleared when it is back");
  assert.equal(item.status, "verified", "the input is not changed");

  // The live date: the first day it was verified (or this check's day), set once, never moved; newLiveAt says an annotation is due.
  const ordered = { id: "l2", projectId: "p1", status: "ordered", createdAt: 1, updatedAt: 1 };
  const DAY = 86_400_000;
  const t0 = Date.UTC(2026, 9, 1, 12);
  const live1 = itemAfterCheck(ordered, { checkedAt: t0, statusCode: 200, found: true, outcome: "verified", rel: "dofollow" }, { now: t0 });
  assert.equal(live1.liveAt, "2026-10-01");
  assert.equal(newLiveAt(ordered, live1), true);
  const live2 = itemAfterCheck(live1, { checkedAt: t0 + 7 * DAY, statusCode: 200, found: true, outcome: "verified", rel: "dofollow" }, { now: t0 + 7 * DAY });
  assert.equal(live2.liveAt, "2026-10-01", "never moved");
  assert.equal(newLiveAt(live1, live2), false, "the annotation is written once");
  const old = itemAfterCheck({ ...ordered, status: "live", verifiedAt: Date.UTC(2026, 8, 20) }, { checkedAt: t0, statusCode: 200, found: true, outcome: "verified", rel: "dofollow" }, { now: t0 });
  assert.equal(old.liveAt, "2026-09-20", "an item verified before takes the day it was first verified");
  const lostFirst = itemAfterCheck(ordered, { checkedAt: t0, statusCode: 200, found: false, outcome: "lost" }, { now: t0 });
  assert.equal(lostFirst.liveAt, undefined, "a link that is not live has no live date");
  ok("what counts as a changed result; the plan item after a check (lostAt)");
}

console.log("placement verification checks passed");
