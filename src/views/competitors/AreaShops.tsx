// The All shops nearby tab (docs/LOCAL-AND-AI-PLAN.md, phase L3): every business in the client's categories around the shop, from a
// monthly Business Listings search. PAID, per client, OFF until switched on: the switch shows what a check costs at most and asks a
// second click. A shop that was not in the first check and shows up later is flagged NEW (and a change-log event says so).

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ColumnDef } from "@tanstack/react-table";
import { MapPin, Store } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { areaPlan, areaPullEstimate, areaPullNow, areaShops, type AreaPlanResponse, type AreaShopsResponse } from "@/lib/area/client";
import { areaCostMax, areaCostPerMonth, newlyInRange, normalizeArea, type AreaRow } from "@/lib/area/area";
import { confirmedHome } from "@/lib/serp/point";
import { PinMap, type PinMarker } from "@/components/PinMap";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, MAP_H, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtMoney, fmtDateTime } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

/** What a shop says about the map pack: how many keywords it is in the top 10 for, and its best place. */
const mapLine = (s: AreaRow) => (s.mapKeywords ? `${s.mapKeywords} keyword${s.mapKeywords === 1 ? "" : "s"} · best #${s.bestMaps}` : "—");

function NameCell({ s }: { s: AreaRow }) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-medium" title={s.title}>
          {s.title}
        </span>
        {s.isNew && <Chip variant="info">new</Chip>}
      </div>
      <div className="truncate text-xs text-muted-foreground" title={s.domain ?? undefined}>
        {s.domain ?? "No website"}
        {s.claimed === false ? " · not claimed" : ""}
      </div>
    </div>
  );
}

function WatchButton({ s, onWatch, stop = false }: { s: AreaRow; onWatch: (domain: string) => void; stop?: boolean }) {
  if (!s.domain) return <span className="text-muted-foreground" title="A competitor is a website; this shop has none listed">—</span>;
  const domain = s.domain;
  return (
    <Button
      size="xs"
      variant={s.watched ? "ghost" : "outline"}
      disabled={s.watched}
      onClick={(e) => {
        if (stop) e.stopPropagation();
        onWatch(domain);
      }}
      aria-label={`Watch ${s.title} as a competitor`}
    >
      {s.watched ? "Watching" : "Watch"}
    </Button>
  );
}

