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
import { ListChecks, Check, Tag as TagIcon, X, Ban, Link2 } from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { PositionBadge } from "@/components/PositionBadge";
import { PageKeywordsGsc } from "@/components/PageKeywordsGsc";
import { LogChangeButton } from "@/components/LogChange";
import { fmtInt, fmtPct } from "@/lib/utils";
import { rechartsTip } from "@/components/charts/ChartTooltip";
import { useTouchDismiss } from "@/components/charts/useChartPointer";
import { numText, posText } from "@/lib/charts/chartMath";
import { Segmented } from "@/components/ui/segmented";

type MetricKey = "clicks" | "impressions" | "position";
const METRICS: { key: MetricKey; label: string; color: string }[] = [
  { key: "clicks", label: "Clicks", color: "hsl(243 75% 59%)" },
  { key: "impressions", label: "Impressions", color: "hsl(217 91% 60%)" },
  { key: "position", label: "Position", color: "hsl(38 92% 50%)" },
];

export function DetailDrawer() {
  const { target, close, open } = useDetail();
  const { projectId, activeSnapshotId, setView, openPageKeywords } = useAppState();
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
  const note = useDraft(
    tagRec?.note ?? "",
    (next) => void saveTags(() => ({ note: next })),
    `${projectId ?? ""}|${kind}|${value ?? ""}`,
  );

  const chartData = trend.map((p) => ({ label: p.label, value: p[metric], clicks: p.clicks, impressions: p.impressions, position: p.position, ctr: p.ctr }));
  // The trend's tooltip: the period's label, the metric's exact value, and the period's other numbers.
  const tipContent = rechartsTip((label, payload) => {
    const d = payload[0]?.payload as (typeof chartData)[number] | undefined;
    if (!d) return null;
    const m = METRICS.find((x) => x.key === metric)!;
    return {
      title: String(label),
      rows: [{ label: m.label, value: metric === "position" ? posText(d.position) : numText(d.value), color: m.color, note: `${numText(d.clicks)} clicks · ${numText(d.impressions)} impressions · CTR ${fmtPct(d.ctr)} · pos ${posText(d.position)}` }],
    };
  });
  const path = !isKeyword && value ? value.replace(/^https?:\/\/[^/]+/, "") || "/" : value;

  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && close()}>
      <SheetContent width="w-full sm:max-w-lg">
        {target && (
          <div className="flex h-full flex-col">
            {/* Header */}
            <div className="border-b p-5 pr-12">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {isKeyword ? "Keyword" : "Page"}
              </div>
              <h2 className="mt-1 break-words text-lg font-semibold leading-tight" title={value ?? ""}>
                {path}
              </h2>
              {isKeyword && activeRow && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(activeRow as QueryRow).branded && <Badge>brand</Badge>}
                  <Badge variant="secondary">{(activeRow as QueryRow).intent}</Badge>
                  {(activeRow as QueryRow).geo && <Badge variant="muted">{(activeRow as QueryRow).geo}</Badge>}
                  {(activeRow as QueryRow).modifier && (
                    <Badge variant="muted">{(activeRow as QueryRow).modifier}</Badge>
                  )}
                </div>
              )}
            </div>

            <div className="min-h-0 flex-1 space-y-6 overflow-auto scrollbar-thin p-5">
              {/* Current metrics */}
              {current && (
                <div className="grid grid-cols-4 gap-2 text-center">
                  <Stat label="Clicks" value={fmtInt(current.clicks)} />
                  <Stat label="Impr." value={fmtInt(current.impressions)} />
                  <Stat label="CTR" value={fmtPct(current.ctr)} />
                  <div className="rounded-lg border bg-background p-2">
                    <div className="text-[11px] text-muted-foreground">Position</div>
                    <div className="mt-1 flex justify-center">
                      <PositionBadge position={current.position} />
                    </div>
                  </div>
                </div>
              )}

              {opp && opp.opportunityScore >= 1 && (
                <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
                  <span className="font-medium text-primary">+{fmtInt(opp.opportunityScore)} clicks/mo</span>{" "}
                  <span className="text-muted-foreground">
                    potential if moved to position {opp.targetPos} (CTR gap {fmtPct(Math.max(0, opp.ctrGap))}).
                  </span>
                </div>
              )}

              {!isKeyword && value && (
                <button
                  type="button"
                  onClick={() => {
                    openLinksToPage(value);
                    close();
                  }}
                  className="flex w-full items-center justify-between rounded-lg border bg-background px-3 py-2 text-left text-sm hover:bg-accent"
                >
                  <span className="inline-flex items-center gap-2">
                    <Link2 className="h-4 w-4 text-muted-foreground" /> Backlinks to this page
                  </span>
                  <span className="text-xs font-medium text-primary">Open →</span>
                </button>
              )}

              {/* Trend chart */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold">{isRangeId(activeSnapshotId) ? "Weekly trend, all stored history" : "Trend across snapshots"}</h3>
                  <Segmented
                    options={METRICS.map((m) => ({ value: m.key, label: m.label }))}
                    value={metric}
                    onChange={setMetric}
                    label="Trend metric"
                  />
                </div>
                {trend.length < 2 ? (
                  <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                    Import another snapshot to see this {isKeyword ? "keyword" : "page"} trend over time.
                  </p>
                ) : (
                  <div {...touch.containerProps} className="touch-pan-y">
                  <ResponsiveContainer width="100%" height={200}>
                    <LineChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: -16 }} accessibilityLayer>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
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
                    </LineChart>
                  </ResponsiveContainer>
                  </div>
                )}
              </div>

              {/* Related keyword <-> page */}
              <div>
                <div className="mb-2 flex items-center gap-2">
                  <h3 className="text-sm font-semibold">
                    {isKeyword ? "Pages ranking for this" : "Keywords this page ranks for"}
                  </h3>
                  <Badge variant={relation.real ? "success" : "muted"}>
                    {relation.real ? "from GSC" : "inferred"}
                  </Badge>
                  {!isKeyword && relation.real && value && (
                    <button
                      className="ml-auto text-xs font-medium text-primary hover:underline"
                      onClick={() => {
                        openPageKeywords(value);
                        close();
                      }}
                    >
                      Open full list →
                    </button>
                  )}
                </div>
                {relation.items.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                    No confident match. A standard GSC export has no keyword↔page link — connect the GSC API (v2) for
                    exact data.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {relation.items.map((it) => (
                      <button
                        key={it.value}
                        onClick={() => open({ kind: isKeyword ? "page" : "keyword", value: it.value })}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                      >
                        <span className="min-w-0 flex-1 truncate" title={it.value}>
                          {isKeyword ? it.value.replace(/^https?:\/\/[^/]+/, "") || "/" : it.value}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">{fmtInt(it.clicks)} clk</span>
                        <PositionBadge position={it.position} className="shrink-0" />
                      </button>
                    ))}
                    {!relation.real && (
                      <p className="px-2 pt-1 text-[11px] text-muted-foreground">
                        Inferred from URL/text similarity — not from GSC.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Per-page: pull ALL keywords for this page from GSC (uncapped) */}
              {!isKeyword && value && (
                <div>
                  <h3 className="mb-2 text-sm font-semibold">All keywords for this page (GSC API)</h3>
                  {/* Keyed by page: its fetched rows are local state, and a
                      page→page switch (⌘K with the drawer open) kept showing —
                      and exporting — the previous page's keywords. */}
                  <PageKeywordsGsc key={value} page={value} siteUrl={project?.gscProperty} />
                </div>
              )}

              {/* Tags */}
              <div>
                <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                  <TagIcon className="h-4 w-4" /> Tags
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(tagRec?.tags ?? []).map((t) => (
                    <span key={t} className="flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs">
                      {t}
                      <button
                        onClick={() => saveTags((cur) => ({ tags: (cur?.tags ?? []).filter((x) => x !== t) }))}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  <Input
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addTag()}
                    placeholder="Add tag…"
                    className="h-7 w-28 text-xs"
                  />
                </div>
              </div>

              {/* Note */}
              <div>
                <h3 className="mb-2 text-sm font-semibold">Note</h3>
                <textarea
                  value={note.value}
                  onFocus={note.onFocus}
                  onChange={(e) => note.onChange(e.target.value)}
                  onBlur={note.onBlur}
                  placeholder="Jot a note — title idea, content gap, redirect…"
                  className="min-h-[80px] w-full rounded-md border border-input bg-background p-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="space-y-2 border-t p-4">
              {!isKeyword && value && (
                <Button
                  variant="outline"
                  className="w-full text-destructive hover:bg-destructive/10"
                  onClick={() => {
                    if (projectId && value) void addExcludedPages(projectId, [value]);
                    close();
                  }}
                >
                  <Ban className="h-4 w-4" /> Exclude this page (spam)
                </Button>
              )}
              {planItem ? (
                <Button variant="outline" className="w-full" onClick={() => { close(); setView("gameplan"); }}>
                  <Check className="h-4 w-4 text-emerald-600" /> In Game Plan — view
                </Button>
              ) : (
                <Button
                  className="w-full"
                  onClick={() => {
                    if (projectId && value)
                      void addToGamePlan(projectId, kind, value, {
                        targetPosition: opp?.targetPos ?? 3,
                        targetPage: isKeyword ? undefined : value,
                      });
                  }}
                >
                  <ListChecks className="h-4 w-4" /> Add to Game Plan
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-background p-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="mt-1 text-sm font-semibold tabular-nums">{value}</div>
    </div>
  );
}
