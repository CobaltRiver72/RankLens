// 3. Who owns what: ONE row per competitor across every place (the domain on Google, the cid on the map, the name in AI answers are one
// business), with where it wins, how often AI names and cites it, and what makes it strong. Competitors are grouped by SERVICE
// (docs/MARKET-PLAN-2.md §1): a switch picks the service (Ceramic coating | PPF | Window tinting...), a competitor in three services shows in
// all three, each place says whether it beats the client, and "Why they win" is read for that service. Under it: the chosen-competitor check,
// which flags chosen competitors that don't rank where they were chosen for, and suggests the ones that do.
//
// A DataTable in a TableFrame on wide screens and PhoneCards below 1100px. "Ahead of you" is said once per row, in its first column; a place
// where the competitor beats the client is just drawn in the bad colour.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Check, Users } from "lucide-react";
import type { Project } from "@/lib/db";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/field";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { cn } from "@/lib/utils";
import { FOOT_LABEL, type Competitor, type CompetitorFootprint, type CoveragePlace, type FootPlace, type FootprintCell, type MarketOverview, type Place, type ServiceFootprint, type ServiceGroup } from "@/lib/market/types";
import { chooseCompetitorForMarket } from "./choose";
import { PLACE_LABEL, coverageRow, marketById, marketTitle, serviceLabel } from "./format";
import type { MarketNav } from "./nav";

const WRAP = "[overflow-wrap:anywhere]";

/** What a place says about one competitor: a reading, "not ranking", or "not measured" (the place is off for the whole client). */
function placeText(data: MarketOverview, c: Competitor, place: "organic" | "mapPack" | "grid"): { text: string; muted: boolean } {
  const cover = coverageRow(data, place as CoveragePlace);
  const p = c.places[place];
  if (place === "grid") {
    const g = c.places.grid;
    if (g?.shareTop3 != null) return { text: `top 3 at ${Math.round(g.shareTop3 * 100)}% of points`, muted: false };
    return cover?.state === "off" ? { text: "Not measured", muted: true } : { text: "Not seen", muted: true };
  }
  const v = p as { markets: number; best: number | null } | null;
  if (v && v.best != null) return { text: `best #${v.best} · in ${v.markets} market${v.markets === 1 ? "" : "s"}`, muted: false };
  if (cover?.state === "off") return { text: "Not measured", muted: true };
  return { text: c.ranks[place as Place] ? "Ranks" : "Not ranking", muted: true };
}

function strengthText(c: Competitor): string[] {
  const s = c.strengths;
  const out: string[] = [];
  if (s.refDomains != null) out.push(`${s.refDomains} sites link to it`);
  if (s.gbpReviews != null) out.push(`${s.gbpReviews} reviews${s.gbpRating != null ? ` at ${s.gbpRating}` : ""}`);
  if (s.gbpCategories.length > 0) out.push(s.gbpCategories.join(", "));
  return out;
}

/** The lines of one cell: one under another, each cut off (with its full words in the tooltip) on a wide row, wrapped on a phone card. */
function Lines({ lines, wide, empty }: { lines: { text: string; muted?: boolean; bad?: boolean; title?: string }[]; wide: boolean; empty: string }) {
  if (lines.length === 0) return <span className={cn("block text-xs text-muted-foreground", wide && "truncate")}>{empty}</span>;
  return (
    <span className="block min-w-0 space-y-0.5 text-xs">
      {lines.map((l, i) => (
        <span key={i} className={cn("block", wide ? "truncate" : WRAP, l.muted && "text-muted-foreground", l.bad && "font-medium text-bad")} title={l.title ?? l.text}>
          {l.text}
          {l.bad && <span className="sr-only"> (ahead of you)</span>}
        </span>
      ))}
    </span>
  );
}

/** The first column: the name, its addresses, and (by service) whether it is ahead. */
function CompetitorCell({ name, chosen, domains, cids, also, aheadIn }: { name: string; chosen: boolean; domains: readonly string[]; cids: readonly string[]; also?: string; aheadIn?: readonly string[] }) {
  return (
    <span className="block min-w-0" title={also}>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 truncate text-sm font-medium">{name}</span>
        {chosen && <Chip variant="info">Chosen</Chip>}
      </span>
      <span className="block truncate text-xs text-muted-foreground">{[...domains, ...(cids.length ? ["on the map"] : [])].join(" · ")}</span>
      {aheadIn &&
        (aheadIn.length > 0 ? (
          <span className="block truncate text-xs font-medium text-bad" title={`Ahead of you in ${aheadIn.join(", ")}`}>
            Ahead of you in {aheadIn.join(", ")}
          </span>
        ) : (
          <span className="block truncate text-xs text-muted-foreground">Not ahead of you here</span>
        ))}
    </span>
  );
}

