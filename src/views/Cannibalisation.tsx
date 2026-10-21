// ---------------------------------------------------------------------------
// Cannibalisation — keywords where two or more of this client's pages compete,
// so Google splits the impressions (and swaps the page it shows) instead of
// ranking one page well. By keyword, or by the pair of pages that keep meeting.
//
// The rules are lib/rank/cannibalisation.ts, shared with the MCP's
// cannibalisation_report. Reads the active range's keyword × page rows, which
// only the lifetime store has (a standard Search Console export has no
// keyword ↔ page link); nothing is stored except an Issue, when asked.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, ExternalLink, GitCompareArrows, Link2, ShieldAlert } from "lucide-react";
import { db, uid } from "@/lib/db";
import { rulesFor } from "@/lib/rules";
import { makeBrandMatcher } from "@/lib/engine/enrich";
import { makeExcluder } from "@/lib/exclude";
import { isRangeId, keywordHistory, rangeLabel, resolveRange, useLiveGsc, useRows } from "@/lib/gsc/live";
import { cannibalIssueKey, findCannibalisation, type CannibalKeyword, type CannibalSeverity, type PagePair } from "@/lib/rank/cannibalisation";
import { pageKey, summarizeTracked } from "@/lib/rank/trackedPositions";
import { useGa4Period } from "@/views/ga4/usePeriod";
import { ga4Screens } from "@/views/ga4/api";
import { connectedOnly, useGa4Read } from "@/views/ga4/useGa4Read";
import { Ga4Fine, GA4_WORDS, fmtCount } from "@/views/ga4/bits";
import { pageJoinKey } from "@/lib/ga4/pageKey";
import { SAME_PAGE_TIP, pageNumberOwners, sameAsOf, samePageText } from "@/lib/ga4/pageOwner";
import { buildIssue, issueId, STATUS_LABEL } from "@/lib/issues/model";
import { useAppState } from "@/store/appState";
import { useDetail } from "@/store/detail";
import { useOpenLinksToPage } from "@/views/backlinks/openLinksToPage";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { CheckRow } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, ICON, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtInt, fmtPct, fmtPos } from "@/lib/utils";
import { Tip } from "@/components/charts/BarTip";

const FILTER_KEY = "cannibalisation";
const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";

const SEVERITY_VARIANT = { high: "bad", medium: "warning", low: "neutral" } as const satisfies Record<CannibalSeverity, "bad" | "warning" | "neutral">;
const SEVERITY_LABEL: Record<CannibalSeverity, string> = { high: "High", medium: "Medium", low: "Low" };

function SeverityChip({ s }: { s: CannibalSeverity }) {
  return <Chip variant={SEVERITY_VARIANT[s]}>{SEVERITY_LABEL[s]}</Chip>;
}

/** The page that leads a keyword, and how much of the impressions it has: the line a row and a card show. */
function leadLine(k: CannibalKeyword): string {
  const p = k.pages[0];
  return p ? `${fmtPct(p.share, 0)} of impressions · #${fmtPos(p.position)}` : "—";
}

interface Saved {
  view?: "keywords" | "pairs";
  severity?: CannibalSeverity | "all";
  includeBranded?: boolean;
  includeProfile?: boolean;
}

