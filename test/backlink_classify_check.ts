// Standalone check of the backlink classification rule engine.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlink_classify_check.ts
import { classify, type ClassifyInput } from "@/lib/backlinks/classify";
import type { Confidence, LinkBucket } from "@/lib/backlinks/types";

let failures = 0;
function check(label: string, cond: boolean): void {
  if (!cond) {
    failures++;
    console.error(`FAIL: ${label}`);
  }
}

/** Baseline input; override per case. */
function mk(over: Partial<ClassifyInput>): ClassifyInput {
  return {
    gsc: "none",
    inAhrefs: false,
    inSemrush: false,
    nofollow: false,
    ugc: false,
    sponsored: false,
    gscTruncated: false,
    ...over,
  };
}

function expect(label: string, over: Partial<ClassifyInput>, bucket: LinkBucket, confidence: Confidence) {
  const r = classify(mk(over));
  check(`${label} → bucket ${bucket}`, r.bucket === bucket);
  check(`${label} → confidence ${confidence}`, r.confidence === confidence);
  return r;
}

// --- Rule 1: confirmed (GSC + crawler) -------------------------------------
expect("gsc url + ahrefs", { gsc: "url", inAhrefs: true }, "confirmed", "high");
expect("gsc domain + semrush", { gsc: "domain", inSemrush: true }, "confirmed", "medium");
{
  const r = classify(mk({ gsc: "domain", inAhrefs: true }));
  check("confirmed domain reason present", r.reasons.includes("domain-level GSC match"));
}

// --- Rule 2: gsc-only ------------------------------------------------------
expect("gsc url only", { gsc: "url" }, "gsc-only", "high");
expect("gsc domain only", { gsc: "domain" }, "gsc-only", "medium");

// --- Rule 3: crawler-indexed (verified indexed) ----------------------------
expect("crawler + indexed", { inAhrefs: true, pageIndexed: true }, "crawler-indexed", "high");
// rel must NOT change the bucket:
expect("crawler + indexed + nofollow", { inSemrush: true, pageIndexed: true, nofollow: true }, "crawler-indexed", "high");

// --- Rule 4: crawler-not-indexed (verified not indexed) --------------------
expect("crawler + not indexed", { inAhrefs: true, pageIndexed: false }, "crawler-not-indexed", "medium");
expect("crawler + noindex only", { inAhrefs: true, pageNoindex: true }, "crawler-not-indexed", "medium");
expect("crawler + not indexed + noindex", { inAhrefs: true, pageIndexed: false, pageNoindex: true }, "crawler-not-indexed", "high");

// --- Rule 5: crawler-unverified --------------------------------------------
expect("crawler unverified", { inAhrefs: true }, "crawler-unverified", "low");
expect("crawler unverified + nofollow", { inSemrush: true, nofollow: true }, "crawler-unverified", "low");

// --- Defensive: no presence ------------------------------------------------
{
  const r = classify(mk({}));
  check("no presence → crawler-unverified", r.bucket === "crawler-unverified");
  check("no presence → low", r.confidence === "low");
  check("no presence reason", r.reasons.includes("no presence"));
}

// --- gscTruncated caps rule 3 at medium, keeps rule 5 at low ---------------
{
  const r3 = classify(mk({ inAhrefs: true, pageIndexed: true, gscTruncated: true }));
  check("truncated caps crawler-indexed at medium", r3.confidence === "medium");
  check("truncated reason appended (rule 3)", r3.reasons.includes("GSC export truncated — absence is weak evidence"));

  const r5 = classify(mk({ inAhrefs: true, gscTruncated: true }));
  check("truncated keeps crawler-unverified at low", r5.confidence === "low");
  check("truncated reason appended (rule 5)", r5.reasons.includes("GSC export truncated — absence is weak evidence"));
}

// --- COPY RULE: "not indexed" must never appear in a non-verified case -----
// A non-verified case is any input with pageIndexed === undefined.
const nonVerifiedCases: Array<{ label: string; over: Partial<ClassifyInput> }> = [
  { label: "gsc url + ahrefs", over: { gsc: "url", inAhrefs: true } },
  { label: "gsc domain only", over: { gsc: "domain" } },
  { label: "crawler unverified", over: { inAhrefs: true } },
  { label: "crawler unverified nofollow+ugc+sponsored", over: { inSemrush: true, nofollow: true, ugc: true, sponsored: true } },
  { label: "crawler unverified truncated", over: { inAhrefs: true, gscTruncated: true } },
  { label: "crawler + noindex only (pageIndexed undefined)", over: { inAhrefs: true, pageNoindex: true } },
  { label: "no presence", over: {} },
];
for (const c of nonVerifiedCases) {
  const input = mk(c.over);
  if (input.pageIndexed !== undefined) continue; // only scan genuinely non-verified inputs
  const r = classify(input);
  for (const reason of r.reasons) {
    if (reason.includes("not indexed")) {
      failures++;
      console.error(`FAIL: forbidden "not indexed" in non-verified case "${c.label}" → ${JSON.stringify(reason)}`);
    }
  }
}

// Sanity: the verified not-indexed bucket IS allowed to say "not indexed".
{
  const r = classify(mk({ inAhrefs: true, pageIndexed: false }));
  check("verified bucket may say 'not indexed'", r.reasons.some((x) => x.includes("not indexed")));
}

if (failures > 0) {
  throw new Error(`${failures} classification check(s) failed`);
}
console.log("OK");
