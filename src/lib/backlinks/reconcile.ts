// ---------------------------------------------------------------------------
// Backlink reconciliation — the pure matching + classification engine.
//
// Takes the CURRENT set of imports (already resolved to latest-per-scope by the
// caller) plus the verification history, and produces the derived LinkEntity /
// DomainEntity layer. No Dexie, no DOM, no Date — deterministic for a given
// input (computedAt is passed in). See docs/Backlinks-Reconciliation-Plan.md §7.
//
// TWO SEO INVARIANTS enforced by the code paths here (and by classify()):
//   1. rel (nofollow/ugc/sponsored) never changes a bucket.
//   2. "not indexed" language only comes from verified page-index checks.
// ---------------------------------------------------------------------------

import { classify } from "@/lib/backlinks/classify";
import { fnv1a64hex, domainKeys } from "@/lib/backlinks/canonical";
import type {
  BacklinkRow,
  Confidence,
  DomainEntity,
  GscPresence,
  LinkBucket,
  LinkEntity,
  LiveStatus,
  ReconcileInput,
  ReconcileOutput,
} from "@/lib/backlinks/types";

/** "Goodness" ordering — lower is more confirmed. Drives the domain-rollup bucket. */
const BUCKET_RANK: Record<LinkBucket, number> = {
  confirmed: 0,
  "gsc-only": 1,
  "crawler-indexed": 2,
  "crawler-unverified": 3,
  "crawler-not-indexed": 4,
};

/** Mutable per-link accumulator. Carries a couple of fields the final entity drops (lenient key, rel-seen flags). */
interface EntityAcc {
  linkIdentity: string;
  sourceUrlKey: string;
  sourceUrlLenient: string;
  targetUrlKey?: string;
  targetDisplayUrl?: string;
  sourceDomainKey: string;
  displayUrl: string;
  displayFromAhrefs: boolean;
  anchor?: string;
  anchorFromAhrefs: boolean;
  nofollow: boolean;
  ugc: boolean;
  sponsored: boolean;
  sawDofollow: boolean;
  sawNofollow: boolean;
  domainRating?: number;
  urlRating?: number;
  pageAscore?: number;
  citationFlow?: number;
  trustFlow?: number;
  domainTraffic?: number;
  pageTraffic?: number;
  isSpam?: boolean;
  referringTitle?: string;
  platform?: string;
  firstSeen?: string;
  lastSeen?: string;
  gsc: GscPresence;
  inAhrefs: boolean;
  inSemrush: boolean;
  inMangools: boolean;
  inDataforseo: boolean;
  /** Entered by the operator, not found by a crawler. */
  inManual: boolean;
  ahrefsLost?: boolean;
  semrushLost?: boolean;
  mangoolsLost?: boolean;
  dataforseoLost?: boolean;
  matchTier?: 1 | 2 | 3 | 4;
}

interface DomainMeta {
  regDomain?: string;
  inGscTop: boolean;
  inAhrefsRef: boolean;
  inSemrushRef: boolean;
  inDataforseoRef: boolean;
  gscLinkCount?: number;
  ahrefsRefLinkCount?: number;
  semrushRefLinkCount?: number;
  dataforseoRefLinkCount?: number;
  refDomainRating?: number;
  refAscore?: number;
  refDomainTraffic?: number;
  firstSeen?: string;
  lastSeen?: string;
}

function minDate(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}
function maxDate(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}
function maxNum(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}
function setTier(acc: EntityAcc, t: 1 | 2 | 3 | 4): void {
  acc.matchTier = acc.matchTier === undefined ? t : (Math.min(acc.matchTier, t) as 1 | 2 | 3 | 4);
}

