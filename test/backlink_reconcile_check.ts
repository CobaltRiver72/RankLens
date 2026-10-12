// Standalone check of the pure reconcile() engine (no Dexie, no worker).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlink_reconcile_check.ts
import { reconcile } from "@/lib/backlinks/reconcile";
import { keysForUrl, keysForDomain } from "@/lib/backlinks/canonical";
import type {
  BacklinkImport,
  BacklinkReportType,
  BacklinkRow,
  BacklinkTool,
  ReconcileInput,
} from "@/lib/backlinks/types";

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

function mkImport(tool: BacklinkTool, reportType: BacklinkReportType, asOf: string, truncated = false): BacklinkImport {
  return {
    id: `${tool}_${reportType}`,
    projectId: PROJECT,
    tool,
    reportType,
    asOf,
    importedAt: Date.parse(asOf),
    label: `${tool} ${reportType}`,
    rowCount: 0,
    contentHash: "hash_" + reportType,
    targetScope: "default",
    truncated,
  };
}

function linkRow(
  importId: string,
  source: string,
  target: string,
  opts: { nofollow?: boolean; dr?: number; as?: number; lost?: boolean } = {},
): BacklinkRow {
  const sk = keysForUrl(source);
  const tk = keysForUrl(target);
  if (!sk || !tk) throw new Error("bad url in fixture: " + source + " / " + target);
  return {
    id: rid(),
    importId,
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
    nofollow: opts.nofollow,
    domainRating: opts.dr,
    pageAscore: opts.as,
    lost: opts.lost,
    firstSeen: "2026-01-01",
    lastSeen: "2026-06-01",
  };
}

function gscLatestRow(importId: string, source: string): BacklinkRow {
  const sk = keysForUrl(source);
  if (!sk) throw new Error("bad url: " + source);
  return {
    id: rid(),
    importId,
    projectId: PROJECT,
    granularity: "sourcePage",
    sourceUrlRaw: source,
    sourceUrlKey: sk.urlKey,
    sourceUrlLenient: sk.lenient,
    sourceDomainKey: sk.domainKey,
    sourceRegDomain: sk.regDomain,
    firstSeen: "2026-02-01",
  };
}

function gscSiteRow(importId: string, site: string, linkCount: number, targetCount: number): BacklinkRow {
  const dk = keysForDomain(site);
  return {
    id: rid(),
    importId,
    projectId: PROJECT,
    granularity: "domain",
    sourceUrlRaw: site,
    sourceDomainKey: dk.domainKey,
    sourceRegDomain: dk.regDomain,
    linkCount,
    targetCount,
  };
}

const TARGET = "https://mysite.com/";

const impAhrefs = mkImport("ahrefs", "ahrefs_backlinks", "2026-06-02");
const impSemrush = mkImport("semrush", "semrush_backlinks", "2026-06-02");
const impGscLatest = mkImport("gsc", "gsc_latest_links", "2026-06-01");
const impGscTop = mkImport("gsc", "gsc_top_linking_sites", "2026-06-01");

const input: ReconcileInput = {
  projectId: PROJECT,
  computedAt: 1000,
  verifications: [],
  imports: [
    {
      import: impAhrefs,
      rows: [
        linkRow(impAhrefs.id, "https://alpha.com/post-1", TARGET, { nofollow: false, dr: 50 }), // confirmed (GSC url + multi-tool)
        linkRow(impAhrefs.id, "https://beta.com/article", TARGET, { nofollow: false, dr: 30 }), // Ahrefs-only dofollow
        linkRow(impAhrefs.id, "https://gamma.com/x", TARGET, { nofollow: false, dr: 20 }), // domain-level GSC match
        linkRow(impAhrefs.id, "https://alpha.com/post-2", TARGET, { nofollow: true, dr: 50 }), // nofollow, domain-level GSC
      ],
    },
    { import: impSemrush, rows: [linkRow(impSemrush.id, "https://alpha.com/post-1", TARGET, { nofollow: false, as: 40 })] },
    { import: impGscLatest, rows: [gscLatestRow(impGscLatest.id, "https://alpha.com/post-1")] },
    {
      import: impGscTop,
      rows: [gscSiteRow(impGscTop.id, "gamma.com", 5, 2), gscSiteRow(impGscTop.id, "alpha.com", 3, 1)],
    },
  ],
};

