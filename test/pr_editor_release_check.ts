// The editor's storage on a release (docs/PR-EDITOR-PLAN.md, Storage): bodyHtml is the source of truth and body / links / images stay in
// step with it; a release made before the editor opens as paragraphs; an approved release stays locked (bodyHtml included); the server
// rule refuses HTML that is not clean, and leaves rows it did not change alone.
//
// SAFETY: fake-indexeddb, in this process only.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/pr_editor_release_check.ts
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { db } from "../src/lib/db";
import { approve, createRelease, saveRelease } from "../src/lib/pr/store";
import { applyPrPatch, copyFieldsChanged, nextVersion, releaseDiff } from "../src/lib/pr/release";
import { copyFromHtml, manualLinksOf, mergeImages, normalizeRichPatch, releaseHtml } from "../src/lib/pr/richCopy";
import { guardViolations, prLockViolation } from "../src/lib/placement/guards";
import { PR_LOCKED_FIELDS, type FileRef, type PrRelease } from "../src/lib/placement/types";
import { sanitizeHtml } from "../src/lib/html/sanitize";

const ok = (m: string) => console.log("  ok:", m);
const P = "p1";
const SHA = "c".repeat(64);
const FILE: FileRef = { key: `files/${SHA}`, sha256: SHA, contentType: "image/png", size: 10, createdAt: 1, name: "bay.png" };
const html = `<h2>News</h2><p>See <a href="https://client.example/ppf" data-anchor-type="exact">paint protection film</a>.</p><figure class="rl-img" data-size="half" data-align="left"><img src="/api/files/${SHA}" alt="The bay" data-file="${SHA}"><figcaption>Our bay</figcaption></figure>`;
const base: PrRelease = { id: "r-old", projectId: P, month: "2026-08", version: 1, status: "draft", headline: "H", body: "Old text.\n\nSecond paragraph.", links: [{ url: "https://client.example/old", anchor: "old link" }], images: [], createdAt: 1, updatedAt: 1 };