export function reconcile(input: ReconcileInput): ReconcileOutput {
  const { projectId, imports, verifications, computedAt } = input;

  // --- Verification overlay: latest per (kind, subjectKey) ------------------
  const indexedBySubject = new Map<string, { indexed: boolean; at: number }>();
  const noindexBySubject = new Map<string, { noindex: boolean; at: number }>();
  for (const v of verifications) {
    // A failed check is not evidence — it must neither assert a state nor
    // overwrite an earlier SUCCESSFUL check (latest-wins below).
    if (v.error) continue;
    if (v.kind === "page-indexed" && typeof v.indexed === "boolean") {
      const cur = indexedBySubject.get(v.subjectKey);
      if (!cur || v.checkedAt > cur.at) indexedBySubject.set(v.subjectKey, { indexed: v.indexed, at: v.checkedAt });
    } else if (v.kind === "page-fetch") {
      const noindex = v.noindexMeta === true || v.noindexHeader === true;
      const cur = noindexBySubject.get(v.subjectKey);
      if (!cur || v.checkedAt > cur.at) noindexBySubject.set(v.subjectKey, { noindex, at: v.checkedAt });
    }
  }

  // --- State ----------------------------------------------------------------
  const byIdentity = new Map<string, EntityAcc>();
  const bySourceUrlKey = new Map<string, EntityAcc[]>();
  const byLenient = new Map<string, EntityAcc[]>();

  const gscDomains = new Set<string>();
  const domainMeta = new Map<string, DomainMeta>();
  const regDomainByKey = new Map<string, string>();

  let gscTruncated = false;

  const getDomainMeta = (dk: string): DomainMeta => {
    let m = domainMeta.get(dk);
    if (!m) {
      m = { inGscTop: false, inAhrefsRef: false, inSemrushRef: false, inDataforseoRef: false };
      domainMeta.set(dk, m);
    }
    return m;
  };
  const noteRegDomain = (row: BacklinkRow): void => {
    if (row.sourceDomainKey && row.sourceRegDomain && !regDomainByKey.has(row.sourceDomainKey)) {
      regDomainByKey.set(row.sourceDomainKey, row.sourceRegDomain);
    }
  };
  const indexEntity = (acc: EntityAcc): void => {
    const list = bySourceUrlKey.get(acc.sourceUrlKey);
    if (list) list.push(acc);
    else bySourceUrlKey.set(acc.sourceUrlKey, [acc]);
    if (acc.sourceUrlLenient) {
      const ll = byLenient.get(acc.sourceUrlLenient);
      if (ll) ll.push(acc);
      else byLenient.set(acc.sourceUrlLenient, [acc]);
    }
  };

  // --- Pass 1: crawler LINK rows → link entities ----------------------------
  for (const { import: imp, rows } of imports) {
    if (imp.tool === "gsc" && imp.truncated === true) gscTruncated = true;
    const isCrawlerLink =
      (imp.tool === "ahrefs" && imp.reportType === "ahrefs_backlinks") ||
      (imp.tool === "semrush" && imp.reportType === "semrush_backlinks") ||
      (imp.tool === "mangools" && imp.reportType === "mangools_backlinks") ||
      (imp.tool === "dataforseo" && imp.reportType === "dataforseo_backlinks");
    if (!isCrawlerLink) continue;
    const tool = imp.tool; // "ahrefs" | "semrush" | "mangools" | "dataforseo"

    for (const row of rows) {
      noteRegDomain(row);
      if (row.granularity !== "link" || !row.sourceUrlKey) continue;
      // A crawler row with a blank/unparseable TARGET is still a real link from
      // a real page — requiring linkKey silently dropped it (and often its
      // whole referring domain). Fall back to the source-page identity, the
      // same convention the GSC pass already uses.
      const identity = row.linkKey ?? row.sourceUrlKey;

      let acc = byIdentity.get(identity);
      if (!acc) {
        acc = {
          linkIdentity: identity,
          sourceUrlKey: row.sourceUrlKey,
          sourceUrlLenient: row.sourceUrlLenient ?? "",
          targetUrlKey: row.targetUrlKey,
          sourceDomainKey: row.sourceDomainKey ?? "",
          displayUrl: row.sourceUrlRaw ?? row.sourceUrlKey,
          displayFromAhrefs: tool === "ahrefs" && !!row.sourceUrlRaw,
          anchor: undefined,
          anchorFromAhrefs: false,
          nofollow: false,
          ugc: false,
          sponsored: false,
          sawDofollow: false,
          sawNofollow: false,
          gsc: "none",
          inAhrefs: false,
          inSemrush: false,
          inMangools: false,
          inDataforseo: false,
          inManual: false,
        };
        byIdentity.set(identity, acc);
        indexEntity(acc);
      }

      // rel OR-union + disagreement tracking.
      if (row.nofollow === true) {
        acc.nofollow = true;
        acc.sawNofollow = true;
      } else if (row.nofollow === false) {
        acc.sawDofollow = true;
      }
      if (row.ugc === true) acc.ugc = true;
      if (row.sponsored === true) acc.sponsored = true;

      // metrics: prefer ahrefs for DR/UR, semrush for AScore; backfill the rest.
      // Mangools contributes Majestic CF/TF (only source) + presence, and can
      // backfill DR/UR if it ever carries them (it currently doesn't).
      // DataForSEO (API pull) is presence + backfill too: its own rank is not
      // Ahrefs DR, so it never overrides one.
      if (tool === "ahrefs") {
        acc.inAhrefs = true;
        acc.ahrefsLost = acc.ahrefsLost === true || row.lost === true;
        if (row.domainRating !== undefined) acc.domainRating = row.domainRating;
        if (row.urlRating !== undefined) acc.urlRating = row.urlRating;
        if (acc.pageAscore === undefined && row.pageAscore !== undefined) acc.pageAscore = row.pageAscore;
      } else if (tool === "mangools") {
        acc.inMangools = true;
        acc.mangoolsLost = acc.mangoolsLost === true || row.lost === true;
        if (acc.domainRating === undefined && row.domainRating !== undefined) acc.domainRating = row.domainRating;
        if (acc.urlRating === undefined && row.urlRating !== undefined) acc.urlRating = row.urlRating;
      } else if (tool === "dataforseo") {
        acc.inDataforseo = true;
        acc.dataforseoLost = acc.dataforseoLost === true || row.lost === true;
        if (acc.domainRating === undefined && row.domainRating !== undefined) acc.domainRating = row.domainRating;
        if (acc.urlRating === undefined && row.urlRating !== undefined) acc.urlRating = row.urlRating;
      } else {
        acc.inSemrush = true;
        acc.semrushLost = acc.semrushLost === true || row.lost === true;
        if (row.pageAscore !== undefined) acc.pageAscore = row.pageAscore;
        if (acc.domainRating === undefined && row.domainRating !== undefined) acc.domainRating = row.domainRating;
        if (acc.urlRating === undefined && row.urlRating !== undefined) acc.urlRating = row.urlRating;
      }
      acc.citationFlow = maxNum(acc.citationFlow, row.citationFlow);
      acc.trustFlow = maxNum(acc.trustFlow, row.trustFlow);

      // Extra Ahrefs columns: traffic = max across tools; isSpam = OR;
      // title/platform = first non-empty.
      acc.domainTraffic = maxNum(acc.domainTraffic, row.domainTraffic);
      acc.pageTraffic = maxNum(acc.pageTraffic, row.pageTraffic);
      if (row.isSpam === true) acc.isSpam = true;
      else if (row.isSpam === false && acc.isSpam === undefined) acc.isSpam = false;
      if (row.referringTitle && !acc.referringTitle) acc.referringTitle = row.referringTitle;
      if (row.platform && !acc.platform) acc.platform = row.platform;

      // anchor + displayUrl: ahrefs preferred, else first non-empty.
      if (row.anchor && (tool === "ahrefs" || !acc.anchor)) {
        if (!acc.anchorFromAhrefs || tool === "ahrefs") {
          acc.anchor = row.anchor;
          acc.anchorFromAhrefs = tool === "ahrefs";
        }
      }
      if (row.sourceUrlRaw && (tool === "ahrefs" ? !acc.displayFromAhrefs : !acc.displayUrl)) {
        acc.displayUrl = row.sourceUrlRaw;
        acc.displayFromAhrefs = tool === "ahrefs";
      }
      if (row.targetUrlRaw && !acc.targetDisplayUrl) acc.targetDisplayUrl = row.targetUrlRaw;

      acc.firstSeen = minDate(acc.firstSeen, row.firstSeen);
      acc.lastSeen = maxDate(acc.lastSeen, row.lastSeen);

      // Tier 1: seen in both crawler tools by exact linkKey.
      if (acc.inAhrefs && acc.inSemrush) setTier(acc, 1);
    }
  }

  // --- Pass 1b: manually entered links -------------------------------------
  //
  // Same shape as GSC's sample-links pass below and handled the same way: attach
  // to an existing entity when some crawler already knows the URL, otherwise
  // become one.
  //
  // Creating an entity is the whole point rather than an edge case. A profile or
  // guest post built this week is in no tool's index, so there is nothing for it
  // to attach to — and if a hand-entered link could only annotate rows a crawler
  // had already found, it could never represent the link the operator just built,
  // which is the main reason to type one in.
  for (const { import: imp, rows } of imports) {
    if (imp.tool !== "manual") continue;

    for (const row of rows) {
      noteRegDomain(row);
      if (!row.sourceUrlKey) continue;

      const exact = bySourceUrlKey.get(row.sourceUrlKey);
      if (exact && exact.length) {
        for (const acc of exact) acc.inManual = true;
        continue;
      }
      const lenient = row.sourceUrlLenient ? byLenient.get(row.sourceUrlLenient) : undefined;
      if (lenient && lenient.length) {
        for (const acc of lenient) acc.inManual = true;
        continue;
      }

      const identity = row.linkKey ?? row.sourceUrlKey;
      let acc = byIdentity.get(identity);
      if (!acc) {
        acc = {
          linkIdentity: identity,
          sourceUrlKey: row.sourceUrlKey,
          sourceUrlLenient: row.sourceUrlLenient ?? "",
          targetUrlKey: row.targetUrlKey,
          targetDisplayUrl: row.targetUrlRaw,
          sourceDomainKey: row.sourceDomainKey ?? "",
          displayUrl: row.sourceUrlRaw ?? row.sourceUrlKey,
          displayFromAhrefs: false,
          anchorFromAhrefs: false,
          nofollow: false,
          ugc: false,
          sponsored: false,
          sawDofollow: false,
          sawNofollow: false,
          // "none": no crawler and not GSC. A hand-entered link makes no claim
          // about whether Google has seen it — that is what the index checker is
          // for, and asserting otherwise here would invent evidence.
          gsc: "none",
          inAhrefs: false,
          inSemrush: false,
          inMangools: false,
          inDataforseo: false,
          inManual: true,
          matchTier: 1,
        };
        acc.firstSeen = row.firstSeen;
        byIdentity.set(identity, acc);
        indexEntity(acc);
      } else {
        acc.inManual = true;
        acc.firstSeen = minDate(acc.firstSeen, row.firstSeen);
      }
    }
  }

  // --- Pass 2: GSC source-page rows (tier 2 exact / tier 3 lenient / create) -
  for (const { import: imp, rows } of imports) {
    if (imp.tool !== "gsc") continue;
    if (imp.reportType !== "gsc_latest_links" && imp.reportType !== "gsc_sample_links") continue;

    for (const row of rows) {
      noteRegDomain(row);
      if (!row.sourceUrlKey) continue;

      const exact = bySourceUrlKey.get(row.sourceUrlKey);
      if (exact && exact.length) {
        for (const acc of exact) {
          if (acc.gsc !== "url") acc.gsc = "url";
          setTier(acc, 2);
        }
        continue;
      }
      const lenient = row.sourceUrlLenient ? byLenient.get(row.sourceUrlLenient) : undefined;
      if (lenient && lenient.length) {
        for (const acc of lenient) {
          if (acc.gsc !== "url") acc.gsc = "url";
          setTier(acc, 3);
        }
        continue;
      }

      // No crawler row for this page → GSC becomes its own entity.
      const identity = row.sourceUrlKey;
      let acc = byIdentity.get(identity);
      if (!acc) {
        acc = {
          linkIdentity: identity,
          sourceUrlKey: row.sourceUrlKey,
          sourceUrlLenient: row.sourceUrlLenient ?? "",
          targetUrlKey: undefined,
          sourceDomainKey: row.sourceDomainKey ?? "",
          displayUrl: row.sourceUrlRaw ?? row.sourceUrlKey,
          displayFromAhrefs: false,
          anchorFromAhrefs: false,
          nofollow: false,
          ugc: false,
          sponsored: false,
          sawDofollow: false,
          sawNofollow: false,
          gsc: "url",
          inAhrefs: false,
          inSemrush: false,
          inMangools: false,
          inDataforseo: false,
          inManual: false,
          matchTier: 2,
        };
        acc.firstSeen = row.firstSeen;
        acc.lastSeen = row.lastSeen;
        byIdentity.set(identity, acc);
        indexEntity(acc);
      } else {
        if (acc.gsc !== "url") acc.gsc = "url";
        setTier(acc, 2);
        acc.firstSeen = minDate(acc.firstSeen, row.firstSeen);
        acc.lastSeen = maxDate(acc.lastSeen, row.lastSeen);
      }
    }
  }

  // --- Pass 3: domain presence (gsc top-linking-sites + refdomains) ---------
  for (const { import: imp, rows } of imports) {
    for (const row of rows) {
      const dk = row.sourceDomainKey;
      if (imp.tool === "gsc" && imp.reportType === "gsc_top_linking_sites") {
        noteRegDomain(row);
        if (!dk) continue;
        gscDomains.add(dk);
        const m = getDomainMeta(dk);
        m.inGscTop = true;
        if (row.linkCount !== undefined) m.gscLinkCount = (m.gscLinkCount ?? 0) + row.linkCount;
      } else if (imp.reportType === "ahrefs_refdomains") {
        noteRegDomain(row);
        if (!dk) continue;
        const m = getDomainMeta(dk);
        m.inAhrefsRef = true;
        if (row.linkCount !== undefined) m.ahrefsRefLinkCount = (m.ahrefsRefLinkCount ?? 0) + row.linkCount;
        m.refDomainRating = maxNum(m.refDomainRating, row.domainRating);
        m.refDomainTraffic = maxNum(m.refDomainTraffic, row.domainTraffic);
        m.firstSeen = minDate(m.firstSeen, row.firstSeen);
        m.lastSeen = maxDate(m.lastSeen, row.lastSeen);
      } else if (imp.reportType === "semrush_refdomains") {
        noteRegDomain(row);
        if (!dk) continue;
        const m = getDomainMeta(dk);
        m.inSemrushRef = true;
        if (row.linkCount !== undefined) m.semrushRefLinkCount = (m.semrushRefLinkCount ?? 0) + row.linkCount;
        m.refAscore = maxNum(m.refAscore, row.pageAscore);
        m.refDomainTraffic = maxNum(m.refDomainTraffic, row.domainTraffic);
        m.firstSeen = minDate(m.firstSeen, row.firstSeen);
        m.lastSeen = maxDate(m.lastSeen, row.lastSeen);
      } else if (imp.reportType === "dataforseo_refdomains") {
        // Presence + link count only: DataForSEO's rank isn't Ahrefs DR, so it
        // never feeds refDomainRating.
        noteRegDomain(row);
        if (!dk) continue;
        const m = getDomainMeta(dk);
        m.inDataforseoRef = true;
        if (row.linkCount !== undefined) m.dataforseoRefLinkCount = (m.dataforseoRefLinkCount ?? 0) + row.linkCount;
        m.refDomainTraffic = maxNum(m.refDomainTraffic, row.domainTraffic);
        m.firstSeen = minDate(m.firstSeen, row.firstSeen);
        m.lastSeen = maxDate(m.lastSeen, row.lastSeen);
      }
    }
  }

  /**
   * Tier 4: crawler/GSC-absent entities promoted to domain-level GSC presence.
   *
   * Matched on regDomain as well as domainKey, because on a PRIVATE-SUFFIX
   * platform the two tools name the same fact differently and the exact-key test
   * silently misses it. GSC's top-linking-sites reports the ICANN registrable
   * domain — "webflow.io" — while a crawler reports the actual site,
   * "somesite.webflow.io", which keeps its private suffix and is therefore a
   * different domainKey. The result was a webflow.io row carrying GSC's link
   * count and no URLs, sitting beside subdomain rows carrying URLs and no GSC
   * presence: one relationship split across two rows, neither of them complete.
   *
   * For an ordinary domain this already worked — GSC's example.com and a
   * crawler's blog.example.com both key to example.com — so this restores the
   * intended behaviour for platforms rather than inventing a new inference. It
   * stays tier 4, the weakest, because "GSC saw this platform" is genuinely
   * weaker evidence than "GSC saw this page".
   */
  /** GSC platform keys ("webflow.io") whose presence was handed to their sites. */
  const absorbedByReg = new Set<string>();
  for (const acc of byIdentity.values()) {
    if (acc.gsc !== "none" || !acc.sourceDomainKey) continue;
    const reg = regDomainByKey.get(acc.sourceDomainKey);
    if (gscDomains.has(acc.sourceDomainKey) || (reg && gscDomains.has(reg))) {
      acc.gsc = "domain";
      setTier(acc, 4);
      if (!gscDomains.has(acc.sourceDomainKey) && reg) absorbedByReg.add(reg);
    }
  }

  // --- Pass 4/5: classify entities + roll up domains ------------------------
  const links: LinkEntity[] = [];
  const entitiesByDomain = new Map<string, LinkEntity[]>();
  const linkConfidenceByEntity = new Map<string, Confidence>();

  for (const acc of byIdentity.values()) {
    const pageIndexed = indexedBySubject.get(acc.sourceUrlKey)?.indexed;
    const pageNoindex = noindexBySubject.get(acc.sourceUrlKey)?.noindex;
    const at1 = indexedBySubject.get(acc.sourceUrlKey)?.at;
    const at2 = noindexBySubject.get(acc.sourceUrlKey)?.at;
    const verifiedAt = at1 !== undefined || at2 !== undefined ? Math.max(at1 ?? 0, at2 ?? 0) : undefined;

    const { bucket, confidence, reasons } = classify({
      gsc: acc.gsc,
      inAhrefs: acc.inAhrefs,
      inSemrush: acc.inSemrush,
      inMangools: acc.inMangools,
      inDataforseo: acc.inDataforseo,
      nofollow: acc.nofollow,
      ugc: acc.ugc,
      sponsored: acc.sponsored,
      pageIndexed,
      pageNoindex,
      gscTruncated,
    });

    // liveStatus: lost only when every crawler tool that has the link flags it lost.
    let linkLive: LiveStatus = "unknown";
    const lostFlags: boolean[] = [];
    if (acc.inAhrefs) lostFlags.push(acc.ahrefsLost === true);
    if (acc.inSemrush) lostFlags.push(acc.semrushLost === true);
    if (acc.inMangools) lostFlags.push(acc.mangoolsLost === true);
    if (acc.inDataforseo) lostFlags.push(acc.dataforseoLost === true);
    if (lostFlags.length) linkLive = lostFlags.every(Boolean) ? "lost" : "live";

    const entity: LinkEntity = {
      id: "le_" + fnv1a64hex(projectId + " " + acc.linkIdentity),
      projectId,
      linkIdentity: acc.linkIdentity,
      sourceUrlKey: acc.sourceUrlKey,
      targetUrlKey: acc.targetUrlKey,
      targetDisplayUrl: acc.targetDisplayUrl,
      sourceDomainKey: acc.sourceDomainKey,
      displayUrl: acc.displayUrl,
      anchor: acc.anchor,
      nofollow: acc.nofollow,
      ugc: acc.ugc,
      sponsored: acc.sponsored,
      relDisagreement: acc.sawDofollow && acc.sawNofollow ? true : undefined,
      domainRating: acc.domainRating,
      urlRating: acc.urlRating,
      pageAscore: acc.pageAscore,
      citationFlow: acc.citationFlow,
      trustFlow: acc.trustFlow,
      domainTraffic: acc.domainTraffic,
      pageTraffic: acc.pageTraffic,
      isSpam: acc.isSpam,
      referringTitle: acc.referringTitle,
      platform: acc.platform,
      firstSeen: acc.firstSeen,
      lastSeen: acc.lastSeen,
      gsc: acc.gsc,
      inAhrefs: acc.inAhrefs,
      inSemrush: acc.inSemrush,
      inMangools: acc.inMangools,
      inDataforseo: acc.inDataforseo,
      inManual: acc.inManual,
      ahrefsLost: acc.ahrefsLost,
      semrushLost: acc.semrushLost,
      mangoolsLost: acc.mangoolsLost,
      dataforseoLost: acc.dataforseoLost,
      matchTier: acc.matchTier,
      pageIndexed,
      pageNoindex,
      linkLive,
      verifiedAt,
      bucket,
      confidence,
      reasons,
      computedAt,
    };
    links.push(entity);
    linkConfidenceByEntity.set(entity.id, confidence);

    if (acc.sourceDomainKey) {
      const list = entitiesByDomain.get(acc.sourceDomainKey);
      if (list) list.push(entity);
      else entitiesByDomain.set(acc.sourceDomainKey, [entity]);
    }
  }

  // Domain rollup over the union of entity domains + domain-only presence.
  const domainKeysAll = new Set<string>();
  for (const dk of entitiesByDomain.keys()) domainKeysAll.add(dk);
  for (const dk of gscDomains) domainKeysAll.add(dk);
  for (const dk of domainMeta.keys()) domainKeysAll.add(dk);

  const domains: DomainEntity[] = [];
  for (const dk of domainKeysAll) {
    if (!dk) continue;
    const ents = entitiesByDomain.get(dk) ?? [];
    const m = domainMeta.get(dk);
    // The other half of tier 4. Once the platform's GSC presence has gone to the
    // sites that actually link (acme.webflow.io, other.webflow.io), a bare
    // "webflow.io" row beside them is the same relationship counted a second
    // time — an extra referring domain, and a "GSC only" one that no crawler or
    // GSC URL backs. Kept when a refdomains export named the platform itself.
    if (ents.length === 0 && absorbedByReg.has(dk) && !m?.inAhrefsRef && !m?.inSemrushRef && !m?.inDataforseoRef) continue;

    const inGsc = gscDomains.has(dk) || ents.some((e) => e.gsc !== "none");
    const inAhrefs = (m?.inAhrefsRef ?? false) || ents.some((e) => e.inAhrefs);
    const inSemrush = (m?.inSemrushRef ?? false) || ents.some((e) => e.inSemrush);
    // Mangools has no domain/refdomains report, so presence is link-level only.
    const inMangools = ents.some((e) => e.inMangools);
    const inDataforseo = (m?.inDataforseoRef ?? false) || ents.some((e) => e.inDataforseo);
    // A domain counts as hand-entered if any of its links was.
    const inManual = ents.some((e) => e.inManual === true);

    let followedLinkCount = 0;
    let nofollowLinkCount = 0;
    let bestDomainRating: number | undefined = m?.refDomainRating;
    let bestAscore: number | undefined = m?.refAscore;
    let bestTrustFlow: number | undefined;
    let domainTraffic: number | undefined = m?.refDomainTraffic;
    let firstSeen: string | undefined = m?.firstSeen;
    let lastSeen: string | undefined = m?.lastSeen;
    // A lost link isn't one the site has: it doesn't count in the followed / nofollow totals, nor decide the bucket while a live one is
    // there. ugc and sponsored pass no more value than nofollow (as on the Links-to-a-page view), so they aren't "followed".
    const current = ents.filter((e) => e.linkLive !== "lost");
    for (const e of current) {
      if (e.nofollow || e.ugc || e.sponsored) nofollowLinkCount++;
      else followedLinkCount++;
    }
    for (const e of ents) {
      bestDomainRating = maxNum(bestDomainRating, e.domainRating);
      bestAscore = maxNum(bestAscore, e.pageAscore);
      bestTrustFlow = maxNum(bestTrustFlow, e.trustFlow);
      domainTraffic = maxNum(domainTraffic, e.domainTraffic);
      firstSeen = minDate(firstSeen, e.firstSeen);
      lastSeen = maxDate(lastSeen, e.lastSeen);
    }

    let bucket: LinkBucket;
    let confidence: Confidence;
    if (ents.length) {
      const pool = current.length ? current : ents;
      let best = pool[0];
      for (const e of pool) {
        if (BUCKET_RANK[e.bucket] < BUCKET_RANK[best.bucket]) best = e;
      }
      bucket = best.bucket;
      confidence = linkConfidenceByEntity.get(best.id) ?? best.confidence;
    } else {
      // Domain-only presence (e.g. gsc_top_linking_sites / refdomains with no links).
      const res = classify({
        gsc: inGsc ? "domain" : "none",
        inAhrefs,
        inSemrush,
        inMangools,
        inDataforseo,
        nofollow: false,
        ugc: false,
        sponsored: false,
        gscTruncated,
      });
      bucket = res.bucket;
      confidence = res.confidence;
    }

    const ahrefsLinkCount = m?.ahrefsRefLinkCount ?? (inAhrefs ? current.filter((e) => e.inAhrefs).length || undefined : undefined);
    const semrushLinkCount = m?.semrushRefLinkCount ?? (inSemrush ? current.filter((e) => e.inSemrush).length || undefined : undefined);
    const mangoolsLinkCount = inMangools ? current.filter((e) => e.inMangools).length || undefined : undefined;
    const dataforseoLinkCount =
      m?.dataforseoRefLinkCount ?? (inDataforseo ? current.filter((e) => e.inDataforseo).length || undefined : undefined);

    // Links count: reconciled link entities OR, for domain-only reports
    // (GSC top-linking-sites / refdomains with no link rows), the tool-reported count.
    const linkCount = Math.max(
      current.length,
      m?.gscLinkCount ?? 0,
      ahrefsLinkCount ?? 0,
      semrushLinkCount ?? 0,
      mangoolsLinkCount ?? 0,
      dataforseoLinkCount ?? 0,
    );

    const regDomain = regDomainByKey.get(dk) ?? m?.regDomain ?? domainKeys(dk).regDomain ?? dk;
    const displayHost = domainKeys(dk).displayHost || dk;

    domains.push({
      id: "de_" + fnv1a64hex(projectId + " " + dk),
      projectId,
      domainKey: dk,
      regDomain,
      displayHost,
      inGsc,
      inAhrefs,
      inSemrush,
      inMangools,
      inDataforseo,
      inManual,
      gscLinkCount: m?.gscLinkCount,
      ahrefsLinkCount,
      semrushLinkCount,
      mangoolsLinkCount,
      dataforseoLinkCount,
      followedLinkCount,
      nofollowLinkCount,
      linkCount,
      bestDomainRating,
      bestAscore,
      bestTrustFlow,
      domainTraffic,
      firstSeen,
      lastSeen,
      bucket,
      confidence,
      computedAt,
    });
  }

  return { links, domains };
}
