// "Authority over time" at the top of the Competitors page (docs/COMPETITOR-RESEARCH.md): the client against its chosen competitors, month by month: Domain
// Rating (Ahrefs) or DataForSEO's rank, organic traffic, referring domains. Each read is paid and a site's month is bought ONCE: a month already
// stored is never read again, and the page says so. The history grows with every read. A monthly read can be switched on per client: OFF until you do,
// with its monthly cost shown first.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import type { Project } from "@/lib/db";
import { researchAuthority, researchSwitch, useResearch, type ResearchSource, type SwitchResponse } from "@/lib/research/api";
import { buildSeries, change, METRIC_LABEL, type AuthorityMetric, type AuthoritySeries, metricValue } from "@/lib/research/authority";
import { AuthorityChart } from "@/views/competitors/AuthorityChart";
import { ResearchRead, SOURCE_LABEL } from "@/views/competitors/ResearchRead";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { TableFrame } from "@/components/ui/table-frame";
import { monthWords, numText } from "@/lib/charts/chartMath";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtMoney } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

const METRICS: AuthorityMetric[] = ["authority", "traffic", "refdomains"];
const METRIC_SHORT: Record<AuthorityMetric, string> = { authority: "Rating", traffic: "Traffic", refdomains: "Linking sites", keywords: "Keywords" };

const monthlyWords = (s: SwitchResponse["monthly"] | undefined) => (s?.dataforseoUsd != null ? `about ${fmtMoney(s.dataforseoUsd)} a month` : s?.ahrefsUnits != null ? `about ${fmtInt(s.ahrefsUnits)} units a month` : undefined);

function changeText(c: ReturnType<typeof change>, metric: AuthorityMetric): { text: string; tone: "good" | "bad" | "" } {
  if (c.delta == null) return { text: "—", tone: "" };
  if (c.delta === 0) return { text: "no change", tone: "" };
  const pct = metric !== "authority" && c.before ? ` (${c.delta > 0 ? "+" : ""}${Math.round((c.delta / c.before) * 100)}%)` : "";
  return { text: `${c.delta > 0 ? "+" : ""}${numText(c.delta)}${pct}`, tone: c.delta > 0 ? "good" : "bad" };
}

interface Line {
  s: AuthoritySeries;
}

