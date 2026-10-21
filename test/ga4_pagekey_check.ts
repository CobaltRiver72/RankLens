// The join key for GSC pages and GA4 landing pages (src/lib/ga4/pageKey.ts): one page never splits in two.
import assert from "node:assert/strict";
import { pageJoinKey, hostOfKey, pathOfKey } from "../src/lib/ga4/pageKey.ts";
import { pageKey } from "../src/lib/rank/trackedPositions.ts";

// The example in the plan: GSC's URL (with a profile tag) and GA4's host + path give the same key.
assert.equal(pageJoinKey("https://www.x.com/ppf/?utm_source=GBP"), "x.com/ppf");
assert.equal(pageJoinKey("x.com", "/ppf/"), "x.com/ppf");
assert.equal(pageJoinKey("www.x.com", "/ppf/?gclid=abc#top"), "x.com/ppf");
assert.equal(pageJoinKey("x.com", "/ppf"), pageJoinKey("https://x.com/ppf/"));

// Root, and GA4's "(not set)".
assert.equal(pageJoinKey("https://www.x.com"), "x.com/");
assert.equal(pageJoinKey("https://x.com/"), "x.com/");
assert.equal(pageJoinKey("x.com", "/"), "x.com/");
assert.equal(pageJoinKey("x.com", "(not set)"), "x.com/");
assert.equal(pageJoinKey("x.com", "/?utm_source=GBP&utm_medium=organic"), "x.com/");

// Case, port, scheme, index files, repeated slashes, escapes.
assert.equal(pageJoinKey("HTTP://WWW.X.COM:443/PPF/"), "x.com/ppf");
assert.equal(pageJoinKey("https://x.com/ppf/index.html"), "x.com/ppf");
assert.equal(pageJoinKey("x.com", "/ppf/index.php?x=1"), "x.com/ppf");
assert.equal(pageJoinKey("https://x.com//ppf//"), "x.com/ppf");
assert.equal(pageJoinKey("https://x.com/window%20tint/"), "x.com/window tint");
assert.equal(pageJoinKey("x.com", "/window tint/"), "x.com/window tint");
assert.equal(pageJoinKey("https://x.com/bad%zz/"), "x.com/bad%zz");
assert.equal(pageJoinKey("x.com/ppf/"), "x.com/ppf");

// A different host is a different page (a booking subdomain is not the main site).
assert.notEqual(pageJoinKey("book.x.com", "/"), pageJoinKey("x.com", "/"));

// Empty is empty.
assert.equal(pageJoinKey(""), "");
assert.equal(pageJoinKey(null), "");
assert.equal(pageJoinKey("", "/ppf/"), "");

assert.equal(hostOfKey("x.com/ppf"), "x.com");
assert.equal(pathOfKey("x.com/ppf"), "/ppf");
assert.equal(pathOfKey("x.com"), "/");

// Against the keys the app already uses for GSC pages (pageKey): the same for every ordinary GSC URL, so no page splits in two.
const gscUrls = [
  "https://www.precisiontintga.com/",
  "https://precisiontintga.com/ceramic-coating/",
  "https://precisiontintga.com/ceramic-coating",
  "https://www.precisiontintga.com/paint-protection-film/",
  "https://precisiontintga.com/window-tinting/alpharetta-ga/",
  "http://example.com:8080/a/b/",
  "https://sub.example.co.uk/x/y",
];
for (const u of gscUrls) assert.equal(pageJoinKey(u), pageKey(u), u);
// …and a GSC page with a tracking tail or a fragment (a sitelink) joins its own page.
assert.equal(pageJoinKey("https://precisiontintga.com/ceramic-coating/?utm_source=GBP#:~:text=x"), pageKey("https://precisiontintga.com/ceramic-coating/"));

console.log("ga4_pagekey_check: ok");
