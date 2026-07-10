// Standalone check of the pure row-diffing helpers (no Dexie, no worker).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlink_diff_check.ts
import { diffRowsByLink, diffRowsByDomain } from "@/lib/backlinks/diff";
import { keysForUrl } from "@/lib/backlinks/canonical";
import type { BacklinkRow } from "@/lib/backlinks/types";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

const PROJECT = "proj1";
let seq = 0;
const rid = (): string => "r" + ++seq;

function linkRow(source: string, target: string): BacklinkRow {
  const sk = keysForUrl(source);
  const tk = keysForUrl(target);
  if (!sk || !tk) throw new Error("bad url in fixture: " + source + " / " + target);
  return {
    id: rid(),
    importId: "imp",
    projectId: PROJECT,
    granularity: "link",
    sourceUrlRaw: source,
    targetUrlRaw: target,
    sourceUrlKey: sk.urlKey,
    sourceUrlLenient: sk.lenient,
    sourceDomainKey: sk.domainKey,
    sourceRegDomain: sk.regDomain,
    targetUrlKey: tk.urlKey,
    linkKey: sk.urlKey + " " + tk.urlKey,
  };
}

function sorted(a: string[]): string[] {
  return [...a].sort();
}
function sameSet(a: string[], b: string[]): boolean {
  const A = sorted(a);
  const B = sorted(b);
  return A.length === B.length && A.every((v, i) => v === B[i]);
}

// --- Fixtures ---------------------------------------------------------------
// prev has A, B, C (across two domains: siteA, siteB).
// cur  has B, C, D (drops A, adds D on a NEW domain siteD).
const target = "https://example.com/landing";

const A = linkRow("https://siteA.com/page-1", target); // removed
const B = linkRow("https://siteB.com/page-x", target); // kept
const C = linkRow("https://siteB.com/page-y", target); // kept (same domain as B)
const D = linkRow("https://siteD.com/new-post", target); // added (new domain)

const prev: BacklinkRow[] = [A, B, C];
const cur: BacklinkRow[] = [B, C, D];

const linkKeyA = A.linkKey!;
const linkKeyD = D.linkKey!;
const domA = A.sourceDomainKey!;
const domD = D.sourceDomainKey!;

// --- diffRowsByLink ---------------------------------------------------------
console.log("diffRowsByLink:");
{
  const d = diffRowsByLink(prev, cur);
  assert(sameSet(d.added, [linkKeyD]), "added = {siteD link}");
  assert(sameSet(d.removed, [linkKeyA]), "removed = {siteA link}");
}

// Fallback to sourceUrlKey when linkKey absent (e.g. GSC sample-link rows).
{
  const p = { ...A, linkKey: undefined };
  const c = { ...D, linkKey: undefined };
  const d = diffRowsByLink([p], [c]);
  assert(sameSet(d.added, [c.sourceUrlKey!]), "fallback added uses sourceUrlKey");
  assert(sameSet(d.removed, [p.sourceUrlKey!]), "fallback removed uses sourceUrlKey");
}

// --- diffRowsByDomain -------------------------------------------------------
console.log("diffRowsByDomain:");
{
  const d = diffRowsByDomain(prev, cur);
  // siteB stays (B & C both under it), siteA removed, siteD added — deduped.
  assert(sameSet(d.added, [domD]), "domain added = {siteD}");
  assert(sameSet(d.removed, [domA]), "domain removed = {siteA} (siteB kept via B or C)");
  assert(domA !== domD, "fixture domains differ");
}

// Empty-side behaviour.
{
  const d = diffRowsByLink([], cur);
  assert(d.added.length === 3 && d.removed.length === 0, "empty prev → everything added");
  const e = diffRowsByLink(prev, []);
  assert(e.removed.length === 3 && e.added.length === 0, "empty cur → everything removed");
}

if (failures > 0) {
  console.error(`\n${failures} assertion(s) FAILED`);
  process.exit(1);
}
console.log("\nOK");
