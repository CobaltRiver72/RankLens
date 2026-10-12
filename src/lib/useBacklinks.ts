import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import type {
  BacklinkImport,
  LinkEntity,
  DomainEntity,
  LinkAction,
  BacklinkMeta,
  BacklinkTool,
} from "@/lib/backlinks/types";
import * as React from "react";
import { domainFlagMap, isQuarantined } from "@/lib/backlinks/quarantine";
import { verdictMap } from "@/lib/backlinks/verdict";

/** A project's backlink imports, newest first. */
export function useBacklinkImports(projectId: string | null): BacklinkImport[] {
  const imports = useLiveQuery(
    () => (projectId ? db.backlinkImport.where("projectId").equals(projectId).toArray() : []),
    [projectId],
  );
  // Memoized: a freshly sorted array on every render made every memo keyed on
  // it — useBacklinkStats' loop over every link among them — run every render.
  return React.useMemo(() => [...(imports ?? [])].sort((a, b) => b.importedAt - a.importedAt), [imports]);
}

/** Every reconciled link entity for a project. */
export function useLinkEntities(projectId: string | null): LinkEntity[] {
  return (
    useLiveQuery(
      () => (projectId ? db.linkEntity.where("projectId").equals(projectId).toArray() : []),
      [projectId],
    ) ?? []
  );
}

/** Every reconciled referring-domain entity for a project. */
export function useDomainEntities(projectId: string | null): DomainEntity[] {
  return (
    useLiveQuery(
      () => (projectId ? db.domainEntity.where("projectId").equals(projectId).toArray() : []),
      [projectId],
    ) ?? []
  );
}

/** Queued/tracked link actions for a project. */
export function useLinkActions(projectId: string | null): LinkAction[] {
  return (
    useLiveQuery(
      () => (projectId ? db.linkAction.where("projectId").equals(projectId).toArray() : []),
      [projectId],
    ) ?? []
  );
}

/** The recompute-state meta record for a project (keyed by projectId). */
export function useBacklinkMeta(projectId: string | null): BacklinkMeta | undefined {
  return useLiveQuery(() => (projectId ? db.backlinkMeta.get(projectId) : undefined), [projectId]);
}

export interface BacklinkStats {
  toolCounts: Record<BacklinkTool, number>;
  bucketCounts: Record<string, number>;
  totalLinks: number;
  totalDomains: number;
  matchedMultiTool: number;
  /** null = no crawler-found dofollow links to measure against (unknown, not 0%). */
  gscCoverageOfDofollow: number | null;
  hasGsc: boolean;
  hasAhrefs: boolean;
  hasSemrush: boolean;
  hasMangools: boolean;
  hasDataforseo: boolean;
  // --- Domain-level metrics (the common denominator across ALL report types).
  // These are always populated when any report is imported, even domain-only
  // exports (GSC Top linking sites / Ahrefs Referring domains).
  /** # domain entities present in each tool (inGsc / inAhrefs / inSemrush). */
  domainCounts: Record<BacklinkTool, number>;
  /** Total reconciled referring-domain entities. */
  totalRefDomains: number;
  /** Domains present in >= 2 of the three tools. */
  domainsMultiTool: number;
  /** (# domains in GSC AND Ahrefs) / (# domains in Ahrefs); null when no Ahrefs domains (unknown, not 0%). */
  gscDomainCoverage: number | null;
  /** Referring-domain entities grouped by classification bucket. */
  domainBucketCounts: Record<string, number>;
  /** Whether any individual link entities were reconciled. */
  hasLinkData: boolean;
  /** Referring domains in quarantine (the Spam tab), left out of every count above. */
  spamDomains: number;
}

/**
 * Portfolio-level counts derived from the reconciled entities + imports.
 * Pure: memoized over the live-queried inputs, no writes.
 */
