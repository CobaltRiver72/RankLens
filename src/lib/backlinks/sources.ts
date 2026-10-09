// ---------------------------------------------------------------------------
// Source Library — CRUD + per-client gap + portfolio suggestions + citation
// action workflow.
//
// The Source Library is GLOBAL (cross-client): a curated checklist of referring
// domains every local business should have (citations, data-aggregators,
// social, directories, reviews, industry sources). Per client, the GAP is
// `library − that client's imported referring domains`, matched by registrable
// domain (an entry matches when any of [domainKey, ...aliases] equals a
// reconciled DomainEntity.domainKey).
//
// Writes go straight to Dexie; the UI observes via useSources (dexie-react-
// hooks). Citations are tracked as ordinary LinkActions (kind "citation",
// subjectKind "domain", subjectKey = entry.domainKey), reusing the existing
// [projectId+subjectKind+subjectKey] compound index for idempotent queueing.
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import { STARTER_SOURCES, UNIVERSAL } from "@/lib/backlinks/sourceSeed";
import type {
  DomainEntity,
  LinkAction,
  LinkActionStatus,
  LinkEntity,
  PortfolioSuggestion,
  SourceGapRow,
  SourceLibraryEntry,
} from "@/lib/backlinks/types";

// --- Matching ---------------------------------------------------------------

