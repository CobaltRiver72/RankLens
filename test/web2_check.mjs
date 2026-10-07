// Web 2.0 label on a link (docs/LINKMAP-API-CONTRACT.md §7, v1.7): a user subdomain of a blog-hosting platform is `sourceKind: "web2"`, else null. A label,
// not a spam flag: nothing is quarantined and no count changes. Also the scan tool that finds hosts to add. A real server on throwaway data; nothing spends.
// Run: node test/web2_check.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { WEB2_HOSTS, hostOfLink, web2Kind } from "../src/lib/backlinks/web2Hosts.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);

// --- the host list: the 118 hosts of the 2026-10-08 scan, exactly as listed, and none of the ones it said not to add --------------------------------
{
  const added = (await import("node:fs")).readFileSync(new URL("./web2_hosts_2026-10-08.txt", import.meta.url), "utf8").split(/\s+/).filter(Boolean);
  assert.equal(added.length, 118);
  assert.equal(new Set(added).size, 118);
  for (const h of added) {
    assert.ok(WEB2_HOSTS.includes(h), `${h} is on the list`);
    assert.equal(web2Kind(`some-user.${h}`), "web2", h);
    assert.equal(web2Kind(h), null, `${h} itself is the platform, not a user's blog`);
  }
  // The nine named hosts, the 118 of the 2026-10-08 scan, and the hosts added one by one since (each with where it was seen).
  const later = ["answerblogs.com"];
  for (const h of later) assert.equal(web2Kind(`some-user.${h}`), "web2", h);
  assert.equal(WEB2_HOSTS.length, 9 + 118 + later.length, "no host added without being listed here");
  assert.equal(new Set(WEB2_HOSTS).size, WEB2_HOSTS.length, "no host twice");
  for (const h of ["marketminute.com", "newsnetmedia.com", "mybluehost.me", "gravatar.com", "dreamstime.com", "selfgrowth.com", "bizlistusa.com", "businesslistus.com", "us.com", "itxoft.com", "simplywebshop.shop", "review-link-system-link-baron.store", "seoexpress-keyword-network.store"]) {
    assert.equal(WEB2_HOSTS.includes(h), false, `${h} is NOT a Web 2.0 host`);
    assert.equal(web2Kind(`some-user.${h}`), null, h);
  }
  ok("the 118 hosts from the 2026-10-08 scan are listed exactly (and a user's subdomain of each is 'web2', the bare host is not); the press-release, profile, directory and spam hosts it said not to add are not");
}

// --- the rule ---------------------------------------------------------------------------------------------------------------------
{
  for (const h of WEB2_HOSTS) assert.equal(web2Kind(`acme.${h}`), "web2", h);
  assert.equal(web2Kind("https://acme.blogspot.com/2024/05/post.html"), "web2");
  assert.equal(web2Kind("acme.blogspot.co.uk"), "web2", "Blogger's country addresses");
  assert.equal(web2Kind("acme.blogspot.com.au"), "web2");
  assert.equal(web2Kind("acme.blogspot.de"), "web2");
  assert.equal(web2Kind("www.acme.wordpress.com"), "web2", "www before the user's name is still the user's blog");
  assert.equal(web2Kind("a.b.tumblr.com"), "web2");
  assert.equal(web2Kind("ACME.WeeblY.com/page?x=1#y"), "web2");
  assert.equal(web2Kind("blogspot.com"), null, "the platform's own address is not a user's blog");
  assert.equal(web2Kind("www.wordpress.com"), null);
  assert.equal(web2Kind("https://wordpress.com/support/"), null);
  assert.equal(web2Kind("acme.com"), null);
  assert.equal(web2Kind("notblogspot.com"), null, "a look-alike is not a subdomain");
  assert.equal(web2Kind("acme.blogspot.com.evil.example"), null, "the platform must be the END of the host");
  assert.equal(web2Kind("blogspot.evil.com"), null);
  assert.equal(web2Kind(""), null);
  assert.equal(web2Kind(null), null);
  assert.equal(web2Kind("mailto:a@b.blogspot.com"), null, "not a web address");
  assert.equal(hostOfLink("https://User:pw@Acme.Blogspot.com:8080/x"), "acme.blogspot.com");
  ok("the rule: every listed host and Blogger's country addresses, a user subdomain only (never the platform itself, a look-alike, or a longer host)");
}

