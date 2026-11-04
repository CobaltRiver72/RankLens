// ---------------------------------------------------------------------------
// SERP Explorer — check detail sidebar. Shows the raw SERP snapshot (organic +
// local_pack + anything else Google returned) for one keyword+location+device
// check, with the project's own domain highlighted inline. Its parts are the
// shared Section (docs/DESIGN-SYSTEM.md §13); it also lists every check of the
// search (the position history) and carries the paid "Check again" for it.
// ---------------------------------------------------------------------------

import * as React from "react";
import { isDomainMatch, matchDomainInItems, type ListingIdentity } from "@/lib/serp/serpCheck";
import { lsaOf } from "@/lib/serp/lsa";
import type { SerpCheckRow } from "@/views/serp/columns";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { MoveMark } from "@/components/ui/move";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { cn, fmtInt } from "@/lib/utils";
import { ResultLink } from "@/components/ResultLink";
import { keywordHistory, type MarketCheck } from "@/lib/market/client";
import { PinMap } from "@/components/PinMap";
import { Camera, ExternalLink } from "lucide-react";
import { shotStatus, storeCheckId, takeShot, type ShotView } from "@/lib/shots/client";
import { CheckAgain, CheckDeeper } from "@/views/serp/CheckAgain";
import { checkCost } from "@/lib/serp/balance";
import { newerCheckOf } from "@/lib/serp/groups";
import { MAP_H } from "@/lib/ui/sizes";
import { fmtMoney } from "@/lib/ui/format";
import { DeviceMark, deviceWord, fmtWhen, placeWords } from "@/views/serp/shared";
import { GoogleResult, PackResult } from "@/views/serp/columns";
import { footprintFor } from "@/lib/market/competitorMap";
import { useCompetitorMap } from "@/lib/market/useCompetitorMap";
import { CompetitorChips } from "@/views/market/Chips";

/** The newest check of a list (a good one before a failed one), or null. */
const newestOf = (rows: readonly SerpCheckRow[]): SerpCheckRow | null => [...rows].sort((a, b) => Number(!!a.error) - Number(!!b.error) || b.checkedAt - a.checkedAt)[0] ?? null;

/** The kinds of result Google shows, in plain words (DataForSEO's own names are the fallback, spaced). */
const ITEM_WORDS: Record<string, string> = { organic: "Google result", local_pack: "3-pack", featured_snippet: "Featured snippet", people_also_ask: "People also ask", paid: "Ad", images: "Images", video: "Video", knowledge_graph: "Knowledge panel", top_stories: "Top stories", local_services: "Local Services Ads" };

