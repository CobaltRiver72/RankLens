// AI Visibility → Competitors: who the AIs recommend instead of the client. Each tracked competitor's visibility per AI in the newest check
// ("named in 4 of 9 answers"), the questions where they are named and the client isn't (a click opens them), and the names the answers used
// that nobody tracks.
//
// A DataTable in a TableFrame; below 1100px each competitor is a card.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Users } from "lucide-react";
import type { Project } from "@/lib/db";
import { aiCompetitors, type AiCompetitors } from "@/lib/ai/client";
import { rateText, share, type CompetitorRow } from "@/lib/ai/metrics";
import { platformOf, type PlatformId } from "@/lib/ai/platforms";
import { footprintFor } from "@/lib/market/competitorMap";
import { useCompetitorMap } from "@/lib/market/useCompetitorMap";
import { CompetitorChips } from "@/views/market/Chips";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtInt } from "@/lib/utils";
import { ReadError, Reading } from "./parts";

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);

/** One platform's reading of one competitor: "4 of 9 · 44%". */
function rateLine(r: { hits: number; of: number } | undefined): string {
  if (!r) return "—";
  const s = share(r);
  return `${rateText(r)}${s != null ? ` · ${pct(s)}` : ""}`;
}

export function Competitors({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [data, setData] = React.useState<AiCompetitors | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [tick, setTick] = React.useState(0);
  const [open, setOpen] = React.useState<CompetitorRow | null>(null);
  const [search, setSearch] = React.useState("");
  const { map } = useCompetitorMap(project.id);
  React.useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    aiCompetitors(project.id).then(
      (d) => live && setData(d),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id, tick]);
  if (error) return <ReadError what="the competitors" onRetry={() => setTick((n) => n + 1)} />;
  if (!data) return <Reading what="the competitors" />;
  const text = (id: string) => data.prompts.find((p) => p.id === id)?.text ?? id;
  if (!data.runs)
    return (
      <EmptyState
        icon={Users}
        compact
        title="No answers yet"
        description="Competitors appear after the first check runs. Settings has the switch and its cost."
        action={
          <Button variant="outline" onClick={goSettings}>
            Open Settings
          </Button>
        }
      />
    );
  // One column per AI that named any of them.
  const plats = [...new Set(data.competitors.flatMap((c) => Object.keys(c.byPlatform)))] as PlatformId[];
  const columns: ColumnDef<CompetitorRow, unknown>[] = [
    {
      id: "name",
      header: "Competitor",
      size: COL_W.primary,
      accessorFn: (c) => c.name,
      cell: ({ row }) => (
        <span className="block truncate text-sm font-medium" title={row.original.name}>
          {row.original.name}
        </span>
      ),
      meta: { label: "Competitor" } satisfies ColumnMetaRL,
    },
    {
      id: "named",
      header: "Named",
      size: COL_W.number,
      accessorFn: (c) => c.mentions,
      cell: ({ row }) => (
        <span className="block min-w-0">
          <span className="block truncate text-sm tabular-nums">{fmtInt(row.original.mentions)}</span>
          <span className="block truncate text-xs text-muted-foreground">{pct(row.original.share)} of mentions</span>
        </span>
      ),
      meta: { label: "Named (times, share of all tracked mentions)", align: "right", exportValue: (c: CompetitorRow) => c.mentions } satisfies ColumnMetaRL,
    },
    ...plats.map<ColumnDef<CompetitorRow, unknown>>((id) => ({
      id,
      header: platformOf(id)?.label ?? id,
      size: COL_W.status,
      accessorFn: (c) => (c.byPlatform[id] ? share(c.byPlatform[id]!) ?? undefined : undefined),
      cell: ({ row }) => <span className="block truncate text-sm tabular-nums">{rateLine(row.original.byPlatform[id])}</span>,
      meta: { label: platformOf(id)?.label ?? id, exportValue: (c: CompetitorRow) => rateLine(c.byPlatform[id]) } satisfies ColumnMetaRL,
    })),
    {
      id: "ahead",
      header: "Questions they win",
      size: COL_W.status,
      accessorFn: (c) => c.ahead.length,
      cell: ({ row }) => (row.original.ahead.length ? <span className="tabular-nums">{row.original.ahead.length}</span> : <span className="text-muted-foreground">—</span>),
      meta: { label: "Questions where they are named and you are not", align: "right", exportValue: (c: CompetitorRow) => c.ahead.length } satisfies ColumnMetaRL,
    },
  ];
  const q = search.trim().toLowerCase();
  const cards = q ? data.competitors.filter((c) => c.name.toLowerCase().includes(q)) : data.competitors;
  const sheetTags = open ? footprintFor(map, { domain: open.key, name: open.name })?.tags : undefined;
  return (
    <>
      <p className="text-xs text-muted-foreground">From the newest check ({data.runs} answers). A competitor is a business you track on SERP Tracker or Competitors; the answers are matched to it by name and web address (other names are in Settings).</p>
      {data.competitors.length === 0 ? (
        <EmptyState icon={Users} compact title="No tracked competitor was named" description="None of the newest answers named a competitor you track." />
      ) : wide ? (
        <>
          <TableFrame rows={data.competitors.length} density="twoLine">
            <DataTable<CompetitorRow>
              data={data.competitors}
              columns={columns}
              getRowId={(c) => c.key}
              searchText={(c) => c.name}
              searchPlaceholder="Search the competitors…"
              exportName="ranklens-ai-competitors"
              density="twoLine"
              onRowClick={setOpen}
            />
          </TableFrame>
          <p className="text-xs text-muted-foreground">Click a row to see the questions where they are named and you are not.</p>
        </>
      ) : (
        <div className="space-y-2">
          <SearchInput value={search} onChange={setSearch} placeholder="Search the competitors…" label="Search the competitors" className="sm:max-w-none" />
          <PhoneCards
            rows={cards}
            getId={(c) => c.key}
            title={(c) => <span className="block text-sm font-medium [overflow-wrap:anywhere]">{c.name}</span>}
            stats={(c) => [
              { label: "Named", value: `${fmtInt(c.mentions)} · ${pct(c.share)} of mentions` },
              ...plats.map((id) => ({ label: platformOf(id)?.label ?? id, value: rateLine(c.byPlatform[id]) })),
              { label: "Questions they win", value: c.ahead.length ? String(c.ahead.length) : null },
            ]}
            onOpen={setOpen}
            openLabel="See where they are named"
            empty={`No competitor matches “${search}”.`}
          />
        </div>
      )}
      {data.alsoNamed.length > 0 && (
        <Section title="Also named, but not tracked" description="Businesses the answers named that are neither you nor a competitor you track. If one matters, track it as a competitor and it gets its own row here.">
          <ul className="flex flex-wrap gap-1.5">
            {data.alsoNamed.map((n) => (
              <li key={n.name} className="max-w-full">
                <Chip variant="neutral">
                  {n.name} · {n.count}
                </Chip>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {open && (
        <Sheet open onOpenChange={(o) => !o && setOpen(null)}>
          <SheetContent width="max-w-xl">
            <div className="border-b p-4 pr-12">
              <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{open.name}</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Named {open.mentions} times in the newest check, {pct(open.share)} of all tracked mentions.
              </p>
              <CompetitorChips tags={sheetTags} className="mt-2" />
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 scrollbar-thin">
              {open.ahead.length > 0 ? (
                <>
                  <h4 className="text-sm font-semibold">Named where you are not ({open.ahead.length})</h4>
                  <ul>
                    {open.ahead.map((a) => (
                      <li key={`${a.promptId}|${a.platform}`} className="border-t py-2 text-sm first:border-t-0 first:pt-0 [overflow-wrap:anywhere]">
                        {text(a.promptId)}
                        <span className="block text-xs text-muted-foreground">
                          {platformOf(a.platform)?.label}: them {rateText(a.theirs)}, you {rateText(a.ours)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">No question where they are named and you are not.</p>
              )}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}
