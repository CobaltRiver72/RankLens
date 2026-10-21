import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowRight, ListChecks, Check, X, Ban, Link2, Search, TrendingUp } from "lucide-react";
import { useOpenLinksToPage } from "@/views/backlinks/openLinksToPage";
import { db, type QueryRow, type TagRecord } from "@/lib/db";
import { computeOpp } from "@/lib/engine/opportunities";
import { addToGamePlan } from "@/lib/gameplan";
import { addExcludedPages } from "@/lib/exclude";
import { isRangeId } from "@/lib/gsc/live";
import {
  useTrend,
  useRelatedPages,
  useRelatedKeywords,
  useExclusion,
  useMonthlyFactor,
  useDraft,
  useQueryRows,
  usePageRows,
} from "@/lib/useData";
import { useDetail } from "@/store/detail";
import { useAppState } from "@/store/appState";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { saveItemNote, useItemNote } from "@/lib/notes/itemNote";
import { Section } from "@/components/ui/section";
import { StatCard } from "@/components/ui/stat-card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { EmptyState } from "@/components/EmptyState";
import { CHART_H } from "@/lib/ui/sizes";
import { PositionBadge } from "@/components/PositionBadge";
import { PageKeywordsGsc } from "@/components/PageKeywordsGsc";
import { LogChangeButton } from "@/components/LogChange";
import { fmtInt, fmtPct } from "@/lib/utils";
import { rechartsTip } from "@/components/charts/ChartTooltip";
import { useTouchDismiss } from "@/components/charts/useChartPointer";
import { numText, posText } from "@/lib/charts/chartMath";
import { noteMarkerElements, useChartNotes, valueOnLine } from "@/components/charts/NoteMarkers";
import { fmtDate } from "@/lib/ui/format";
import { Segmented } from "@/components/ui/segmented";
import { AfterTheClick } from "@/views/ga4/AfterTheClick";

type MetricKey = "clicks" | "impressions" | "position";
const METRICS: { key: MetricKey; label: string; color: string }[] = [
  { key: "clicks", label: "Clicks", color: "hsl(var(--primary))" },
  { key: "impressions", label: "Impressions", color: "hsl(var(--info))" },
  { key: "position", label: "Position", color: "hsl(var(--warning))" },
];

