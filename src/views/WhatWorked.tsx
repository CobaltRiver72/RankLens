// ---------------------------------------------------------------------------
// What worked (docs/DATA-PLAN.md §5.4, §5.5): across every client — or one — which kinds of change were followed by a gain, and what
// happened to a page's position after links went live. Patterns from the stored daily rank checks, never proof: each change is judged
// against keywords nobody touched in the same weeks, and a group with fewer than 5 pages or changes says "too few to say".
// ---------------------------------------------------------------------------

import * as React from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2 } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { FillView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import { learnLinks, learnPlaybook, type LinksOut, type PlaybookOut } from "@/lib/timeline/client";
import type { GroupRow } from "@/lib/links/dose";
import { HORIZONS, MIN_PAGES } from "@/lib/links/dose";
import { MIN_MEASURED } from "@/lib/work/playbookTable";
import { cn } from "@/lib/utils";

type Tab = "works" | "links";
const TABS: { key: Tab; label: string }[] = [
  { key: "works", label: "What works" },
  { key: "links", label: "Links" },
];
const sign = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${n}`);

function useStudy<T>(load: () => Promise<T>, deps: React.DependencyList) {
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  React.useEffect(() => {
    let off = false;
    // A new read drops the old table: it belonged to the other client (or scope), and a failed read must not leave it on screen.
    setData(null);
    setLoading(true);
    setError(null);
    load().then(
      (d) => !off && setData(d),
      (e) => !off && setError(e instanceof Error ? e.message : String(e)),
    ).finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, loading };
}

export function WhatWorked() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [tab, setTab] = useScreenTab<Tab>("works", TABS.map((t) => t.key));
  const [scope, setScope] = React.useState<"all" | "one">("all");
  const client = scope === "one" && projectId ? projectId : "all";
  return (
    <FillView>
      <PageHeader title="What worked" subtitle="Which kinds of change were followed by a gain, and what happened after links went live. Patterns from the stored daily rank checks, not proof." />
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <label className="flex items-center gap-1.5">
          Read for
          <select value={scope} onChange={(e) => setScope(e.target.value as "all" | "one")} className="h-9 rounded-md border bg-background px-2 text-sm text-foreground" aria-label="All clients or this one">
            <option value="all">All clients</option>
            {project && <option value="one">{project.name} only</option>}
          </select>
        </label>
      </div>
      <Tabs.Root value={tab} onValueChange={(v) => setTab(v as Tab)} className="flex min-h-0 flex-1 flex-col gap-4">
        <Tabs.List className={tabsListClass}>
          {TABS.map((t) => (
            <Tabs.Trigger key={t.key} value={t.key} className={tabsTriggerClass}>
              {t.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="works" className="min-h-0 flex-1 outline-none">
          <Playbook client={client} />
        </Tabs.Content>
        <Tabs.Content value="links" className="min-h-0 flex-1 outline-none">
          {/* Keyed by client: the page picked for one client isn't kept for the next. */}
          <Links key={client} client={client} />
        </Tabs.Content>
      </Tabs.Root>
    </FillView>
  );
}

function Reading({ loading, error }: { loading: boolean; error: string | null }) {
  if (error) return <p className="text-sm text-rose-600">{error}</p>;
  return loading ? (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading the stored checks… this can take a moment for all clients.
    </p>
  ) : null;
}

function Playbook({ client }: { client: string }) {
  const { data, error, loading } = useStudy<PlaybookOut>(() => learnPlaybook(client), [client]);
  return (
    <div className="space-y-3 overflow-auto">
      <Reading loading={loading} error={error} />
      {data && (
        <>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Kind of change</th>
                  <th className="px-3 py-2 text-right font-medium">Measured</th>
                  <th className="px-3 py-2 text-right font-medium">Followed by a gain</th>
                  <th className="px-3 py-2 text-right font-medium">Typical size of the gain</th>
                  <th className="px-3 py-2 text-right font-medium">Not measurable yet</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.label} className="border-t align-top">
                    <td className="px-3 py-2">
                      <div className="font-medium">{r.label}</div>
                      <div className="text-[11px] text-muted-foreground">{r.clients} client{r.clients === 1 ? "" : "s"}</div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.measured}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.tooFew ? <span className="text-muted-foreground">too few to say</span> : `${r.gains} of ${r.measured}${r.declines ? ` (${r.declines} fell)` : ""}`}</td>
                    <td className={cn("px-3 py-2 text-right", r.tooFew && "text-muted-foreground")}>{r.tooFew ? "too few to say" : r.typical ?? "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground" title={r.noControl ? `${r.noControl} had a result but nothing untouched to compare with, so it would include whatever else moved: not counted` : undefined}>
                      {r.unreadable + (r.noControl ?? 0)}
                    </td>
                  </tr>
                ))}
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                      Nothing is measurable yet: it needs changes on record (work done, logged changes, page changes the watch saw, links live) on pages with daily rank checks, and 28 days after each.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Source: the daily Google rank checks and the changes on record, {data.clients} client{data.clients === 1 ? "" : "s"}, {data.changes} changes with a page or keyword, read {data.today}. Fewer than {MIN_MEASURED} measured is "too few to say". {data.note}
          </p>
        </>
      )}
    </div>
  );
}

function DoseRow({ g }: { g: GroupRow }) {
  return (
    <tr className="border-t align-top">
      <td className="px-3 py-2 font-medium">{g.label}</td>
      <td className="px-3 py-2 text-right tabular-nums">{g.pages}</td>
      <td className="px-3 py-2 text-right tabular-nums">{g.units}</td>
      {HORIZONS.map((h) => (
        <td key={h} className="px-3 py-2 text-right tabular-nums">
          {g.cells[h].tooFew ? (
            <span className="text-muted-foreground">too few to say</span>
          ) : (
            <>
              {sign(g.cells[h].median)}
              <div className="text-[11px] text-muted-foreground">
                {g.cells[h].pages} pages
                {g.beyondNone[h] !== null && g.key !== "0" ? `, ${sign(g.beyondNone[h])} beyond no links` : ""}
              </div>
            </>
          )}
        </td>
      ))}
    </tr>
  );
}

function DoseTableView({ title, rows }: { title: string; rows: GroupRow[] }) {
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">{title}</th>
            <th className="px-3 py-2 text-right font-medium">Pages</th>
            <th className="px-3 py-2 text-right font-medium">Page-months</th>
            {HORIZONS.map((h) => (
              <th key={h} className="px-3 py-2 text-right font-medium">Position {h} days later</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => (
            <DoseRow key={g.key} g={g} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Links({ client }: { client: string }) {
  const [page, setPage] = React.useState("");
  const { data, error, loading } = useStudy<LinksOut>(() => learnLinks(client, client !== "all" ? page || undefined : undefined), [client, page]);
  const pages = useLiveQuery(async () => (client === "all" ? [] : [...new Set((await db.trackedKeyword.where("projectId").equals(client).toArray()).filter((k) => k.status !== "retired" && k.pageUrl).map((k) => k.pageUrl as string))]), [client]) ?? [];
  return (
    <div className="space-y-4 overflow-auto">
      <Reading loading={loading} error={error} />
      {data && (
        <>
          <p className="text-sm text-muted-foreground">
            Pages grouped by the links that went live in a month, and how their keywords' position changed 30, 60 and 90 days later (negative means up). {data.table.pages} pages, {data.table.units} page-months, {data.table.clients} client{data.table.clients === 1 ? "" : "s"}.
          </p>
          <DoseTableView title="Links gained in the month" rows={data.table.groups} />
          <DoseTableView title="By kind of link" rows={data.table.byKind} />
          <DoseTableView title="By anchor type" rows={data.table.byAnchor} />
          <p className="text-[11px] text-muted-foreground">
            Source: the Link Plan (links seen live, with the day) and the daily Google rank checks. Median change in position. Under {MIN_PAGES} pages in a group is "too few to say". {data.table.note}
          </p>
        </>
      )}
      {client !== "all" && (
        <section className="space-y-2" aria-label="One page">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">One page, month by month</h2>
            <select value={page} onChange={(e) => setPage(e.target.value)} className="h-9 max-w-[18rem] rounded-md border bg-background px-2 text-sm" aria-label="A page">
              <option value="">Pick a page</option>
              {pages.map((p) => (
                <option key={p} value={p}>
                  {p.replace(/^https?:\/\/(www\.)?/, "")}
                </option>
              ))}
            </select>
          </div>
          {page && data?.page && (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Month</th>
                    <th className="px-3 py-2 text-right font-medium">Links live</th>
                    <th className="px-3 py-2 text-right font-medium">Position before</th>
                    {HORIZONS.map((h) => (
                      <th key={h} className="px-3 py-2 text-right font-medium">{h} days later</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.page.map((m) => (
                    <tr key={m.month} className="border-t">
                      <td className="px-3 py-1.5">{m.month}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{m.links}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{m.before ?? "—"}</td>
                      {([[m.after30, m.change30], [m.after60, m.change60], [m.after90, m.change90]] as const).map(([a, c], i) => (
                        <td key={i} className="px-3 py-1.5 text-right tabular-nums">
                          {a ?? "—"} {c !== null && <span className={cn("text-[11px]", c < 0 ? "text-emerald-600" : c > 0 ? "text-rose-600" : "text-muted-foreground")}>({sign(c)})</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {data.page.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-3 py-4 text-center text-muted-foreground">
                        No months to show: this page has too few daily rank readings.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
