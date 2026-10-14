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
import type { ColumnDef } from "@tanstack/react-table";
import {
  bulkAddSources,
  parseHostList,
  customCategories,
  hasCategory,
  normalizeCategoryName,
} from "@/lib/backlinks/sourceFromDomain";
import { Download, Landmark, Plus, Settings2, X } from "lucide-react";
import { downloadCsv } from "@/lib/export";
import { safeHref } from "@/lib/safeHref";
import { db } from "@/lib/db";
import type { SourceLibraryEntry } from "@/lib/backlinks/types";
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
import { EmptyState } from "@/components/EmptyState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Segmented } from "@/components/ui/segmented";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { Textarea } from "@/components/ui/textarea";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt } from "@/lib/utils";
import { SourceLibraryDialog } from "@/views/backlinks/SourceLibraryDialog";
import {
  APPLIES_TO_LABEL,
  CATEGORY_LABEL,
  CATEGORY_ORDER,
  categoryLabel,
  LibraryRowMenu,
  PRIORITY_LABEL as PRIORITY_WORD,
  SourceFlags,
  SourceName,
  SourceSeenBy,
  SourceStatus,
  sourceDr,
} from "@/views/backlinks/SourceGapRow";

// --- Filter definitions ------------------------------------------------------

type CategoryFilter = SourceCategory | "all";
type StatusFilter = "all" | "present" | "missing" | "plan";
type AppliesFilter = "all" | "gmb" | "website";

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "present", label: "Present" },
  { value: "missing", label: "Missing" },
  // Queuing a source was write-only: "Add to plan" turned into a To do dropdown
  // on that one row and nothing else. With 78 sources across twelve categories,
  // finding what you queued meant scrolling the whole checklist looking for
  // dropdowns.
  { value: "plan", label: "In my plan" },
];

const APPLIES_FILTERS: { value: AppliesFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "gmb", label: "Google profile" },
  { value: "website", label: "Website" },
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
 * Same fallback chain the checklist row uses for its own link, kept deliberately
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

/** A checklist line: a source can sit under more than one category, so it is one line per (source, category). */
interface Line {
  id: string;
  cat: string;
  row: GapRow;
}

/** Citation status in words, for the table's own sort and export. */
const CITATION_WORD: Partial<Record<LinkActionStatus, string>> = { todo: "To do", submitted: "Submitted", indexed: "Live" };

// --- Industry editor ---------------------------------------------------------

/** Editable industry tags for this client (drives which niche sources apply). */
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
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Client industries" help="Universal sources always apply." className="min-w-[14rem] flex-1">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            placeholder="Add an industry, then press Enter"
          />
        </Field>
        <Button type="button" variant="outline" onClick={add} disabled={!draft.trim()}>
          <Plus /> Add
        </Button>
      </div>
      {industry.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {industry.map((tag) => (
            <Chip key={tag} variant="tag">
              {tag}
              <button
                type="button"
                onClick={() => remove(tag)}
                aria-label={`Remove ${tag}`}
                title={`Remove ${tag}`}
                className="ml-1 inline-flex align-middle text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </Chip>
          ))}
        </div>
      )}
    </Card>
  );
}

// --- Main --------------------------------------------------------------------