function makeColumns(onWatch: (domain: string) => void): ColumnDef<AreaRow, unknown>[] {
  return [
    {
      id: "shop",
      header: "Shop",
      size: COL_W.primary,
      accessorFn: (s) => s.title,
      cell: ({ row }) => <NameCell s={row.original} />,
      meta: { label: "Shop" } satisfies ColumnMetaRL,
    },
    {
      id: "category",
      header: "Category",
      size: COL_W.text,
      accessorFn: (s) => s.category ?? "",
      cell: ({ row }) => (
        <span className="block truncate" title={row.original.category ?? undefined}>
          {row.original.category ?? "—"}
        </span>
      ),
      meta: { label: "Category", defaultHidden: true } satisfies ColumnMetaRL,
    },
    {
      id: "rating",
      header: "Rating",
      size: COL_W.number,
      accessorFn: (s) => s.rating ?? -1,
      cell: ({ row }) => (row.original.rating != null ? row.original.rating.toFixed(1) : "—"),
      meta: { label: "Rating", align: "right", exportValue: (s: AreaRow) => s.rating ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "reviews",
      header: "Reviews",
      size: COL_W.number,
      accessorFn: (s) => s.reviews ?? -1,
      cell: ({ row }) => (row.original.reviews != null ? fmtInt(row.original.reviews) : "—"),
      meta: { label: "Reviews", align: "right", exportValue: (s: AreaRow) => s.reviews ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "away",
      header: "Away",
      size: COL_W.number,
      accessorFn: (s) => s.km ?? 9999,
      cell: ({ row }) => (row.original.km != null ? `${row.original.km} km` : "—"),
      meta: { label: "Distance from your shop", align: "right", exportValue: (s: AreaRow) => s.km ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "maps",
      header: "In the Google Maps top 10",
      size: COL_W.text,
      accessorFn: (s) => s.mapKeywords,
      cell: ({ row }) => (
        <span className="block truncate" title={mapLine(row.original)}>
          {mapLine(row.original)}
        </span>
      ),
      meta: { label: "In the Google Maps top 10", exportValue: (s: AreaRow) => mapLine(s) } satisfies ColumnMetaRL,
    },
    {
      id: "watch",
      header: "",
      size: COL_W.status,
      enableSorting: false,
      cell: ({ row }) => <WatchButton s={row.original} onWatch={onWatch} stop />,
      meta: { label: "Watch", exportSkip: true } satisfies ColumnMetaRL,
    },
  ];
}

/** The drawer for one shop. */
function ShopSheet({ shop, onWatch, onClose }: { shop: AreaRow | null; onWatch: (domain: string) => void; onClose: () => void }) {
  return (
    <Sheet open={!!shop} onOpenChange={(v) => !v && onClose()}>
      <SheetContent width="max-w-md">
        {shop && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="border-b p-4 pr-12">
              <DialogPrimitive.Title className="truncate text-base font-semibold">{shop.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-0.5 truncate text-xs text-muted-foreground">{[shop.category, shop.km != null ? `${shop.km} km from your shop` : null].filter(Boolean).join(" · ") || "A shop near yours"}</DialogPrimitive.Description>
              <div className="mt-3">
                <WatchButton s={shop} onWatch={onWatch} />
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 text-sm scrollbar-thin">
              <Section title="The shop">
                <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1">
                  <dt className="text-muted-foreground">Address</dt>
                  <dd className="[overflow-wrap:anywhere]">{shop.address ?? "—"}</dd>
                  <dt className="text-muted-foreground">Website</dt>
                  <dd className="[overflow-wrap:anywhere]">{shop.domain ?? "none listed"}</dd>
                  <dt className="text-muted-foreground">Rating</dt>
                  <dd>{shop.rating != null ? `${shop.rating.toFixed(1)} from ${shop.reviews != null ? fmtInt(shop.reviews) : "?"} reviews` : "—"}</dd>
                  <dt className="text-muted-foreground">Claimed</dt>
                  <dd>{shop.claimed == null ? "—" : shop.claimed ? "Yes" : "No"}</dd>
                  <dt className="text-muted-foreground">Google Maps</dt>
                  <dd>{shop.mapKeywords ? `top 10 for ${mapLine(shop)}` : "not in the top 10"}</dd>
                </dl>
              </Section>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

export function AreaShops({ project }: { project: Project }) {
  const cfg = normalizeArea(project.areaShops);
  const home = confirmedHome(project);
  const wide = useMediaQuery(TABLE_MEDIA);
  const [data, setData] = React.useState<AreaShopsResponse | null>(null);
  const [plan, setPlan] = React.useState<AreaPlanResponse | null>(null);
  const [error, setError] = React.useState("");
  const [msg, setMsg] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [onlyNew, setOnlyNew] = React.useState(false);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [cardSearch, setCardSearch] = React.useState("");
  const [n, setN] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    areaShops(project.id).then(
      (r) => alive && setData(r),
      (e) => alive && (setData(null), setError(e instanceof Error ? e.message : String(e))),
    );
    areaPlan(project.id).then((p) => alive && setPlan(p), () => {});
    return () => {
      alive = false;
    };
  }, [project.id, n, cfg.on]);

  async function save(next: typeof cfg) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { areaShops: next, updatedAt: Date.now() });
      setN((x) => x + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  // The second click of "Check now": first the free dry run (it tells us when the switch has not reached the server yet), then the paid pull.
  async function pull() {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      try {
        await areaPullEstimate(project.id);
      } catch (e) {
        throw new Error(/off for this client/i.test(String(e)) ? "Still syncing the switch to the server: try again in a few seconds." : e instanceof Error ? e.message : String(e));
      }
      const r = await areaPullNow(project.id);
      setMsg(`Found ${r.found} shop${r.found === 1 ? "" : "s"}${r.baseline ? " (the first check: the starting list; shops that appear later are flagged new)" : `, ${r.new} new`} · ${fmtMoney(r.costUsd)}.`);
      setN((x) => x + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function watch(domain: string) {
    const known = project.competitorDomains ?? [];
    if (known.includes(domain)) return;
    setError("");
    try {
      await db.project.update(project.id, { competitorDomains: [...known, domain], updatedAt: Date.now() });
      setN((x) => x + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // A shop that only came into range because the radius was widened is not a new shop (see newlyInRange).
  const all = React.useMemo(() => (data?.shops ?? []).map((s) => (s.isNew && newlyInRange(s, data?.pulls ?? []) ? { ...s, isNew: false } : s)), [data]);
  const shops = React.useMemo(() => all.filter((s) => !onlyNew || s.isNew), [all, onlyNew]);
  const q = cardSearch.trim().toLowerCase();
  const cardShops = q ? shops.filter((s) => `${s.title} ${s.domain ?? ""} ${s.category ?? ""}`.toLowerCase().includes(q)) : shops;
  const newCount = all.filter((s) => s.isNew).length;
  const columns = React.useMemo(() => makeColumns((d) => void watch(d)), [project.competitorDomains]); // eslint-disable-line react-hooks/exhaustive-deps
  const markers: PinMarker[] = [
    ...(home ? [{ id: "home", lat: home.lat, lng: home.lng, kind: "shop" as const, label: "Your shop" }] : []),
    ...shops
      .filter((s) => s.lat != null && s.lng != null)
      .slice(0, 150)
      .map((s) => ({
        id: s.cid,
        lat: s.lat as number,
        lng: s.lng as number,
        kind: "dot" as const,
        size: s.isNew ? 32 : 28,
        text: s.isNew ? "new" : s.mapKeywords ? String(s.mapKeywords) : "",
        color: s.isNew ? "hsl(var(--good))" : s.mapKeywords ? "hsl(var(--warning))" : "hsl(var(--muted-foreground))",
        label: `${s.title}${s.mapKeywords ? ` · in the map pack for ${s.mapKeywords} keyword${s.mapKeywords === 1 ? "" : "s"}` : ""}`,
      })),
  ];
  const sel = shops.find((s) => s.cid === picked) ?? null;
  const blocked = plan?.blocked;
  const checkCost = plan?.costMaxUsd ?? areaCostMax();

  return (
    <div className="space-y-6">
      <Card className="space-y-3 p-4" aria-labelledby="area-switch">
        <h3 id="area-switch" className="flex items-center gap-2 text-sm font-semibold">
          <Store className="h-5 w-5" aria-hidden /> All shops nearby
          <Chip variant={cfg.on ? "good" : "neutral"}>{cfg.on ? "On" : "Off"}</Chip>
        </h3>
        <p className="text-sm text-muted-foreground">
          Once a month, every business in the searched categories{plan?.categories.names.length ? ` (${plan.categories.names.slice(0, 6).join(", ")})` : ""} within {cfg.radiusKm} km of the shop: how far, how well rated, and which of them already rank in the Google Maps top 10. A shop that is not in the first list and shows up later is flagged <strong>new</strong>. Paid; off until you switch it on.
        </p>
        <p className="text-sm">
          A check costs <strong>at most {fmtMoney(checkCost)}</strong> ($0.012 for the search, $0.00036 for each of up to 150 shops), about {fmtMoney(areaCostPerMonth())} a month.
        </p>
        {!home || blocked?.code === "no-pin" ? <Note tone="warning">Needs the shop's pin: confirm it in Client → Location first; the search is centered on it.</Note> : null}
        <div className="flex flex-wrap items-end gap-2">
          {!cfg.on ? (
            <ConfirmCost label="Switch on" cost={`adds up to ${fmtMoney(areaCostPerMonth())} a month`} disabled={busy || !home} onConfirm={() => save({ ...cfg, on: true, since: Date.now() })} />
          ) : (
            <>
              <ConfirmCost label="Check now" cost={`up to ${fmtMoney(checkCost)}`} busy={busy} disabled={!home} onConfirm={pull} />
              <Field label="Radius">
                <Select value={cfg.radiusKm} disabled={busy} onChange={(e) => void save({ ...cfg, radiusKm: Number(e.target.value) })}>
                  {[...new Set([10, 25, 50, cfg.radiusKm ?? 25])].sort((a, b) => a - b).map((r) => (
                    <option key={r} value={r}>
                      {r} km
                    </option>
                  ))}
                </Select>
              </Field>
              <Button variant="ghost" disabled={busy} onClick={() => void save({ ...cfg, on: false })}>
                Switch off
              </Button>
            </>
          )}
        </div>
        {cfg.on && <p className="text-xs text-muted-foreground">{data?.lastPullAt ? `Last check ${fmtDateTime(data.lastPullAt)}${data.pulls[0] ? `: ${data.pulls[0].found} shops, ${fmtMoney(data.pulls[0].costUsd)}` : ""}.` : "Not checked yet: the first check happens within about 15 minutes, or press Check now."}</p>}
        {msg && <Note tone="good">{msg}</Note>}
        {error && <Note tone="bad">That didn't work. {error}</Note>}
      </Card>

      {!data ? (
        error ? null : <TableFrame rows={0} loading>{null}</TableFrame>
      ) : !data.shops.length ? (
        <EmptyState icon={MapPin} title="No shops stored yet" description={cfg.on ? "The switch is on; the first check fills this in." : `Switch “All shops nearby” on above (about ${fmtMoney(areaCostPerMonth())} a month at most) to see every competing shop within ${cfg.radiusKm} km of yours.`} />
      ) : (
        <Section
          title={`${fmtInt(data.shops.length)} shops within ${data.tracking.radiusKm} km`}
          description={`From the check of ${fmtDate(data.lastPullAt ?? Date.now())}${data.firstPullAt && data.firstPullAt !== data.lastPullAt ? `; “new” means not in the first list (${fmtDateTime(data.firstPullAt)})` : ""}.`}
          actions={newCount > 0 ? <Chip variant="info">{newCount} new</Chip> : undefined}
        >
          {home && <PinMap center={home} zoom={11} height={MAP_H.section} fitKey={`${shops.length}|${onlyNew}`} markers={markers} onPick={(id) => setPicked(id === "home" ? null : id)} label="Every shop near yours" />}
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Colour key">
            <li className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-full bg-bad" />
              your shop
            </li>
            <li className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-full bg-good" />
              new
            </li>
            <li className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-full bg-warning" />
              in the Google Maps top 10 (the number is how many keywords)
            </li>
            <li className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-full bg-muted-foreground" />
              not in the top 10
            </li>
          </ul>
          <Toolbar left={<CheckRow checked={onlyNew} onChange={setOnlyNew} label="Only new" />} />
          {wide ? (
            <TableFrame rows={shops.length} density="twoLine" empty={{ icon: Store, title: "No new shops", description: "Every shop was in the first list." }}>
              <DataTable<AreaRow>
                data={shops}
                columns={columns}
                getRowId={(s) => s.cid}
                searchText={(s) => `${s.title} ${s.domain ?? ""} ${s.category ?? ""}`}
                searchPlaceholder="Search shops…"
                exportName="ranklens-shops-nearby"
                density="twoLine"
                totalCount={all.length}
                onRowClick={(s) => setPicked(s.cid)}
              />
            </TableFrame>
          ) : (
            <div className="space-y-2">
              <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search shops…" className="sm:max-w-none" />
              <PhoneCards
              rows={cardShops}
              getId={(s) => s.cid}
              title={(s) => <NameCell s={s} />}
              stats={(s) => [
                { label: "Rating", value: s.rating != null ? s.rating.toFixed(1) : "—" },
                { label: "Reviews", value: s.reviews != null ? fmtInt(s.reviews) : "—" },
                { label: "Away", value: s.km != null ? `${s.km} km` : "—" },
                { label: "In the Google Maps top 10", value: mapLine(s) },
              ]}
              onOpen={(s) => setPicked(s.cid)}
              empty={q ? `No shop matches “${cardSearch}”.` : "No new shops."}
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">Click a row to open the shop.</p>
        </Section>
      )}
      <ShopSheet shop={sel} onWatch={(d) => void watch(d)} onClose={() => setPicked(null)} />
    </div>
  );
}
