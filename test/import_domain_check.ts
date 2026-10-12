// An export of another client's property, picked by mistake, must not be saved under this client without a yes.
//
// SAFETY: fake-indexeddb, gone when the process exits.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/import_domain_check.ts
import "fake-indexeddb/auto";
import { assertOnDomain, onDomainShare } from "@/lib/import/importer";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}

const row = (page: string) => ({ page, clicks: 1, impressions: 1, ctr: 1, position: 1 });
const own = { pages: [row("https://www.acme.com/a"), row("https://shop.acme.com/b")], queryPages: [] };
const other = { pages: [row("https://other.com/a"), row("https://other.com/b"), row("https://acme.com/c")], queryPages: [] };

assert(onDomainShare(own, "acme.com") === 1, "www and subdomains count as the client's own site");
assert(onDomainShare({ pages: [], queryPages: [] }, "acme.com") === null, "no page URLs: nothing to judge by");

let threw = false;
try {
  assertOnDomain(own, "acme.com");
} catch {
  threw = true;
}
assert(!threw, "the client's own export goes through without a question");

threw = false;
try {
  assertOnDomain(other, "acme.com");
} catch (e) {
  threw = /other\.com/.test(String(e));
}
assert(threw, "another site's export is refused when nobody confirms, naming the site it is on");

let asked = "";
assertOnDomain(other, "acme.com", (m) => ((asked = m), true));
assert(/33%/.test(asked), "with a confirm, it asks (and goes through on yes)");

threw = false;
try {
  assertOnDomain(other, undefined);
} catch {
  threw = true;
}
assert(!threw, "a client with no domain on record is not checked");

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nimport domain check: all ok");
