// Standalone checks for backlink URL/domain canonicalization + value coercion.
import {
  canonicalUrlKey,
  lenientUrlKey,
  domainKeys,
  keysForDomain,
  fnv1a64hex,
} from "@/lib/backlinks/canonical";
import { coerceBool, coerceDateTime, coerceNumberLocale } from "@/lib/backlinks/coerce";

let failures = 0;
function eq(actual: unknown, expected: unknown, msg: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.error(`FAIL: ${msg}\n  expected ${e}\n  got      ${a}`);
  }
}

// --- canonicalUrlKey --------------------------------------------------------
eq(
  canonicalUrlKey("http://example.com/foo"),
  canonicalUrlKey("https://example.com/foo"),
  "http vs https produce the same key",
);
eq(canonicalUrlKey("https://www.example.com/foo"), "example.com/foo", "www stripped");
eq(canonicalUrlKey("https://example.com/foo/"), "example.com/foo", "trailing slash stripped");
eq(canonicalUrlKey("https://example.com/"), "example.com/", "root slash preserved");
eq(canonicalUrlKey("https://example.com/foo#section"), "example.com/foo", "fragment dropped");
eq(
  canonicalUrlKey("https://example.com/foo?utm_source=x&utm_medium=y"),
  "example.com/foo",
  "utm_ params stripped",
);
eq(canonicalUrlKey("https://example.com/foo?t=123"), "example.com/foo?t=123", "?t=123 kept");
eq(
  canonicalUrlKey("https://example.com/foo?b=2&a=1"),
  "example.com/foo?a=1&b=2",
  "query params sorted",
);
eq(canonicalUrlKey("https://example.com/a%2fb"), "example.com/a%2Fb", "%2f uppercased to %2F");
eq(
  canonicalUrlKey("https://forum.ex.com/viewtopic.php?t=123"),
  "forum.ex.com/viewtopic.php?t=123",
  "forum viewtopic preserves t=123",
);
eq(canonicalUrlKey("ftp://example.com/x"), null, "non-http(s) rejected");
eq(canonicalUrlKey("not a url with spaces"), null, "unparseable rejected");
eq(canonicalUrlKey("example.com/Path/To"), "example.com/Path/To", "scheme-less input + path case preserved");

// --- lenientUrlKey ----------------------------------------------------------
eq(
  lenientUrlKey("https://example.com/Foo?t=123"),
  "example.com/foo",
  "lenient drops query + lowercases path",
);
eq(
  lenientUrlKey("https://example.com/dir/index.html"),
  "example.com/dir",
  "lenient strips trailing index.html",
);

// --- domainKeys -------------------------------------------------------------
eq(domainKeys("blog.example.co.uk").domainKey, "example.co.uk", "multi-level ccTLD registrable domain");
eq(domainKeys("user.ameblo.jp").domainKey, "user.ameblo.jp", "EXTRA suffix keeps sub-host");
eq(domainKeys("ameblo.jp").domainKey, "ameblo.jp", "EXTRA suffix bare host");
eq(domainKeys("foo.blogspot.com").domainKey, "foo.blogspot.com", "PSL private suffix (blogspot)");
eq(keysForDomain("Example.COM").domainKey, "example.com", "keysForDomain lowercases host");
eq(domainKeys("https://www.sub.example.com/a/b").domainKey, "example.com", "domainKey from a full URL");

// --- fnv1a64hex -------------------------------------------------------------
eq(fnv1a64hex("").length, 16, "fnv hash is 16 hex chars");
eq(fnv1a64hex("abc") === fnv1a64hex("abc"), true, "fnv is deterministic");
eq(fnv1a64hex("abc") !== fnv1a64hex("abd"), true, "fnv distinguishes inputs");

// --- coerceBool -------------------------------------------------------------
for (const t of ["true", "yes", "1", "x", "✓", "Y", "TRUE"]) eq(coerceBool(t), true, `coerceBool(${t})=true`);
for (const f of ["false", "no", "0", "n", "N", "FALSE"]) eq(coerceBool(f), false, `coerceBool(${f})=false`);
eq(coerceBool(""), undefined, "coerceBool blank=undefined");
eq(coerceBool("maybe"), undefined, "coerceBool unknown=undefined");

// --- coerceDateTime ---------------------------------------------------------
eq(coerceDateTime("2026-05-14 08:12:33"), "2026-05-14", "datetime → date");
eq(coerceDateTime("2026-05-14"), "2026-05-14", "bare ISO date");
eq(coerceDateTime("5/14/26"), "2026-05-14", "M/D/YY");
eq(coerceDateTime("5/14/2026"), "2026-05-14", "M/D/YYYY");
eq(coerceDateTime(""), undefined, "blank date=undefined");
eq(coerceDateTime("not a date"), undefined, "unparseable date=undefined");

// --- coerceNumberLocale -----------------------------------------------------
eq(coerceNumberLocale("1 234"), 1234, "space thousands");
eq(coerceNumberLocale("1.234,56"), 1234.56, "EU decimal comma");
eq(coerceNumberLocale("1,234.56"), 1234.56, "US thousands comma");
eq(coerceNumberLocale("1,234"), 1234, "lone comma with 3 digits = thousands");
eq(coerceNumberLocale("12,5"), 12.5, "lone comma with 2 digits = decimal");
eq(coerceNumberLocale("42"), 42, "plain integer");
eq(coerceNumberLocale("abc"), undefined, "non-number=undefined");
eq(coerceNumberLocale(""), undefined, "blank number=undefined");

if (failures > 0) {
  throw new Error(`${failures} assertion(s) failed`);
}
console.log("OK");