const out = reconcile(input);

console.log(`\nreconcile → ${out.links.length} links, ${out.domains.length} domains`);

const byKey = (k: string) => out.links.find((l) => l.sourceUrlKey === k);
const alpha1 = byKey("alpha.com/post-1");
const beta = byKey("beta.com/article");
const gamma = byKey("gamma.com/x");
const alpha2 = byKey("alpha.com/post-2");

console.log("\nAssertions:");
assert(out.links.length === 4, "4 link entities produced");
assert(!!alpha1 && alpha1.bucket === "confirmed", "GSC + Ahrefs link → confirmed");
assert(!!alpha1 && alpha1.inAhrefs && alpha1.inSemrush && alpha1.gsc === "url", "confirmed link present in both crawlers + GSC url");
assert(!!alpha1 && alpha1.matchTier === 1, "multi-tool exact linkKey → matchTier 1");

assert(!!beta && beta.bucket === "crawler-unverified", "Ahrefs-only dofollow → crawler-unverified");
assert(!!beta && beta.reasons.includes("not in GSC export"), "crawler-unverified reason contains 'not in GSC export'");
assert(!!beta && beta.gsc === "none", "Ahrefs-only link has no GSC presence");

assert(!!gamma && gamma.gsc === "domain", "domain-only GSC match → gsc 'domain'");
assert(!!gamma && gamma.matchTier === 4, "domain-only GSC match → matchTier 4");

assert(!!alpha2 && alpha2.nofollow === true, "nofollow flag preserved");
assert(!!alpha2 && alpha2.gsc === "domain", "alpha.com/post-2 gets domain-level GSC via top-linking-sites");

// Domain rollups.
const domByKey = (k: string) => out.domains.find((d) => d.domainKey === k);
const alphaDom = domByKey("alpha.com");
const betaDom = domByKey("beta.com");
const gammaDom = domByKey("gamma.com");

assert(out.domains.length === 3, "3 referring domains rolled up");
// linkCount = max(entity count, tool-reported counts): 2 Ahrefs link entities
// vs GSC top-linking-sites' reported 3 → 3 (so domain-only reports still show a count).
assert(!!alphaDom && alphaDom.linkCount === 3, "alpha.com linkCount = max(2 entities, GSC's 3) = 3");
assert(!!alphaDom && alphaDom.followedLinkCount === 1 && alphaDom.nofollowLinkCount === 1, "alpha.com followed/nofollow split 1/1");
assert(!!alphaDom && alphaDom.gscLinkCount === 3, "alpha.com gscLinkCount from top-linking-sites = 3");
assert(!!alphaDom && alphaDom.bucket === "confirmed", "alpha.com best bucket = confirmed");
assert(!!betaDom && betaDom.inGsc === false && betaDom.bucket === "crawler-unverified", "beta.com not in GSC, crawler-unverified");
assert(!!gammaDom && gammaDom.inGsc === true && gammaDom.gscLinkCount === 5, "gamma.com in GSC, gscLinkCount = 5");

// SEO copy invariant: no "not indexed" language without a verified check.
let forbidden = 0;
for (const l of out.links) {
  for (const r of l.reasons) {
    if (r.toLowerCase().includes("not indexed")) forbidden++;
  }
}
assert(forbidden === 0, "no reason says 'not indexed' without verification");