export function useBacklinkStats(projectId: string | null): BacklinkStats {
  const allLinks = useLinkEntities(projectId);
  const allDomains = useDomainEntities(projectId);
  const imports = useBacklinkImports(projectId);
  const flags = useLiveQuery(() => domainFlagMap(), []);
  const domainVerdicts = useLiveQuery(() => (projectId ? verdictMap(projectId, "domain") : undefined), [projectId]);

  return React.useMemo(() => {
    // Quarantined spam domains (the Spam tab's rule, quarantine.ts) are left out of the tiles and the report, as the Domains tab leaves them out.
    const spamByDomain = new Map<string, number>();
    for (const l of allLinks) if (l.isSpam) spamByDomain.set(l.sourceDomainKey, (spamByDomain.get(l.sourceDomainKey) ?? 0) + 1);
    const quarantined = (dk: string) => isQuarantined({ spamLinks: spamByDomain.get(dk), verdict: domainVerdicts?.get(dk)?.verdict, flag: flags?.get(dk)?.flag });
    const links = allLinks.filter((l) => !quarantined(l.sourceDomainKey));
    const domains = allDomains.filter((d) => !quarantined(d.domainKey));
    const toolCounts: Record<BacklinkTool, number> = { gsc: 0, ahrefs: 0, semrush: 0, mangools: 0, dataforseo: 0, manual: 0 };
    const bucketCounts: Record<string, number> = {};
    let matchedMultiTool = 0;
    let dofollowInCrawler = 0;
    let dofollowInGsc = 0;

    for (const le of links) {
      const inGsc = le.gsc !== "none";
      if (inGsc) toolCounts.gsc += 1;
      if (le.inAhrefs) toolCounts.ahrefs += 1;
      if (le.inSemrush) toolCounts.semrush += 1;
      if (le.inMangools) toolCounts.mangools += 1;
      if (le.inDataforseo) toolCounts.dataforseo += 1;

      bucketCounts[le.bucket] = (bucketCounts[le.bucket] ?? 0) + 1;

      const toolsPresent =
        (inGsc ? 1 : 0) +
        (le.inAhrefs ? 1 : 0) +
        (le.inSemrush ? 1 : 0) +
        (le.inMangools ? 1 : 0) +
        (le.inDataforseo ? 1 : 0);
      if (toolsPresent >= 2) matchedMultiTool += 1;

      // GSC coverage = share of dofollow links a crawler tool found that ALSO
      // appear in the GSC export. Both counts require crawler presence, so the
      // ratio can never exceed 100% (a GSC-only dofollow link isn't in the base).
      if (!le.nofollow && (le.inAhrefs || le.inSemrush || le.inMangools || le.inDataforseo)) {
        dofollowInCrawler += 1;
        if (inGsc) dofollowInGsc += 1;
      }
    }

    const tools = new Set<BacklinkTool>(imports.map((i) => i.tool));

    // Domain-level tallies — domains are common to EVERY report type, so these
    // are populated even for domain-only imports where no link entities exist.
    const domainCounts: Record<BacklinkTool, number> = { gsc: 0, ahrefs: 0, semrush: 0, mangools: 0, dataforseo: 0, manual: 0 };
    const domainBucketCounts: Record<string, number> = {};
    let domainsMultiTool = 0;
    let domainsInAhrefs = 0;
    let domainsInGscAndAhrefs = 0;

    for (const de of domains) {
      if (de.inGsc) domainCounts.gsc += 1;
      if (de.inAhrefs) domainCounts.ahrefs += 1;
      if (de.inSemrush) domainCounts.semrush += 1;
      if (de.inMangools) domainCounts.mangools += 1;
      if (de.inDataforseo) domainCounts.dataforseo += 1;

      domainBucketCounts[de.bucket] = (domainBucketCounts[de.bucket] ?? 0) + 1;

      const toolsPresent =
        (de.inGsc ? 1 : 0) +
        (de.inAhrefs ? 1 : 0) +
        (de.inSemrush ? 1 : 0) +
        (de.inMangools ? 1 : 0) +
        (de.inDataforseo ? 1 : 0);
      if (toolsPresent >= 2) domainsMultiTool += 1;

      if (de.inAhrefs) {
        domainsInAhrefs += 1;
        if (de.inGsc) domainsInGscAndAhrefs += 1;
      }
    }

    return {
      toolCounts,
      bucketCounts,
      totalLinks: links.length,
      totalDomains: domains.length,
      matchedMultiTool,
      gscCoverageOfDofollow: dofollowInCrawler > 0 ? dofollowInGsc / dofollowInCrawler : null,
      hasGsc: tools.has("gsc"),
      hasAhrefs: tools.has("ahrefs"),
      hasSemrush: tools.has("semrush"),
      hasMangools: tools.has("mangools"),
      hasDataforseo: tools.has("dataforseo"),
      domainCounts,
      totalRefDomains: domains.length,
      domainsMultiTool,
      gscDomainCoverage: domainsInAhrefs > 0 ? domainsInGscAndAhrefs / domainsInAhrefs : null,
      domainBucketCounts,
      hasLinkData: allLinks.length > 0,
      spamDomains: allDomains.length - domains.length,
    };
  }, [allLinks, allDomains, imports, flags, domainVerdicts]);
}
