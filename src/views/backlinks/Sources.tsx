// ---------------------------------------------------------------------------
// Backlink module — "Sources" tab (Source Library gap checklist).
//
// The Source Library is GLOBAL: a curated checklist of referring domains every
// local business should have. This tab shows THIS client's gap — library minus
// the client's reconciled referring domains, matched by registrable domain.
// "Present" = the source's domain (or an alias) appears in the client's data
// (with the tools that saw it); "Missing" = build-it list you can queue as
// citations. NAP scope is presence/gap only — no NAP-content checking here.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  bulkAddSources,
  parseHostList,
  customCategories,
  hasCategory,
  normalizeCategoryName,
} from "@/lib/backlinks/sourceFromDomain";
import { Plus } from "lucide-react";
import { downloadCsv } from "@/lib/export";
import { safeHref } from "@/lib/safeHref";
import { db } from "@/lib/db";
import type { SourceLibraryEntry } from "@/lib/backlinks/types";
import { ExternalLink, Landmark, Settings2, X, Download, Search } from "lucide-react";
import type {
  LinkActionStatus,
  SourceCategory,
  SourceGapRow as GapRow,
} from "@/lib/backlinks/types";
import {
  sourceGapStats,
  useCitationActions,
  useProjectIndustry,
  useSourceGap,
  useSourceLibrary,
} from "@/lib/useSources";
import { useDomainEntities } from "@/lib/useBacklinks";
import { loadStarterLibrary, setProjectIndustry } from "@/lib/backlinks/sources";
import { TabScrollView } from "@/components/ViewContainer";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SourceLibraryDialog } from "@/views/backlinks/SourceLibraryDialog";
import { CATEGORY_LABEL, CATEGORY_ORDER, categoryLabel, SourceGapRow } from "@/views/backlinks/SourceGapRow";
import { Tip } from "@/components/charts/BarTip";
import { shareText } from "@/lib/charts/chartMath";

// --- Filter definitions ------------------------------------------------------

type CategoryFilter = SourceCategory | "all";
type StatusFilter = "all" | "present" | "missing" | "plan";
type AppliesFilter = "all" | "gmb" | "website";

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "present", label: "Present" },
  { key: "missing", label: "Missing" },
  // Queuing a source was write-only: "Add to plan" turned into a To do dropdown
  // on that one row and nothing else. With 78 sources across twelve categories,
  // finding what you queued meant scrolling the whole checklist looking for
  // dropdowns.
  { key: "plan", label: "In my plan" },
];

const APPLIES_FILTERS: { key: AppliesFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "gmb", label: "GMB" },
  { key: "website", label: "Website" },
];

/** Kebab slug from a client name, safe for a filename. */
function slugify(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "client";
}

const APPLIES_LABEL: Record<string, string> = {
  gmb: "Google Business Profile",
  website: "Website",
  both: "Both",
};

const PRIORITY_LABEL: Record<string, string> = {
  "must-have": "Must have",
  core: "Core",
  recommended: "Recommended",
  optional: "Optional",
};

/**
 * Where a VA should actually click for this source.
 *
 * Same fallback chain SourceGapRow uses for its own link, kept deliberately
 * identical so the CSV and the screen never disagree about where a source lives.
 */
function planLink(r: GapRow): string {
  return (
    safeHref(r.matchedUrl) ??
    safeHref(r.entry.submitUrl) ??
    safeHref(r.entry.homepageUrl) ??
    `https://${r.entry.domainKey}`
  );
}

/** A pill-style filter chip. */
function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
        active
          ? "border-transparent bg-primary text-primary-foreground"
          : "border-input bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

// --- Industry editor ---------------------------------------------------------

