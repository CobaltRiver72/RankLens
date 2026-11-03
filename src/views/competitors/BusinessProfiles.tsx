// The Business profiles tab (docs/LOCAL-AND-AI-PLAN.md, phase L1): the client's Google Business Profile next to its main
// competitors', what to fix, and the per-client "GBP tracking" switch (paid, OFF until switched on, cost shown first).
//
// The comparison is FREE: it is built on the server from the map checks already stored (categories, rating, reviews, photos,
// claimed, hours), with their date. Review pace, reply rate and posting need GBP tracking; without it those columns are not
// shown, and the page says what switching it on would add and cost.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Building2, Check, MapPin, TriangleAlert, X } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { gbpCompare, gbpPlan, gbpRunEstimate, gbpRunNow, type GbpCompareResponse, type GbpPlanResponse } from "@/lib/gbp/client";
import type { ColumnKey, GbpRow } from "@/lib/gbp/compare";
import { DEFAULT_READ_CAP, REVIEWS_BACKFILL, lastProfileRead, normalizeTracking } from "@/lib/gbp/tracking";
import { reviewsCost, usd } from "@/lib/dataforseo/prices";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Segmented } from "@/components/ui/segmented";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { BusinessDrawer } from "@/views/competitors/BusinessDrawer";
import { GbpGap } from "@/views/competitors/GbpGap";
import { CategoryBySearch } from "@/views/competitors/CategoryBySearch";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtAgo, fmtDate, fmtMoney, fmtDateTime } from "@/lib/ui/format";
import { cn, fmtInt, fmtPct } from "@/lib/utils";

type Trails = GbpCompareResponse["table"]["trails"];

function sourceNote(r: GbpRow): string {
  return r.source === "profile" ? `Daily profile snapshot of ${r.asOf}` : `Map check of ${fmtDateTime(r.checkedAt)}`;
}

/** A number or word in the "you" row that trails most competitors is marked, and its title says so (and where the number is from). */
function Marked({ row, col, trails, title, children }: { row: GbpRow; col?: ColumnKey; trails: Trails; title?: string; children: React.ReactNode }) {
  const tinted = !!(row.isYou && col && trails[col]);
  const full = (tinted ? "You trail most competitors here. " : "") + (title ?? "");
  return (
    <span title={full || undefined} className={cn(tinted && "rounded-md bg-warning-soft px-1.5 py-0.5 text-warning")}>
      {children}
    </span>
  );
}

function NameCell({ r }: { r: GbpRow }) {
  return (
    <div className="min-w-0">
      <div className={cn("truncate", r.isYou ? "font-semibold" : "font-medium")} title={r.name}>
        {r.name}
      </div>
      <div className="truncate text-xs text-muted-foreground">{r.isYou ? "You" : `${r.mapKeywords} keyword${r.mapKeywords === 1 ? "" : "s"} in the Google Maps top 10`}</div>
    </div>
  );
}

