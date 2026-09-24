// ---------------------------------------------------------------------------
// Push the browser's data to the companion so its data-access API (GET
// /v1/clients, /v1/backlinks, /v1/gsc/performance, /v1/changes) works even
// when no browser tab is open — the companion persists what's pushed to disk
// (see companion/registry.mjs) and serves it back on demand. GSC itself is
// always pulled live by the companion (it holds its own refresh token), so
// only the two things that ONLY exist in the browser — the project list and
// the reconciled backlinks — need pushing at all.
//
// Both pushes are best-effort: they never throw, never block the UI, and a
// companion that's offline just means the cache goes stale, exactly as if
// this hadn't run — same philosophy as silentRefresh.ts.
// ---------------------------------------------------------------------------

import { db, type Project, type LinkEntity } from "@/lib/db";
import { companionPost } from "@/lib/backlinks/companionClient";
import { ensureApiClientId } from "@/lib/apiClientId";
import { rulesFor } from "@/lib/rules";
import { metricsHost } from "@/lib/metricsCache";

/** Strip scheme/trailing-slash/sc-domain: prefix so a URL-ish value reads as a bare domain. */
export function bareDomain(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value.replace(/^sc-domain:/, "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

/**
 * project.client is, despite its name, a domain/website field — its own
 * "Client (optional)" placeholder in the New Project dialog is literally
 * "acme.com" — so it's the best domain source when set; gscProperty (also a
 * URL, e.g. "https://nvscustoms.com/" or "sc-domain:nvscustoms.com") is the
 * fallback. project.name is the human display name and is never a domain.
 *
 * Exported: also used by serp/serpCheck.ts to highlight the project's own
 * domain within a SERP snapshot — same "which field is actually the domain"
 * resolution either consumer needs, kept in one place.
 */
export function domainFor(p: Project): string | undefined {
  return bareDomain(p.client) ?? bareDomain(p.gscProperty);
}

/** Push the full client roster. Called whenever the project list changes (see App.tsx). */
export async function pushClientRegistry(projects: Project[]): Promise<void> {
  try {
    const clients = await Promise.all(
      projects.map(async (p) => ({
        clientId: await ensureApiClientId(p, projects),
        projectId: p.id,
        name: p.name,
        domain: domainFor(p),
        gscProperty: p.gscProperty,
        // What the server's GSC store and the MCP need to classify keywords
        // (branded, city, service) and hide excluded URLs, without the vault.
        rules: {
          ...rulesFor(p),
          excludedPages: p.excludedPages ?? [],
          excludedPatterns: p.excludedPatterns ?? [],
        },
      })),
    );
    await companionPost("/v1/clients/sync", { clients });
  } catch (e) {
    console.warn("[companionSync] client registry push skipped:", e instanceof Error ? e.message : e);
  }
}

/**
 * A tri-state, never-inferred liveness signal — deliberately not a plain
 * boolean. `linkLive` only ever says "lost" when every crawler tool that saw
 * the link confirms it's gone; everything not yet verified stays `null`
 * ("unknown"), never silently `false`. Collapsing "never checked" into "dead"
 * would reproduce the exact bug classify.ts's own rules exist to forbid.
 */
function isLiveTriState(e: LinkEntity): boolean | null {
  if (e.linkLive === "live") return true;
  if (e.linkLive === "lost") return false;
  return null;
}

/** One normalized row per (link, source) — see the source-shaped rows below; a link seen by N tools becomes N rows here, never merged into one. */
interface BacklinkApiRow {
  source: string;
  source_url: string;
  target_url: string | null;
  anchor_text: string | null;
  rel: string;
  first_seen: string | null;
  last_seen: string | null;
  domain_rating_import: number | null;
  domain_rating_live: number | null;
  is_live: boolean | null;
}

function relLabel(nofollow: boolean, ugc: boolean, sponsored: boolean): string {
  if (sponsored) return "sponsored";
  if (ugc) return "ugc";
  if (nofollow) return "nofollow";
  return "dofollow";
}

/**
 * Normalize + push a project's backlinks. Reads from the RAW per-tool rows
 * (one row per import per tool — source genuinely preserved) rather than the
 * reconciled LinkEntity (which already merged multiple tools onto one row by
 * design), then annotates each with the reconciled is_live/DR signal by
 * joining back on sourceUrlKey — the same cross-tool confirmation reconcile.ts
 * already computes, applied as an annotation instead of a merge.
 *
 * Called from recomputeBacklinks() itself (import/verify/domain-metrics all
 * funnel through it) — every caller gets this for free, no scattered calls.
 * Resilient to running before the client-registry push ever has: ensures the
 * project's apiClientId right here rather than assuming it already exists.
 */
export async function pushBacklinksSnapshot(projectId: string): Promise<void> {
  try {
    const [project, allProjects] = await Promise.all([db.project.get(projectId), db.project.toArray()]);
    if (!project) return;
    const apiClientId = await ensureApiClientId(project, allProjects);
    // Order-independent even if App.tsx's own registry-push effect hasn't
    // fired yet (e.g. the very first import right after app boot) — the
    // companion's /v1/backlinks/sync refuses rows for a client it hasn't
    // seen, so make sure it has seen this one before posting rows for it.
    await pushClientRegistry(allProjects);

    const [rawRows, entities, domainEntities, ownMetrics] = await Promise.all([
      db.backlinkRow.where("projectId").equals(projectId).toArray(),
      db.linkEntity.where("projectId").equals(projectId).toArray(),
      db.domainEntity.where("projectId").equals(projectId).toArray(),
      db.domainMetricsResult.where("projectId").equals(projectId).toArray(),
    ]);

    const bySourceUrlKey = new Map<string, LinkEntity>();
    for (const e of entities) bySourceUrlKey.set(e.sourceUrlKey, e);

    // --- domain_rating_live, read from the GLOBAL host-keyed cache -----------
    //
    // This used to read only rows carrying THIS project's projectId, which was
    // correct while every sweep wrote a row per project. It no longer is: the
    // freshness gate is global now, so once client A has checked a host,
    // client B's sweep reuses it and writes no row of its own — and a
    // project-filtered read would hand the API `null` for every shared
    // referring domain, silently dropping a number that used to be there.
    //
    // Keyed on the EXACT HOST, via this project's own DomainEntity rows, for the
    // same reason the cache is: a DR check on mymotherlode.com is not an answer
    // about money.mymotherlode.com. The project-scoped read is still made and
    // unioned in, because the rows that predate v9 have no `host` and would
    // otherwise vanish from this API until the operator backfill runs.
    const hostByDomainKey = new Map<string, string>();
    for (const d of domainEntities) {
      const h = metricsHost(d.displayHost || d.domainKey);
      if (h) hostByDomainKey.set(d.domainKey, h);
    }
    const wantedHosts = [...new Set(hostByDomainKey.values())];
    const sharedMetrics = wantedHosts.length
      ? await db.domainMetricsResult.where("host").anyOf(wantedHosts).toArray()
      : [];

    /** domainKey → newest live DR. Two maps because the two reads are keyed differently. */
    const liveDrByHost = new Map<string, { dr: number; checkedAt: number }>();
    const liveDrByDomainKey = new Map<string, { dr: number; checkedAt: number }>();
    const consider = (map: Map<string, { dr: number; checkedAt: number }>, key: string, m: (typeof sharedMetrics)[number]) => {
      // `!== "import"` rather than `=== "live"`: the field is called
      // domain_rating_live and an imported CSV number must never be served under
      // it (there is a separate domain_rating_import for that), but the pre-v9
      // rows have no source and were all real API calls, so excluding them would
      // empty this field for every existing client.
      if (m.kind !== "dr-free" || m.domainRating == null || m.error || m.source === "import") return;
      const prev = map.get(key);
      // NEWEST wins. The previous version kept whichever row Dexie happened to
      // return first, which on a re-checked domain served an arbitrary one of
      // several DRs under a name that promised the latest.
      if (!prev || m.checkedAt > prev.checkedAt) map.set(key, { dr: m.domainRating, checkedAt: m.checkedAt });
    };
    for (const m of sharedMetrics) if (m.host) consider(liveDrByHost, m.host, m);
    for (const m of ownMetrics) if (!m.host) consider(liveDrByDomainKey, m.domainKey, m);

    function liveDrFor(domainKey: string): number | null {
      const host = hostByDomainKey.get(domainKey);
      const byHost = host ? liveDrByHost.get(host) : undefined;
      const byKey = liveDrByDomainKey.get(domainKey);
      if (byHost && byKey) return (byHost.checkedAt >= byKey.checkedAt ? byHost : byKey).dr;
      return (byHost ?? byKey)?.dr ?? null;
    }

    const importIds = [...new Set(rawRows.map((r) => r.importId))];
    const imports = await db.backlinkImport.bulkGet(importIds);
    const toolByImportId = new Map(imports.filter((i) => !!i).map((i) => [i!.id, i!.tool]));

    const linkShaped = rawRows.filter(
      (r) => r.granularity === "link" || r.granularity === "sourcePage",
    );

    const rows: BacklinkApiRow[] = linkShaped
      .filter((r) => !!r.sourceUrlRaw) // a row with no display URL at all isn't usable API output
      .map((r) => {
        const entity = r.sourceUrlKey ? bySourceUrlKey.get(r.sourceUrlKey) : undefined;
        return {
          source: toolByImportId.get(r.importId) ?? "unknown",
          source_url: r.sourceUrlRaw!,
          target_url: r.targetUrlRaw ?? entity?.targetUrlKey ?? null,
          anchor_text: r.anchor ?? null,
          rel: relLabel(!!r.nofollow, !!r.ugc, !!r.sponsored),
          first_seen: r.firstSeen ?? null,
          last_seen: r.lastSeen ?? null,
          domain_rating_import: r.domainRating ?? entity?.domainRating ?? null,
          domain_rating_live: entity ? liveDrFor(entity.sourceDomainKey) : null,
          is_live: entity ? isLiveTriState(entity) : null,
        };
      });

    await companionPost("/v1/backlinks/sync", { clientId: apiClientId, rows });
  } catch (e) {
    console.warn("[companionSync] backlinks push skipped:", e instanceof Error ? e.message : e);
  }
}
