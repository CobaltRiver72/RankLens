// Minimal port of RankLens's engine so the MCP returns the same signals as the app.

const CURVE = {
  1: 0.285, 2: 0.155, 3: 0.1, 4: 0.073, 5: 0.053, 6: 0.04, 7: 0.033, 8: 0.028, 9: 0.024, 10: 0.021,
  11: 0.018, 12: 0.016, 13: 0.014, 14: 0.012, 15: 0.011, 16: 0.01, 17: 0.009, 18: 0.0085, 19: 0.008, 20: 0.0075,
};

export function expectedCtr(position) {
  if (!Number.isFinite(position) || position <= 1) return CURVE[1];
  if (position >= 20) return Math.max(0.002, CURVE[20] * (20 / position));
  const lo = Math.floor(position);
  const hi = Math.min(20, lo + 1);
  return CURVE[lo] + (CURVE[hi] - CURVE[lo]) * (position - lo);
}

export function targetPosition(position) {
  if (position <= 3) return 1;
  if (position <= 10) return 3;
  if (position <= 20) return 8;
  return 12;
}

export function computeOpp(m) {
  const exp = expectedCtr(m.position);
  const ctrGap = exp - m.ctr;
  const target = targetPosition(m.position);
  const uplift = Math.max(0, expectedCtr(target) - m.ctr);
  const opportunityScore = Math.min(m.impressions * expectedCtr(target), m.impressions * uplift);
  const striking = m.position >= 3.5 && m.position <= 15 && m.impressions >= 50;
  return { expectedCtr: exp, ctrGap, targetPos: target, opportunityScore: Math.round(opportunityScore), striking };
}

const norm = (s) => String(s ?? "").toLowerCase().trim().replace(/\s+/g, " ");

export function scoreMatch(query, candidate) {
  const q = norm(query);
  if (!q) return 1;
  const c = norm(candidate);
  if (!c) return 0;
  if (c === q) return 1000;
  if (c.startsWith(q)) return 900;
  const idx = c.indexOf(q);
  if (idx >= 0) return 800 - Math.min(100, idx);
  const qTokens = q.split(" ").filter(Boolean);
  const cTokens = new Set(c.split(" ").filter(Boolean));
  let hit = 0;
  for (const t of qTokens) if (cTokens.has(t)) hit++;
  return qTokens.length ? (hit / qTokens.length) * 500 : 0;
}

export function makeExcluder(project) {
  const patterns = (project?.excludedPatterns ?? []).map((p) => p.toLowerCase());
  const pages = new Set((project?.excludedPages ?? []).map((u) => u.toLowerCase()));
  return (url) => {
    const u = String(url).toLowerCase();
    return pages.has(u) || patterns.some((p) => p && u.includes(p));
  };
}

// ===========================================================================
// Backlink reconciliation (MCP-side port)
//
// The RankLens "ranklens-export" (v2) carries the RAW backlink layer only —
// backlinkImports + backlinkRows + verificationResults + linkActions — and
// INTENTIONALLY omits the derived linkEntity/domainEntity tables (they recompute
// from the raw layer). So the MCP recomputes them here.
//
// This is a faithful, dependency-free port of src/lib/backlinks/reconcile.ts +
// classify.ts. It works entirely off the canonical keys the browser already
// precomputed onto each row at import time (sourceUrlKey / sourceUrlLenient /
// sourceDomainKey / sourceRegDomain / targetUrlKey / linkKey), so it needs NO
// PSL / canonicalization code (canonical.ts never runs here). It cannot re-derive
// display hosts or FNV ids, but those are cosmetic; buckets, presence, tiers and
// the domain rollup match the app exactly.
//
// The two hard SEO invariants are preserved verbatim from classify.ts:
//   1. rel (nofollow/ugc/sponsored) NEVER changes a bucket.
//   2. "not indexed" language only comes from a verified page-index check.
// ===========================================================================

/** Short labels, mirrored from src/lib/backlinks/copy.ts (kept in sync by hand). */
export const BUCKET_LABEL = {
  confirmed: "Confirmed",
  "gsc-only": "GSC only",
  "crawler-unverified": "Not in GSC export",
  "crawler-indexed": "Indexed · not in GSC export",
  "crawler-not-indexed": "Linking page not indexed",
};