const sentence = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export function DetailDrawer() {
  const { target, close, open } = useDetail();
  const { projectId, activeSnapshotId, setView, openPageKeywords, openKeyword } = useAppState();
  const openLinksToPage = useOpenLinksToPage();
  const [metric, setMetric] = React.useState<MetricKey>("clicks");
  const [tagInput, setTagInput] = React.useState("");
  const touch = useTouchDismiss();

  const kind = target?.kind ?? "keyword";
  const value = target?.value ?? null;
  const isKeyword = kind === "keyword";

  // Anchored on the active snapshot: only period-over-period windows like it.
  const trend = useTrend(projectId, kind, value, activeSnapshotId);
  const relatedPages = useRelatedPages(activeSnapshotId, isKeyword ? value : null);
  const relatedKeywords = useRelatedKeywords(activeSnapshotId, isKeyword ? null : value);
  // URL exclusions only. This component is mounted all the time, drawer open
  // or not, and asking for keyword exclusions too kept the snapshot's join
  // rows loaded here permanently.
  const { isExcluded } = useExclusion(projectId, activeSnapshotId, false);
  const relationRaw = isKeyword ? relatedPages : relatedKeywords;
  const relation = isKeyword
    ? { ...relationRaw, items: relationRaw.items.filter((it) => !isExcluded(it.value)) }
    : relationRaw;
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);

  // Active-snapshot row (for enrichment + opportunity): just this value's row,
  // through the query/page index for a stored snapshot (filtering the whole
  // snapshot walked every row of it on each open) and out of the view's cached
  // list for a live range.
  const kwRows = useQueryRows(value && isKeyword ? activeSnapshotId : null, { query: value ?? undefined });
  const pgRows = usePageRows(value && !isKeyword ? activeSnapshotId : null, { pageExact: value ?? undefined });
  const activeRow = React.useMemo(() => {
    if (!value || !activeSnapshotId) return null;
    const rows = isKeyword ? kwRows : pgRows;
    return rows === undefined ? undefined : (rows[0] ?? null);
  }, [value, activeSnapshotId, isKeyword, kwRows, pgRows]);
  const perMonth = useMonthlyFactor(activeSnapshotId);

  const tagRec = useLiveQuery(async () => {
    if (!projectId || !value) return null;
    return (await db.tag.where("[projectId+kind+value]").equals([projectId, kind, value]).first()) ?? null;
  }, [projectId, kind, value]);

  const planItem = useLiveQuery(async () => {
    if (!projectId || !value) return null;
    return (
      (await db.gamePlanItem.where("projectId").equals(projectId).filter((g) => g.kind === kind && g.value === value && !g.archivedAt).first()) ??
      null
    );
  }, [projectId, kind, value]);

  // Per month, like every other "clicks/mo" (see monthlyFactor).
  const opp = activeRow ? computeOpp(activeRow, perMonth) : null;
  const current = activeRow ?? trend[trend.length - 1] ?? null;

  /**
   * Merge a change into this value's tag record, creating it on first use.
   *
   * Read and written inside one transaction, from the record as it is NOW. The
   * old version decided "no record yet, add one" from the live query's copy,
   * so two quick keystrokes in the note before that copy caught up added two
   * records — and .first() then showed either one at random. New records get
   * a deterministic id as well, so even a racing create lands on one row.
   */
  async function saveTags(change: (cur: TagRecord | undefined) => Partial<Pick<TagRecord, "tags" | "note">>) {
    if (!projectId || !value) return;
    const key: [string, string, string] = [projectId, kind, value];
    await db.transaction("rw", db.tag, async () => {
      const cur = await db.tag.where("[projectId+kind+value]").equals(key).first();
      const patch = change(cur);
      if (cur) await db.tag.update(cur.id, patch);
      else await db.tag.put({ id: key.join("|"), projectId, kind, value, tags: patch.tags ?? [], note: patch.note });
    });
  }
  function addTag() {
    const t = tagInput.trim();
    if (!t) return;
    void saveTags((cur) => ({ tags: Array.from(new Set([...(cur?.tags ?? []), t])) }));
    setTagInput("");
  }
  // The note keeps a draft while you type (see useDraft); keyed by the record,
  // so switching to another keyword writes the pending text to the one left.
  // It saves as you type, so it says so: "Saved" shows for a couple of seconds after each save (docs/DESIGN-SYSTEM.md §13).
  const [noteSaved, setNoteSaved] = React.useState(false);
  const savedTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(savedTimer.current), []);
  // The one note of this keyword or page (src/lib/notes/itemNote.ts): the same note the Game Plan and the SERP Tracker sheet show.
  const sharedNote = useItemNote(projectId, kind, value);
  const note = useDraft(
    sharedNote ?? tagRec?.note ?? "",
    (next) =>
      void (projectId && value ? saveItemNote(projectId, kind, value, next) : Promise.resolve()).then(() => {
        setNoteSaved(true);
        clearTimeout(savedTimer.current);
        savedTimer.current = setTimeout(() => setNoteSaved(false), 2000);
      }),
    `${projectId ?? ""}|${kind}|${value ?? ""}`,
  );

  // The notes of this page or keyword (and the client's own): lines and dots on the trend; click a point to log what was done that day.
  const chartNotes = useChartNotes(target ? projectId : null, value ? (isKeyword ? { kind: "keyword", value } : { kind: "page", value }) : { kind: "site" });
  const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
  const chartData = trend.map((p) => ({ label: p.label, sort: p.sort, value: p[metric], clicks: p.clicks, impressions: p.impressions, position: p.position, ctr: p.ctr }));
  // The trend's tooltip: the period's label, the metric's exact value, and the period's other numbers.
  const tipContent = rechartsTip((_label, payload) => {
    const d = payload[0]?.payload as (typeof chartData)[number] | undefined;
    if (!d) return null;
    const m = METRICS.find((x) => x.key === metric)!;
    const notes = chartNotes.notes.filter((n) => n.day === dayOf(d.sort));
    return {
      title: d.label,
      footer: notes.length ? `Note: ${notes.map((n) => n.label).join("; ")}` : undefined,
      rows: [{ label: m.label, value: metric === "position" ? posText(d.position) : numText(d.value), color: m.color, note: `${numText(d.clicks)} clicks · ${numText(d.impressions)} impressions · CTR ${fmtPct(d.ctr)} · position ${posText(d.position)}` }],
    };
  });
  const path = !isKeyword && value ? value.replace(/^https?:\/\/[^/]+/, "") || "/" : value;

  const kw = isKeyword && activeRow ? (activeRow as QueryRow) : null;
  const kwChips = kw
    ? [
        kw.branded ? "Brand" : null,
        kw.intent && kw.intent !== "unknown" ? sentence(kw.intent) : null,
        kw.geo ? `Place: ${kw.geo}` : null,
        kw.modifier ? `Extra word: ${kw.modifier}` : null,
      ].filter((c): c is string => !!c)
    : [];

  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && close()}>
      {/* No description to read out: the title says what is open. */}
      <SheetContent width="w-full sm:max-w-lg" aria-describedby={undefined}>
        {target && (
          <div className="flex h-full flex-col">
            {/* Header */}
            <div className="border-b p-4 pr-12">
              <div className="text-xs font-medium text-muted-foreground">{isKeyword ? "Keyword" : "Page"}</div>
              <DialogPrimitive.Title className="mt-1 break-words text-base font-semibold leading-tight" title={value ?? ""}>
                {path}
              </DialogPrimitive.Title>
              {kwChips.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {kwChips.map((c) => (
                    <Chip key={c} variant="neutral">
                      {c}
                    </Chip>
                  ))}
                </div>
              )}
            </div>

            <div className="min-h-0 flex-1 space-y-6 overflow-auto scrollbar-thin p-4">
              {/* Current metrics */}
              {current && (
                <div className="grid grid-cols-2 items-stretch gap-3">
                  <StatCard label="Clicks" value={fmtInt(current.clicks)} />
                  <StatCard label="Impressions" value={fmtInt(current.impressions)} />
                  <StatCard label="CTR" value={fmtPct(current.ctr)} />
                  <StatCard label="Position" value={<PositionBadge position={current.position} />} />
                </div>
              )}

              {opp && opp.opportunityScore >= 1 && (
                <Note tone="info">
                  <span className="font-medium">+{fmtInt(opp.opportunityScore)} clicks a month</span> if it moved to position {opp.targetPos}.
                  {opp.ctrGap > 0 ? ` Its click rate is about ${fmtPct(opp.ctrGap)} lower than usual for where it ranks.` : ""}
                </Note>
              )}

              {isKeyword && value && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full justify-between"
                  onClick={() => {
                    openKeyword(value);
                    close();
                  }}
                >
                  <span className="inline-flex items-center gap-2">
                    <Search /> Open the keyword page
                  </span>
                  <ArrowRight />
                </Button>
              )}

              {!isKeyword && value && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full justify-between"
                  onClick={() => {
                    openLinksToPage(value);
                    close();
                  }}
                >
                  <span className="inline-flex items-center gap-2">
                    <Link2 /> Backlinks to this page
                  </span>
                  <ArrowRight />
                </Button>
              )}

              {/* After the click: visits and leads from Google Analytics, only for a client that has it */}
              {value && activeRow && (isKeyword ? relation.real : true) && (
                <AfterTheClick projectId={projectId} kind={isKeyword ? "keyword" : "page"} impressions={activeRow.impressions} clicks={activeRow.clicks} pages={isKeyword ? relation.items.map((it) => it.value) : [value]} />
              )}

              {/* Trend chart */}
              <Section
                title={isRangeId(activeSnapshotId) ? "Weekly trend, all stored history" : "Trend across snapshots"}
                actions={
                  <Segmented
                    options={METRICS.map((m) => ({ value: m.key, label: m.label }))}
                    value={metric}
                    onChange={setMetric}
                    label="Trend metric"
                  />
                }
              >
                {trend.length < 2 ? (
                  <div style={{ height: CHART_H.panel }}>
                    <EmptyState
                      compact
                      className="h-full"
                      icon={TrendingUp}
                      title="No trend yet"
                      description={`Import another snapshot to see this ${isKeyword ? "keyword" : "page"} over time.`}
                    />
                  </div>
                ) : (
                  <div {...touch.containerProps} className="touch-pan-y">
                    <ResponsiveContainer width="100%" height={CHART_H.panel}>
                      <LineChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: -16 }} accessibilityLayer onClick={(st: { activeLabel?: string | number } | undefined) => st?.activeLabel != null && chartNotes.pickDay(dayOf(Number(st.activeLabel)))}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis dataKey="sort" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(t: number) => fmtDate(t).slice(0, -5)} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" minTickGap={28} />
                        <YAxis
                          tick={{ fontSize: 11 }}
                          stroke="hsl(var(--muted-foreground))"
                          reversed={metric === "position"}
                          domain={metric === "position" ? [1, "dataMax"] : [0, "auto"]}
                          allowDecimals={false}
                        />
                        <Tooltip content={tipContent} active={touch.tooltipActive} cursor={{ stroke: "hsl(var(--muted-foreground))", strokeDasharray: "3 3" }} isAnimationActive={false} />
                        <Line
                          type="monotone"
                          dataKey="value"
                          stroke={METRICS.find((m) => m.key === metric)!.color}
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          activeDot={{ r: 5 }}
                        />
                        {noteMarkerElements({ notes: chartNotes.notes, x: (d) => Date.parse(`${d}T00:00:00Z`), y: (d) => valueOnLine(chartData.map((r) => ({ day: dayOf(r.sort), value: r.value })), d), onOpen: chartNotes.open })}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
                {chartNotes.bar && <div className="mt-2">{chartNotes.bar}</div>}
                {chartNotes.notes.length > 0 && trend.length >= 2 && <p className="mt-1 text-xs text-muted-foreground">{chartNotes.notes.length} note{chartNotes.notes.length === 1 ? "" : "s"} on this chart: hover a dot for the words, click it for what changed after.</p>}
                {chartNotes.ui}
              </Section>

              {/* Related keyword <-> page */}
              <Section
                title={isKeyword ? "Pages ranking for this" : "Keywords this page ranks for"}
                actions={
                  <>
                    <Chip variant="neutral">{relation.real ? "From Search Console" : "Guessed"}</Chip>
                    {!isKeyword && relation.real && value && (
                      <Button
                        variant="link"
                        size="sm"
                        onClick={() => {
                          openPageKeywords(value);
                          close();
                        }}
                      >
                        Open full list <ArrowRight />
                      </Button>
                    )}
                  </>
                }
              >
                {relation.items.length === 0 ? (
                  <EmptyState
                    compact
                    icon={Search}
                    title="No match found"
                    description="A Search Console file export does not link keywords to pages. Sync Search Console on Imports to get exact matches."
                  />
                ) : (
                  <>
                    <ul className="divide-y rounded-lg border">
                      {relation.items.map((it) => (
                        <li key={it.value}>
                          <button
                            type="button"
                            onClick={() => open({ kind: isKeyword ? "page" : "keyword", value: it.value })}
                            className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm transition-colors hover:bg-accent"
                          >
                            <span className="min-w-0 flex-1 truncate" title={it.value}>
                              {isKeyword ? it.value.replace(/^https?:\/\/[^/]+/, "") || "/" : it.value}
                            </span>
                            {/* Impressions too (2026-10-16: "How many impressions those pages got?"): a page with 0 clicks may still show a lot. */}
                            <span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                              {fmtInt(it.impressions)} impr. · {fmtInt(it.clicks)} {it.clicks === 1 ? "click" : "clicks"}
                            </span>
                            <PositionBadge position={it.position} className="shrink-0" />
                          </button>
                        </li>
                      ))}
                    </ul>
                    {!relation.real && <p className="text-xs text-muted-foreground">Guessed from how alike the words are, not read from Search Console.</p>}
                  </>
                )}
              </Section>

              {/* Per-page: pull ALL keywords for this page from Search Console (every one, not a capped list) */}
              {!isKeyword && value && (
                <Section title="All keywords for this page">
                  {/* Keyed by page: its fetched rows are local state, and a
                      page→page switch (⌘K with the drawer open) kept showing —
                      and exporting — the previous page's keywords. */}
                  <PageKeywordsGsc key={value} page={value} siteUrl={project?.gscProperty} />
                </Section>
              )}

              {/* Tags */}
              <Section title="Tags">
                {(tagRec?.tags ?? []).length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {(tagRec?.tags ?? []).map((t) => (
                      <Chip key={t} variant="tag">
                        {t}
                        <button
                          type="button"
                          aria-label={`Remove tag ${t}`}
                          onClick={() => saveTags((cur) => ({ tags: (cur?.tags ?? []).filter((x) => x !== t) }))}
                          className="ml-1 inline-flex text-muted-foreground hover:text-bad"
                        >
                          <X className="h-3 w-3" aria-hidden />
                        </button>
                      </Chip>
                    ))}
                  </div>
                )}
                <Input
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addTag()}
                  placeholder="Add a tag and press Enter"
                  aria-label="Add a tag"
                />
              </Section>

              {/* Note */}
              <Section title="Note">
                <Textarea
                  value={note.value}
                  onFocus={note.onFocus}
                  onChange={(e) => note.onChange(e.target.value)}
                  onBlur={note.onBlur}
                  placeholder="Jot a note: title idea, content gap, redirect…"
                  aria-label="Note"
                />
                {noteSaved && <Note tone="good">Saved</Note>}
              </Section>
            </div>

            {/* Footer: the same size for every action */}
            <div className="space-y-2 border-t p-4">
              {!isKeyword && value && (
                <ConfirmCost
                  label="Exclude this page"
                  variant="destructive"
                  size="sm"
                  icon={<Ban />}
                  className="w-full"
                  title="Hides it from every view. Restore it from Pages, under Exclude."
                  onConfirm={() => {
                    if (projectId && value) void addExcludedPages(projectId, [value]);
                    close();
                  }}
                />
              )}
              {planItem ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    close();
                    setView("gameplan");
                  }}
                >
                  <Check className="text-good" /> In Game Plan: view
                </Button>
              ) : (
                <Button
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    if (projectId && value)
                      void addToGamePlan(projectId, kind, value, {
                        targetPosition: opp?.targetPos ?? 3,
                        targetPage: isKeyword ? undefined : value,
                      });
                  }}
                >
                  <ListChecks /> Add to Game Plan
                </Button>
              )}
              {/* Two clicks: open, save. Filled in with this page or keyword. */}
              <LogChangeButton className="w-full" context={isKeyword ? { keywords: value ? [value] : [] } : { url: value ?? undefined }} />
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