function FixBox({ g }: { g: GbpCompareResponse }) {
  if (!g.table.you) return null;
  return (
    <Card className="space-y-3 p-4" aria-labelledby="gbp-fix">
      <h3 id="gbp-fix" className="flex items-center gap-2 text-sm font-semibold">
        <TriangleAlert className="h-5 w-5 text-warning" aria-hidden /> What to fix
      </h3>
      {g.fixes.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {g.table.competitors.length < 2 ? "Not enough competitors on Google Maps yet to compare with: it needs at least two." : "Nothing stands out: your profile is level with its competitors on everything compared here."}
        </p>
      ) : (
        <ul className="divide-y">
          {g.fixes.map((f) => (
            <li key={f.id} className="space-y-1 py-3 text-sm first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Chip variant={f.severity === "high" ? "bad" : "neutral"}>{f.severity === "high" ? "Fix first" : "Worth fixing"}</Chip>
                <span className="min-w-0 [overflow-wrap:anywhere]">{f.text}</span>
              </div>
              <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                {f.evidence.map((e) => (
                  <li key={e} className="[overflow-wrap:anywhere]">
                    {e}
                  </li>
                ))}
                <li>
                  Source: {f.source === "tracking" ? "GBP tracking" : "the map checks"}
                  {g.table.checkedAt && f.source === "maps check" ? `, ${fmtDateTime(g.table.checkedAt)}` : ""}
                </li>
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function makeColumns(trails: Trails, paid: boolean): ColumnDef<GbpRow, unknown>[] {
  const num = (id: string, header: string, label: string, size: number, get: (r: GbpRow) => number | null | undefined, col: ColumnKey, show: (r: GbpRow) => React.ReactNode, title?: (r: GbpRow) => string | undefined): ColumnDef<GbpRow, unknown> => ({
    id,
    header,
    size,
    accessorFn: (r) => get(r) ?? -1,
    cell: ({ row }) => (
      <Marked row={row.original} col={col} trails={trails} title={title?.(row.original)}>
        {show(row.original)}
      </Marked>
    ),
    meta: { label, align: "right", exportValue: (r: GbpRow) => get(r) ?? undefined } satisfies ColumnMetaRL,
  });
  return [
    {
      id: "name",
      header: "Business",
      size: COL_W.primary,
      accessorFn: (r) => r.name,
      cell: ({ row }) => <NameCell r={row.original} />,
      meta: { label: "Business" } satisfies ColumnMetaRL,
    },
    {
      id: "category",
      header: "Category",
      size: COL_W.text,
      accessorFn: (r) => r.primaryCategory ?? "",
      cell: ({ row }) => (
        <Marked row={row.original} col="categories" trails={trails} title={[row.original.primaryCategory, ...row.original.categories].filter(Boolean).join(", ") + ` · ${sourceNote(row.original)}`}>
          {row.original.primaryCategory ?? "—"}
          {row.original.categories.length > 0 && <span className="text-xs text-muted-foreground"> +{row.original.categories.length}</span>}
        </Marked>
      ),
      meta: { label: "Category" } satisfies ColumnMetaRL,
    },
    num("rating", "Rating", "Rating", COL_W.narrow, (r) => r.rating, "rating", (r) => (r.rating != null ? r.rating.toFixed(1) : "—"), sourceNote),
    num("reviews", "Reviews", "Reviews", COL_W.narrow, (r) => r.reviews, "reviews", (r) => (r.reviews != null ? fmtInt(r.reviews) : "—"), sourceNote),
    ...(paid
      ? [
          num("reviews30", "Last 30 d", "New reviews, last 30 days", COL_W.number, (r) => r.reviews30, "reviews30", (r) => (r.reviews30 != null ? fmtInt(r.reviews30) : "—"), (r) =>
            r.reviews30 != null ? `${r.reviews30} in 30 days, ${r.reviews90} in 90, from ${r.reviewsStored} reviews read` : "Not read yet",
          ),
          num("replied", "Replied", "Share of reviews replied to", COL_W.narrow, (r) => r.replyRate, "replyRate", (r) => fmtPct(r.replyRate, 0), (r) => (r.medianReplyHours != null ? `Median ${r.medianReplyHours} hours to reply` : undefined)),
        ]
      : []),
    num("photos", "Photos", "Photos", COL_W.narrow, (r) => r.photos, "photos", (r) => (r.photos != null ? fmtInt(r.photos) : "—"), sourceNote),
    ...(paid
      ? [num("posts30", "Posts 30 d", "Posts, last 30 days", COL_W.number, (r) => r.posts30, "posts30", (r) => (r.posts30 != null ? fmtInt(r.posts30) : "—"), (r) => (r.lastPostAt ? `Last post ${fmtDate(r.lastPostAt)}` : "No post read"))]
      : []),
    num("hours", "Hours", "Hours open a week", COL_W.narrow, (r) => r.hoursPerWeek, "hours", (r) => (r.hoursPerWeek != null ? r.hoursPerWeek : "—"), (r) => (r.openDays != null ? `Open ${r.openDays} days · ${sourceNote(r)}` : sourceNote(r))),
    {
      id: "claimed",
      header: "Claimed",
      size: COL_W.narrow,
      accessorFn: (r) => (r.claimed == null ? -1 : r.claimed ? 1 : 0),
      cell: ({ row }) => (
        <Marked row={row.original} col="claimed" trails={trails} title={sourceNote(row.original)}>
          {row.original.claimed == null ? "—" : row.original.claimed ? <Check className="inline h-4 w-4 text-good" aria-label="Claimed" /> : <X className="inline h-4 w-4 text-bad" aria-label="Not claimed" />}
        </Marked>
      ),
      meta: { label: "Claimed", align: "right", exportValue: (r: GbpRow) => (r.claimed == null ? undefined : r.claimed ? "yes" : "no") } satisfies ColumnMetaRL,
    },
  ];
}

function ProfilesTable({ g, onOpen }: { g: GbpCompareResponse; onOpen: (r: GbpRow) => void }) {
  const { table } = g;
  const wide = useMediaQuery(TABLE_MEDIA);
  const [q, setQ] = React.useState("");
  const columns = React.useMemo(() => makeColumns(table.trails, table.hasPaid), [table.trails, table.hasPaid]);
  const needle = q.trim().toLowerCase();
  const cards = needle ? table.rows.filter((r) => `${r.name} ${r.primaryCategory ?? ""}`.toLowerCase().includes(needle)) : table.rows;
  if (wide) {
    return (
      <TableFrame rows={table.rows.length} density="twoLine">
        <DataTable<GbpRow>
          data={table.rows}
          columns={columns}
          getRowId={(r) => r.key}
          searchText={(r) => `${r.name} ${r.primaryCategory ?? ""}`}
          searchPlaceholder="Search businesses…"
          exportName="ranklens-business-profiles"
          density="twoLine"
          onRowClick={onOpen}
        />
      </TableFrame>
    );
  }
  return (
    <div className="space-y-2">
      <SearchInput value={q} onChange={setQ} placeholder="Search businesses…" className="sm:max-w-none" />
      <PhoneCards
        rows={cards}
        getId={(r) => r.key}
        title={(r) => <NameCell r={r} />}
        stats={(r) => [
          { label: "Category", value: r.primaryCategory ?? "—" },
          { label: "Rating", value: r.rating != null ? r.rating.toFixed(1) : "—" },
          { label: "Reviews", value: r.reviews != null ? fmtInt(r.reviews) : "—" },
          { label: "Photos", value: r.photos != null ? fmtInt(r.photos) : "—" },
          ...(table.hasPaid
            ? [
                { label: "New reviews, 30 days", value: r.reviews30 != null ? fmtInt(r.reviews30) : "—" },
                { label: "Replied", value: fmtPct(r.replyRate, 0) },
                { label: "Posts, 30 days", value: r.posts30 != null ? fmtInt(r.posts30) : "—" },
              ]
            : []),
          { label: "Hours a week", value: r.hoursPerWeek != null ? r.hoursPerWeek : "—" },
          { label: "Claimed", value: r.claimed == null ? "—" : r.claimed ? "Yes" : "No" },
        ]}
        onOpen={onOpen}
        empty={`No business matches “${q}”.`}
      />
    </div>
  );
}

/** The "GBP tracking" switch: OFF until switched on, the monthly cost shown, a second click to spend. */
function Tracking({ project, g, onChanged }: { project: Project; g: GbpCompareResponse; onChanged: () => void }) {
  const live = normalizeTracking(project.gbpTracking);
  // A new switch reads the chosen map competitors only when any are chosen (no unrelated fill-ins); a switch already on keeps what it was agreed at.
  const [opts, setOpts] = React.useState<{ reviews: boolean; posts: boolean; backfill: boolean; list: "chosen" | "auto"; cap: number }>({
    reviews: live.reviews !== false,
    posts: live.posts !== false,
    backfill: !!live.backfill,
    list: live.on ? (live.list ?? "auto") : (g.mapCompetitorsChosen ?? 0) > 0 ? "chosen" : "auto",
    cap: live.businesses ?? DEFAULT_READ_CAP,
  });
  const [plan, setPlan] = React.useState<GbpPlanResponse | null>(null);
  const [runCost, setRunCost] = React.useState<{ costUsd: number; businesses: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState("");
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let alive = true;
    gbpPlan(project.id, { reviews: opts.reviews, posts: opts.posts, backfill: opts.backfill, list: opts.list, ...(opts.list === "chosen" ? { cap: opts.cap } : {}) }).then(
      (p) => alive && setPlan(p),
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [project.id, opts.reviews, opts.posts, opts.backfill, opts.list, opts.cap, g.asOf]);

  // What reading everything due now would cost: a free look-up (nothing is read), made when the button appears so the price is on it.
  React.useEffect(() => {
    setRunCost(null);
    if (!live.on || !g.hasMaps) return;
    let alive = true;
    gbpRunEstimate(project.id).then(
      (r) => alive && setRunCost({ costUsd: r.costUsd, businesses: r.businesses }),
      (e) => alive && setError(/off for this client/i.test(String(e)) ? "Still syncing the switch to the server: try again in a few seconds." : e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [project.id, live.on, g.hasMaps, g.asOf]);

  async function save(next: typeof live) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { gbpTracking: next, updatedAt: Date.now() });
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function run() {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const r = await gbpRunNow(project.id);
      setMsg(r.run ? `Read ${r.run.profile ?? 0} profiles, ${r.run.reviews ?? 0} review sets, ${r.run.posts ?? 0} post sets · ${fmtMoney(Number(r.run.costUsd ?? 0))}.` : "Nothing was read.");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const cost = plan?.cost;
  // Not the shops-nearby pull's row ("-|area"), which lives in the same table.
  const lastRead = lastProfileRead(g.runs);
  const changed = opts.reviews !== (live.reviews !== false) || opts.posts !== (live.posts !== false) || opts.backfill !== !!live.backfill || opts.list !== (live.list ?? "auto") || (opts.list === "chosen" && plan != null && plan.businesses.length !== (live.businesses ?? 0));
  // What is saved: the options, the explicit list (or its absence) and what the owner agrees to read at this price.
  const saved = (extra: Partial<typeof live>): typeof live => ({ ...live, reviews: opts.reviews, posts: opts.posts, backfill: opts.backfill, businesses: opts.list === "chosen" ? plan?.businesses.length ?? live.businesses : live.businesses, ...extra, ...(opts.list === "chosen" ? { list: "chosen" as const } : { list: undefined }) });
  const backfillOnce = plan && opts.reviews && opts.backfill ? usd(plan.businesses.length * reviewsCost(REVIEWS_BACKFILL)) : null;
  return (
    <Card className="space-y-3 p-4" aria-labelledby="gbp-tracking">
      <div className="min-w-0">
        <h3 id="gbp-tracking" className="flex items-center gap-2 text-sm font-semibold">
          <Building2 className="h-5 w-5" aria-hidden /> GBP tracking
          <Chip variant={live.on ? "good" : "neutral"}>{live.on ? "On" : "Off"}</Chip>
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Reads each competitor's Google Business Profile every day (what changed, and when), their newest reviews and replies, and their posts, so you can see review pace, who answers reviews, and who posts. Paid; off until you switch it on.
        </p>
      </div>

      {!g.hasMaps ? (
        <p className="text-sm text-muted-foreground">Needs the Google Maps checks first: switch on “Google Maps rank” in SERP Tracker → Tracking setup (about $0.0006 a check). They say which businesses to read.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <CheckRow checked={opts.reviews} disabled={busy} onChange={(v) => setOpts((o) => ({ ...o, reviews: v, backfill: v && o.backfill }))} label="Reviews (weekly)" />
            <CheckRow checked={opts.posts} disabled={busy} onChange={(v) => setOpts((o) => ({ ...o, posts: v }))} label="Posts (weekly)" />
            <CheckRow
              checked={opts.backfill && opts.reviews}
              disabled={busy || !opts.reviews}
              onChange={(v) => setOpts((o) => ({ ...o, backfill: v }))}
              label={`Also read the last ${REVIEWS_BACKFILL} reviews once${plan && opts.reviews ? ` (about ${fmtMoney(usd(plan.businesses.length * reviewsCost(REVIEWS_BACKFILL)))} once)` : ""}`}
            />
          </div>
          <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
            <CheckRow
              checked={opts.list === "chosen"}
              disabled={busy}
              onChange={(v) => setOpts((o) => ({ ...o, list: v ? "chosen" : "auto" }))}
              label={`Only the map competitors I chose${g.mapCompetitorsChosen ? ` (${g.mapCompetitorsChosen})` : ""}: no nearby fill-ins`}
            />
            {opts.list === "chosen" && (
              <Field label="Most businesses read" className="w-40">
                <Select size="sm" value={String(opts.cap)} disabled={busy} onChange={(e) => setOpts((o) => ({ ...o, cap: Number(e.target.value) }))}>
                  {[5, 8, 10, 15, 20, 25].map((n) => (
                    <option key={n} value={n}>
                      {n} (client included)
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          <p className="text-sm" aria-live="polite">
            {plan && cost ? (
              <>
                Would read <strong>{plan.businesses.length} business{plan.businesses.length === 1 ? "" : "es"}</strong> ({plan.businesses.slice(0, 4).map((b) => b.name).join(", ")}
                {plan.businesses.length > 4 ? `, +${plan.businesses.length - 4}` : ""}){plan.list === "chosen" ? ", only the map competitors you chose and the client" : plan.chosen ? `, ${plan.chosen} of them map competitors you chose for main keywords (read first)` : ""}{plan.list === "chosen" && (plan.chosenTotal ?? 0) > (plan.chosen ?? 0) ? `; the cap leaves ${(plan.chosenTotal ?? 0) - (plan.chosen ?? 0)} chosen out` : ""}: about <strong>{fmtMoney(cost.usd)} a month</strong> (profiles {fmtMoney(cost.profilesUsd)}
                {opts.reviews ? `, reviews ${fmtMoney(cost.reviewsUsd)}` : ""}
                {opts.posts ? `, posts ${fmtMoney(cost.postsUsd)}` : ""}). Inside the server's daily DataForSEO limit.
              </>
            ) : (
              "Working out the cost…"
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {live.on ? (
              <>
                {runCost == null ? (
                  <Button size="sm" variant="outline" disabled>
                    Check now · working out the cost…
                  </Button>
                ) : runCost.costUsd > 0 ? (
                  <ConfirmCost label="Check now" cost={`about ${fmtMoney(runCost.costUsd)}`} size="sm" variant="outline" busy={busy} onConfirm={run} />
                ) : (
                  <>
                    <Button size="sm" variant="outline" disabled>
                      Check now
                    </Button>
                    <span className="text-xs text-muted-foreground">Nothing is due right now: profiles are read daily, reviews and posts weekly.</span>
                  </>
                )}
                <ConfirmCost
                  label="Save options"
                  cost={cost ? `about ${fmtMoney(cost.usd)} a month, was ${fmtMoney(g.cost.usd)}${backfillOnce != null && !live.backfill ? `, plus about ${fmtMoney(backfillOnce)} once` : ""}` : undefined}
                  size="sm"
                  variant="outline"
                  disabled={busy || !plan || !changed}
                  onConfirm={() => save(saved({}))}
                />
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save({ ...live, on: false })}>
                  Switch off
                </Button>
              </>
            ) : (
              <ConfirmCost
                label="Switch on"
                cost={cost ? `about ${fmtMoney(cost.usd)} a month` : undefined}
                size="sm"
                disabled={busy || !plan || plan.businesses.length === 0}
                onConfirm={() => save(saved({ on: true, since: Date.now(), businesses: plan?.businesses.length }))}
              />
            )}
          </div>
          {live.on && g.wouldRead && g.wouldRead.businesses > g.trackedBusinesses.length && (
            <Note
              tone="warning"
              actions={
                <ConfirmCost
                  label={`Read all ${g.wouldRead.businesses}`}
                  cost={`about ${fmtMoney(g.wouldRead.cost.usd)} a month, was ${fmtMoney(g.cost.usd)}`}
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onConfirm={() => save(saved({ businesses: g.wouldRead!.businesses }))}
                />
              }
            >
              You chose map competitors, so reading all of them is <strong>{g.wouldRead.businesses} businesses</strong>, about <strong>{fmtMoney(g.wouldRead.cost.usd)} a month</strong> (now {g.trackedBusinesses.length}, {fmtMoney(g.cost.usd)}). It reads {g.trackedBusinesses.length} until you agree.
            </Note>
          )}
          {live.on && <p className="text-xs text-muted-foreground">{lastRead ? `Last read ${fmtAgo(lastRead)}.` : "Not read yet: the first read happens within about 15 minutes, or press Check now."}</p>}
        </>
      )}
      {msg && <Note tone="good">{msg}</Note>}
      {error && <Note tone="bad">That didn't work. {error}</Note>}
    </Card>
  );
}

export function BusinessProfiles({ project }: { project: Project }) {
  const [g, setG] = React.useState<(GbpCompareResponse & { ok: true }) | null>(null);
  const [error, setError] = React.useState("");
  const [open, setOpen] = React.useState<GbpRow | null>(null);
  const [n, setN] = React.useState(0);
  const [view, setView] = React.useState<"compare" | "gap" | "shown">("compare");

  React.useEffect(() => {
    let alive = true;
    setError("");
    gbpCompare(project.id).then(
      (r) => alive && setG(r),
      (e) => alive && (setG(null), setError(e instanceof Error ? e.message : String(e))),
    );
    return () => {
      alive = false;
    };
  }, [project.id, n]);

  if (error) return <EmptyState icon={Building2} title="Business profiles couldn't be read" description={`Reload to try again. (${error})`} />;
  if (!g) return <TableFrame rows={0} loading>{null}</TableFrame>;
  if (!g.hasMaps || !g.table.rows.length) {
    return (
      <div className="space-y-6">
        <EmptyState icon={MapPin} title="No Google Maps checks stored yet" description="This tab compares your Google Business Profile with your competitors' using the Google Maps checks. Switch on “Google Maps rank” in SERP Tracker → Tracking setup (about $0.0006 a check, $0.07 a month for 4 keywords) and it fills in after the first check." />
        <Tracking project={project} g={g} onChanged={() => setN((x) => x + 1)} />
      </div>
    );
  }
  const you = g.table.you;
  const switcher = (
    <Segmented<"compare" | "gap" | "shown"> value={view} onChange={setView} options={[{ value: "compare", label: "Compare" }, { value: "gap", label: "Gap by keyword" }, { value: "shown", label: "Shown as" }]} size="default" label="Business profiles view" />
  );
  if (view === "gap") {
    return (
      <div className="space-y-6">
        {switcher}
        <GbpGap project={project} />
        <Tracking project={project} g={g} onChanged={() => setN((x) => x + 1)} />
      </div>
    );
  }
  if (view === "shown") {
    return (
      <div className="space-y-6">
        {switcher}
        <CategoryBySearch project={project} />
      </div>
    );
  }
  const competitors = g.table.rows.length - (you ? 1 : 0);
  return (
    <div className="space-y-6">
      {switcher}
      {!you && (
        <Note tone="warning">Your own listing isn't in the stored map checks yet (it has to rank in the Google Maps top 20 for one of the keywords). Confirm the shop's pin under Client → Location, or wait for a check where you appear.</Note>
      )}
      <FixBox g={g} />
      <Section
        title="You and your main competitors"
        description={`${competitors} competitor${competitors === 1 ? "" : "s"}: the businesses in both Google's and Google Maps' top 10, then the busiest on Google Maps. Numbers are from the map checks of ${g.table.checkedAt ? fmtDateTime(g.table.checkedAt) : "—"}${g.table.hasPaid ? ", with daily profile snapshots and weekly reviews and posts where GBP tracking has read them" : ""}. Hover a number for its source.`}
      >
        <ProfilesTable g={g} onOpen={setOpen} />
        <p className="text-xs text-muted-foreground">
          Click a business to open its profile.{!g.table.hasPaid ? " Review pace, reply rate and posting come with GBP tracking, which is off." : ""}
        </p>
      </Section>
      <Tracking project={project} g={g} onChanged={() => setN((x) => x + 1)} />
      <BusinessDrawer project={project} row={open} you={you} tracking={g.tracking} onClose={() => setOpen(null)} />
    </div>
  );
}
