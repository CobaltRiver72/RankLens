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
import { getCompanionToken, getVerifyConfig, isProxiedCompanion } from "@/lib/backlinks/verifyConfig";
import { ensureApiClientId } from "@/lib/apiClientId";
import { rowsOfImports } from "@/lib/backlinks/rowStore";
import { rulesFor } from "@/lib/rules";
import { canonicalHost, hostAliases, metricsHost } from "@/lib/metricsCache";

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
  // project.domain, when set, is the canonical one (see lib/projectDomain.ts).
  return bareDomain(p.domain) ?? bareDomain(p.client) ?? bareDomain(p.gscProperty);
}

/**
 * Whether there is a companion to push to at all: a pasted token, or the
 * hosted proxy (which injects its own). Without either, every push was a 401 —
 * one per project-list change and per recompute — logged as an error and
 * doing nothing but hitting whatever else happened to be listening on 7878.
 */
function companionConfigured(): boolean {
  try {
    return !!getCompanionToken() || isProxiedCompanion(getVerifyConfig().companionUrl);
  } catch {
    // No usable storage (a locked-down iframe, a test runner): the token cannot
    // be read, so there is no companion to push to — and this runs outside the
    // callers' try blocks, so it must never throw.
    return false;
  }
}

/** Push the full client roster. Called whenever the project list changes (see App.tsx). */
const PUSHED_KEY = "ranklens:client-registry-pushed";
const PUSH_REFRESH_MS = 24 * 60 * 60 * 1000;
function lastPushed(): { sig: string; at: number } | null {
  try {
    return JSON.parse(localStorage.getItem(PUSHED_KEY) ?? "null");
  } catch {
    return null;
  }
}
function rememberPushed(sig: string): void {
  try {
    localStorage.setItem(PUSHED_KEY, JSON.stringify({ sig, at: Date.now() }));
  } catch {
    /* no storage: it pushes every load, as before */
  }
}
/** FNV-1a over the string: a change detector, not security. */
function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

export async function pushClientRegistry(projects: Project[]): Promise<void> {
  if (!companionConfigured()) return;
  try {
    // One project at a time, oldest first, each checked against the ids handed
    // out so far. In parallel every call deduped against the same stale list,
    // so two clients with the same name were both given the same id — for good,
    // since an assigned id is never regenerated.
    const ordered = [...projects].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    let known = projects;
    const clients: {
      clientId: string;
      projectId: string;
      name: string;
      domain?: string;
      gscProperty?: string;
      rules: ReturnType<typeof rulesFor> & { excludedPages: string[]; excludedPatterns: string[] };
    }[] = [];
    for (const p of ordered) {
      const clientId = await ensureApiClientId(known.find((x) => x.id === p.id) ?? p, known);
      known = known.map((x) => (x.id === p.id ? { ...x, apiClientId: clientId } : x));
      clients.push({
        clientId,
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
      });
    }
    // The same list as last time, pushed within the day: nothing to send. Every
    // page load used to push it again. A change (a client added, renamed,
    // deleted, its rules edited) differs, so it still goes out at once; the
    // daily resend covers a server that lost its copy.
    const body = JSON.stringify({ clients });
    const sig = `${body.length}:${hashString(body)}`;
    if (lastPushed()?.sig === sig && Date.now() - (lastPushed()?.at ?? 0) < PUSH_REFRESH_MS) return;
    await companionPost("/v1/clients/sync", { clients });
    rememberPushed(sig);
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
  if (!companionConfigured()) return;
  try {
    const [project, allProjects] = await Promise.all([db.project.get(projectId), db.project.toArray()]);
    if (!project) return;
    // Order-independent even if App.tsx's own registry-push effect hasn't
    // fired yet (e.g. the very first import right after app boot) — the
    // companion's /v1/backlinks/sync refuses rows for a client it hasn't
    // seen, so make sure it has seen this one before posting rows for it.
    // First, too, because the registry push is what hands out missing ids in
    // one ordered pass; this project's id is read back from it afterwards.
    await pushClientRegistry(allProjects);
    const apiClientId = await ensureApiClientId((await db.project.get(projectId)) ?? project, await db.project.toArray());

    // Only the rows of the imports in use: an export replaced by a newer one of the same kind is kept in the database, but its rows are not
    // this client's backlinks any more (the same set recomputeBacklinks reconciles).
    const { currentSet } = await import("@/lib/backlinks/importer");
    const inUse = new Set(currentSet(await db.backlinkImport.where("projectId").equals(projectId).toArray()).map((i) => i.id));
    const [allRows, entities, domainEntities, ownMetrics] = await Promise.all([
      rowsOfImports(projectId, [...inUse]),
      db.linkEntity.where("projectId").equals(projectId).toArray(),
      db.domainEntity.where("projectId").equals(projectId).toArray(),
      db.domainMetricsResult.where("projectId").equals(projectId).toArray(),
    ]);

    const rawRows = allRows.filter((r) => inUse.has(r.importId));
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
    // Every stored spelling of each host: a metric bought before hosts were
    // punycoded sits under the Unicode form, and asking only for the canonical
    // one made those paid-for DRs vanish from this API.
    const wantedHosts = [...new Set([...hostByDomainKey.values()].flatMap(hostAliases))];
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
    for (const m of sharedMetrics) if (m.host) consider(liveDrByHost, canonicalHost(m.host), m);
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
