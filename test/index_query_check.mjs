// FIX 16 part 3: the index check asked Google `site:https://precisionautostyling0.blogspot.com/` (scheme and trailing slash) for a blog's ROOT address and read an
// indexed Blogger blog as "not indexed" (2026-11-13). A root address is now asked as `site:<host>`, and any page of that host in the answer shows the site is in Google.
// A page address keeps the form that has always worked. Nothing is sent: this tests the query that is BUILT and how an answer is read.
// Run: node test/index_query_check.mjs
import assert from "node:assert/strict";
import { indexQuery, matchResult, taskPayload } from "../companion/providers/dataforseo.mjs";

const ok = (m) => console.log("  ok:", m);
const BLOG = "https://precisionautostyling0.blogspot.com/";

// 1. The exact URL from the miss.
assert.equal(indexQuery(BLOG), "site:precisionautostyling0.blogspot.com");
assert.equal(taskPayload({ id: "1", pageUrl: BLOG }, "United States", "en").keyword, "site:precisionautostyling0.blogspot.com");
ok(`${BLOG} is asked as site:precisionautostyling0.blogspot.com (no scheme, no trailing slash)`);

// 2. Every spelling of a root: http, www, no slash, bare host, upper case, a #fragment, a utm tracking query is NOT a root (a query changes the page).
for (const u of ["http://precisionautostyling0.blogspot.com/", "https://www.precisionautostyling0.blogspot.com", "precisionautostyling0.blogspot.com", "HTTPS://PrecisionAutoStyling0.blogspot.com/#top"]) {
  const q = indexQuery(u);
  assert.equal(q, "site:precisionautostyling0.blogspot.com", `${u} -> ${q}`);
}
ok("http, www, no slash, a bare host and a #fragment on a root are all asked as site:<host>");

// 3. Pages keep the query they always had (the client's own /ceramic-coating/ page was found with it: the control passed).
assert.equal(indexQuery("https://precisionautostyling.com/ceramic-coating/"), "site:https://precisionautostyling.com/ceramic-coating/");
assert.equal(indexQuery("https://example.com/blog/post?id=7"), "site:https://example.com/blog/post?id=7");
ok("a page address is asked exactly as before");

// 4. Reading the answer. The root itself, or any page of the host (a Blogger blog also answers on a country twin), is indexed; another site is not.
const item = { id: "1", pageUrl: BLOG };
assert.equal(matchResult(item, [{ url: "https://precisionautostyling0.blogspot.com/" }]).status, "indexed");
assert.equal(matchResult(item, [{ url: "https://precisionautostyling0.blogspot.com/2025/11/ceramic-coating.html" }]).status, "indexed", "a post on the blog shows the blog is in Google");
assert.equal(matchResult(item, [{ url: "https://precisionautostyling0.blogspot.ca/2025/11/post.html" }]).status, "indexed", "the Blogger country twin is the same blog");
assert.equal(matchResult(item, [{ url: "https://www.precisionautostyling0.blogspot.com/" }]).status, "indexed", "www is the same host");
assert.equal(matchResult(item, [{ url: "https://some-other-blog.blogspot.com/" }]).status, "not_found", "another blog is not this one");
assert.equal(matchResult(item, [{ url: "https://precisionautostyling0.com/" }]).status, "not_found", "another domain is not this one");
assert.equal(matchResult(item, []).status, "not_found", "no results is not indexed");
ok("a root is indexed when Google lists it or any page of its host; another site never counts");

// 5. A page is still judged on THAT page only (a root's host match must not leak into pages).
const page = { id: "2", pageUrl: "https://precisionautostyling.com/ceramic-coating/" };
assert.equal(matchResult(page, [{ url: "https://precisionautostyling.com/ceramic-coating/" }]).status, "indexed");
assert.equal(matchResult(page, [{ url: "https://precisionautostyling.com/" }]).status, "not_found", "the home page being indexed does not make a service page indexed");
ok("a page is indexed only when that page is listed");

console.log("\nindex_query_check: all passed");
