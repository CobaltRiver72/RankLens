// The placement kit (link article) on the editor's HTML (docs/PR-EDITOR-PLAN.md, phase B): copyHtml is sanitized by whoever writes it,
// copyText is read from it, the main link's paragraph and rel and the extra links come from it, the guest-post fields store and clear,
// and a sent kit stays a record.
//
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/pr_editor_kit_check.ts
import assert from "node:assert/strict";
import { buildKit, copyBoth, copyFields, locateLink, patchKit } from "../src/lib/placement/kit";
import { kitExtraLinks, mergeImages } from "../src/lib/pr/richCopy";
import { kitViolations } from "../src/lib/placement/guards";
import type { FileRef } from "../src/lib/placement/types";

const ok = (m: string) => console.log("  ok:", m);
const SHA = "e".repeat(64);
const FILE: FileRef = { key: `files/${SHA}`, sha256: SHA, contentType: "image/png", size: 5, createdAt: 1 };
const TARGET = "https://client.example/window-tint";
const html = `<h2>Why tint</h2><p>Intro.</p><p>See <a href="${TARGET}" rel="nofollow noopener" target="_blank" data-anchor-type="partial">window tint</a> and <a href="https://partner.example/x">a partner</a>.</p><figure class="rl-img" data-size="full" data-align="center"><img src="/api/files/${SHA}" alt="Tint" data-file="${SHA}"><figcaption>A car</figcaption></figure>`;
const input = { projectId: "p1", linkPlanItemId: "lp1", title: "Guide", copyHtml: html, anchorText: "window tint", anchorType: "partial", targetUrl: TARGET };

// the html is cleaned on the way in, the text is read from it (the supplied text is ignored)
const b = copyBoth('<p onclick="x()">Hi<script>bad()</script> <a href="javascript:x">there</a></p>', "ignored text");
assert.equal(b.copyHtml, "<p>Hi there</p>");
assert.equal(b.copyText, "Hi there");
assert.equal(copyBoth(undefined, "One\n\nTwo").copyHtml, "<p>One</p>\n<p>Two</p>", "text alone becomes paragraphs");
assert.equal(copyBoth("<p></p>", "").copyHtml, "", "html with nothing in it is no copy");
ok("copyHtml is sanitized and copyText read from it");

// the main link: paragraph, sentence and rel come from the html
const pos = locateLink(sanitized(html), TARGET);
function sanitized(h: string) {
  return copyBoth(h).copyHtml;
}
assert.equal(pos.found, true);
assert.equal(pos.paragraph, 3, "the third block (heading, intro, then the link's paragraph)");
assert.equal(pos.rel, "nofollow");
const kit = buildKit({ ...input, metaTitle: " Why tint ", metaDescription: "About tint.", wordCountTarget: 600.4 }, 1, "operator");
assert.equal(kit.link.rel, "nofollow");
assert.equal(kit.link.paragraph, 3);
assert.deepEqual([kit.metaTitle, kit.metaDescription, kit.wordCountTarget], ["Why tint", "About tint.", 600]);
assert.equal(buildKit({ ...input, copyHtml: `<p><a href="${TARGET}">x</a></p>` }, 1, "operator").link.rel, undefined, "a followed link has no rel");
ok("the main link's paragraph and rel come from the html; guest-post fields are stored");

// the extra links: those in the text (not the main link), plus those added by hand that were never in the text
const extras = kitExtraLinks(copyBoth(html).copyHtml, TARGET, [{ url: "https://hand.example/", anchor: "by hand" }, { url: "https://gone.example/", anchor: "was in the text" }], '<p><a href="https://gone.example/">was in the text</a></p>');
assert.deepEqual(extras.map((l) => l.anchor), ["a partner", "by hand"], "a link taken out of the text leaves the list; one added by hand stays");
assert.deepEqual(kitExtraLinks(`<p><a href="${TARGET}/">x</a></p>`, TARGET), [], "the main link is not an extra one, trailing slash or not");
const imgs = mergeImages(copyBoth(html).copyHtml, [], [FILE]);
assert.deepEqual(imgs.map((i) => [i.file.sha256, i.alt, i.caption]), [[SHA, "Tint", "A car"]]);
ok("extra links and pictures come from the html");

// patching: the new fields store, clear, and drop the checks like any content change
let k = patchKit({ ...kit, findings: [{ check: "anchor-mix", level: "warning", message: "m" }], status: "ready" }, { metaTitle: "New", wordCountTarget: null }, 2, "operator");
assert.equal(k.metaTitle, "New");
assert.equal("wordCountTarget" in k, false, "null clears the word target");
assert.equal(k.findings, undefined, "a content change drops the stored checks");
assert.equal(k.status, "draft");
k = patchKit(k, { metaTitle: "", metaDescription: null }, 3, "operator");
assert.equal("metaTitle" in k || "metaDescription" in k, false, "empty clears");
const withHtml = patchKit(kit, { copyHtml: '<p>New <a href="https://client.example/window-tint" onclick="x">text</a></p>' }, 4, "operator");
assert.equal(withHtml.copyHtml, '<p>New <a href="https://client.example/window-tint">text</a></p>', "a patch's html is sanitized too");
assert.throws(() => patchKit({ ...kit, status: "sent" }, { metaTitle: "x" }, 5, "operator"), /sent/, "a sent kit's meta title is part of the record");
assert.throws(() => patchKit({ ...kit, status: "sent" }, { copyHtml: "<p>x</p>" }, 5, "operator"), /sent/);
ok("patches sanitize, store and clear; a sent kit stays a record");

// the hard rules read the new fields
assert.equal(kitViolations({ ...kit, metaDescription: "By Shop Positioner" }, [])[0]?.code, "agency-name", "the agency's name in a meta description is refused");
assert.equal(kitViolations({ ...kit, metaTitle: "disavow tips" }, [])[0]?.code, "disavow");
assert.equal(kitViolations({ ...kit, copyHtml: '<p><img alt="shop positioner" src="/api/files/x"></p>' }, [])[0]?.code, "agency-name", "or in a picture's alt text inside the html");
const f = copyFields({ ...kit, metaTitle: "T", metaDescription: "D" });
assert.deepEqual(f.filter((x) => x.key.startsWith("meta")).map((x) => x.key), ["metaTitle", "metaDescription"], "the meta fields have their own copy buttons");
ok("hard rules cover the meta fields and the html");

console.log("pr_editor_kit_check: all passed");