async function main() {
  // --- an old release (no bodyHtml) opens as paragraphs, its links all "by hand" ---------------------------------
  assert.equal(base.bodyHtml, undefined);
  assert.equal(releaseHtml(base), "<p>Old text.</p><p>Second paragraph.</p>", "an old release opens as paragraphs of its text");
  assert.deepEqual(manualLinksOf(base), [{ url: "https://client.example/old", anchor: "old link", manual: true }], "every old link is one added by hand");
  assert.equal(releaseHtml({ body: "x & <b>y</b>" }), "<p>x &amp; &lt;b&gt;y&lt;/b&gt;</p>", "old text is escaped, never read as HTML");
  // editing only another field leaves the copy alone
  const headlineOnly = applyPrPatch(base, { headline: "H2" }, 5, "operator");
  assert.equal(headlineOnly.bodyHtml, undefined, "a release that was never edited in the editor stays without bodyHtml");
  assert.equal(headlineOnly.body, base.body);
  ok("an old release opens as paragraphs; saving another field does not give it bodyHtml");

  // --- bodyHtml in a patch keeps body / links / images in step -------------------------------------------------
  const p = normalizeRichPatch(base, { bodyHtml: html, images: [{ file: FILE, alt: "stale" }] });
  assert.equal(p.bodyHtml, html, "clean html is kept as it is");
  assert.equal(p.body, "News\n\nSee paint protection film.\n\nOur bay");
  assert.deepEqual(p.links?.map((l) => [l.url, l.anchor, l.anchorType, l.manual]), [["https://client.example/ppf", "paint protection film", "exact", undefined], ["https://client.example/old", "old link", undefined, true]], "links in the text first, then those by hand");
  assert.deepEqual(p.images?.map((i) => [i.file.sha256, i.alt, i.caption, i.size, i.align]), [[SHA, "The bay", "Our bay", "half", "left"]], "the picture row is read from the html, its file from the stored one");
  const dirty = normalizeRichPatch(base, { bodyHtml: '<p onclick="x">Hi <script>bad()</script><a href="javascript:x">y</a></p>' });
  assert.equal(dirty.bodyHtml, "<p>Hi y</p>", "dirty html is cleaned by whoever writes it");
  assert.equal(dirty.body, "Hi y");
  // a picture taken out of the text leaves images[]; one added by hand stays
  const kept = mergeImages("<p>no pictures now</p>", [{ file: FILE, alt: "The bay" }, { file: { ...FILE, sha256: "d".repeat(64) }, alt: "by hand" }], [], html);
  assert.deepEqual(kept.map((i) => i.alt), ["by hand"], "a picture removed from the text goes; one that was never in the text stays");
  // unknown file: not in images[] (it has no reference), but still in the html
  assert.deepEqual(copyFromHtml(html).images, [], "a picture without a stored file is left out of images[]");
  assert.deepEqual(copyFromHtml(html, { files: [FILE] }).images.map((i) => i.file.sha256), [SHA]);
  // plain text that differs from the html's text replaces the html; the same text changes nothing
  const withHtml = { ...base, bodyHtml: html, body: p.body!, links: p.links!, images: p.images! };
  assert.equal(normalizeRichPatch(withHtml, { body: withHtml.body }).bodyHtml, undefined, "the same text is no change");
  const replaced = normalizeRichPatch(withHtml, { body: "New plain text." });
  assert.equal(replaced.bodyHtml, "<p>New plain text.</p>", "different plain text replaces the html with paragraphs, so the two never disagree");
  assert.equal(replaced.body, "New plain text.");
  // links by hand alone are merged with the html's
  const onlyLinks = normalizeRichPatch(withHtml, { links: [{ url: "https://client.example/extra", anchor: "extra" }] });
  assert.deepEqual(onlyLinks.links?.map((l) => l.anchor), ["paint protection film", "extra"]);
  assert.equal(onlyLinks.bodyHtml, undefined, "links alone leave the text as it was");
  ok("bodyHtml is sanitized and body / links / images are read from it");

  // --- the store: create, save, approve, lock, new version ---------------------------------------------------------
  const id = await createRelease(P, "2026-09", { headline: "Shop opens", bodyHtml: html, images: [{ file: FILE, alt: "x" }] });
  let row = (await db.prRelease.get(id))!;
  assert.equal(row.bodyHtml, html);
  assert.equal(row.body, "News\n\nSee paint protection film.\n\nOur bay", "body is the plain text made from it");
  assert.equal(row.links[0].url, "https://client.example/ppf");
  assert.equal(row.images[0].file.sha256, SHA);
  await assert.rejects(createRelease(P, "2026-10", { headline: "x", bodyHtml: "<p></p><script>x</script>" }), /headline and a body/, "html with no text is no body");
  await saveRelease(id, { bodyHtml: html.replace("News", "Big news") });
  row = (await db.prRelease.get(id))!;
  assert.match(row.bodyHtml!, /Big news/);
  assert.match(row.body, /^Big news/);
  await saveRelease(id, { targetKeyword: "ppf denver", focusService: "PPF", focusCity: "Denver" });
  row = (await db.prRelease.get(id))!;
  assert.deepEqual([row.targetKeyword, row.focusService, row.focusCity], ["ppf denver", "PPF", "Denver"]);
  await saveRelease(id, { targetKeyword: "" });
  assert.equal("targetKeyword" in (await db.prRelease.get(id))!, false, "an empty string clears the focus");
  await approve(id, "Kalraj");
  row = (await db.prRelease.get(id))!;
  assert.equal(row.status, "approved");
  await assert.rejects(saveRelease(id, { bodyHtml: "<p>changed after approval</p>" }), /locked/, "an approved release's bodyHtml is locked");
  await assert.rejects(saveRelease(id, { body: "changed text" }), /locked/, "and so is its text");
  await saveRelease(id, { targetKeyword: "now" }); // the focus is not locked copy
  assert.ok(PR_LOCKED_FIELDS.includes("bodyHtml"), "bodyHtml is a locked field");
  // the server rule: approved copy cannot change by a raw write, bodyHtml included
  const locked = (await db.prRelease.get(id))!;
  assert.equal(prLockViolation(locked, { ...locked, bodyHtml: "<p>other</p>" })?.code, "pr-locked");
  assert.equal(prLockViolation(locked, { ...locked, targetKeyword: "z" }), null, "the focus can change");
  // a new version carries the html, its links and pictures; no fact check, no approval
  const v2id = await createRelease(P, "2026-09", {});
  const v2 = (await db.prRelease.get(v2id))!;
  assert.deepEqual([v2.version, v2.status, v2.bodyHtml, v2.images.length, v2.links.length, v2.approvedAt], [2, "draft", locked.bodyHtml, 1, locked.links.length, undefined]);
  await saveRelease(v2id, { bodyHtml: "<p>Version two text.</p>" });
  assert.equal((await db.prRelease.get(v2id))!.body, "Version two text.");
  assert.equal((await db.prRelease.get(id))!.bodyHtml, locked.bodyHtml, "the approved version is untouched");
  assert.deepEqual(releaseDiff(locked, (await db.prRelease.get(v2id))!).sort(), ["body", "bodyHtml", "images", "links"].sort());
  assert.ok(copyFieldsChanged(locked, { bodyHtml: locked.bodyHtml }).length === 0, "the same html is no change");
  assert.equal(nextVersion(locked, 1, {}, { id: "x" }, 1, "o").bodyHtml, locked.bodyHtml);
  ok("create / save / approve / lock / new version carry bodyHtml");

  // --- the server's rules --------------------------------------------------------------------------------------------
  const newRow = { ...base, id: "r-new", bodyHtml: sanitizeHtml(html) };
  assert.deepEqual(guardViolations({}, { prRelease: [newRow] }), [], "clean html passes");
  const bad = guardViolations({}, { prRelease: [{ ...newRow, bodyHtml: '<p onclick="x()">hi</p>' }] });
  assert.equal(bad[0]?.code, "unsafe-html", "a new row with html that is not clean is refused");
  assert.match(bad[0]?.message ?? "", /bodyHtml/);
  const legacy = { ...base, id: "r-legacy", bodyHtml: '<p style="x">written long ago</p>' };
  assert.deepEqual(guardViolations({ prRelease: [legacy] }, { prRelease: [{ ...legacy, headline: "only the headline changed" }] }), [], "html that was already stored and did not change is left alone");
  assert.equal(guardViolations({ prRelease: [legacy] }, { prRelease: [{ ...legacy, bodyHtml: '<p style="y">edited</p>' }] })[0]?.code, "unsafe-html", "but an edit to it must be clean");
  assert.equal(guardViolations({}, { prRelease: [{ ...newRow, bodyHtml: "<p>By Shop Positioner</p>" }] })[0]?.code, "agency-name", "the agency's name in the html is refused");
  assert.equal(guardViolations({}, { prRelease: [{ ...newRow, bodyHtml: '<p><a href="https://x.example/shop-positioner">x</a></p>' }] })[0]?.code, "agency-name", "even in a link");
  assert.equal(guardViolations({}, { prRelease: [{ ...newRow, bodyHtml: "<p>no disAvow here</p>" }] })[0]?.code, "disavow");
  const kit = { id: "kit|1", projectId: P, linkPlanItemId: "1", title: "t", copyText: "x", copyHtml: "<p onclick='x'>x</p>", images: [], link: { anchorText: "a", targetUrl: "https://x.example" }, status: "draft" };
  assert.equal(guardViolations({}, { placementKit: [kit as never] })[0]?.code, "unsafe-html", "a kit's copyHtml is held to the same rule");
  assert.deepEqual(guardViolations({}, { placementKit: [{ ...kit, copyHtml: "<p>x</p>" } as never] }), []);
  ok("the server refuses html that is not clean, agency name or disavow in it; unchanged rows are left alone");

  console.log("pr_editor_release_check: all passed");
}
main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