// --- the read API: a label, nothing else changes -----------------------------------------------------------------------------------
const P = { id: "w2", name: "Web2 Test Co", client: "https://client.invalid/", domain: "client.invalid", createdAt: 1, updatedAt: 1 };
const rows = [
  ["https://acme.blogspot.com/post", "click here", 20],
  ["https://shop.weebly.com/a", "client.invalid", 30],
  ["https://news.example/story", "ceramic coating naples", 70],
  ["https://spammy.wordpress.com/p", "cheap links", 5],
  ["https://wordpress.com/support/", "wordpress", 90],
  ...Array.from({ length: 7 }, (_, i) => [`https://user${i}.newnetblog.com/entry-${i}`, "here", 8]),
  ...Array.from({ length: 6 }, (_, i) => [`https://site${i}.thezenweb.com/x`, "website", 6]),
  ["https://bigmag.example/a", "ceramic coating", 60],
  ["https://bigmag.example/b", "paint protection", 60],
].map(([src, anchor, dr], i) => {
  const key = src.replace(/^https:\/\//, "");
  return { id: `br${i}`, importId: "bi1", projectId: P.id, granularity: "link", sourceUrlRaw: src, targetUrlRaw: "https://client.invalid/", sourceUrlKey: key, sourceUrlLenient: key, sourceDomainKey: key.split("/")[0], sourceRegDomain: key.split("/")[0].split(".").slice(-2).join("."), targetUrlKey: "client.invalid", linkKey: `${key} client.invalid`, anchor, domainRating: dr };
});
const srv = await startThrowawayServer({ password: "web2 check" });
try {
  const put = await srv.putVault({ project: [P], backlinkImport: [{ id: "bi1", projectId: P.id, tool: "ahrefs", reportType: "ahrefs_backlinks", asOf: "2026-09-01", importedAt: 1 }], backlinkRow: rows, domainFlag: [{ id: "spammy.wordpress.com", flag: "spam" }], workItem: [], annotation: [], issue: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read"] })).body.token;
  const all = await srv.v1(T, "GET", `/api/v1/clients/${P.id}/links?includeSpam=1&limit=1000`);
  assert.equal(all.status, 200, JSON.stringify(all.body));
  const kind = (host) => all.body.items.find((i) => i.sourceUrl?.includes(host))?.sourceKind;
  assert.equal(kind("acme.blogspot.com"), "web2");
  assert.equal(kind("shop.weebly.com"), "web2");
  assert.equal(kind("spammy.wordpress.com"), "web2", "a spam-flagged web 2.0 link is both: the label is separate from the spam verdict");
  assert.equal(kind("news.example"), null);
  assert.equal(kind("https://wordpress.com/support/"), null, "the platform's own site");
  assert.ok(all.body.items.every((i) => i.sourceKind === "web2" || i.sourceKind === null), "present on every row");
  const quarantined = all.body.items.filter((i) => i.spam.quarantined).map((i) => i.sourceUrl);
  assert.deepEqual(quarantined, ["https://spammy.wordpress.com/p"], "only what was already flagged spam is quarantined: web2 adds nothing");
  const clean = await srv.v1(T, "GET", `/api/v1/clients/${P.id}/links?limit=1000`);
  assert.equal(clean.body.total, rows.length - 1, "link counts are what they were (the one spam-flagged link is left out as before)");
  assert.equal(clean.body.items.find((i) => i.sourceUrl?.includes("acme.blogspot.com")).spam.quarantined, false, "a web 2.0 link is not quarantined");
  ok("/links: sourceKind is 'web2' for user subdomains and null otherwise, on every row; nothing is quarantined or counted differently because of it");

  // --- the scan tool ---------------------------------------------------------------------------------------------------------------------
  const out = execFileSync(process.execPath, ["tools/web2_scan.mjs", "--min-subdomains", "5"], { env: { ...process.env, RANKLENS_URL: srv.base, RANKLENS_TOKEN: T }, encoding: "utf8" });
  assert.match(out, /\[CANDIDATE\] newnetblog\.com {2}subdomains 7 {2}links 7 {2}clients 1 {2}generic anchors 100%/, out);
  assert.match(out, /\[listed\] +thezenweb\.com {2}subdomains 6/, "a host already on the list is marked");
  assert.doesNotMatch(out, /bigmag\.example/, "a normal site with a couple of pages is not a candidate");
  assert.doesNotMatch(out, /acme\.blogspot/, "below the threshold: not shown");
  assert.throws(() => execFileSync(process.execPath, ["tools/web2_scan.mjs"], { env: { ...process.env, RANKLENS_URL: "", RANKLENS_TOKEN: "" }, stdio: "pipe" }), /./, "it needs a URL and a token");
  ok("the scan tool: hosts with many user subdomains and generic anchors are listed as candidates, listed ones marked, ordinary sites left out");
} finally {
  await srv.stop();
}
console.log("web2_check: all passed");
