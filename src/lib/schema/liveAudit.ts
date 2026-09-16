// ---------------------------------------------------------------------------
// Grading the schema that is already on a client's site.
//
// The reason the validator was built before the generator. Every one of these
// 35 sites has JSON-LD on it today, published by a tool whose output its own
// operator no longer trusts, and until now the only way to know whether a given
// page was sound was to open it and read the markup. This answers that in one
// pass, months before a replacement generator exists.
//
// Nothing here writes to the site or costs anything: it fetches pages the
// operator already owns, reads the <script type="application/ld+json"> blocks
// out of them, and runs the same validator the generator will have to satisfy.
//
// The page inventory does double duty. It says which pages to scan, and it is
// also the closed world the URLs inside the markup are checked against — a
// breadcrumb pointing at a page the sitemap has never heard of is exactly the
// defect that produced 264 dead crumbs in the old output, and it is only
// visible if you know what pages exist.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { keysForUrl } from "@/lib/backlinks/canonical";
import { companionPost } from "@/lib/backlinks/companionClient";
import { PartialJobError, pollDomainJob, type ProgressFn } from "@/lib/backlinks/domainMetrics";
import { validateSite, summarize, type Finding } from "@/lib/schema/validate";
import type { PageKind } from "@/lib/schema/pageKinds";

/** One page's JSON-LD, as the companion found it. */
interface ScanResult {
  id: string;
  url: string;
  status?: number;
  finalUrl?: string;
  blocks: ({ ok: true; node: unknown } | { ok: false; error: string; excerpt: string })[];
  error?: string;
  checkedAt: number;
}

export interface PageVerdict {
  url: string;
  kind?: PageKind;
  status?: number;
  /** How many JSON-LD blocks the page publishes. Zero is a finding in itself. */
  blocks: number;
  errors: number;
  warnings: number;
  findings: Finding[];
  fetchError?: string;
}

export interface AuditReport {
  scanned: number;
  withSchema: number;
  clean: number;
  verdicts: PageVerdict[];
  /** Every distinct problem, commonest first — the fix list. */
  byCode: { code: string; severity: string; message: string; pages: number }[];
}

/**
 * Scan and grade a client's live pages.
 *
 * `kinds` narrows it, because a first look usually wants the pages that carry
 * the money — service and location pages and the homepage — rather than two
 * hundred blog posts.
 */
export async function auditLiveSchema(
  projectId: string,
  opts: { kinds?: readonly PageKind[]; limit?: number } = {},
  onProgress?: ProgressFn,
): Promise<AuditReport> {
  const all = await db.sitePage.where("projectId").equals(projectId).toArray();
  const wanted = opts.kinds?.length ? all.filter((p) => p.kind && opts.kinds!.includes(p.kind)) : all;
  const pages = opts.limit ? wanted.slice(0, opts.limit) : wanted;
  if (pages.length === 0) {
    return { scanned: 0, withSchema: 0, clean: 0, verdicts: [], byCode: [] };
  }

  const project = await db.project.get(projectId);
  const origin = originOf(project?.business?.website ?? pages[0].url);
  // The whole inventory is the closed world, not just the pages being scanned:
  // a breadcrumb may legitimately point at a page this run is not looking at.
  const inventory = new Set(all.map((p) => p.urlKey));

  onProgress?.(1, `Reading ${pages.length} page(s)…`);
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "schema-scan",
    items: pages.map((p) => ({ id: p.urlKey, pageUrl: p.url })),
    settings: { concurrency: 3, perHostDelayMs: 400 },
  });

  const kindByKey = new Map(pages.map((p) => [p.urlKey, p.kind]));
  try {
    const status = await pollDomainJob<ScanResult>(jobId, onProgress, "Reading");
    return grade(status.results, kindByKey, { inventory, origin });
  } catch (e) {
    if (e instanceof PartialJobError && e.results.length > 0) {
      return grade(e.results as ScanResult[], kindByKey, { inventory, origin });
    }
    throw e;
  }
}

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

function grade(
  results: readonly ScanResult[],
  kindByKey: Map<string, PageKind | undefined>,
  ctx: { inventory: Set<string>; origin?: string },
): AuditReport {
  const verdicts: PageVerdict[] = [];
  const codeTally = new Map<string, { severity: string; message: string; pages: Set<string> }>();

  for (const r of results) {
    const good = r.blocks?.filter((b): b is { ok: true; node: unknown } => b.ok) ?? [];
    const broken = r.blocks?.filter((b) => !b.ok) ?? [];

    const findings: Finding[] = validateSite(
      good.map((b) => ({ page: r.url, doc: b.node })),
      { inventory: ctx.inventory, origin: ctx.origin, urlKey: (u) => keysForUrl(u)?.urlKey },
    );

    // A block Google cannot parse is the most severe thing a page can have, and
    // it is invisible to a validator that only sees the blocks that parsed.
    for (const b of broken) {
      findings.push({
        code: "JSONLD_UNPARSEABLE",
        layer: "structure",
        severity: "error",
        message: `A JSON-LD block on this page is not valid JSON: ${(b as { error: string }).error}`,
        page: r.url,
      });
    }
    if (!r.error && good.length === 0 && broken.length === 0) {
      findings.push({
        code: "NO_SCHEMA_ON_PAGE",
        layer: "structure",
        severity: "warning",
        message: "This page publishes no structured data at all.",
        page: r.url,
      });
    }

    // validateSite reports NO_PAGES when handed nothing; here that just means
    // the page had no parseable block, which the two findings above already say.
    const real = findings.filter((f) => f.code !== "NO_PAGES");
    const s = summarize(real);
    verdicts.push({
      url: r.url,
      kind: kindByKey.get(r.id),
      status: r.status,
      blocks: good.length,
      errors: s.errors,
      warnings: s.warnings,
      findings: real,
      fetchError: r.error,
    });

    for (const f of real) {
      const e = codeTally.get(f.code) ?? { severity: f.severity, message: f.message, pages: new Set<string>() };
      e.pages.add(r.url);
      codeTally.set(f.code, e);
    }
  }

  return {
    scanned: verdicts.length,
    withSchema: verdicts.filter((v) => v.blocks > 0).length,
    clean: verdicts.filter((v) => v.errors === 0).length,
    verdicts: verdicts.sort((a, b) => b.errors - a.errors || b.warnings - a.warnings),
    byCode: [...codeTally.entries()]
      .map(([code, v]) => ({ code, severity: v.severity, message: v.message, pages: v.pages.size }))
      .sort((a, b) => b.pages - a.pages),
  };
}
