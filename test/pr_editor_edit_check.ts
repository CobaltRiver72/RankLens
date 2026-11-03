// Pointing at things in editor HTML (src/lib/html/outline.ts) and changing or removing them (edit.ts): ids, links, blocks, pictures.
//
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/pr_editor_edit_check.ts
import assert from "node:assert/strict";
import { changeLink, removeAt, replaceAt } from "../src/lib/html/edit";
import { blockIndex, kindOf, outline, outlineBlocks } from "../src/lib/html/outline";
import { tableBlock, napBlock } from "../src/lib/html/blocks";
import { sanitizeHtml } from "../src/lib/html/sanitize";

const ok = (m: string) => console.log("  ok:", m);
const SHA = "a".repeat(64);
const html = sanitizeHtml(
  [
    "<h2>Title</h2>",
    '<p>One <a href="https://x.example/a" rel="nofollow" target="_blank" data-anchor-type="exact">first <strong>link</strong></a> and <a href="tel:+1303">call</a>.</p>',
    "<p>Two <a href=\"https://x.example/b\">second</a>.</p>",
    "<ul><li>a</li></ul>",
    `<figure class="rl-img" data-size="half" data-align="left"><img src="/api/files/${SHA}" alt="Bay" data-file="${SHA}"><figcaption>Cap</figcaption></figure>`,
    '<div class="rl-embed" data-kind="gbp"><iframe src="https://www.google.com/maps?cid=12345678&amp;output=embed" title="m"></iframe></div>',
    napBlock({ name: "Acme", business: { gmbName: "Acme", telephone: "+13038565983" } })!,
    tableBlock([["A", "B"], ["1", "2"]])!,
    '<blockquote class="rl-pullquote" data-block="pullquote"><p>“Q”</p><footer class="rl-attrib">— S</footer></blockquote>',
    "<hr>",
  ].join(""),
);
const o = outline(html);
assert.deepEqual(o.blocks.map((b) => b.id), ["h1", "p1", "p2", "list1", "image1", "gbp1", "nap1", "table1", "pullquote1", "hr1"]);
assert.deepEqual(o.links.map((l) => [l.id, l.anchor, l.rel ?? null, l.anchorType ?? null]), [["link1", "first link", "nofollow", "exact"], ["link2", "call", null, null], ["link3", "second", null, null], ["link4", "(303) 856-5983", null, null]]);
assert.deepEqual(o.images.map((i) => [i.id, i.sha256, i.alt, i.size]), [["image1", SHA, "Bay", "half"]]);
assert.equal(o.blocks.find((b) => b.id === "p1")!.preview, "One first link and call.");
assert.equal(blockIndex(html, "NAP1"), 6, "ids are not case sensitive");
assert.equal(blockIndex(html, SHA), 4, "a picture by its file id");
assert.equal(blockIndex(html, "faq1"), -1);
assert.equal(kindOf("<div>x</div>"), "other");
assert.equal(tableBlock([]), null);
assert.match(tableBlock([["A"], ["1", "2"]], false)!, /^<table><tbody><tr><td>A<\/td><td><\/td><\/tr><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>$/, "ragged rows are padded; no header when asked");
ok("outline: block, link and picture ids");

// remove / replace blocks
const noNap = removeAt(html, blockIndex(html, "nap1"));
assert.deepEqual(outlineBlocks(noNap).map((b) => b.id), ["h1", "p1", "p2", "list1", "image1", "gbp1", "table1", "pullquote1", "hr1"]);
assert.equal(removeAt(html, 99), html, "no such block, no change");
const swapped = replaceAt(html, blockIndex(html, "p2"), "<p>Brand new.</p>");
assert.equal(outline(swapped).links.length, 3, "the link in the replaced paragraph is gone");
assert.match(swapped, /<p>Brand new\.<\/p><ul>/);
ok("remove and replace a block");

// links
const set = changeLink(html, 3, { url: "https://x.example/new", rel: "sponsored", newTab: true, anchorType: "branded", anchor: "renamed" })!;
assert.deepEqual(outline(set).links[2], { id: "link3", url: "https://x.example/new", anchor: "renamed", rel: "sponsored", newTab: true, anchorType: "branded" });
const followed = changeLink(html, 1, { rel: null })!;
assert.equal(outline(followed).links[0].rel, undefined, "null makes it followed");
assert.equal(outline(followed).links[0].newTab, true, "what was not changed stays");
assert.equal(outline(followed).links[0].anchor, "first link");
assert.equal(outline(changeLink(html, 1, { anchorType: null })!).links[0].anchorType, undefined);
const unlinked = changeLink(html, 3, { unlink: true })!;
assert.equal(outline(unlinked).links.length, 3);
assert.match(unlinked, /<p>Two second\.<\/p>/, "the words stay");
assert.equal(changeLink(html, 9, { unlink: true }), null);
assert.equal(changeLink(html, 1, { anchor: "<b>x</b> & y" })!.includes("&lt;b&gt;x&lt;/b&gt; &amp; y</a>"), true, "new anchor text is text, not markup");
ok("change, follow and take off a link");
console.log("pr_editor_edit_check: all passed");
