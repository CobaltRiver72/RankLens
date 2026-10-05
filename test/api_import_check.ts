// The client's own links fetched through an API become the same parsed rows an export makes (lib/backlinks/apiImport.ts).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/api_import_check.ts
import assert from "node:assert/strict";
import { toParsedRow } from "../src/lib/backlinks/apiImport";
import { keysForUrl } from "../src/lib/backlinks/canonical";

const link = toParsedRow({ sourceUrl: "https://www.Blog.example/post?id=1", sourceDomain: "blog.example", targetUrl: "https://client.example/ceramic/", anchor: "ceramic coating", nofollow: false, firstSeen: "2025-01-02", lost: false, domainRating: 41, spamScore: 70 }, "link");
assert.ok(link);
const src = keysForUrl("https://www.Blog.example/post?id=1")!;
const tgt = keysForUrl("https://client.example/ceramic/")!;
assert.equal(link!.sourceUrlKey, src.urlKey, "the same canonical keys an export row gets, so reconcile matches them");
assert.equal(link!.linkKey, `${src.urlKey} ${tgt.urlKey}`);
assert.equal(link!.sourceDomainKey, src.domainKey);
assert.equal(link!.anchor, "ceramic coating");
assert.equal(link!.nofollow, false);
assert.equal(link!.domainRating, 41);
assert.equal(link!.isSpam, true, "a provider spam score of 50+ is 'Is spam'");
const dom = toParsedRow({ sourceDomain: "news.example", linkCount: 7 }, "domain");
assert.equal(dom!.granularity, "domain");
assert.equal(dom!.linkCount, 7);
assert.equal(toParsedRow({ sourceUrl: "not a url" }, "link"), null, "an unreadable URL is skipped, never invented");
console.log("  ✓ API rows become export-shaped rows with canonical keys; unreadable ones skipped\napi import checks passed");