export function Sources({ projectId }: { projectId: string }) {
  const library = useSourceLibrary();
  const wide = useMediaQuery(TABLE_MEDIA);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<{ text: string; raw: string } | null>(null);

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
  const [bulkResult, setBulkResult] = React.useState<{ tone: "good" | "bad"; text: string; raw?: string } | null>(null);
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const bulkPreview = React.useMemo(() => parseHostList(bulkText), [bulkText]);
  const [newCategory, setNewCategory] = React.useState("");
  // Live-queried so a category invented here appears in the picker immediately.
  const customCats: string[] = useLiveQuery(() => customCategories(CATEGORY_ORDER), []) ?? [];

  /** Chosen, but not yet backed by any source — so nothing else lists it. */
  const isPendingNewCategory =
    !!bulkCategory &&
    !(CATEGORY_ORDER as readonly string[]).includes(bulkCategory) &&
    !customCats.includes(bulkCategory);

  const runBulk = React.useCallback(async () => {
    setBulkBusy(true);
    try {
      const res = await bulkAddSources(bulkText, bulkCategory);
      setBulkResult({
        tone: "good",
        text: `${res.added} added, ${res.updated} already in the library and updated — ${categoryLabel(bulkCategory)}.`,
      });
      setBulkText("");
    } catch (e) {
      // Said on the panel: a failed bulk add used to end silently, list intact.
      setBulkResult({ tone: "bad", text: "Couldn't add them. Your list is still here, so try again.", raw: e instanceof Error ? e.message : String(e) });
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
    setLoadError(null);
    try {
      await loadStarterLibrary();
    } catch (e) {
      setLoadError({ text: "Couldn't load the starter library. Try again.", raw: e instanceof Error ? e.message : String(e) });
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

  /** Everything queued for this client, regardless of the filters on screen. */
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

  // Apply the chips. The words in the search box are applied here for phone cards; the table has its own search.
  const q = wide ? "" : query.trim().toLowerCase();
  const filtered = rows.filter((r) => {
    // Name OR domain: the library is 78+ entries across twelve category
    // sections, and the filters can only narrow to a whole category — finding one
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

  // One line per (source, category), categories in display order. computeGap already sorts within, so keeping
  // insertion order per category keeps that ordering.
  const lines: Line[] = [...CATEGORY_ORDER, ...customCats].flatMap((cat) =>
    filtered.filter((r) => hasCategory(r.entry, cat)).map((r) => ({ id: `${r.entry.id}:${cat}`, cat, row: r })),
  );

  const columns = React.useMemo<ColumnDef<Line, unknown>[]>(
    () => [
      {
        id: "source",
        accessorFn: (l) => l.row.entry.name,
        header: "Source",
        size: COL_W.primary,
        meta: { label: "Source" } satisfies ColumnMetaRL,
        cell: ({ row }) => <SourceName row={row.original.row} />,
      },
      {
        id: "flags",
        accessorFn: (l) => PRIORITY_WORD[l.row.entry.priority] + " · " + APPLIES_TO_LABEL[l.row.entry.appliesTo],
        header: "Notes",
        size: COL_W.status,
        enableSorting: false,
        meta: { label: "Notes" } satisfies ColumnMetaRL,
        cell: ({ row }) =>
          row.original.row.entry.priority === "must-have" || row.original.row.entry.appliesTo !== "both" ? (
            <SourceFlags entry={row.original.row.entry} />
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "dr",
        accessorFn: (l) => sourceDr(l.row),
        header: "DR",
        size: COL_W.narrow,
        sortDescFirst: true,
        meta: { label: "DR", align: "right" } satisfies ColumnMetaRL,
        cell: ({ row }) => {
          const dr = sourceDr(row.original.row);
          return dr == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{dr}</span>;
        },
      },
      {
        id: "seen",
        accessorFn: (l) => (l.row.present ? [l.row.inGsc && "GSC", l.row.inAhrefs && "Ahrefs", l.row.inSemrush && "Semrush", l.row.inMangools && "Mangools", l.row.inDataforseo && "DataForSEO"].filter(Boolean).join(", ") : ""),
        header: "Seen by",
        size: COL_W.status,
        enableSorting: false,
        meta: { label: "Seen by" } satisfies ColumnMetaRL,
        cell: ({ row }) => (row.original.row.present ? <SourceSeenBy row={row.original.row} /> : <span className="text-muted-foreground">—</span>),
      },
      {
        id: "status",
        accessorFn: (l) => (l.row.present ? "Present" : l.row.queued ? (CITATION_WORD[citationStatus.get(l.row.entry.domainKey) ?? "todo"] ?? "To do") : "Missing"),
        header: "Status",
        size: COL_W.text,
        meta: { label: "Status" } satisfies ColumnMetaRL,
        cell: ({ row }) => {
          const r = row.original.row;
          return <SourceStatus row={r} projectId={projectId} citationStatus={r.queued ? citationStatus.get(r.entry.domainKey) ?? "todo" : undefined} />;
        },
      },
      {
        id: "library",
        header: "Library",
        size: COL_W.text,
        enableSorting: false,
        // No meta.label: always on, and out of the Columns menu and the export.
        cell: ({ row }) => <LibraryRowMenu entry={row.original.row.entry} />,
      },
    ],
    [projectId, citationStatus],
  );

  const categoryPick = (
    <Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value as CategoryFilter)} className="min-w-[10rem]">
      <option value="all">All categories</option>
      {CATEGORY_ORDER.map((c) => (
        <option key={c} value={c}>
          {CATEGORY_LABEL[c]}
        </option>
      ))}
      {customCats.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </Select>
  );
  const filterControls = (
    <>
      {categoryPick}
      <Segmented size="default" label="Status" options={STATUS_FILTERS} value={status} onChange={setStatus} />
      <Segmented size="default" label="Applies to" options={APPLIES_FILTERS} value={applies} onChange={setApplies} />
    </>
  );

  // Empty global library → onboarding.
  if (library.length === 0) {
    return (
      <div className="space-y-6 pb-6">
        <EmptyState
          icon={Landmark}
          title="Build your source library"
          description="A checklist of the sites every local business should be listed on. Load the starter set to see this client's gaps."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={() => void onLoadStarter()} disabled={loading}>
                {loading ? "Loading…" : "Load starter library"}
              </Button>
              <Button variant="outline" onClick={() => setDialogOpen(true)}>
                <Settings2 /> Manage library
              </Button>
            </div>
          }
        />
        {loadError && (
          <Note tone="bad">
            <span title={loadError.raw}>{loadError.text}</span>
          </Note>
        )}
        <SourceLibraryDialog open={dialogOpen} onOpenChange={setDialogOpen} />
      </div>
    );
  }

  const groupHeading = (cat: string, ls: Line[]) => `${categoryLabel(cat)} · ${ls.filter((l) => l.row.present).length} of ${ls.length} present`;

  return (
    <div className="space-y-6 pb-6">
      <Toolbar
        right={
          <>
            <Button variant="outline" onClick={() => setBulkOpen((v) => !v)}>
              <Plus /> Add many
            </Button>
            {planRows.length > 0 && (
              <Button
                variant="outline"
                onClick={() => exportPlan(planRows, statusLabelFor, project?.name ?? "client")}
                title="Download only the sources you added to the plan, with a link to open for each one and where each currently stands."
              >
                <Download /> Export my plan ({planRows.length})
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => void exportLibrary()}
              title="Download the whole source library as CSV: every source, for every client. For this month's VA list, use Export my plan."
            >
              <Download /> Export all sources
            </Button>
            <Button variant="outline" onClick={() => setDialogOpen(true)}>
              <Settings2 /> Manage library
            </Button>
          </>
        }
      />

      <StatGrid cols={4}>
        <StatCard label="Present" value={fmtInt(stats.present)} meta={`of ${fmtInt(stats.total)} sources`} />
        <StatCard label="Missing" value={fmtInt(stats.missing)} meta="not found on this client's links" />
        <StatCard label="Coverage" value={`${stats.coveragePct}%`} meta="of the library is present" />
        <StatCard
          label="Must-have or core missing"
          value={fmtInt(stats.missingCore)}
          tone={stats.missingCore > 0 ? "warning" : "neutral"}
          meta={stats.missingCore > 0 ? "build these first" : "none missing"}
        />
      </StatGrid>

      {/* No imported domain data → everything reads as Missing. */}
      {domains.length === 0 && (
        <Note tone="info">
          No referring-domain data imported for this client yet, so every source shows as missing. Import a Search Console, Ahrefs or Semrush report to see what is already present.
        </Note>
      )}

      {bulkOpen && (
        <Card className="space-y-3 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Mark all of them as">
              <Select value={bulkCategory} onChange={(e) => setBulkCategory(e.target.value as SourceCategory)} className="w-full">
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
              </Select>
            </Field>
            <div className="flex items-end gap-2">
              <Field label="…or name a new one" className="flex-1">
                <Input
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
                />
              </Field>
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
          <Field
            label="Websites to add"
            help={
              bulkPreview.length > 0
                ? `${bulkPreview.length} unique domain${bulkPreview.length === 1 ? "" : "s"} recognised. Full URLs are reduced to their host; anything without a dot is ignored.`
                : "Full URLs, bare hosts, or a mix. Pasting a list you have added before updates those rows instead of duplicating them."
            }
          >
            <Textarea
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              rows={4}
              className="font-mono text-xs"
              placeholder={"Paste domains or full URLs, one per line or separated by commas.\nhttps://news.example.com/story/123\nanothernewssite.com"}
            />
          </Field>
          {bulkResult && (
            <Note tone={bulkResult.tone}>
              <span title={bulkResult.raw}>{bulkResult.text}</span>
            </Note>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setBulkOpen(false);
                setBulkResult(null);
              }}
            >
              Close
            </Button>
            <Button onClick={() => void runBulk()} disabled={bulkBusy || bulkPreview.length === 0}>
              Add {bulkPreview.length || ""} source{bulkPreview.length === 1 ? "" : "s"}
            </Button>
          </div>
        </Card>
      )}

      {/* Industry editor */}
      <IndustryRow projectId={projectId} />

      {/* The checklist: one table grouped by category, or cards on a narrow screen. */}
      {lines.length === 0 ? (
        <div className="space-y-3">
          <Toolbar left={filterControls} />
          <EmptyState
            icon={Landmark}
            title="No sources match"
            description="Change the filters, or add sources in Manage library."
            action={
              <Button variant="outline" onClick={() => setDialogOpen(true)}>
                <Settings2 /> Manage library
              </Button>
            }
          />
        </div>
      ) : wide ? (
        <TableFrame rows={lines.length} density="twoLine" groups={new Set(lines.map((l) => l.cat)).size}>
          <DataTable<Line>
            data={lines}
            columns={columns}
            getRowId={(l) => l.id}
            searchText={(l) => `${l.row.entry.name} ${l.row.entry.domainKey}`}
            searchPlaceholder="Search source or domain…"
            search={query}
            onSearchChange={setQuery}
            exportName="ranklens-source-checklist"
            totalCount={lines.length}
            density="twoLine"
            groupBy={{ key: (l) => l.cat, heading: (cat, ls) => groupHeading(cat, ls) }}
            toolbarLeft={filterControls}
          />
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <Toolbar left={filterControls} />
          <SearchInput value={query} onChange={setQuery} placeholder="Search source or domain…" label="Search sources" className="sm:max-w-none" />
          <PhoneCards<Line>
            rows={lines}
            getId={(l) => l.id}
            groupOf={(l) => categoryLabel(l.cat)}
            title={(l) => <SourceName row={l.row} />}
            stats={(l) => [
              {
                label: "Notes",
                value: l.row.entry.priority === "must-have" || l.row.entry.appliesTo !== "both" ? <SourceFlags entry={l.row.entry} /> : null,
              },
              { label: "DR", value: sourceDr(l.row) ?? null },
              { label: "Seen by", value: l.row.present ? <SourceSeenBy row={l.row} /> : null },
              {
                label: "Status",
                value: <SourceStatus row={l.row} projectId={projectId} citationStatus={l.row.queued ? citationStatus.get(l.row.entry.domainKey) ?? "todo" : undefined} />,
              },
              { label: "Library", value: <LibraryRowMenu entry={l.row.entry} /> },
            ]}
          />
        </div>
      )}

      <SourceLibraryDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </div>
  );
}