/** Editable industry-tag chips for this client (drives which niche sources apply). */
function IndustryRow({ projectId }: { projectId: string }) {
  const industry = useProjectIndustry(projectId);
  const [draft, setDraft] = React.useState("");

  function add() {
    const tag = draft.trim().toLowerCase();
    setDraft("");
    if (!tag || industry.includes(tag)) return;
    void setProjectIndustry(projectId, [...industry, tag]);
  }

  function remove(tag: string) {
    void setProjectIndustry(
      projectId,
      industry.filter((t) => t !== tag),
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 text-sm">
      <span className="text-xs font-medium text-muted-foreground">Client industries</span>
      {industry.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 rounded-full border border-input bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground"
        >
          {tag}
          <button
            type="button"
            onClick={() => remove(tag)}
            aria-label={`Remove ${tag}`}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
        placeholder="Add industry…"
        className="h-6 w-28 border-none bg-transparent p-0 text-xs outline-none placeholder:text-muted-foreground"
      />
      <span className="ml-auto text-xs text-muted-foreground">Universal sources always apply.</span>
    </div>
  );
}

// --- Main --------------------------------------------------------------------

export function Sources({ projectId }: { projectId: string }) {
  const library = useSourceLibrary();
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  const [category, setCategory] = React.useState<CategoryFilter>("all");

  /**
   * The VA handoff. One row per source with the example link, because a list of
   * bare domain names is not actionable by someone who has not seen the
   * placements — which is the whole reason exampleUrl exists.
   *
   * Exports the LIBRARY, not this client's gaps: the library is global and the
   * point of handing it over is that it applies to every client.
   */
  // Bulk paste — the only practical way to mark a 300-domain PR syndication.
  const [bulkOpen, setBulkOpen] = React.useState(false);
  const [bulkText, setBulkText] = React.useState("");
  const [bulkCategory, setBulkCategory] = React.useState<SourceCategory>("pr");
  const [bulkResult, setBulkResult] = React.useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const bulkPreview = React.useMemo(() => parseHostList(bulkText), [bulkText]);
  const [newCategory, setNewCategory] = React.useState("");
  // Live-queried so a category invented here appears in the picker immediately.
  const customCats: string[] = useLiveQuery(() => customCategories(CATEGORY_ORDER), []) ?? [];

  /** Built here, not at module scope: the custom ones are only known at runtime. */
  const categoryFilters = React.useMemo(
    () => [
      { key: "all" as CategoryFilter, label: "All" },
      ...CATEGORY_ORDER.map((c) => ({ key: c as CategoryFilter, label: CATEGORY_LABEL[c] })),
      ...customCats.map((c) => ({ key: c as CategoryFilter, label: c })),
    ],
    [customCats],
  );
  /** Chosen, but not yet backed by any source — so nothing else lists it. */
  const isPendingNewCategory =
    !!bulkCategory &&
    !(CATEGORY_ORDER as readonly string[]).includes(bulkCategory) &&
    !customCats.includes(bulkCategory);

  const runBulk = React.useCallback(async () => {
    setBulkBusy(true);
    try {
      const res = await bulkAddSources(bulkText, bulkCategory);
      setBulkResult(
        `${res.added} added, ${res.updated} already in the library and updated — ${categoryLabel(bulkCategory)}.`,
      );
      setBulkText("");
    } catch (e) {
      // Said on the panel: a failed bulk add used to end silently, list intact.
      setBulkResult(`Could not add them: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBulkBusy(false);
    }
  }, [bulkText, bulkCategory]);

  const exportLibrary = React.useCallback(async () => {
    const rows = (await db.sourceLibrary.toArray())
      .filter((e) => e.active)
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    downloadCsv(
      "ranklens-source-library",
      [
        { key: "source", label: "Source", value: (e: SourceLibraryEntry) => e.name },
        { key: "domain", label: "Domain", value: (e: SourceLibraryEntry) => e.domainKey },
        { key: "category", label: "Category", value: (e: SourceLibraryEntry) => categoryLabel(e.category) },
        { key: "free", label: "Free", value: (e: SourceLibraryEntry) => e.free === undefined ? "" : e.free ? "yes" : "no" },
        { key: "example", label: "Example link", value: (e: SourceLibraryEntry) => e.exampleUrl ?? "" },
        { key: "provenOn", label: "Example proven on", value: (e: SourceLibraryEntry) => e.exampleFrom ?? "" },
        { key: "submit", label: "Where to submit", value: (e: SourceLibraryEntry) => e.submitUrl ?? "" },
        { key: "homepage", label: "Homepage", value: (e: SourceLibraryEntry) => e.homepageUrl ?? "" },
        { key: "priority", label: "Priority", value: (e: SourceLibraryEntry) => e.priority },
        { key: "appliesTo", label: "Applies to", value: (e: SourceLibraryEntry) => e.appliesTo },
        { key: "notes", label: "Notes", value: (e: SourceLibraryEntry) => e.notes ?? "" },
      ],
      rows,
    );
  }, []);
  /**
   * The actual VA handoff: only what you queued, with somewhere to click.
   *
   * exportLibrary above hands over the whole global library on purpose. That is
   * the wrong file for a VA doing THIS month's work on THIS client — it is every
   * source whether or not you asked for it, it cannot say which ones are already
   * done, and its three URL columns are blank for most rows (of the 78 seeded
   * sources, 13 carry a submit URL and one a homepage), so the VA gets a list of
   * names and no destination.
   *
   * So this exports the queued rows only, and resolves ONE "Go here" column the
   * same way the row's own link does — the client's existing listing if we found
   * one, else where to submit, else the homepage, else the bare domain. Last
   * resort still beats blank: a VA can work from a domain, not from an empty
   * cell.
   */
  const exportPlan = React.useCallback(
    (planRows: GapRow[], statusOf: (r: GapRow) => string, clientName: string) => {
      downloadCsv(
        // Named for the client: at 34 of them, "ranklens-va-plan.csv" would be
        // 34 indistinguishable files in one Downloads folder.
        `${slugify(clientName)}-va-plan`,
        [
          { key: "source", label: "Source", value: (r: GapRow) => r.entry.name },
          { key: "domain", label: "Domain", value: (r: GapRow) => r.entry.domainKey },
          { key: "category", label: "Category", value: (r: GapRow) => categoryLabel(r.entry.category) },
          { key: "status", label: "Status", value: statusOf },
          { key: "go", label: "Go here", value: (r: GapRow) => planLink(r) },
          { key: "example", label: "Example link", value: (r: GapRow) => r.entry.exampleUrl ?? "" },
          // Labels, not raw enum values: "gmb"/"both"/"must-have" are database
          // words. The VA reading this file has never seen the schema.
          { key: "appliesTo", label: "Applies to", value: (r: GapRow) => APPLIES_LABEL[r.entry.appliesTo] ?? r.entry.appliesTo },
          { key: "priority", label: "Priority", value: (r: GapRow) => PRIORITY_LABEL[r.entry.priority] ?? r.entry.priority },
          { key: "notes", label: "Notes", value: (r: GapRow) => r.entry.notes ?? "" },
        ],
        planRows,
      );
    },
    [],
  );

  const [query, setQuery] = React.useState("");
  const [status, setStatus] = React.useState<StatusFilter>("all");
  const [applies, setApplies] = React.useState<AppliesFilter>("all");

  // Stats FROM the rows: useSourceGapStats runs its own computeGap, which was a
  // second full read of this project's links and domains on every change.
  const rows = useSourceGap(projectId);
  const stats = React.useMemo(() => sourceGapStats(rows), [rows]);
  const citationActions = useCitationActions(projectId);
  const domains = useDomainEntities(projectId);

  async function onLoadStarter() {
    setLoading(true);
    try {
      await loadStarterLibrary();
    } finally {
      setLoading(false);
    }
  }

  // domainKey → current citation status (present only when queued).
  const citationStatus = React.useMemo(() => {
    const map = new Map<string, LinkActionStatus>();
    for (const a of citationActions) map.set(a.subjectKey, a.status);
    return map;
  }, [citationActions]);

  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);

  /** Everything queued for this client, regardless of the filter chips on screen. */
  const planRows = React.useMemo(() => rows.filter((r) => r.queued), [rows]);

  /** What the VA should read in the Status column. */
  const statusLabelFor = React.useCallback(
    (r: GapRow): string => {
      if (r.present) return "Already live";
      const st = citationStatus.get(r.entry.domainKey) ?? "todo";
      // "indexed" is the citation vocabulary's word for live/listed — see sources.ts.
      return st === "todo" ? "To do" : st === "submitted" ? "Submitted" : st === "indexed" ? "Live" : st;
    },
    [citationStatus],
  );

  // Empty global library → onboarding.
  if (library.length === 0) {
    return (
      <TabScrollView>
        <EmptyState
          icon={Landmark}
          title="Build your Source Library"
          description="A curated, cross-client checklist of the referring domains every local business should have — citations, data aggregators, social, directories, review sites and industry sources. Load the starter set to see this client's gap."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={() => void onLoadStarter()} disabled={loading}>
                {loading ? "Loading…" : "Load starter library"}
              </Button>
              <Button variant="outline" onClick={() => setDialogOpen(true)}>
                <Settings2 className="h-4 w-4" /> Manage library
              </Button>
            </div>
          }
        />
        <SourceLibraryDialog open={dialogOpen} onOpenChange={setDialogOpen} />
      </TabScrollView>
    );
  }

  // Apply filters.
  const q = query.trim().toLowerCase();
  const filtered = rows.filter((r) => {
    // Name OR domain: the library is 78+ entries across twelve category
    // sections, and the chips can only narrow to a whole category — finding one
    // known source still meant reading the page.
    if (q && !(r.entry.name.toLowerCase().includes(q) || r.entry.domainKey.toLowerCase().includes(q))) {
      return false;
    }
    if (category !== "all" && !hasCategory(r.entry, category)) return false;
    if (status === "present" && !r.present) return false;
    if (status === "missing" && r.present) return false;
    if (status === "plan" && !r.queued) return false;
    if (applies === "gmb" && !(r.entry.appliesTo === "gmb" || r.entry.appliesTo === "both"))
      return false;
    if (applies === "website" && !(r.entry.appliesTo === "website" || r.entry.appliesTo === "both"))
      return false;
    return true;
  });

  // Group filtered rows by category (in display order). computeGap already sorts
  // within, so preserving insertion order per group keeps that ordering.
  const grouped = [...CATEGORY_ORDER, ...customCats].map((cat) => ({
    category: cat,
    rows: filtered.filter((r) => hasCategory(r.entry, cat)),
  })).filter((g) => g.rows.length > 0);

  return (
    <TabScrollView>
      {/* Summary header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-foreground">
            <span className="font-semibold">{stats.present}</span> of{" "}
            <span className="font-semibold">{stats.total}</span> sources present ·{" "}
            <span className="font-semibold">{stats.coveragePct}%</span> ·{" "}
            <span className="font-semibold">{stats.missing}</span> missing
            {stats.missingCore > 0 && (
              <span className="text-amber-700"> · {stats.missingCore} must-have/core missing</span>
            )}
          </p>
          <Tip
            className="mt-1.5 h-1.5 w-64 max-w-full overflow-hidden rounded-full bg-secondary"
            label={`${stats.present} of ${stats.total} sources present, ${stats.coveragePct}%`}
            tip={{
              title: "Source coverage",
              rows: [
                { label: "Present", value: shareText(stats.present, stats.total, "source"), swatchClass: "bg-primary", strong: true },
                { label: "Missing", value: shareText(stats.missing, stats.total, "source") },
                ...(stats.missingCore > 0 ? [{ label: "Must-have or core missing", value: String(stats.missingCore) }] : []),
              ],
            }}
          >
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${stats.coveragePct}%` }}
            />
          </Tip>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setBulkOpen((v) => !v)}>
            <Plus className="h-4 w-4" /> Add many
          </Button>
          {planRows.length > 0 && (
            <Button
              onClick={() => exportPlan(planRows, statusLabelFor, project?.name ?? "client")}
              title="Download only the sources you added to the plan, with a link to open for each one and where each currently stands."
            >
              <Download className="h-4 w-4" /> Export plan ({planRows.length})
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => void exportLibrary()}
            title="Download the whole source library as CSV — every source, for every client. For this month's VA list, use Export plan."
          >
            <Download className="h-4 w-4" /> Export list
          </Button>
          <Button variant="outline" onClick={() => setDialogOpen(true)}>
            <Settings2 className="h-4 w-4" /> Manage library
          </Button>
        </div>
      </div>

      {/* No imported domain data → everything reads as Missing. */}
      {domains.length === 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-dashed bg-card/50 px-4 py-3 text-sm text-muted-foreground">
          <ExternalLink className="h-4 w-4 shrink-0" />
          No referring-domain data imported for this client yet — every source shows as Missing.
          Import GSC, Ahrefs or Semrush reports to see what is already present.
        </div>
      )}

      {bulkOpen && (
        <div className="space-y-2 rounded-lg border bg-card p-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="bulk-cat" className="text-xs font-medium text-muted-foreground">
                Mark all of them as
              </label>
              <select
                id="bulk-cat"
                value={bulkCategory}
                onChange={(e) => setBulkCategory(e.target.value as SourceCategory)}
                className="h-9 min-w-[12rem] rounded-md border bg-background px-2 text-sm"
              >
                {CATEGORY_ORDER.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABEL[c]}
                  </option>
                ))}
                {customCats.length > 0 && (
                  <optgroup label="Yours">
                    {customCats.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </optgroup>
                )}
                {/* A category invented seconds ago has no sources yet, so it is
                    not in customCats — which is derived from the library. Without
                    this option the select would be set to a value it does not
                    contain, silently snap back, and "Use" would look broken. */}
                {isPendingNewCategory && (
                  <optgroup label="New">
                    <option value={bulkCategory}>{bulkCategory}</option>
                  </optgroup>
                )}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="bulk-newcat" className="text-xs font-medium text-muted-foreground">
                …or name a new one
              </label>
              <div className="flex items-center gap-1">
                <input
                  id="bulk-newcat"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  onKeyDown={(e) => {
                    // Typing a name and pressing Enter is the obvious gesture;
                    // requiring the mouse for it is how the field feels dead.
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    const n = normalizeCategoryName(newCategory);
                    if (n) {
                      setBulkCategory(n);
                      setNewCategory("");
                    }
                  }}
                  placeholder="e.g. Podcast"
                  className="h-9 w-40 rounded-md border bg-background px-2 text-sm"
                />
                <Button
                  variant="outline"
                  disabled={!normalizeCategoryName(newCategory)}
                  title="Use this category for the domains below. It becomes available everywhere once one source uses it."
                  onClick={() => {
                    const n = normalizeCategoryName(newCategory);
                    if (n) {
                      setBulkCategory(n);
                      setNewCategory("");
                    }
                  }}
                >
                  Use
                </Button>
              </div>
            </div>
            <Button onClick={() => void runBulk()} disabled={bulkBusy || bulkPreview.length === 0}>
              Add {bulkPreview.length || ""} source{bulkPreview.length === 1 ? "" : "s"}
            </Button>
            <Button variant="ghost" onClick={() => { setBulkOpen(false); setBulkResult(null); }}>
              Close
            </Button>
          </div>
          <textarea
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            rows={4}
            placeholder={"Paste domains or full URLs — one per line, or comma separated.\nhttps://news.example.com/story/123\nanothernewssite.com"}
            className="w-full rounded-md border bg-background p-2 font-mono text-xs"
          />
          <p className="text-xs text-muted-foreground">
            {bulkPreview.length > 0
              ? `${bulkPreview.length} unique domain${bulkPreview.length === 1 ? "" : "s"} recognised. Full URLs are reduced to their host; anything without a dot is ignored.`
              : "Full URLs, bare hosts, or a mix. Re-pasting a list you have added before updates those rows instead of duplicating them."}
          </p>
          {bulkResult && <p className="text-xs text-emerald-700">{bulkResult}</p>}
        </div>
      )}

      {/* Industry editor */}
      <IndustryRow projectId={projectId} />

      {/* Filters */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {categoryFilters.map((f) => (
            <Chip key={f.key} active={category === f.key} onClick={() => setCategory(f.key)}>
              {f.label}
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5">
            {STATUS_FILTERS.map((f) => (
              <Chip key={f.key} active={status === f.key} onClick={() => setStatus(f.key)}>
                {f.label}
              </Chip>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            {APPLIES_FILTERS.map((f) => (
              <Chip key={f.key} active={applies === f.key} onClick={() => setApplies(f.key)}>
                {f.label}
              </Chip>
            ))}
          </div>
          <div className="relative ml-auto min-w-[14rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && query) {
                  e.preventDefault();
                  setQuery("");
                }
              }}
              placeholder="Search source or domain…"
              spellCheck={false}
              className="h-8 w-full rounded-md border bg-background pl-8 pr-7 text-sm outline-none focus:ring-1 focus:ring-ring"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                title="Clear search"
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Grouped checklist */}
      {grouped.length === 0 ? (
        <EmptyState
          icon={Landmark}
          title="No sources match"
          description="No library sources match the current filters. Adjust the filters or manage the library to add sources."
        />
      ) : (
        <div className="space-y-5">
          {grouped.map((g) => (
            <div key={g.category} className="overflow-hidden rounded-xl border bg-card shadow-soft">
              <div className="flex items-center justify-between border-b bg-muted/40 px-4 py-2">
                <h3 className="text-sm font-semibold">{categoryLabel(g.category)}</h3>
                <span className="text-xs text-muted-foreground">
                  {g.rows.filter((r) => r.present).length}/{g.rows.length} present
                </span>
              </div>
              <div className="divide-y">
                {g.rows.map((r) => (
                  <SourceGapRow
                    key={r.entry.id}
                    row={r}
                    projectId={projectId}
                    citationStatus={r.queued ? citationStatus.get(r.entry.domainKey) ?? "todo" : undefined}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <SourceLibraryDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </TabScrollView>
  );
}