/** Goodness ordering — lower is more confirmed. Drives the domain-rollup bucket. */
const BUCKET_RANK = {
  confirmed: 0,
  "gsc-only": 1,
  "crawler-indexed": 2,
  "crawler-unverified": 3,
  "crawler-not-indexed": 4,
};

const TRUNCATED_REASON = "GSC export truncated — absence is weak evidence";

/** Pure classification rule engine — a direct port of classify.ts. First rule wins. */
export function classifyBacklink(input) {
  const { gsc, inAhrefs, inSemrush, inMangools, inDataforseo, nofollow, ugc, sponsored, pageIndexed, pageNoindex, gscTruncated } =
    input;
  const crawler = inAhrefs || inSemrush || inMangools === true || inDataforseo === true;
  const reasons = [];
  const gscReason = gsc === "url" ? "in GSC export (url)" : "domain-level GSC match";
  const pushCrawler = () => {
    if (inAhrefs) reasons.push("in Ahrefs");
    if (inSemrush) reasons.push("in Semrush");
    if (inMangools) reasons.push("in Mangools");
    if (inDataforseo) reasons.push("in DataForSEO");
  };
  const pushRel = () => {
    reasons.push(nofollow ? "nofollow" : "dofollow");
    if (ugc) reasons.push("ugc");
    if (sponsored) reasons.push("sponsored");
  };

  if (gsc !== "none" && crawler) {
    reasons.push(gscReason);
    pushCrawler();
    return { bucket: "confirmed", confidence: gsc === "url" ? "high" : "medium", reasons };
  }
  if (gsc !== "none" && !crawler) {
    reasons.push(gscReason);
    return { bucket: "gsc-only", confidence: gsc === "url" ? "high" : "medium", reasons };
  }
  if (crawler && pageIndexed === true) {
    pushCrawler();
    reasons.push("linking page indexed (verified)");
    let confidence = "high";
    if (gscTruncated) {
      reasons.push(TRUNCATED_REASON);
      confidence = "medium";
    }
    return { bucket: "crawler-indexed", confidence, reasons };
  }
  if (crawler && (pageIndexed === false || pageNoindex === true)) {
    pushCrawler();
    if (pageIndexed === false) reasons.push("linking page not indexed (verified)");
    if (pageNoindex === true) reasons.push("noindex directive (verified)");
    const confidence = pageIndexed === false && pageNoindex === true ? "high" : "medium";
    if (gscTruncated) reasons.push(TRUNCATED_REASON);
    return { bucket: "crawler-not-indexed", confidence, reasons };
  }
  if (crawler) {
    pushCrawler();
    reasons.push("not in GSC export");
    reasons.push("index status unknown");
    pushRel();
    if (gscTruncated) reasons.push(TRUNCATED_REASON);
    return { bucket: "crawler-unverified", confidence: "low", reasons };
  }
  reasons.push("no presence");
  return { bucket: "crawler-unverified", confidence: "low", reasons };
}

const minDate = (a, b) => (!a ? b : !b ? a : a < b ? a : b);
const maxDate = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
const maxNum = (a, b) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));
const setTier = (acc, t) => {
  acc.matchTier = acc.matchTier === undefined ? t : Math.min(acc.matchTier, t);
};

/** Latest import per (tool + reportType + targetScope) — mirrors importer.ts currentSet(). */
function currentBacklinkSet(imports) {
  const best = new Map();
  const isNewer = (a, b) => {
    const da = Date.parse(a.asOf);
    const dbb = Date.parse(b.asOf);
    if (Number.isFinite(da) && Number.isFinite(dbb) && da !== dbb) return da > dbb;
    return (a.importedAt ?? 0) > (b.importedAt ?? 0);
  };
  for (const imp of imports) {
    const key = `${imp.tool}|${imp.reportType}|${imp.targetScope ?? ""}`;
    const cur = best.get(key);
    if (!cur || isNewer(imp, cur)) best.set(key, imp);
  }
  return [...best.values()];
}

/**
 * Recompute the derived link + domain layer from an exported project's raw
 * backlink tables. Returns { links, domains, gscTruncated, hasData }. Defensive:
 * tolerates a v1 export (no backlink tables) by returning empty arrays.
 */