export function Cannibalisation() {
  const { projectId, activeSnapshotId, filters, setFilter, setView } = useAppState();
  const saved = (filters[FILTER_KEY] as Saved | undefined) ?? {};
  const save = (patch: Saved) => setFilter(FILTER_KEY, { ...saved, ...patch });
  const view = saved.view ?? "keywords";
  const severity = saved.severity ?? "all";
  const wide = useMediaQuery(TABLE_MEDIA);
  const [pair, setPair] = React.useState<PagePair | null>(null);
  const [selected, setSelected] = React.useState<CannibalKeyword | null>(null);
  const [cardSearch, setCardSearch] = React.useState("");

  const live = useLiveGsc(projectId);
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const rows = useRows("queryPages", activeSnapshotId);
  // The page each keyword is meant to win: a tracked keyword's target, else a Game Plan item's.
  const targets = useLiveQuery(async () => {
    if (!projectId) return new Map<string, string>();
    const m = new Map<string, string>();
    for (const g of await db.gamePlanItem.where("projectId").equals(projectId).toArray())
      if (g.kind === "keyword" && g.targetPage && !g.archivedAt) m.set(g.value.trim().toLowerCase(), g.targetPage);
    for (const t of await db.trackedKeyword.where("projectId").equals(projectId).toArray())
      if (t.pageUrl && t.status === "active") m.set(t.query.trim().toLowerCase(), t.pageUrl);
    return m;
  }, [projectId]);

  const report = React.useMemo(() => {
    if (!rows || !targets || project === undefined) return null;
    const rules = rulesFor(project);
    const isBranded = makeBrandMatcher(rules.brandTerms);
    const ex = makeExcluder(project);
    return findCannibalisation(rows, {
      isBranded,
      includeBranded: !!saved.includeBranded,
      includeBusinessProfile: !!saved.includeProfile,
      isExcludedPage: ex.active ? ex.isExcluded : undefined,
      targetFor: (q) => targets.get(q.trim().toLowerCase()),
    });
  }, [rows, targets, project, saved.includeBranded, saved.includeProfile]);

  const shown = React.useMemo(() => {
    if (!report) return [];
    let list = severity === "all" ? report.keywords : report.keywords.filter((k) => k.severity === severity);
    if (pair) {
      const a = pageKey(pair.a);
      const b = pageKey(pair.b);
      list = list.filter((k) => k.pages.some((p) => pageKey(p.page) === a) && k.pages.some((p) => pageKey(p.page) === b));
    }
    return list;
  }, [report, severity, pair]);

  if (!projectId) {
    return (
      <ScrollView>
        <EmptyState icon={GitCompareArrows} title="No project selected" description="Pick a client from the sidebar." />
      </ScrollView>
    );
  }

  const header = <PageHeader title="Cannibalisation" subtitle="Keywords where two or more of this client's pages compete, so Google splits the impressions between them." />;

  if (live.mode === "legacy" || (rows && rows.length === 0 && !isRangeId(activeSnapshotId))) {
    return (
      <ScrollView>
        {header}
        <EmptyState
          icon={GitCompareArrows}
          title="Needs Search Console's keyword-by-page data"
          description="A standard Search Console export has no link between keywords and pages. This report reads the stored history, which has it for the clients synced into it."
          action={
            <Button variant="outline" onClick={() => setView("client")}>
              Open the client settings
            </Button>
          }
        />
      </ScrollView>
    );
  }

  if (!report) {
    return (
      <ScrollView>
        {header}
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      </ScrollView>
    );
  }

  const t = report.totals;
  const range = activeSnapshotId && isRangeId(activeSnapshotId) ? rangeLabel(activeSnapshotId).toLowerCase() : null;
  const q = cardSearch.trim().toLowerCase();
  const keywordCards = q ? shown.filter((k) => `${k.query} ${k.pages.map((p) => p.page).join(" ")}`.toLowerCase().includes(q)) : shown;
  const pairCards = q ? report.pairs.filter((p) => `${p.a} ${p.b} ${p.topKeywords.join(" ")}`.toLowerCase().includes(q)) : report.pairs;
  const openPair = (p: PagePair) => {
    setPair(p);
    save({ view: "keywords", severity: "all" });
  };

  return (
    <ScrollView>
      {header}
      <StatGrid cols={4}>
        <StatCard label="Keywords checked" value={fmtInt(t.keywordsChecked)} meta={`At least 20 impressions${range ? `, ${range}` : ""}`} title={`At least 20 impressions in the range${t.brandedSkipped && !saved.includeBranded ? `; ${t.brandedSkipped} branded left out` : ""}`} />
        <StatCard label="Cannibalised" value={fmtInt(t.cannibalised)} meta="Two pages with 10%+ each" title="Two or more pages each with 10%+ of the impressions, in the top 30" />
        <StatCard label="High / medium / low" value={`${t.bySeverity.high} / ${t.bySeverity.medium} / ${t.bySeverity.low}`} meta="How bad the split is" tone={t.bySeverity.high > 0 ? "bad" : "neutral"} />
        <StatCard label="Impressions split off" value={fmtInt(t.splitImpressions)} meta="Went to a page that is not leading" title="Impressions that went to a competing page other than the leading one" />
      </StatGrid>

      <Section>
        <Toolbar
          left={
            <>
              <Segmented
                size="default"
                label="Group"
                value={view}
                onChange={(v) => save({ view: v })}
                options={[
                  { value: "keywords", label: "By keyword" },
                  { value: "pairs", label: `Page pairs (${report.pairs.length})` },
                ]}
              />
              {view === "keywords" && (
                <Segmented
                  size="default"
                  label="Severity"
                  value={severity}
                  onChange={(v) => save({ severity: v })}
                  options={[
                    { value: "all", label: "All" },
                    { value: "high", label: `High (${t.bySeverity.high})` },
                    { value: "medium", label: `Medium (${t.bySeverity.medium})` },
                    { value: "low", label: `Low (${t.bySeverity.low})` },
                  ]}
                />
              )}
              <span title="A brand search reaching several pages is normal, so branded keywords are left out by default.">
                <CheckRow checked={!!saved.includeBranded} onChange={(v) => save({ includeBranded: v })} label="Include branded" />
              </span>
              <span title="The Business Profile's website link (tagged ?utm_source=GBP etc.) is the map-pack listing, not an organic page: showing in both is not cannibalisation, so it is left out by default.">
                <CheckRow checked={!!saved.includeProfile} onChange={(v) => save({ includeProfile: v })} label="Count the Business Profile link" />
              </span>
            </>
          }
        />

        {pair && view === "keywords" && (
          <Note
            tone="info"
            actions={
              <Button size="sm" variant="outline" onClick={() => setPair(null)}>
                Show all
              </Button>
            }
          >
            Keywords where <b>{pathOf(pair.a)}</b> and <b>{pathOf(pair.b)}</b> compete
          </Note>
        )}

        {t.cannibalised === 0 ? (
          <EmptyState icon={Check} title="No cannibalisation found" description="No keyword in this range has two of this client's pages each taking a real share of its impressions." />
        ) : view === "keywords" ? (
          wide ? (
            <TableFrame rows={shown.length} density="twoLine" empty={{ icon: Check, title: "No keyword matches", description: "Try another severity." }}>
              <DataTable<CannibalKeyword>
                data={shown}
                columns={KEYWORD_COLUMNS}
                getRowId={(k) => k.query}
                searchText={(k) => `${k.query} ${k.pages.map((p) => p.page).join(" ")}`}
                searchPlaceholder="Search keywords or pages…"
                exportName="ranklens-cannibalisation"
                totalCount={report.keywords.length}
                density="twoLine"
                onRowClick={setSelected}
              />
            </TableFrame>
          ) : (
            <div className="space-y-2">
              <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search keywords or pages…" className="sm:max-w-none" />
              <PhoneCards
                rows={keywordCards}
                getId={(k) => k.query}
                title={(k) => (
                  <>
                    <div className="truncate font-medium" title={k.query}>
                      {k.query}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">{k.pages.length} pages compete</div>
                  </>
                )}
                stats={(k) => [
                  { label: "Severity", value: <SeverityChip s={k.severity} /> },
                  { label: "Impressions", value: fmtInt(k.impressions) },
                  { label: "Leading page", value: <span className="block truncate" title={k.pages[0]?.page}>{k.pages[0] ? pathOf(k.pages[0].page) : "—"}</span> },
                  { label: "Its share", value: leadLine(k) },
                  { label: "Split off", value: fmtInt(k.splitImpressions) },
                  { label: "Target", value: k.target ? (k.targetLeads ? <Chip variant="good">Leads</Chip> : <Chip variant="bad">Not leading</Chip>) : "—" },
                ]}
                onOpen={setSelected}
                empty={q ? `No keyword matches “${cardSearch}”.` : "No keyword matches."}
              />
            </div>
          )
        ) : wide ? (
          <TableFrame rows={report.pairs.length} density="twoLine">
            <DataTable<PagePair>
              data={report.pairs}
              columns={PAIR_COLUMNS}
              getRowId={(p) => `${p.a} ${p.b}`}
              searchText={(p) => `${p.a} ${p.b} ${p.topKeywords.join(" ")}`}
              searchPlaceholder="Search pages or keywords…"
              exportName="ranklens-cannibalisation-pairs"
              density="twoLine"
              onRowClick={openPair}
            />
          </TableFrame>
        ) : (
          <div className="space-y-2">
            <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search pages or keywords…" className="sm:max-w-none" />
            <PhoneCards
              rows={pairCards}
              getId={(p) => `${p.a} ${p.b}`}
              title={(p) => (
                <>
                  <div className="truncate font-medium" title={p.a}>
                    {pathOf(p.a)}
                  </div>
                  <div className="truncate font-medium" title={p.b}>
                    {pathOf(p.b)}
                  </div>
                </>
              )}
              stats={(p) => [
                { label: "Shared keywords", value: fmtInt(p.keywords) },
                { label: "Impressions", value: fmtInt(p.impressions) },
                { label: "Biggest shared keywords", value: <span className="block truncate" title={p.topKeywords.join(", ")}>{p.topKeywords.join(", ") || "—"}</span> },
              ]}
              onOpen={openPair}
              openLabel="Show these keywords"
              empty={q ? `No pair matches “${cardSearch}”.` : "No pairs."}
            />
          </div>
        )}
        <p className="text-xs text-muted-foreground">{view === "keywords" ? "Click a keyword to see the pages that compete for it." : "Click a pair to see the keywords they compete for."}</p>
      </Section>

      <KeywordSheet projectId={projectId} row={selected} client={live.client} range={activeSnapshotId && isRangeId(activeSnapshotId) ? resolveRange(activeSnapshotId) : null} onClose={() => setSelected(null)} />
    </ScrollView>
  );
}