export function AuthoritySection({ project }: { project: Project }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const stored = useResearch(project.id, researchAuthority);
  const [source, setSource] = React.useState<ResearchSource>("ahrefs");
  const [metric, setMetric] = React.useState<AuthorityMetric>("authority");
  const [version, setVersion] = React.useState(0);
  const data = stored.data;
  const picked = React.useRef(false);
  const lastSource = (data?.reads.find((r) => r.status === "ok")?.source as ResearchSource | undefined) ?? undefined;
  React.useEffect(() => {
    if (picked.current) return;
    const s = data?.switch.on ? data.switch.source : lastSource;
    if (s) setSource(s);
  }, [data?.switch.on, data?.switch.source, lastSource]);

  const series = React.useMemo(() => (data ? buildSeries({ client: data.domain ?? "", competitors: data.competitors, rows: data.rows, prefer: source }) : []), [data, source]);
  const lines = series.filter((s) => s.points.length > 0).map((s): Line => ({ s }));
  const authorityLabel = [...new Set(series.filter((s) => s.points.length).map((s) => s.authorityLabel))].join(" / ") || METRIC_LABEL.authority;
  const metricLabel = metric === "authority" ? authorityLabel : METRIC_LABEL[metric];

  // The monthly switch: its price for the picked source is looked up when the control appears (a free dry run), never on the click.
  const [dry, setDry] = React.useState<{ key: string; r: SwitchResponse } | null>(null);
  const [switchMsg, setSwitchMsg] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const dryKey = `${project.id}|${source}|${version}`;
  React.useEffect(() => {
    let live = true;
    researchSwitch(project.id, true, source, false).then((r) => live && setDry({ key: dryKey, r }), () => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dryKey]);
  const dryHere = dry?.key === dryKey ? dry.r : null;
  const on = !!data?.switch.on;

  async function turn(next: boolean) {
    setBusy(true);
    setSwitchMsg(null);
    try {
      const r = await researchSwitch(project.id, next, source, next);
      setSwitchMsg({ tone: "good", text: next ? `On: every month each site is read once from ${SOURCE_LABEL[r.source ?? source]}, ${monthlyWords(r.monthly) ?? "within the daily limit"}.` : "Off: nothing is read on its own." });
      stored.reload();
    } catch (e) {
      setSwitchMsg({ tone: "bad", text: `That didn't work. ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  }

  const columns = React.useMemo<ColumnDef<Line, unknown>[]>(
    () => [
      {
        id: "site",
        header: "Site",
        size: COL_W.primary,
        accessorFn: (l) => l.s.domain,
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium" title={row.original.s.domain}>
              {row.original.s.domain}
            </span>
            {row.original.s.role === "client" && <Chip variant="info">you</Chip>}
          </div>
        ),
        meta: { label: "Site" } satisfies ColumnMetaRL,
      },
      { id: "now", header: METRIC_SHORT[metric], size: COL_W.number, accessorFn: (l) => (l.s.last ? metricValue(l.s.last, metric) ?? -1 : -1), cell: ({ row }) => <span className="tabular-nums">{numText(row.original.s.last ? metricValue(row.original.s.last, metric) : null)}</span>, meta: { label: metricLabel, align: "right" } satisfies ColumnMetaRL },
      {
        id: "change",
        header: "12 months",
        size: COL_W.number,
        accessorFn: (l) => change(l.s, metric).delta ?? -9999,
        cell: ({ row }) => {
          const c = changeText(change(row.original.s, metric), metric);
          return <span className={`tabular-nums ${c.tone === "good" ? "text-good" : c.tone === "bad" ? "text-bad" : ""}`}>{c.text}</span>;
        },
        meta: { label: "Change over 12 months", align: "right", exportValue: (l: Line) => change(l.s, metric).delta ?? undefined } satisfies ColumnMetaRL,
      },
      { id: "source", header: "From", size: COL_W.status, accessorFn: (l) => l.s.source ?? "", cell: ({ row }) => <span className="truncate">{row.original.s.source ? SOURCE_LABEL[row.original.s.source as ResearchSource] ?? row.original.s.source : "—"}</span>, meta: { label: "From" } satisfies ColumnMetaRL },
      { id: "month", header: "Last month", size: COL_W.number, accessorFn: (l) => l.s.last?.month ?? "", cell: ({ row }) => <span className="tabular-nums">{row.original.s.last ? monthWords(row.original.s.last.month) : "—"}</span>, meta: { label: "Latest month stored", align: "right" } satisfies ColumnMetaRL },
    ],
    [metric, metricLabel],
  );

  const lastRead = data?.reads.find((r) => r.status === "ok");
  return (
    <Section
      title="Authority over time"
      description={`${project.name} against its chosen competitors, month by month. Each site is read once a month at most; the history grows with every read and is kept.`}
      actions={
        <Segmented<AuthorityMetric>
          size="default"
          label="What to chart"
          value={metric}
          onChange={setMetric}
          options={METRICS.map((m) => ({ value: m, label: m === "authority" ? "Rating" : m === "traffic" ? "Traffic" : "Linking sites", title: m === "authority" ? authorityLabel : METRIC_LABEL[m] }))}
        />
      }
    >
      {stored.error ? (
        <Note tone="bad">Couldn't read the stored months. {stored.error}</Note>
      ) : !data ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : (
        <>
          <p className="text-sm font-medium">{metricLabel}</p>
          <AuthorityChart series={series} metric={metric} />
          {lines.length > 0 && (
            <>
              {wide ? (
                <TableFrame rows={lines.length}>
                  <DataTable<Line> data={lines} columns={columns} getRowId={(l) => l.s.domain} searchText={(l) => l.s.domain} searchPlaceholder="Search sites…" exportName="ranklens-authority-over-time" totalCount={lines.length} />
                </TableFrame>
              ) : (
                <PhoneCards<Line>
                  rows={lines}
                  getId={(l) => l.s.domain}
                  title={(l) => (
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-medium">{l.s.domain}</span>
                      {l.s.role === "client" && <Chip variant="info">you</Chip>}
                    </div>
                  )}
                  stats={(l) => {
                    const c = changeText(change(l.s, metric), metric);
                    return [
                      { label: metricLabel, value: numText(l.s.last ? metricValue(l.s.last, metric) : null) },
                      { label: "12 months", value: <span className={c.tone === "good" ? "text-good" : c.tone === "bad" ? "text-bad" : ""}>{c.text}</span> },
                      { label: "From", value: l.s.source ? SOURCE_LABEL[l.s.source as ResearchSource] ?? l.s.source : "—" },
                      { label: "Latest month", value: l.s.last ? monthWords(l.s.last.month) : "—" },
                    ];
                  }}
                />
              )}
              <p className="text-xs text-muted-foreground">
                Ahrefs gives a Domain Rating; DataForSEO gives its own rank on the same 0-100 scale. They are not the same number, so a site's line is drawn from one source. Traffic is an estimate of visits a month from Google.
                {lastRead ? ` Last read ${fmtDate(lastRead.at)}.` : ""}
              </p>
            </>
          )}

          <div className="space-y-3 border-t pt-3">
            <ResearchRead
              clientId={project.id}
              feature="authority"
              label="Read these sites"
              source={source}
              onSource={(s) => {
                picked.current = true;
                setSource(s);
              }}
              version={version}
              onDone={() => {
                setVersion((v) => v + 1);
                stored.reload();
              }}
              hint={`The first read goes back 24 months; later reads add only what is new. ${data.thisMonth ? `This month is ${monthWords(data.thisMonth)}.` : ""}`}
            />
            <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">Read these sites every month</span>
                <Chip variant={on ? "good" : "neutral"}>{on ? "On" : "Off"}</Chip>
              </div>
              <p className="text-xs text-muted-foreground">
                {on
                  ? `On since ${data.switch.since ? fmtDate(data.switch.since) : "—"}: each month every site is read once from ${data.switch.source ? SOURCE_LABEL[data.switch.source] : "the source"}, ${monthlyWords(data.switch.monthly) ?? "within the daily limit"}. A month already read is not bought again.`
                  : `Off. Nothing is read on its own. Switched on, it reads ${dryHere?.domains ?? data.switch.domains} site${(dryHere?.domains ?? data.switch.domains) === 1 ? "" : "s"} once a month from ${SOURCE_LABEL[source]}${monthlyWords(dryHere?.monthly) ? `, ${monthlyWords(dryHere?.monthly)}` : ""}.`}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {on ? (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => void turn(false)}>
                    Switch off
                  </Button>
                ) : (
                  <ConfirmCost label="Switch on" size="sm" cost={dryHere ? monthlyWords(dryHere.monthly) : "working out the cost…"} disabled={busy || !dryHere || dryHere.keyOnServer === false} busy={busy} onConfirm={() => turn(true)} title={dryHere?.keyOnServer === false ? `No ${SOURCE_LABEL[source]} key is saved on the server.` : undefined} />
                )}
              </div>
              {switchMsg && <Note tone={switchMsg.tone}>{switchMsg.text}</Note>}
            </div>
          </div>
        </>
      )}
    </Section>
  );
}