export function reconcileBacklinks(data) {
  const importsAll = Array.isArray(data?.backlinkImports) ? data.backlinkImports : [];
  const rowsAll = Array.isArray(data?.backlinkRows) ? data.backlinkRows : [];
  const verifications = Array.isArray(data?.verificationResults) ? data.verificationResults : [];
  if (!importsAll.length || !rowsAll.length) {
    return { links: [], domains: [], gscTruncated: false, hasData: false };
  }

  const current = currentBacklinkSet(importsAll);
  const currentIds = new Set(current.map((i) => i.id));
  const rowsByImport = new Map();
  for (const r of rowsAll) {
    if (!currentIds.has(r.importId)) continue; // ignore superseded imports
    let list = rowsByImport.get(r.importId);
    if (!list) rowsByImport.set(r.importId, (list = []));
    list.push(r);
  }
  const imports = current.map((imp) => ({ import: imp, rows: rowsByImport.get(imp.id) ?? [] }));

  // Verification overlay: latest per (kind, subjectKey).
  const indexedBySubject = new Map();
  const noindexBySubject = new Map();
  for (const v of verifications) {
    if (v.kind === "page-indexed" && typeof v.indexed === "boolean") {
      const cur = indexedBySubject.get(v.subjectKey);
      if (!cur || v.checkedAt > cur.at) indexedBySubject.set(v.subjectKey, { indexed: v.indexed, at: v.checkedAt });
    } else if (v.kind === "page-fetch") {
      const noindex = v.noindexMeta === true || v.noindexHeader === true;
      const cur = noindexBySubject.get(v.subjectKey);
      if (!cur || v.checkedAt > cur.at) noindexBySubject.set(v.subjectKey, { noindex, at: v.checkedAt });
    }
  }

  const byIdentity = new Map();
  const bySourceUrlKey = new Map();
  const byLenient = new Map();
  const gscDomains = new Set();
  const domainMeta = new Map();
  const regDomainByKey = new Map();
  let gscTruncated = false;

  const getDomainMeta = (dk) => {
    let m = domainMeta.get(dk);
    if (!m) domainMeta.set(dk, (m = { inGscTop: false, inAhrefsRef: false, inSemrushRef: false, inDataforseoRef: false }));
    return m;
  };
  const noteRegDomain = (row) => {
    if (row.sourceDomainKey && row.sourceRegDomain && !regDomainByKey.has(row.sourceDomainKey)) {
      regDomainByKey.set(row.sourceDomainKey, row.sourceRegDomain);
    }
  };
  const indexEntity = (acc) => {
    const list = bySourceUrlKey.get(acc.sourceUrlKey);
    if (list) list.push(acc);
    else bySourceUrlKey.set(acc.sourceUrlKey, [acc]);
    if (acc.sourceUrlLenient) {
      const ll = byLenient.get(acc.sourceUrlLenient);
      if (ll) ll.push(acc);
      else byLenient.set(acc.sourceUrlLenient, [acc]);
    }
  };

  // Pass 1: crawler LINK rows → link entities.
  for (const { import: imp, rows } of imports) {
    if (imp.tool === "gsc" && imp.truncated === true) gscTruncated = true;
    const isCrawlerLink =
      (imp.tool === "ahrefs" && imp.reportType === "ahrefs_backlinks") ||
      (imp.tool === "semrush" && imp.reportType === "semrush_backlinks") ||
      // Mangools is a third crawler in the app's reconcile.ts; leaving it out
      // here made the MCP's link counts disagree with the app's.
      (imp.tool === "mangools" && imp.reportType === "mangools_backlinks") ||
      (imp.tool === "dataforseo" && imp.reportType === "dataforseo_backlinks");
    if (!isCrawlerLink) continue;
    const tool = imp.tool;
    for (const row of rows) {
      noteRegDomain(row);
      if (row.granularity !== "link" || !row.linkKey || !row.sourceUrlKey) continue;
      let acc = byIdentity.get(row.linkKey);
      if (!acc) {
        acc = {
          linkIdentity: row.linkKey,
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
        };
        byIdentity.set(row.linkKey, acc);
        indexEntity(acc);
      }
      if (row.nofollow === true) {
        acc.nofollow = true;
        acc.sawNofollow = true;
      } else if (row.nofollow === false) {
        acc.sawDofollow = true;
      }
      if (row.ugc === true) acc.ugc = true;
      if (row.sponsored === true) acc.sponsored = true;
      // Ahrefs' "Is spam" column, OR across tools — as reconcile.ts does. The
      // app's quarantine reads it per domain (lib/backlinks/quarantine.ts).
      if (row.isSpam === true) acc.isSpam = true;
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
        // Presence + backfill only: DataForSEO's rank is not Ahrefs DR.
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
      acc.firstSeen = minDate(acc.firstSeen, row.firstSeen);
      acc.lastSeen = maxDate(acc.lastSeen, row.lastSeen);
      if (acc.inAhrefs && acc.inSemrush) setTier(acc, 1);
    }
  }

  // Pass 2: GSC source-page rows (tier 2 exact / tier 3 lenient / create).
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

  // Pass 3: domain presence (gsc top-linking-sites + refdomains).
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
        m.firstSeen = minDate(m.firstSeen, row.firstSeen);
        m.lastSeen = maxDate(m.lastSeen, row.lastSeen);
      } else if (imp.reportType === "semrush_refdomains") {
        noteRegDomain(row);
        if (!dk) continue;
        const m = getDomainMeta(dk);
        m.inSemrushRef = true;
        if (row.linkCount !== undefined) m.semrushRefLinkCount = (m.semrushRefLinkCount ?? 0) + row.linkCount;
        m.refAscore = maxNum(m.refAscore, row.pageAscore);
        m.firstSeen = minDate(m.firstSeen, row.firstSeen);
        m.lastSeen = maxDate(m.lastSeen, row.lastSeen);
      } else if (imp.reportType === "dataforseo_refdomains") {
        noteRegDomain(row);
        if (!dk) continue;
        const m = getDomainMeta(dk);
        m.inDataforseoRef = true;
        if (row.linkCount !== undefined) m.dataforseoRefLinkCount = (m.dataforseoRefLinkCount ?? 0) + row.linkCount;
        m.firstSeen = minDate(m.firstSeen, row.firstSeen);
        m.lastSeen = maxDate(m.lastSeen, row.lastSeen);
      }
    }
  }

  // Tier 4: crawler/GSC-absent entities promoted to domain-level GSC presence.
  for (const acc of byIdentity.values()) {
    if (acc.gsc === "none" && acc.sourceDomainKey && gscDomains.has(acc.sourceDomainKey)) {
      acc.gsc = "domain";
      setTier(acc, 4);
    }
  }

  // Pass 4/5: classify entities + roll up domains.
  const links = [];
  const entitiesByDomain = new Map();
  for (const acc of byIdentity.values()) {
    const pageIndexed = indexedBySubject.get(acc.sourceUrlKey)?.indexed;
    const pageNoindex = noindexBySubject.get(acc.sourceUrlKey)?.noindex;
    const { bucket, confidence, reasons } = classifyBacklink({
      gsc: acc.gsc,
      inAhrefs: acc.inAhrefs,
      inSemrush: acc.inSemrush,
      inMangools: acc.inMangools === true,
      inDataforseo: acc.inDataforseo === true,
      nofollow: acc.nofollow,
      ugc: acc.ugc,
      sponsored: acc.sponsored,
      pageIndexed,
      pageNoindex,
      gscTruncated,
    });
    let linkLive = "unknown";
    const lostFlags = [];
    if (acc.inAhrefs) lostFlags.push(acc.ahrefsLost === true);
    if (acc.inSemrush) lostFlags.push(acc.semrushLost === true);
    if (acc.inMangools) lostFlags.push(acc.mangoolsLost === true);
    if (acc.inDataforseo) lostFlags.push(acc.dataforseoLost === true);
    if (lostFlags.length) linkLive = lostFlags.every(Boolean) ? "lost" : "live";
    // Which tools say the link is gone (the app's "Reported lost by": wider than linkLive, which needs every covering tool to agree).
    const lostBy = [acc.ahrefsLost && "ahrefs", acc.semrushLost && "semrush", acc.mangoolsLost && "mangools", acc.dataforseoLost && "dataforseo"].filter(Boolean);
    const entity = {
      linkIdentity: acc.linkIdentity,
      sourceUrlKey: acc.sourceUrlKey,
      sourceUrlLenient: acc.sourceUrlLenient,
      targetUrlKey: acc.targetUrlKey,
      sourceDomainKey: acc.sourceDomainKey,
      displayUrl: acc.displayUrl,
      anchor: acc.anchor,
      nofollow: acc.nofollow,
      ugc: acc.ugc,
      sponsored: acc.sponsored,
      relDisagreement: acc.sawDofollow && acc.sawNofollow ? true : undefined,
      isSpam: acc.isSpam === true,
      domainRating: acc.domainRating,
      urlRating: acc.urlRating,
      pageAscore: acc.pageAscore,
      firstSeen: acc.firstSeen,
      lastSeen: acc.lastSeen,
      gsc: acc.gsc,
      inAhrefs: acc.inAhrefs,
      inSemrush: acc.inSemrush,
      inMangools: acc.inMangools === true,
      inDataforseo: acc.inDataforseo === true,
      matchTier: acc.matchTier,
      pageIndexed,
      pageNoindex,
      linkLive,
      lostBy,
      bucket,
      confidence,
      reasons,
    };
    links.push(entity);
    if (acc.sourceDomainKey) {
      const list = entitiesByDomain.get(acc.sourceDomainKey);
      if (list) list.push(entity);
      else entitiesByDomain.set(acc.sourceDomainKey, [entity]);
    }
  }

  const domainKeysAll = new Set();
  for (const dk of entitiesByDomain.keys()) domainKeysAll.add(dk);
  for (const dk of gscDomains) domainKeysAll.add(dk);
  for (const dk of domainMeta.keys()) domainKeysAll.add(dk);

  const domains = [];
  for (const dk of domainKeysAll) {
    if (!dk) continue;
    const ents = entitiesByDomain.get(dk) ?? [];
    const m = domainMeta.get(dk);
    const inGsc = gscDomains.has(dk) || ents.some((e) => e.gsc !== "none");
    const inAhrefs = (m?.inAhrefsRef ?? false) || ents.some((e) => e.inAhrefs);
    const inSemrush = (m?.inSemrushRef ?? false) || ents.some((e) => e.inSemrush);
    const inDataforseo = (m?.inDataforseoRef ?? false) || ents.some((e) => e.inDataforseo);
    const inMangools = ents.some((e) => e.inMangools);
    let followedLinkCount = 0;
    let nofollowLinkCount = 0;
    let bestDomainRating = m?.refDomainRating;
    let bestAscore = m?.refAscore;
    let firstSeen = m?.firstSeen;
    let lastSeen = m?.lastSeen;
    for (const e of ents) {
      if (e.nofollow) nofollowLinkCount++;
      else followedLinkCount++;
      bestDomainRating = maxNum(bestDomainRating, e.domainRating);
      bestAscore = maxNum(bestAscore, e.pageAscore);
      firstSeen = minDate(firstSeen, e.firstSeen);
      lastSeen = maxDate(lastSeen, e.lastSeen);
    }
    let bucket;
    let confidence;
    if (ents.length) {
      let best = ents[0];
      for (const e of ents) if (BUCKET_RANK[e.bucket] < BUCKET_RANK[best.bucket]) best = e;
      bucket = best.bucket;
      confidence = best.confidence;
    } else {
      const res = classifyBacklink({
        gsc: inGsc ? "domain" : "none",
        inAhrefs,
        inSemrush,
        inDataforseo,
        nofollow: false,
        ugc: false,
        sponsored: false,
        gscTruncated,
      });
      bucket = res.bucket;
      confidence = res.confidence;
    }
    const ahrefsLinkCount =
      m?.ahrefsRefLinkCount ?? (inAhrefs ? ents.filter((e) => e.inAhrefs).length || undefined : undefined);
    const semrushLinkCount =
      m?.semrushRefLinkCount ?? (inSemrush ? ents.filter((e) => e.inSemrush).length || undefined : undefined);
    const dataforseoLinkCount =
      m?.dataforseoRefLinkCount ?? (inDataforseo ? ents.filter((e) => e.inDataforseo).length || undefined : undefined);
    domains.push({
      domainKey: dk,
      regDomain: regDomainByKey.get(dk) ?? m?.regDomain ?? dk,
      inGsc,
      inAhrefs,
      inSemrush,
      inDataforseo,
      inMangools,
      gscLinkCount: m?.gscLinkCount,
      ahrefsLinkCount,
      semrushLinkCount,
      dataforseoLinkCount,
      followedLinkCount,
      nofollowLinkCount,
      linkCount: ents.length,
      bestDomainRating,
      bestAscore,
      firstSeen,
      lastSeen,
      bucket,
      confidence,
    });
  }

  return { links, domains, gscTruncated, hasData: true };
}