// --- all competitors, no service split (older data) -----------------------------------------------------------------------------------

function legacyCells(data: MarketOverview, c: Competitor) {
  const org = placeText(data, c, "organic");
  const map = placeText(data, c, "mapPack");
  const grid = placeText(data, c, "grid");
  const ai = c.places.ai;
  const strengths = strengthText(c);
  return {
    google: [{ text: org.text, muted: org.muted }],
    map: [
      { text: map.text, muted: map.muted },
      { text: grid.text, muted: grid.muted },
    ],
    ai: ai
      ? [{ text: `named in ${ai.named} of ${ai.of} answers` }, { text: c.aiCited ? `its pages cited in ${c.aiCited.hits} of ${c.aiCited.of}` : "citations not counted", muted: true }]
      : [{ text: coverageRow(data, "ai")?.state === "off" ? "Not measured" : "Never named", muted: true }],
    strong: strengths.map((text) => ({ text })),
  };
}

function legacyColumns(data: MarketOverview): ColumnDef<Competitor, unknown>[] {
  const cell = (key: "google" | "map" | "ai" | "strong", empty = "") => ({ row }: { row: { original: Competitor } }) => <Lines lines={legacyCells(data, row.original)[key]} wide empty={empty} />;
  return [
    {
      id: "name",
      header: "Competitor",
      size: COL_W.text,
      accessorFn: (c) => c.name,
      cell: ({ row }) => <CompetitorCell name={row.original.name} chosen={row.original.chosen} domains={row.original.domains} cids={row.original.cids} />,
      meta: { label: "Competitor" } satisfies ColumnMetaRL,
    },
    { id: "google", header: PLACE_LABEL.organic, size: COL_W.text, enableSorting: false, accessorFn: (c) => legacyCells(data, c).google[0].text, cell: cell("google"), meta: { label: PLACE_LABEL.organic } satisfies ColumnMetaRL },
    { id: "map", header: `${PLACE_LABEL.mapPack} and grid`, size: COL_W.text, enableSorting: false, accessorFn: (c) => legacyCells(data, c).map.map((l) => l.text).join(" · "), cell: cell("map"), meta: { label: `${PLACE_LABEL.mapPack} and grid` } satisfies ColumnMetaRL },
    { id: "ai", header: PLACE_LABEL.ai, size: COL_W.text, enableSorting: false, accessorFn: (c) => legacyCells(data, c).ai.map((l) => l.text).join(" · "), cell: cell("ai"), meta: { label: PLACE_LABEL.ai } satisfies ColumnMetaRL },
    { id: "strong", header: "What makes it strong", size: COL_W.text, enableSorting: false, accessorFn: (c) => strengthText(c).join(" · "), cell: cell("strong", "Not read yet"), meta: { label: "What makes it strong" } satisfies ColumnMetaRL },
  ];
}

// --- by service ---------------------------------------------------------------------------------------------------------------------

interface ServiceRow {
  id: string;
  c: CompetitorFootprint;
  fp: ServiceFootprint;
}

/** One place of one service: its words, in the bad colour when the competitor beats the client there. */
function footLine(cell: FootprintCell | undefined, prefix = ""): { text: string; bad?: boolean; title?: string } | null {
  if (!cell) return null;
  const text = `${prefix}${cell.label}`;
  if (cell.beats !== true) return { text };
  return { text, bad: true, title: `${text}. Ahead of you${cell.of > 1 ? ` in ${cell.beatsIn} of ${cell.compared} markets` : ""}` };
}

function notSeen(data: MarketOverview, place: FootPlace): string {
  const cover = place === "aiKeyword" ? undefined : coverageRow(data, place as CoveragePlace);
  return cover?.state === "off" ? "Not measured" : "Not seen";
}