/** One keyword: the split, the target, how often Google swapped pages, and the actions. */
function KeywordSheet({
  projectId,
  row,
  client,
  range,
  onClose,
}: {
  projectId: string;
  row: CannibalKeyword | null;
  client: ReturnType<typeof useLiveGsc>["client"];
  range: { start: string; end: string } | null;
  onClose: () => void;
}) {
  const { open } = useDetail();
  const openLinksToPage = useOpenLinksToPage();
  const [swaps, setSwaps] = React.useState<{ n: number; days: number } | null | undefined>(undefined);
  const issueKey = row ? issueId(projectId, cannibalIssueKey(row.query), uid) : null;
  const existing = useLiveQuery(() => (issueKey ? db.issue.get(issueKey) : undefined), [issueKey]);
  const [recording, setRecording] = React.useState(false);
  const [recordError, setRecordError] = React.useState<string | null>(null);
  // Which competing page brings the leads (docs/GA4-PLAN.md F13): the visits and leads from Google of every page in the sheet, one request,
  // for a client with Analytics only.
  const gaPeriod = useGa4Period();
  const gaPages = row?.pages.map((p) => p.page) ?? [];
  const ga = useGa4Read(row ? projectId : null, row && gaPeriod ? `cannibal|${gaPeriod.start}|${gaPeriod.end}|${gaPages.join("|")}` : null, () => ga4Screens.funnel({ client: projectId, start: gaPeriod!.start, end: gaPeriod!.end, pages: gaPages }), !!row && !!gaPeriod && gaPages.length > 0);
  const gaAnswer = connectedOnly(ga.data);
  const gaByKey = React.useMemo(() => new Map((gaAnswer?.pages ?? []).map((x) => [x.page, x])), [gaAnswer]);
  // Analytics counts a page once: if two competing pages are the same page (a ?query or a different spelling), one row carries the numbers.
  const owners = React.useMemo(() => pageNumberOwners((row?.pages ?? []).map((p) => ({ url: p.page, impressions: p.impressions }))), [row]);
  const topLeads = gaAnswer ? Math.max(0, ...gaAnswer.pages.map((x) => x.leads)) : 0;
  const leadWinners = gaAnswer ? gaAnswer.pages.filter((x) => x.leads === topLeads).length : 0;

  // How often the top page changed day to day: the clearest sign two pages trade places.
  React.useEffect(() => {
    setSwaps(undefined);
    setRecordError(null);
    if (!row || !client || !range) return setSwaps(null);
    let live = true;
    keywordHistory(client, row.query, range.start, range.end)
      .then((h) => {
        if (!live) return;
        const s = summarizeTracked(h.series, h.days, row.target);
        setSwaps({ n: s.urlSwaps.length, days: s.daysWithPages });
      })
      .catch(() => live && setSwaps(null));
    return () => {
      live = false;
    };
  }, [row, client, range?.start, range?.end]); // eslint-disable-line react-hooks/exhaustive-deps

  async function record() {
    if (!row || !issueKey) return;
    setRecording(true);
    setRecordError(null);
    try {
      if (await db.issue.get(issueKey)) return;
      const lead = row.pages[0];
      const issue = buildIssue(
        {
          projectId,
          title: `Cannibalisation: "${row.query}" split across ${row.pages.length} pages`,
          category: "duplication",
          severity: row.severity === "high" ? "high" : row.severity === "medium" ? "medium" : "low",
          url: lead.page,
          subject: row.query,
          sourceTool: "gsc",
          dedupeKey: cannibalIssueKey(row.query),
          evidence: `${row.reason} ${row.pages.map((p) => `${pathOf(p.page)} ${fmtPct(p.share, 0)} at #${fmtPos(p.position)}`).join("; ")}${range ? ` (${range.start} → ${range.end})` : ""}.`,
          createdBy: "operator",
        },
        { now: Date.now(), today: new Date().toISOString().slice(0, 10), random: uid },
      );
      await db.issue.put(issue);
    } catch (e) {
      setRecordError(e instanceof Error ? e.message : String(e));
    } finally {
      setRecording(false);
    }
  }

  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-xl">
        {row && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="border-b p-4 pr-12">
              <div className="flex items-center gap-2">
                <SeverityChip s={row.severity} />
                <span className="text-xs text-muted-foreground">
                  {fmtInt(row.impressions)} impressions · {fmtInt(row.clicks)} clicks
                </span>
              </div>
              <DialogPrimitive.Title className="mt-1 text-base font-semibold [overflow-wrap:anywhere]">{row.query}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">{row.reason}</DialogPrimitive.Description>
            </div>
            <div className="min-h-0 flex-1 space-y-6 overflow-auto p-4 scrollbar-thin">
              <Section title="Competing pages">
                <ul className="space-y-2">
                  {row.pages.map((p) => (
                    <li key={p.key} className="rounded-lg border p-3">
                      <div className="flex items-start justify-between gap-2">
                        <a href={p.page} target="_blank" rel="noreferrer" className="min-w-0 text-sm font-medium [overflow-wrap:anywhere] hover:underline">
                          {pathOf(p.page)} <ExternalLink className={`inline ${ICON.inline}`} aria-hidden />
                        </a>
                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                          {gaAnswer && topLeads > 0 && leadWinners === 1 && !sameAsOf(owners, p.page) && (gaByKey.get(pageJoinKey(p.page))?.leads ?? 0) === topLeads && <Chip variant="info">Most leads</Chip>}
                          {p.isTarget && <Chip variant="good">Target</Chip>}
                        </div>
                      </div>
                      <Tip
                        className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
                        label={`${pathOf(p.page)}: ${fmtPct(p.share, 0)} of the impressions`}
                        tip={{
                          title: pathOf(p.page),
                          rows: [
                            { label: "Share of impressions", value: fmtPct(p.share, 0), swatchClass: "bg-primary", strong: true },
                            { label: "Avg. position", value: `#${fmtPos(p.position)}` },
                            { label: "Clicks", value: fmtInt(p.clicks) },
                          ],
                          footer: p.isTarget ? "The target page." : undefined,
                        }}
                      >
                        <div className="h-full bg-primary" style={{ width: fmtPct(p.share, 0) }} />
                      </Tip>
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="tabular-nums">
                          {fmtPct(p.share, 0)} of impressions · #{fmtPos(p.position)} · {fmtInt(p.clicks)} clicks
                          {gaAnswer &&
                            (sameAsOf(owners, p.page) ? (
                              <>
                                {" "}
                                · <span title={SAME_PAGE_TIP}>{samePageText(sameAsOf(owners, p.page)!)}</span>
                              </>
                            ) : (
                              <>
                                {" "}
                                · <span title={GA4_WORDS.visits.tip}>{fmtCount(gaByKey.get(pageJoinKey(p.page))?.sessions ?? 0)} visits</span> ·{" "}
                                <span title={GA4_WORDS.leads.tip}>{fmtCount(gaByKey.get(pageJoinKey(p.page))?.leads ?? 0)} leads</span>
                              </>
                            ))}
                        </span>
                        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => openLinksToPage(p.page)}>
                          <Link2 className={ICON.inline} aria-hidden /> Backlinks
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
                {gaAnswer && <Ga4Fine range={gaAnswer.range} approx={gaAnswer.approx} />}
                {row.mapPackShare ? (
                  <p className="text-xs text-muted-foreground">
                    The Business Profile link also showed for this keyword ({fmtPct(row.mapPackShare, 0)} of impressions): the map pack, not counted as competing.
                  </p>
                ) : null}
                {row.minorPages > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {row.minorPages} more page{row.minorPages === 1 ? "" : "s"} had a few impressions.
                  </p>
                )}
              </Section>

              <Card className="space-y-1 p-4 text-sm">
                {row.target ? (
                  <p>
                    Target page: <b className="[overflow-wrap:anywhere]">{pathOf(row.target)}</b> —{" "}
                    {row.targetLeads ? <span className="text-good">it leads.</span> : <span className="text-bad">it is not the page winning.</span>}
                  </p>
                ) : (
                  <p className="text-muted-foreground">No target page set for this keyword. Set one in the SERP Tracker or the Game Plan and this report says whether it is the page winning.</p>
                )}
                <p className="text-muted-foreground">
                  {swaps === undefined
                    ? "Reading the daily top page…"
                    : swaps === null
                      ? "Day-by-day history needs the stored history."
                      : swaps.n === 0
                        ? `The same page led on every one of ${swaps.days} days.`
                        : `The top page changed ${swaps.n} time${swaps.n === 1 ? "" : "s"} over ${swaps.days} days.`}
                </p>
              </Card>
              {recordError && <Note tone="bad">Couldn't record that. Try again. ({recordError})</Note>}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t p-4">
              {existing ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                  <ShieldAlert className="h-4 w-4" aria-hidden /> Recorded in Issues ({STATUS_LABEL[existing.status] ?? existing.status})
                </span>
              ) : (
                <Button onClick={() => void record()} disabled={recording}>
                  <ShieldAlert aria-hidden /> Record as an issue
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  open({ kind: "keyword", value: row.query });
                  onClose();
                }}
              >
                Keyword detail
              </Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

const KEYWORD_COLUMNS: ColumnDef<CannibalKeyword, unknown>[] = [
  {
    id: "query",
    header: "Keyword",
    accessorFn: (k) => k.query,
    size: COL_W.primary,
    cell: ({ row }) => (
      <div className="min-w-0">
        <div className="truncate font-medium" title={row.original.query}>
          {row.original.query}
        </div>
        <div className="truncate text-xs text-muted-foreground">{row.original.pages.length} pages compete</div>
      </div>
    ),
    meta: { label: "Keyword" } satisfies ColumnMetaRL,
  },
  {
    id: "severity",
    header: "Severity",
    accessorFn: (k) => ({ high: 0, medium: 1, low: 2 })[k.severity],
    size: COL_W.status,
    cell: ({ row }) => <SeverityChip s={row.original.severity} />,
    meta: { label: "Severity", exportValue: (k: CannibalKeyword) => k.severity } satisfies ColumnMetaRL,
  },
  {
    id: "lead",
    header: "Leading page",
    accessorFn: (k) => k.pages[0]?.page ?? "",
    size: COL_W.text,
    cell: ({ row }) => {
      const p = row.original.pages[0];
      return p ? (
        <div className="min-w-0">
          <div className={`truncate ${p.isTarget ? "font-medium text-good" : ""}`} title={p.page}>
            {pathOf(p.page)}
          </div>
          <div className="truncate text-xs text-muted-foreground">{leadLine(row.original)}</div>
        </div>
      ) : (
        "—"
      );
    },
    meta: { label: "Leading page", exportValue: (k: CannibalKeyword) => (k.pages[0] ? pathOf(k.pages[0].page) : undefined) } satisfies ColumnMetaRL,
  },
  {
    id: "impressions",
    header: "Impressions",
    accessorFn: (k) => k.impressions,
    size: COL_W.number,
    cell: ({ getValue }) => fmtInt(getValue() as number),
    meta: { label: "Impressions", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "clicks",
    header: "Clicks",
    accessorFn: (k) => k.clicks,
    size: COL_W.number,
    cell: ({ getValue }) => fmtInt(getValue() as number),
    meta: { label: "Clicks", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
  },
  {
    id: "split",
    header: "Split off",
    accessorFn: (k) => k.splitImpressions,
    size: COL_W.number,
    cell: ({ getValue }) => fmtInt(getValue() as number),
    meta: { label: "Impressions split off", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "target",
    header: "Target",
    accessorFn: (k) => (k.target ? (k.targetLeads ? "leads" : "not leading") : ""),
    size: COL_W.status,
    cell: ({ row }) => (row.original.target ? row.original.targetLeads ? <Chip variant="good">Leads</Chip> : <Chip variant="bad">Not leading</Chip> : <span className="text-muted-foreground">—</span>),
    meta: { label: "Target page" } satisfies ColumnMetaRL,
  },
];

const PAIR_COLUMNS: ColumnDef<PagePair, unknown>[] = [
  {
    id: "pages",
    header: "Pages",
    accessorFn: (p) => `${p.a} ${p.b}`,
    size: COL_W.primary,
    cell: ({ row }) => (
      <div className="min-w-0">
        <div className="truncate font-medium" title={row.original.a}>
          {pathOf(row.original.a)}
        </div>
        <div className="truncate font-medium" title={row.original.b}>
          {pathOf(row.original.b)}
        </div>
      </div>
    ),
    meta: { label: "Pages" } satisfies ColumnMetaRL,
  },
  {
    id: "keywords",
    header: "Shared keywords",
    accessorFn: (p) => p.keywords,
    size: COL_W.status,
    cell: ({ getValue }) => fmtInt(getValue() as number),
    meta: { label: "Shared keywords", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "impressions",
    header: "Impressions",
    accessorFn: (p) => p.impressions,
    size: COL_W.number,
    cell: ({ getValue }) => fmtInt(getValue() as number),
    meta: { label: "Impressions", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "top",
    header: "Biggest shared keywords",
    accessorFn: (p) => p.topKeywords.join(", "),
    size: COL_W.text,
    cell: ({ row }) => (
      <span className="block truncate" title={row.original.topKeywords.join(", ")}>
        {row.original.topKeywords.join(", ") || "—"}
      </span>
    ),
    meta: { label: "Biggest shared keywords" } satisfies ColumnMetaRL,
  },
];
