// "Visits by city": visits and leads by city, with the client's own cities marked and the ones with no visits listed. A card for
// Search Console keywords → By city (next to the keywords by city). Absent for a client with no Analytics. docs/GA4-PLAN.md F18.
//
// Leads by city are Google Analytics key events (lead events are not stored by city): the card says so.

import * as React from "react";
import { MapPin } from "lucide-react";
import type { Project } from "@/lib/db";
import { ga4, useGa4, type Ga4CityRow } from "@/lib/ga4/client";
import { useChannelRead, usePeriod } from "@/lib/ga4/channelsClient";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { fmtInt } from "@/lib/utils";
import { Figure, Loading, PeriodNotes, PeriodSwitch, ReadFailed, type Days } from "@/views/ga4channels/parts";

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The names of the client's cities: the Local place list, then the older `cities` list. */
export function clientCityNames(project: Pick<Project, "localPlaces" | "cities">): string[] {
  const out = new Map<string, string>();
  for (const p of project.localPlaces ?? []) if (p.name) out.set(plain(p.name), p.name);
  for (const c of project.cities ?? []) {
    const name = String(c).split(",")[0].trim();
    if (name && !out.has(plain(name))) out.set(plain(name), name);
  }
  return [...out.values()];
}

export function CityVisits({ project, cities, limit = 12 }: { project: Project; /** The client's cities; default: its Local places. */ cities?: string[]; limit?: number }) {
  const g = useGa4(project.id);
  const [days, setDays] = React.useState<Days>(28);
  const period = usePeriod(project.id, days);
  const run = React.useCallback((o: Parameters<typeof ga4.cities>[0]) => ga4.cities(o, { limit: 200 }), []);
  const r = useChannelRead(project.id, period, run);
  const mine = React.useMemo(() => cities ?? clientCityNames(project), [cities, project]);
  if (!g.connected) return null;
  const d = r.data;
  const myKeys = new Set(mine.map(plain));
  const rows: Ga4CityRow[] = d?.rows ?? [];
  const inMine = rows.filter((c) => myKeys.has(plain(c.city)));
  const seen = new Set(inMine.map((c) => plain(c.city)));
  const quiet = mine.filter((n) => !seen.has(plain(n)));
  const shown = rows.slice(0, limit);
  const mineVisits = inMine.reduce((t, c) => t + c.sessions, 0);
  const allVisits = rows.reduce((t, c) => t + c.sessions, 0);
  return (
    <Card className="space-y-3 p-4" aria-labelledby="ga4-cities">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="ga4-cities" className="flex items-center gap-2 text-sm font-semibold">
          <MapPin className="h-5 w-5" aria-hidden /> Visits by city
        </h3>
        <PeriodSwitch days={days} onChange={setDays} />
      </div>
      {r.error ? (
        <ReadFailed message={r.error} />
      ) : !d ? (
        <Loading />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No visit with a known city in this period.</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <Figure label="Cities" value={rows.length.toLocaleString()} meta="with visits" />
            <Figure label="From your cities" value={allVisits ? `${Math.round((mineVisits / allVisits) * 100)}%` : "—"} meta={mine.length ? `${inMine.length} of ${mine.length} cities` : "none listed"} title="Share of the visits that came from a city on the client's list" />
            <Figure label="Visits" value={fmtInt(allVisits)} meta="from known cities" />
          </div>
          <ul className="divide-y text-sm">
            <li className="flex items-center gap-3 py-1 text-xs font-medium text-muted-foreground" aria-hidden>
              <span className="min-w-0 flex-1">City</span>
              <span className="w-14 shrink-0 text-right">Visits</span>
              <span className="w-14 shrink-0 text-right">Leads</span>
            </li>
            {shown.map((c) => (
              <li key={`${c.city}|${c.region}|${c.country}`} className="flex items-center gap-3 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {c.city} {myKeys.has(plain(c.city)) && <Chip variant="good">Your city</Chip>}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{[c.region, c.country].filter(Boolean).join(", ")}</span>
                </span>
                <span className="w-14 shrink-0 text-right tabular-nums">{fmtInt(c.sessions)}</span>
                <span className="w-14 shrink-0 text-right tabular-nums">{fmtInt(c.leads)}</span>
              </li>
            ))}
          </ul>
          {rows.length > shown.length && (
            <p className="text-xs text-muted-foreground">
              The {shown.length} busiest of {rows.length} cities.
            </p>
          )}
          {quiet.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Your cities with no visit in this period: {quiet.slice(0, 12).join(", ")}
              {quiet.length > 12 ? `, +${quiet.length - 12} more` : ""}.
            </p>
          )}
          <p className="text-xs text-muted-foreground">Leads by city are Google Analytics key events (calls, forms, bookings), not the events chosen in Imports. Cities are matched to the client's list by name.</p>
          <PeriodNotes d={d} />
        </>
      )}
    </Card>
  );
}