/** A picture of this search (phase R, $0.004): shown if one was taken, otherwise offered with its cost and a second click. */
function ShotSection({ check }: { check: SerpCheckRow }) {
  const id = storeCheckId(check);
  const [state, setState] = React.useState<{ shot: ShotView | null; canTake: boolean; reason: string | null; costUsd: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    let live = true;
    setState(null);
    setError("");
    shotStatus(check.projectId, id).then(
      (s) => live && setState(s),
      () => live && setState(null),
    );
    return () => {
      live = false;
    };
  }, [check.projectId, id]);
  // A hand-made check not copied into the server's store yet has nothing to offer here: say nothing.
  if (!state || (!state.shot && !state.canTake && /store yet/.test(state.reason ?? ""))) return null;
  async function take() {
    setBusy(true);
    setError("");
    try {
      const r = await takeShot(check.projectId, id, true);
      if (r.shot) setState({ shot: r.shot, canTake: false, reason: null, costUsd: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section title="Picture of this search">
      {state.shot ? (
        <a href={state.shot.url} target="_blank" rel="noreferrer noopener" className="block overflow-hidden rounded-lg border" title="Open the picture">
          <img src={state.shot.url} alt={`Google's results for ${check.keyword}`} loading="lazy" className="max-h-48 w-full object-cover object-top" />
        </a>
      ) : state.canTake ? (
        <div className="flex flex-wrap items-center gap-2">
          <ConfirmCost size="sm" variant="outline" icon={<Camera aria-hidden />} label="Save a picture" cost={`about ${fmtMoney(state.costUsd)}`} busy={busy} onConfirm={take} />
          <span className="text-xs text-muted-foreground">Keeps how Google looked on that day, for the client report.</span>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No picture can be taken: {state.reason}.</p>
      )}
      {error && <Note tone="bad">Couldn't save the picture: {error}</Note>}
    </Section>
  );
}

/**
 * One device's latest answer, as a card: its position, 3-pack, place and when it was checked. The two cards (computer, phone) sit side by
 * side and are never merged into one number; the open one is outlined and the other opens with a click.
 */
function DeviceCard({ device, check, active, onOpen }: { device: "desktop" | "mobile"; check: SerpCheckRow | null; active: boolean; onOpen: (r: SerpCheckRow) => void }) {
  const body = check ? (
    <>
      <div className="flex items-baseline gap-3 text-sm">
        <GoogleResult row={check} />
        <span className="text-xs">
          <PackResult row={check} />
        </span>
      </div>
      <div className="mt-1 truncate text-[11px] text-muted-foreground" title={check.locationName}>
        {placeWords(check.locationName)} · {fmtWhen(check.checkedAt)}
      </div>
    </>
  ) : (
    <p className="text-xs text-muted-foreground">Not checked on a {deviceWord(device)} yet. “Check again” checks both.</p>
  );
  const cls = cn("min-w-0 rounded-lg border p-2.5 text-left", active && "border-primary bg-primary/5");
  return check && !active ? (
    <button type="button" onClick={() => onOpen(check)} className={cn(cls, "hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")} aria-label={`Open the ${deviceWord(device)} check`}>
      <DeviceMark device={device} className="mb-1.5" />
      {body}
    </button>
  ) : (
    <div className={cls} aria-current={active ? "true" : undefined}>
      <DeviceMark device={device} className="mb-1.5" />
      {body}
    </div>
  );
}

export function SerpDetailSheet({
  open,
  onOpenChange,
  check,
  projectDomain,
  identity,
  history = [],
  otherDevice = [],
  onPick,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  check: SerpCheckRow | null;
  projectDomain?: string;
  identity?: ListingIdentity;
  /** Every stored check of this same search (keyword, place, device), any order: the position history. */
  history?: SerpCheckRow[];
  /** Every stored check of the same keyword and place on the OTHER device (any order): the sheet shows the computer and the phone side by side. */
  otherDevice?: SerpCheckRow[];
  /** Open another check (of the history, or the other device's newest) in this sheet. */
  onPick?: (row: SerpCheckRow) => void;
}) {
  const [setAside, setSetAside] = React.useState<Omit<MarketCheck, "previous">[]>([]);
  const pid = check?.projectId;
  const kw = check?.keyword;
  const loc = check?.locationName;
  React.useEffect(() => {
    setSetAside([]);
    if (!open || !pid || !kw) return;
    let live = true;
    keywordHistory(pid, kw, 60, loc).then(
      (cs) => live && setSetAside(cs.filter((c) => c.suspect && c.device === check?.device)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [open, pid, kw, loc, check?.device]);
  // Who each result is, across services (docs/MARKET-PLAN-2.md §1): a chip per service the business competes in.
  const { map } = useCompetitorMap(pid, open);
  const lsa = React.useMemo(() => lsaOf(check?.items, projectDomain, identity, check?.itemTypes), [check, projectDomain, identity]);
  // A check run from this sheet: when it is stored, the sheet shows IT, not the older check it was opened on.
  const [follow, setFollow] = React.useState(false);
  const shownId = check?.id;
  React.useEffect(() => setFollow(false), [open, check?.keyword, check?.locationName, check?.device]);
  React.useEffect(() => {
    if (!follow || !check) return;
    const newer = newerCheckOf(history, check);
    if (newer) {
      setFollow(false);
      onPick?.(newer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [follow, history, shownId]);
  if (!check) return null;
  // The shown check and the other device's newest: re-checking one checks both by default, and "deeper" looks at each device's own result.
  const bothChecks = [check, newestOf(otherDevice)].filter((c): c is SerpCheckRow => !!c);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent width="max-w-lg">
        <div className="border-b px-4 py-4 pr-12">
          <h3 className="truncate text-base font-semibold" title={check.keyword}>
            {check.keyword}
          </h3>
          {/* The computer and the phone, side by side, each with its own answer: never merged into one number. */}
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(["desktop", "mobile"] as const).map((d) => (
              <DeviceCard key={d} device={d} check={d === check.device ? check : newestOf(otherDevice.filter((r) => r.device === d))} active={d === check.device} onOpen={(r) => onPick?.(r)} />
            ))}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {(() => {
              const c = checkCost(check);
              return c.exact ? `This ${deviceWord(check.device)} check cost ${fmtMoney(c.usd)} (DataForSEO's price).` : `This ${deviceWord(check.device)} check cost about ${fmtMoney(c.usd)} (list price; DataForSEO's own price is kept from 13 Oct 2026).`;
            })()}
          </p>
          <div className="mt-2">
            <div className="flex flex-wrap items-center gap-2">
              <CheckAgain checks={bothChecks} onDone={() => setFollow(true)} />
              <CheckDeeper checks={bothChecks.map((c) => ({ ...c, domainMatch: matchDomainInItems(c.items, projectDomain, identity) }))} onDone={() => setFollow(true)} />
            </div>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-6 overflow-auto p-4 scrollbar-thin">
          {check.error && (
            <Section title="Why this check failed">
              <Note tone="bad">{check.error}</Note>
            </Section>
          )}

          {history.length > 1 && (
            <Section title={`Position history · ${deviceWord(check.device)} (${history.length} checks)`}>
              <ul className="divide-y rounded-lg border">
                {[...history]
                  .sort((a, b) => b.checkedAt - a.checkedAt)
                  .map((h, i, all) => {
                    const prev = all[i + 1];
                    const o = h.domainMatch.organicPosition;
                    const po = prev?.domainMatch.organicPosition;
                    // Up is good: a smaller number than the check before it.
                    const move = o != null && po != null && o !== po ? po - o : null;
                    const depth = h.depth ?? 10;
                    const cost = checkCost(h);
                    const here = h.id === check.id;
                    return (
                      <li key={h.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setFollow(false);
                            onPick?.(h);
                          }}
                          aria-current={here ? "true" : undefined}
                          className={cn("flex min-h-11 w-full min-w-0 items-center justify-between gap-3 px-3 py-1.5 text-left hover:bg-muted/50", here && "bg-muted")}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm tabular-nums">
                              {h.error ? <span className="text-warning">Check failed</span> : o != null ? `Google #${o}` : `Not in top ${depth}`}
                              <MoveMark places={move} />
                            </span>
                            <span className="block truncate text-[11px] text-muted-foreground">
                              {fmtWhen(h.checkedAt)} · top {depth} · {cost.exact ? "" : "~"}
                              {fmtMoney(cost.usd)}
                              {here ? " · shown below" : ""}
                            </span>
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{h.error ? "—" : h.domainMatch.localPackPosition != null ? `#${h.domainMatch.localPackPosition} in pack` : "Not in pack"}</span>
                        </button>
                      </li>
                    );
                  })}
              </ul>
              <p className="text-xs text-muted-foreground">Every check is kept. Click one to see that day's results.</p>
            </Section>
          )}

          {setAside.length > 0 && (
            <Section title="Checks set aside">
              <ul className="space-y-2">
                {[...setAside].reverse().map((c) => {
                  // A check that ran from another place than the one asked is the serious kind: say so in red.
                  const wrongPlace = /another place than the one asked/.test(c.suspect ?? "");
                  return (
                    <li key={c.id}>
                      <Note tone={wrongPlace ? "bad" : "warning"}>
                        <span className="font-medium">
                          {fmtWhen(c.checkedAt)}: {wrongPlace ? "Location didn't match: set aside" : "suspect check"}
                          {c.rechecked ? " (re-checked)" : ""}.
                        </span>{" "}
                        {c.suspect}. Kept, not used: the snapshot below is the last good check.
                        {c.checkUrl && (
                          <a href={c.checkUrl} target="_blank" rel="noreferrer noopener" className="ml-1 underline">
                            Open that search in Google
                          </a>
                        )}
                      </Note>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          <Section title="Checked from">
            <p className="text-sm">
              {check.checkedFrom ? check.checkedFrom.label : `${check.locationName.split(",")[0]} (city center)`}
              <span className="text-muted-foreground">{checkedFromNote(check)}</span>
            </p>
            {usedPointNote(check) && <p className="text-xs text-muted-foreground">{usedPointNote(check)}</p>}
            {check.checkedFrom?.lat != null && check.checkedFrom?.lng != null && (
              <PinMap center={{ lat: check.checkedFrom.lat, lng: check.checkedFrom.lng }} zoom={15} height={MAP_H.panel} label={`Where this check was run from: ${check.checkedFrom.label}`} markers={[{ id: "from", lat: check.checkedFrom.lat, lng: check.checkedFrom.lng, label: check.checkedFrom.label }]} />
            )}
            {check.checkUrl ? (
              <div className="text-xs">
                <a href={check.checkUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline">
                  Open this search in Google <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
                <span className="block text-muted-foreground">Tip: open it in a private window, so your own history and location don't change what you see.</span>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No Google link was kept for this check (it was made before 6 Oct 2026).</p>
            )}
            {check.resultsCount != null && <p className="text-xs text-muted-foreground">Google reported about {fmtInt(check.resultsCount)} results{check.seDomain ? ` on ${check.seDomain}` : ""}.</p>}
          </Section>

          {!check.error && <ShotSection check={check} />}

          {lsa.shown && (
            <Section title="Local Services Ads">
              <p className="text-sm">{lsa.text}</p>
              {lsa.advertisers.length > 0 && (
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {lsa.advertisers.map((a, i) => (
                    <li key={i} className={cn("[overflow-wrap:anywhere]", a.mine && "font-medium text-good")}>
                      {a.name}
                      {a.rating != null ? ` · ★ ${a.rating}${a.votes != null ? ` (${a.votes})` : ""}` : ""}
                      {a.mine ? " · you" : ""}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">Read free from every SERP check. These are paid ads, so a competitor listed here is buying the leads you want.</p>
            </Section>
          )}

          <Section title={`What Google showed on a ${deviceWord(check.device)} (${check.items.length} element${check.items.length === 1 ? "" : "s"})`}>
            {check.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {check.error ? "No snapshot — the check failed." : "Google returned no elements for this keyword+location."}
              </p>
            ) : (
              <ul className="space-y-2">
                {check.items.map((it, i) => {
                  const mine = isDomainMatch(it, projectDomain, identity);
                  return (
                    <li key={i} className={cn("rounded-lg border p-3 text-sm", mine && "border-good/40 bg-good-soft")}>
                      <div className="flex flex-wrap items-center gap-2">
                        {/* An ordinary Google result is the usual one, so it carries no tag; anything else is named. */}
                        {it.type !== "organic" && <Chip variant={it.type === "local_pack" ? "info" : it.type === "paid" ? "ads" : "neutral"}>{ITEM_WORDS[it.type] ?? it.type.replace(/_/g, " ")}</Chip>}
                        <span className="text-xs text-muted-foreground">
                          {/* Organic results by their organic rank (rank_group), the same number the
                              table shows; everything else by its place on the page. */}
                          {it.type === "local_pack"
                            ? `#${it.rankGroup ?? "—"} in the 3-pack`
                            : it.type === "organic"
                              ? `#${it.rankGroup ?? it.rankAbsolute ?? "—"}`
                              : `#${it.rankAbsolute ?? it.rankGroup ?? "—"} on page`}
                        </span>
                      </div>
                      <div className="mt-1 font-medium [overflow-wrap:anywhere]">{it.title || it.domain || it.url || "—"}</div>
                      {/* The full address of the page that ranks, clickable (opens in a new tab). */}
                      {(it.url || it.domain) && <ResultLink url={it.url} domain={it.domain} className="mt-0.5" />}
                      {it.description && (
                        <div className="mt-0.5 truncate text-xs text-muted-foreground" title={it.description}>
                          {it.description}
                        </div>
                      )}
                      {it.phone && <div className="text-xs text-muted-foreground">{it.phone}</div>}
                      {it.ratingValue != null && (
                        <div className="text-xs text-muted-foreground">
                          ★ {it.ratingValue} ({it.ratingVotes ?? 0})
                        </div>
                      )}
                      {mine && <div className="mt-1 text-xs font-medium text-good">This is you</div>}
                      {!mine && (it.type === "organic" || it.type === "local_pack" || it.type === "maps") && (
                        <CompetitorChips tags={footprintFor(map, { domain: it.domain ?? it.url, cid: it.cid, name: it.title })?.tags} max={5} className="mt-1" />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** What the "Checked from" line says after the label: how Google was asked, in plain words. */
function checkedFromNote(check: { checkedFrom?: { kind?: string; fellBackFrom?: string } | null }): string {
  const k = check.checkedFrom?.kind;
  if (check.checkedFrom?.fellBackFrom === "zip") return " · the ZIP code was not in DataForSEO's list, so Google was asked about the city by name";
  if (k === "zip") return " · Google was asked about the shop's ZIP code";
  if (k === "city-name") return " · Google was asked about the city by name";
  if (k === "home" || k === "point" || k === "city") return " · an exact spot";
  return " · the middle of the city, not an exact spot";
}

/** The spot and radius DataForSEO says Google was given for this check (read from its check link): the proof of where it really ran. */
function usedPointNote(check: { usedLocation?: { point?: { lat: number; lng: number; radiusM?: number } } | null }): string | null {
  const p = check.usedLocation?.point;
  if (!p) return null;
  return `DataForSEO told Google ${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}${p.radiusM ? `, within about ${p.radiusM >= 1000 ? `${Math.round(p.radiusM / 100) / 10} km` : `${p.radiusM} m`}` : ""}.`;
}