// --- DataForSEO (API pull) as a first-class crawler ------------------------
// Its link rows merge with an Ahrefs row for the same link into ONE entity; its
// refdomains rows give domain presence + a link count; a DataForSEO-only link is
// a crawler link like any other.
console.log("\nDataForSEO:");
function refDomainRow(importId: string, site: string, linkCount: number): BacklinkRow {
  const dk = keysForDomain(site);
  return {
    id: rid(),
    importId,
    projectId: PROJECT,
    granularity: "domain",
    sourceUrlRaw: site,
    sourceDomainKey: dk.domainKey,
    sourceRegDomain: dk.regDomain,
    linkCount,
  };
}
const impA2 = mkImport("ahrefs", "ahrefs_backlinks", "2026-06-02");
const impD4sLinks = mkImport("dataforseo", "dataforseo_backlinks", "2026-06-03");
const impD4sRef = mkImport("dataforseo", "dataforseo_refdomains", "2026-06-03");
const d4s = reconcile({
  projectId: PROJECT,
  computedAt: 2000,
  verifications: [],
  imports: [
    { import: impA2, rows: [linkRow(impA2.id, "https://delta.com/p", TARGET, { nofollow: false, dr: 40 })] },
    {
      import: impD4sLinks,
      rows: [
        linkRow(impD4sLinks.id, "https://delta.com/p", TARGET, { nofollow: false }),
        linkRow(impD4sLinks.id, "https://epsilon.com/q", TARGET, { nofollow: false, lost: true }),
      ],
    },
    {
      import: impD4sRef,
      rows: [refDomainRow(impD4sRef.id, "zeta.com", 7), refDomainRow(impD4sRef.id, "delta.com", 4)],
    },
  ],
});
const delta = d4s.links.filter((l) => l.sourceUrlKey === "delta.com/p");
const epsilon = d4s.links.find((l) => l.sourceUrlKey === "epsilon.com/q");
assert(d4s.links.length === 2, "DataForSEO + Ahrefs → 2 link entities");
assert(delta.length === 1, "same link in Ahrefs and DataForSEO → ONE entity");
assert(!!delta[0] && delta[0].inAhrefs && delta[0].inDataforseo, "merged entity has inAhrefs and inDataforseo");
assert(!!delta[0] && delta[0].domainRating === 40, "Ahrefs DR kept on the merged entity");
assert(!!epsilon && epsilon.inDataforseo && !epsilon.inAhrefs && !epsilon.inSemrush && !epsilon.inMangools, "DataForSEO-only link");
assert(!!epsilon && epsilon.bucket === "crawler-unverified", "DataForSEO-only link → crawler-unverified");
assert(!!epsilon && epsilon.reasons.includes("in DataForSEO"), "DataForSEO-only reason names DataForSEO");
assert(!!epsilon && epsilon.dataforseoLost === true && epsilon.linkLive === "lost", "DataForSEO lost flag → link lost");
const zetaDom = d4s.domains.find((d) => d.domainKey === "zeta.com");
const deltaDom = d4s.domains.find((d) => d.domainKey === "delta.com");
const epsDom = d4s.domains.find((d) => d.domainKey === "epsilon.com");
assert(!!zetaDom && zetaDom.inDataforseo && !zetaDom.inAhrefs, "dataforseo_refdomains row → domain presence");
assert(!!zetaDom && zetaDom.dataforseoLinkCount === 7 && zetaDom.linkCount === 7, "refdomains linkCount carried (7)");
assert(!!zetaDom && zetaDom.bucket === "crawler-unverified", "DataForSEO domain-only → crawler-unverified");
assert(!!deltaDom && deltaDom.inDataforseo && deltaDom.inAhrefs && deltaDom.dataforseoLinkCount === 4, "delta.com in both, refdomains count 4");
// Audit fix #57: epsilon's one link is lost, so it is seen in DataForSEO but counts no live link.
assert(!!epsDom && epsDom.inDataforseo && epsDom.dataforseoLinkCount === undefined && epsDom.linkCount === 0, "link-level DataForSEO presence rolls up to the domain; a lost link counts no live link");

if (failures > 0) {
  console.error(`\n${failures} assertion(s) FAILED`);
  process.exit(1);
}
console.log("\nOK");
