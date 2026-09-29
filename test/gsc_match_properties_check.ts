// Matching clients to Search Console properties by domain (src/lib/gsc/matchProperties.ts).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/gsc_match_properties_check.ts
import assert from "node:assert/strict";
import { matchProperties, propertyHost } from "../src/lib/gsc/matchProperties";

assert.equal(propertyHost("sc-domain:Acme.com"), "acme.com");
assert.equal(propertyHost("https://www.acme.com/"), "acme.com");
assert.equal(propertyHost("http://acme.com/blog/"), "acme.com");

const sites = [
  { siteUrl: "https://www.acme.com/", permissionLevel: "siteOwner" },
  { siteUrl: "sc-domain:acme.com", permissionLevel: "siteFullUser" },
  { siteUrl: "https://acme.com/blog/", permissionLevel: "siteOwner" }, // a section, not the site
  { siteUrl: "https://bravo.example/", permissionLevel: "siteRestrictedUser" },
  { siteUrl: "sc-domain:locked.example", permissionLevel: "siteUnverifiedUser" },
  { siteUrl: "https://acme.com.evil.example/", permissionLevel: "siteOwner" },
];
const m = matchProperties(
  [
    { projectId: "a", name: "Acme", domain: "www.acme.com" },
    { projectId: "b", name: "Bravo", domain: "bravo.example" },
    { projectId: "c", name: "Locked", domain: "locked.example" },
    { projectId: "d", name: "Nobody", domain: "nobody.example" },
    { projectId: "e", name: "No domain", domain: null },
  ],
  sites,
);
assert.deepEqual(m[0].candidates, ["sc-domain:acme.com", "https://www.acme.com/"], "domain property first; the /blog/ one and a look-alike host left out");
assert.deepEqual(m[1].candidates, ["https://bravo.example/"], "restricted users can read");
assert.deepEqual([m[2].candidates, m[2].noAccess], [[], true], "unverified: no access");
assert.deepEqual([m[3].candidates, m[3].noAccess], [[], false]);
assert.deepEqual([m[4].domain, m[4].candidates], [null, []]);
console.log("gsc_match_properties_check: passed");