function serviceCells(data: MarketOverview, fp: ServiceFootprint) {
  const cells = fp.cells;
  const some = <T,>(xs: (T | null)[]): T[] => xs.filter((x): x is T => x != null);
  const google = some([footLine(cells.organic)]);
  const map = some([footLine(cells.mapPack), footLine(cells.grid)]);
  const ai = some([footLine(cells.ai), footLine(cells.aiKeyword, "keyword: "), footLine(cells.aiOverview, "AI Overview: ")]);
  const why = fp.why.lines;
  // Room for three lines in a row: when there are more, the third says how many are left (the tooltip of each line has its words).
  const shownWhy = why.length <= 3 ? why : why.slice(0, 2);
  return {
    google: google.length ? google : [{ text: notSeen(data, "organic"), muted: true }],
    map: map.length ? map : [{ text: notSeen(data, "mapPack"), muted: true }],
    ai: ai.length ? ai : [{ text: coverageRow(data, "ai")?.state === "off" ? "Not measured" : "Never named", muted: true }],
    why: [...shownWhy.map((text) => ({ text, title: why.join("\n") })), ...(why.length > 3 ? [{ text: `and ${why.length - 2} more`, muted: true, title: why.join("\n") }] : [])],
  };
}

function serviceColumns(data: MarketOverview): ColumnDef<ServiceRow, unknown>[] {
  const cell = (key: "google" | "map" | "ai" | "why", empty = "") => ({ row }: { row: { original: ServiceRow } }) => <Lines lines={serviceCells(data, row.original.fp)[key]} wide empty={empty} />;
  const text = (key: "google" | "map" | "ai" | "why") => (r: ServiceRow) => serviceCells(data, r.fp)[key].map((l) => l.text).join(" · ");
  return [
    {
      id: "name",
      header: "Competitor",
      size: COL_W.text,
      enableSorting: false,
      accessorFn: (r) => r.c.name,
      cell: ({ row }) => {
        const { c, fp } = row.original;
        const others = c.services.filter((s) => s.service !== fp.service).map((s) => serviceLabel(s.service));
        return <CompetitorCell name={c.name} chosen={c.chosen} domains={c.domains} cids={c.cids} also={others.length ? `Also in ${others.join(", ")}` : undefined} aheadIn={fp.beats.map((p) => FOOT_LABEL[p])} />;
      },
      meta: { label: "Competitor", exportValue: (r: ServiceRow) => r.c.name } satisfies ColumnMetaRL,
    },
    { id: "google", header: FOOT_LABEL.organic, size: COL_W.text, enableSorting: false, accessorFn: text("google"), cell: cell("google"), meta: { label: FOOT_LABEL.organic } satisfies ColumnMetaRL },
    { id: "map", header: `${FOOT_LABEL.mapPack} and grid`, size: COL_W.text, enableSorting: false, accessorFn: text("map"), cell: cell("map"), meta: { label: `${FOOT_LABEL.mapPack} and grid` } satisfies ColumnMetaRL },
    { id: "ai", header: "AI", size: COL_W.text, enableSorting: false, accessorFn: text("ai"), cell: cell("ai"), meta: { label: "AI" } satisfies ColumnMetaRL },
    { id: "why", header: "Why they win here", size: COL_W.text, enableSorting: false, accessorFn: (r) => r.fp.why.lines.join(" · "), cell: cell("why", "Not read yet"), meta: { label: "Why they win here" } satisfies ColumnMetaRL },
  ];
}

/** What the client holds in this service, place by place: the best cell of the service's markets. */
function YouLine({ group }: { group: ServiceGroup }) {
  const parts = (Object.keys(group.client) as FootPlace[]).filter((p) => group.client[p] && group.client[p]?.state !== "off");
  if (parts.length === 0) return <p className="text-xs text-muted-foreground">You: no place is measured for this service yet.</p>;
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-medium text-foreground">You</span> in {serviceLabel(group.service)}:{" "}
      {parts.map((p, n) => (
        <span key={p}>
          {n > 0 && " · "}
          {FOOT_LABEL[p]} {group.client[p]?.label}
        </span>
      ))}
    </p>
  );
}