/** Registrable-domain keys an entry matches on: [domainKey, ...aliases], lowercased + deduped. */
export function matchKeys(entry: SourceLibraryEntry): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [entry.domainKey, ...(entry.aliases ?? [])]) {
    const key = String(raw ?? "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

// --- Priority / sort helpers ------------------------------------------------

const PRIORITY_RANK: Record<SourceLibraryEntry["priority"], number> = {
  "must-have": 0,
  core: 1,
  recommended: 2,
  optional: 3,
};

/** Priorities that count as CRITICAL when missing (drives the "missing" alert + sort). */
export function isCriticalPriority(p: SourceLibraryEntry["priority"]): boolean {
  return p === "must-have" || p === "core";
}

// --- CRUD -------------------------------------------------------------------

/**
 * Idempotently seed the library from STARTER_SOURCES. A seed is skipped when an
 * existing row already carries the same domainKey; otherwise it becomes a full
 * SourceLibraryEntry (origin "seed", active default true).
 */
export async function loadStarterLibrary(): Promise<{ added: number; updated: number; skipped: number }> {
  const existing = await db.sourceLibrary.toArray();
  const haveKeys = new Set(existing.map((e) => e.domainKey.toLowerCase()));
  const byKey = new Map(existing.map((e) => [e.domainKey.toLowerCase(), e]));

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const now = Date.now();

  for (const seed of STARTER_SOURCES) {
    const key = seed.domainKey.toLowerCase();
    if (haveKeys.has(key)) {
      // Already present: REFRESH the curated fields so seed revisions (e.g. a
      // source promoted to "must-have", a renamed entry, new aliases/notes)
      // reach existing libraries instead of only fresh installs. Only entries
      // still marked origin "seed" are touched — anything the user created or
      // edited by hand is left alone — and `active` is preserved so an archived
      // source doesn't silently come back.
      const cur = byKey.get(key);
      if (!cur || cur.origin !== "seed") {
        skipped++;
        continue;
      }
      const patch: Partial<SourceLibraryEntry> = {
        name: seed.name,
        category: seed.category,
        appliesTo: seed.appliesTo,
        industryTags: seed.industryTags,
        priority: seed.priority,
        aliases: seed.aliases,
        submitUrl: seed.submitUrl,
        homepageUrl: seed.homepageUrl,
        defaultDr: seed.defaultDr,
        notes: seed.notes,
      };
      const changed = (Object.keys(patch) as Array<keyof SourceLibraryEntry>).some(
        (k) => JSON.stringify(cur[k]) !== JSON.stringify(patch[k]),
      );
      if (!changed) {
        skipped++;
        continue;
      }
      await db.sourceLibrary.update(cur.id, { ...patch, updatedAt: now });
      updated++;
      continue;
    }
    const entry: SourceLibraryEntry = {
      id: uid(),
      domainKey: seed.domainKey,
      aliases: seed.aliases,
      name: seed.name,
      category: seed.category,
      appliesTo: seed.appliesTo,
      industryTags: seed.industryTags,
      priority: seed.priority,
      submitUrl: seed.submitUrl,
      homepageUrl: seed.homepageUrl,
      defaultDr: seed.defaultDr,
      notes: seed.notes,
      origin: "seed",
      active: seed.active ?? true,
      createdAt: now,
      updatedAt: now,
    };
    await db.sourceLibrary.add(entry);
    haveKeys.add(seed.domainKey.toLowerCase());
    added++;
  }

  return { added, updated, skipped };
}

/**
 * Add a source. Deduped by domainKey: if a row with the same domainKey already
 * exists it is UPDATED in place (and its id returned) rather than duplicated.
 */
export async function addSource(
  input: Omit<SourceLibraryEntry, "id" | "createdAt" | "updatedAt">,
): Promise<string> {
  const key = input.domainKey.toLowerCase();
  const existing = (await db.sourceLibrary.toArray()).find(
    (e) => e.domainKey.toLowerCase() === key,
  );
  if (existing) {
    await updateSource(existing.id, input);
    return existing.id;
  }

  const now = Date.now();
  const entry: SourceLibraryEntry = { ...input, id: uid(), createdAt: now, updatedAt: now };
  await db.sourceLibrary.add(entry);
  return entry.id;
}

/** Patch a source; always refreshes updatedAt. */
export async function updateSource(
  id: string,
  patch: Partial<SourceLibraryEntry>,
): Promise<void> {
  await db.sourceLibrary.update(id, { ...patch, updatedAt: Date.now() });
}

/** Archive (active=false) or restore (active=true) a source. */
export async function setSourceActive(id: string, active: boolean): Promise<void> {
  await db.sourceLibrary.update(id, { active, updatedAt: Date.now() });
}

/** Permanently delete a source. */
export async function deleteSource(id: string): Promise<void> {
  await db.sourceLibrary.delete(id);
}

// --- Gap --------------------------------------------------------------------

/**
 * Compute this client's Source Library gap. Considers only ACTIVE entries whose
 * industryTags include "universal" OR intersect the project's industry tags.
 * Presence is by registrable-domain match against the reconciled DomainEntity
 * set; the matched entity supplies inGsc/inAhrefs/inSemrush + best DR. `queued`
 * reflects an open "citation" action on the entry's domainKey.
 */
/** Rank a link as the representative listing URL for its domain: followed first,
 *  then higher URL rating, then a real full URL. Bigger = better. */
function repLinkScore(le: LinkEntity): number {
  let s = 0;
  if (!le.nofollow) s += 1_000_000;
  if (/^https?:\/\//i.test(le.displayUrl)) s += 100_000;
  s += Math.round(le.urlRating ?? le.domainRating ?? 0);
  return s;
}

/**
 * Categories that do NOT belong in the per-client gap checklist.
 *
 * The checklist answers "what should I go build for this client", one source at
 * a time. A PR syndication network is the opposite shape: one press release
 * lands on several hundred wire sites at once, so listing them individually
 * turns a 78-row actionable checklist into a 500-row list where nothing is a
 * task. They still belong in the LIBRARY — that is what puts the PR chip on the
 * Domains row and stops the same 447 domains being re-checked per client — they
 * just are not checklist items.
 */
const CHECKLIST_EXCLUDED_CATEGORIES: ReadonlySet<string> = new Set(["pr"]);

/**
 * Derived rather than stored, so entries added before this rule existed obey it
 * too — no migration, and no 447 rows to backfill.
 */
export function inChecklist(e: SourceLibraryEntry): boolean {
  return e.inChecklist ?? !CHECKLIST_EXCLUDED_CATEGORIES.has(e.category);
}

export async function computeGap(projectId: string): Promise<SourceGapRow[]> {
  const [project, allSources, domainEntities, linkEntities, citationActions] = await Promise.all([
    db.project.get(projectId),
    db.sourceLibrary.toArray(),
    db.domainEntity.where("projectId").equals(projectId).toArray(),
    db.linkEntity.where("projectId").equals(projectId).toArray(),
    db.linkAction.where("projectId").equals(projectId).toArray(),
  ]);

  // domainKey → best representative link URL. Domain-only imports (GSC "Top
  // linking sites" / Ahrefs "Referring domains") have no link entities, so a
  // domain simply won't appear here and the row falls back to the source homepage.
  const bestLinkByDomain = new Map<string, LinkEntity>();
  for (const le of linkEntities) {
    if (!le.displayUrl) continue;
    const cur = bestLinkByDomain.get(le.sourceDomainKey);
    if (!cur || repLinkScore(le) > repLinkScore(cur)) bestLinkByDomain.set(le.sourceDomainKey, le);
  }

  const industry = new Set((project?.industry ?? []).map((t) => t.toLowerCase()));

  const entries = allSources.filter((e) => {
    if (!e.active) return false;
    if (!inChecklist(e)) return false;
    return e.industryTags.some(
      (t) => t === UNIVERSAL || industry.has(t.toLowerCase()),
    );
  });

  const byDomain = new Map<string, DomainEntity>();
  /**
   * A second index on regDomain, so ONE library entry can cover a whole platform.
   *
   * domainKey keeps private suffixes, so nvscustoms.github.io and
   * otherclient.github.io are correctly different SITES — which is right on the
   * Domains tab, where they are different linking pages. But as SOURCES they are
   * one thing: "make a GitHub Pages site". Without this index a source could only
   * ever match the single client whose subdomain happened to be typed in, and the
   * library would fill with one-off subdomains that are useless to every other
   * client — the same bloat that keeping PR out of the checklist was about.
   *
   * First writer wins, so the match is stable rather than depending on scan order.
   */
  const byRegDomain = new Map<string, DomainEntity>();
  for (const de of domainEntities) {
    byDomain.set(de.domainKey, de);
    if (de.regDomain && !byRegDomain.has(de.regDomain)) byRegDomain.set(de.regDomain, de);
  }

  const queuedKeys = new Set(
    citationActions
      .filter((a) => a.kind === "citation" && a.subjectKind === "domain" && a.status !== "dismissed")
      .map((a) => a.subjectKey),
  );

  const rows: SourceGapRow[] = entries.map((entry) => {
    let matched: DomainEntity | undefined;
    for (const key of matchKeys(entry)) {
      const hit = byDomain.get(key) ?? byRegDomain.get(key);
      if (hit) {
        matched = hit;
        break;
      }
    }
    const repLink = matched ? bestLinkByDomain.get(matched.domainKey) : undefined;
    return {
      entry,
      present: matched !== undefined,
      matchedDomainKey: matched?.domainKey,
      matchedUrl: repLink?.displayUrl,
      inGsc: matched?.inGsc ?? false,
      inAhrefs: matched?.inAhrefs ?? false,
      inSemrush: matched?.inSemrush ?? false,
      inMangools: matched?.inMangools ?? false,
      inDataforseo: matched?.inDataforseo ?? false,
      domainRating: matched?.bestDomainRating,
      queued: queuedKeys.has(entry.domainKey),
    };
  });

  rows.sort((a, b) => {
    const aMissingCore = !a.present && isCriticalPriority(a.entry.priority);
    const bMissingCore = !b.present && isCriticalPriority(b.entry.priority);
    if (aMissingCore !== bMissingCore) return aMissingCore ? -1 : 1;
    const pr = PRIORITY_RANK[a.entry.priority] - PRIORITY_RANK[b.entry.priority];
    if (pr !== 0) return pr;
    const cat = a.entry.category.localeCompare(b.entry.category);
    if (cat !== 0) return cat;
    return a.entry.name.localeCompare(b.entry.name);
  });

  return rows;
}

// --- Portfolio suggestions --------------------------------------------------

/**
 * Data-driven library suggestions: referring domains recurring across the
 * portfolio (>= minProjects distinct projects) that are NOT already covered by
 * a library entry's matchKeys. `bestDomainRating` is the max seen; `anySpam` is
 * true if any link entity (any project) from that domain was flagged spam.
 */
export async function portfolioSuggestions(minProjects?: number): Promise<PortfolioSuggestion[]> {
  const min = minProjects ?? 2;

  const [allDomains, allSources] = await Promise.all([db.domainEntity.toArray(), db.sourceLibrary.toArray()]);

  // Domains already covered by the library (any domainKey/alias).
  const covered = new Set<string>();
  for (const e of allSources) for (const k of matchKeys(e)) covered.add(k);

  interface Agg {
    projects: Set<string>;
    bestDomainRating?: number;
    displayHost: string;
  }
  const agg = new Map<string, Agg>();
  for (const de of allDomains) {
    if (!de.domainKey || covered.has(de.domainKey)) continue;
    let a = agg.get(de.domainKey);
    if (!a) {
      a = { projects: new Set(), displayHost: de.displayHost || de.domainKey };
      agg.set(de.domainKey, a);
    }
    a.projects.add(de.projectId);
    if (de.bestDomainRating !== undefined) {
      a.bestDomainRating =
        a.bestDomainRating === undefined
          ? de.bestDomainRating
          : Math.max(a.bestDomainRating, de.bestDomainRating);
    }
    if (!a.displayHost) a.displayHost = de.displayHost || de.domainKey;
  }

  // Spam flags are read for the SUGGESTED domains only, by index. Reading every
  // link entity of every project to learn a handful of booleans was the whole
  // link table on each run.
  const candidates = [...agg].filter(([, a]) => a.projects.size >= min).map(([k]) => k);
  const spamDomains = new Set<string>();
  if (candidates.length > 0) {
    await db.linkEntity
      .where("sourceDomainKey")
      .anyOf(candidates)
      .each((le) => {
        if (le.isSpam) spamDomains.add(le.sourceDomainKey);
      });
  }

  const out: PortfolioSuggestion[] = [];
  for (const [domainKey, a] of agg) {
    if (a.projects.size < min) continue;
    out.push({
      domainKey,
      displayHost: a.displayHost,
      projectCount: a.projects.size,
      bestDomainRating: a.bestDomainRating,
      anySpam: spamDomains.has(domainKey),
    });
  }

  out.sort((x, y) => {
    if (y.projectCount !== x.projectCount) return y.projectCount - x.projectCount;
    return (y.bestDomainRating ?? -1) - (x.bestDomainRating ?? -1);
  });

  return out;
}

/** Set the project's industry tags (drives which niche sources appear in the gap). */
export async function setProjectIndustry(projectId: string, industry: string[]): Promise<void> {
  await db.project.update(projectId, { industry, updatedAt: Date.now() });
}

// --- Citation workflow ------------------------------------------------------
// Citations are tracked as LinkActions: kind "citation", subjectKind "domain",
// subjectKey = entry.domainKey. "indexed" is reused to mean "live/listed".

/** Queue a citation for this source. Idempotent per (projectId, domain). */
export async function queueCitation(projectId: string, entry: SourceLibraryEntry): Promise<void> {
  const existing = await db.linkAction
    .where("[projectId+subjectKind+subjectKey]")
    .equals([projectId, "domain", entry.domainKey])
    .filter((a) => a.kind === "citation")
    .first();
  if (existing) {
    // Taken off the plan through the MCP (status "dismissed"): queueing it again puts it back.
    if (existing.status === "dismissed") await db.linkAction.update(existing.id, { status: "todo", updatedAt: Date.now() });
    return;
  }

  const now = Date.now();
  const action: LinkAction = {
    id: uid(),
    projectId,
    kind: "citation",
    subjectKind: "domain",
    subjectKey: entry.domainKey,
    status: "todo",
    notes: entry.name,
    createdAt: now,
    updatedAt: now,
  };
  await db.linkAction.add(action);
}

/** Update a citation's status. Stamps submittedAt the first time it hits "submitted". */
export async function setCitationStatus(
  projectId: string,
  domainKey: string,
  status: LinkActionStatus,
): Promise<void> {
  const action = await db.linkAction
    .where("[projectId+subjectKind+subjectKey]")
    .equals([projectId, "domain", domainKey])
    .filter((a) => a.kind === "citation")
    .first();
  if (!action) return;

  const changes: Partial<LinkAction> = { status, updatedAt: Date.now() };
  if (status === "submitted" && action.submittedAt === undefined) {
    changes.submittedAt = Date.now();
  }
  await db.linkAction.update(action.id, changes);
}

/** Remove the queued citation action(s) for a domain. */
export async function unqueueCitation(projectId: string, domainKey: string): Promise<void> {
  await db.linkAction
    .where("[projectId+subjectKind+subjectKey]")
    .equals([projectId, "domain", domainKey])
    .filter((a) => a.kind === "citation")
    .delete();
}
