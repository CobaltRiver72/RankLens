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

    const [rawRows, entities, liveMetrics] = await Promise.all([
      db.backlinkRow.where("projectId").equals(projectId).toArray(),
      db.linkEntity.where("projectId").equals(projectId).toArray(),
      db.domainMetricsResult.where("projectId").equals(projectId).toArray(),
    ]);

    const bySourceUrlKey = new Map<string, LinkEntity>();
    for (const e of entities) bySourceUrlKey.set(e.sourceUrlKey, e);

    const latestLiveDrByDomain = new Map<string, number>();
    for (const m of liveMetrics) {
      if (m.kind !== "dr-free" || m.domainRating == null) continue;
      const prev = latestLiveDrByDomain.get(m.domainKey);
      if (prev === undefined) latestLiveDrByDomain.set(m.domainKey, m.domainRating);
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
          domain_rating_live: entity ? latestLiveDrByDomain.get(entity.sourceDomainKey) ?? null : null,
          is_live: entity ? isLiveTriState(entity) : null,
        };
      });

    await companionPost("/v1/backlinks/sync", { clientId: apiClientId, rows });
  } catch (e) {
    console.warn("[companionSync] backlinks push skipped:", e instanceof Error ? e.message : e);
  }
}