function ByService({ data }: { data: MarketOverview }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const map = data.competitorMap!;
  const services = map.services.filter((g) => g.competitors.length > 0);
  const [service, setService] = React.useState<string>(services[0]?.service ?? "");
  const [cardSearch, setCardSearch] = React.useState("");
  const active = services.find((g) => g.service === service) ?? services[0];
  const rows = React.useMemo<ServiceRow[]>(() => {
    if (!active) return [];
    const byId = new Map(map.competitors.map((c) => [c.entityId, c]));
    return active.competitors.flatMap((id) => {
      const c = byId.get(id);
      const fp = c?.services.find((s) => s.service === active.service);
      return c && fp ? [{ id, c, fp }] : [];
    });
  }, [active, map]);
  if (!active) return <EmptyState icon={Users} compact title="No competitors seen yet" />;

  // A switch for a few services, a drop-down for many.
  const picker =
    services.length < 2 ? null : services.length <= 5 ? (
      <Segmented<string> size="default" label="Service" value={active.service} onChange={setService} options={services.map((g) => ({ value: g.service, label: `${serviceLabel(g.service)} · ${g.competitors.length}` }))} />
    ) : (
      <Select aria-label="Service" value={active.service} onChange={(e) => setService(e.target.value)}>
        {services.map((g) => (
          <option key={g.service} value={g.service}>
            {serviceLabel(g.service)} · {g.competitors.length}
          </option>
        ))}
      </Select>
    );
  const q = cardSearch.trim().toLowerCase();
  const cardRows = q ? rows.filter((r) => `${r.c.name} ${r.c.domains.join(" ")}`.toLowerCase().includes(q)) : rows;
  return (
    <div className="space-y-3">
      <YouLine group={active} />
      {wide ? (
        <TableFrame rows={rows.length} density="twoLine">
          <DataTable<ServiceRow>
            data={rows}
            columns={serviceColumns(data)}
            getRowId={(r) => r.id}
            searchText={(r) => `${r.c.name} ${r.c.domains.join(" ")}`}
            searchPlaceholder="Search the competitors…"
            exportName={`ranklens-market-competitors-${active.service}`}
            density="twoLine"
            toolbarLeft={picker}
          />
        </TableFrame>
      ) : (
        <div className="space-y-2">
          {picker}
          <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search the competitors…" label="Search the competitors" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows}
            getId={(r) => r.id}
            title={(r) => <CompetitorCell name={r.c.name} chosen={r.c.chosen} domains={r.c.domains} cids={r.c.cids} aheadIn={r.fp.beats.map((p) => FOOT_LABEL[p])} />}
            stats={(r) => {
              const cells = serviceCells(data, r.fp);
              return [
                { label: FOOT_LABEL.organic, value: <Lines lines={cells.google} wide={false} empty="" /> },
                { label: `${FOOT_LABEL.mapPack} and grid`, value: <Lines lines={cells.map} wide={false} empty="" /> },
                { label: "AI", value: <Lines lines={cells.ai} wide={false} empty="" /> },
                { label: "Why they win here", value: <Lines lines={cells.why} wide={false} empty="Not read yet" /> },
              ];
            }}
            empty={`No competitor matches “${cardSearch}”.`}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        The biggest threat comes first. Markets in {serviceLabel(active.service)}: {active.markets.map((m) => m.area).join(", ")}. A place is red when this competitor ranks above the client in at least one of those markets; the client's own number is read from the same checks.
      </p>
    </div>
  );
}

function Everyone({ data }: { data: MarketOverview }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [cardSearch, setCardSearch] = React.useState("");
  const q = cardSearch.trim().toLowerCase();
  const cardRows = q ? data.competitors.filter((c) => `${c.name} ${c.domains.join(" ")}`.toLowerCase().includes(q)) : data.competitors;
  return wide ? (
    <TableFrame rows={data.competitors.length} density="twoLine">
      <DataTable<Competitor>
        data={data.competitors}
        columns={legacyColumns(data)}
        getRowId={(c) => c.entityId}
        searchText={(c) => `${c.name} ${c.domains.join(" ")}`}
        searchPlaceholder="Search the competitors…"
        exportName="ranklens-market-competitors"
        density="twoLine"
      />
    </TableFrame>
  ) : (
    <div className="space-y-2">
      <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search the competitors…" label="Search the competitors" className="sm:max-w-none" />
      <PhoneCards
        rows={cardRows}
        getId={(c) => c.entityId}
        title={(c) => <CompetitorCell name={c.name} chosen={c.chosen} domains={c.domains} cids={c.cids} />}
        stats={(c) => {
          const cells = legacyCells(data, c);
          return [
            { label: PLACE_LABEL.organic, value: <Lines lines={cells.google} wide={false} empty="" /> },
            { label: `${PLACE_LABEL.mapPack} and grid`, value: <Lines lines={cells.map} wide={false} empty="" /> },
            { label: PLACE_LABEL.ai, value: <Lines lines={cells.ai} wide={false} empty="" /> },
            { label: "What makes it strong", value: <Lines lines={cells.strong} wide={false} empty="Not read yet" /> },
          ];
        }}
        empty={`No competitor matches “${cardSearch}”.`}
      />
    </div>
  );
}

function ChosenCheck({ data, project, sample, nav }: { data: MarketOverview; project: Project | null; sample: boolean; nav: MarketNav }) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<Set<string>>(new Set());
  const [error, setError] = React.useState<string | null>(null);
  // A competitor chosen on ANY keyword counts as chosen: a suggestion is dropped when the competitor list already says it is chosen.
  const chosenDomains = new Set(data.competitors.filter((c) => c.chosen).flatMap((c) => c.domains));
  const rows = data.chosenCheck
    .map((r) => ({ ...r, suggested: r.suggested.filter((d) => !chosenDomains.has(d)) }))
    .filter((r) => r.notRanking.length > 0 || r.suggested.length > 0);
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Every chosen competitor ranks where it was chosen, and no one else is missing.</p>;

  async function choose(marketId: string, domain: string) {
    const m = marketById(data, marketId);
    if (!project || !m || sample) return;
    const key = `${marketId}|${domain}`;
    setBusy(key);
    setError(null);
    try {
      await chooseCompetitorForMarket(project, m.keywords, domain);
      setDone((d) => new Set(d).add(key));
    } catch {
      setError(`Couldn't choose ${domain}. Try again.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      {sample && <p className="text-xs text-muted-foreground">This is sample data, so Choose is switched off.</p>}
      {error && <Note tone="bad">{error}</Note>}
      <ul className="space-y-3">
        {rows.map((r, i) => {
          const m = marketById(data, r.market);
          return (
            <li key={r.market} className={cn("space-y-1.5", i > 0 && "border-t pt-3")}>
              <p className="text-sm font-medium">{m ? marketTitle(m) : r.market}</p>
              {r.notRanking.map((d) => (
                <p key={d} className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{d}</span> is a chosen competitor but is not in this market's results. It may still matter in another place (see its row above).{" "}
                  <Button type="button" variant="link" size="xs" className="h-auto p-0 text-xs" onClick={() => nav.toCompetitors()}>
                    Review on Competitors
                  </Button>
                </p>
              ))}
              {r.suggested.map((d) => {
                const key = `${r.market}|${d}`;
                const taken = done.has(key);
                return (
                  <div key={d} className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{d}</span> ranks here and is not chosen yet.
                    </p>
                    <Button size="sm" variant="outline" disabled={sample || !project || taken || busy === key} onClick={() => void choose(r.market, d)} aria-label={`Choose ${d} as a competitor`}>
                      {taken ? (
                        <>
                          <Check aria-hidden /> Chosen
                        </>
                      ) : (
                        "Choose"
                      )}
                    </Button>
                  </div>
                );
              })}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Owners({ data, project, sample, nav }: { data: MarketOverview; project: Project | null; sample: boolean; nav: MarketNav }) {
  return (
    <Section title="Who owns what" description="One row per competitor, by service: a competitor in three services shows in all three. Each place is read on its own, because a competitor may win in AI and not on Google.">
      {data.competitorMap && data.competitorMap.services.some((g) => g.competitors.length > 0) ? (
        <ByService data={data} />
      ) : data.competitors.length === 0 ? (
        <EmptyState icon={Users} compact title="No competitors seen yet" description="They appear once checks or AI answers name a business other than the client." />
      ) : (
        <Everyone data={data} />
      )}
      <Card className="space-y-3 p-4">
        <h3 className="text-sm font-semibold">Chosen-competitor check</h3>
        <ChosenCheck data={data} project={project} sample={sample} nav={nav} />
      </Card>
    </Section>
  );
}
