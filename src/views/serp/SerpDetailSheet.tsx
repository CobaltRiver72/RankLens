// ---------------------------------------------------------------------------
// SERP Explorer — check detail sidebar. Shows the raw SERP snapshot (organic +
// local_pack + anything else Google returned) for one keyword+location+device
// check, with the project's own domain highlighted inline. Mirrors the
// Section helper pattern already used in backlinks/DetailSheet.tsx and
// marketplace/VendorDetailSheet.tsx.
// ---------------------------------------------------------------------------

import * as React from "react";
import { isDomainMatch, type ListingIdentity } from "@/lib/serp/serpCheck";
import { lsaOf } from "@/lib/serp/lsa";
import type { SerpCheckRow } from "@/views/serp/columns";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { ResultLink } from "@/components/ResultLink";
import { keywordHistory, type MarketCheck } from "@/lib/market/client";
import { PinMap } from "@/components/PinMap";
import { Camera, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shotStatus, storeCheckId, takeShot, type ShotView } from "@/lib/shots/client";
import { CheckAgain } from "@/views/serp/CheckAgain";
import { checkCost, fmtUsd } from "@/lib/serp/balance";
import { footprintFor } from "@/lib/market/competitorMap";
import { useCompetitorMap } from "@/lib/market/useCompetitorMap";
import { CompetitorChips } from "@/views/market/Chips";

/** The kinds of result Google shows, in plain words (DataForSEO's own names are the fallback, spaced). */
const ITEM_WORDS: Record<string, string> = { organic: "Google result", local_pack: "Map pack", featured_snippet: "Featured snippet", people_also_ask: "People also ask", paid: "Ad", images: "Images", video: "Video", knowledge_graph: "Knowledge panel", top_stories: "Top stories", local_services: "Local Services Ads" };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t px-6 py-3 first:border-t-0">
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
    </div>
  );
}

/** A picture of this search (phase R, $0.004): shown if one was taken, otherwise offered with its cost and a second click. */
function ShotSection({ check }: { check: SerpCheckRow }) {
  const id = storeCheckId(check);
  const [state, setState] = React.useState<{ shot: ShotView | null; canTake: boolean; reason: string | null; costUsd: number } | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    let live = true;
    setState(null);
    setConfirming(false);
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
      setConfirming(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section title="Picture of this search">
      {state.shot ? (
        <a href={state.shot.url} target="_blank" rel="noreferrer noopener" className="block overflow-hidden rounded border" title="Open the picture">
          <img src={state.shot.url} alt={`Google's results for ${check.keyword}`} loading="lazy" className="max-h-48 w-full object-cover object-top" />
        </a>
      ) : state.canTake ? (
        <div className="flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <Button size="sm" disabled={busy} onClick={() => void take()}>
                {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />} Yes, spend ${state.costUsd.toFixed(3)}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
            </>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
              <Camera className="mr-1 h-4 w-4" aria-hidden /> Save a picture · ${state.costUsd.toFixed(3)}
            </Button>
          )}
          <span className="text-xs text-muted-foreground">Keeps how Google looked on that day, for the client report.</span>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No picture can be taken: {state.reason}.</p>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
    </Section>
  );
}

export function SerpDetailSheet({
  open,
  onOpenChange,
  check,
  projectDomain,
  identity,
  history = [],
  onPick,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  check: SerpCheckRow | null;
  projectDomain?: string;
  identity?: ListingIdentity;
  /** Every stored check of this same search (keyword, place, device), any order: the position history. */
  history?: SerpCheckRow[];
  /** Open another check of the history in this sheet. */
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
  if (!check) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent width="max-w-lg">
        <div className="border-b px-6 py-4 pr-12">
          <h3 className="truncate text-base font-semibold">{check.keyword}</h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {check.locationName} · {check.device === "mobile" ? "phone" : "computer"} · {new Date(check.checkedAt).toLocaleString()}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {(() => {
              const c = checkCost(check);
              return c.exact ? `This check cost ${fmtUsd(c.usd)} (DataForSEO's price).` : `This check cost about ${fmtUsd(c.usd)} (list price; DataForSEO's own price is kept from 13 Oct 2026).`;
            })()}
          </p>
          <div className="mt-2">
            <CheckAgain checks={[check]} />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto scrollbar-thin py-1">
          {check.error && (
            <Section title="Error">
              <p className="text-sm text-amber-700">{check.error}</p>
            </Section>
          )}

          {history.length > 1 && (
            <Section title={`Position history (${history.length} checks)`}>
              <ul className="divide-y rounded-md border text-xs">
                {[...history]
                  .sort((a, b) => b.checkedAt - a.checkedAt)
                  .map((h, i, all) => {
                    const prev = all[i + 1];
                    const o = h.domainMatch.organicPosition;
                    const po = prev?.domainMatch.organicPosition;
                    // Up is good: a smaller number than the check before it.
                    const move = o != null && po != null && o !== po ? po - o : null;
                    const depth = h.depth ?? 10;
                    return (
                      <li key={h.id}>
                        <button
                          type="button"
                          onClick={() => onPick?.(h)}
                          className={cn("flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-2 py-1.5 text-left hover:bg-muted/50", h.id === check.id && "bg-muted font-medium")}
                        >
                          <span className="w-32 shrink-0 tabular-nums text-muted-foreground">{new Date(h.checkedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                          <span className="tabular-nums">
                            {h.error ? "check failed" : o != null ? `Google #${o}` : `not in top ${depth}`}
                            {move != null && <span className={cn("ml-1", move > 0 ? "text-emerald-700" : "text-rose-700")}>{move > 0 ? `▲${move}` : `▼${-move}`}</span>}
                          </span>
                          <span className="tabular-nums text-muted-foreground">{h.error ? "" : h.domainMatch.localPackPosition != null ? `#${h.domainMatch.localPackPosition} in pack` : "not in pack"}</span>
                          {h.id === check.id && <span className="text-muted-foreground">· shown below</span>}
                        </button>
                      </li>
                    );
                  })}
              </ul>
              <p className="mt-1 text-[11px] text-muted-foreground">Every check is kept. Click one to see that day's results.</p>
            </Section>
          )}

          {setAside.length > 0 && (
            <Section title="Checks set aside">
              <ul className="space-y-1 text-xs">
                {[...setAside].reverse().map((c) => {
                  // A check that ran from another place than the one asked is the serious kind: say so in red.
                  const wrongPlace = /another place than the one asked/.test(c.suspect ?? "");
                  return (
                    <li key={c.id} role={wrongPlace ? "alert" : undefined} className={cn("rounded-md border p-2", wrongPlace ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-900")}>
                      <span className="font-medium">
                        {new Date(c.checkedAt).toLocaleString()}: {wrongPlace ? "Location didn't match: set aside" : "suspect check"}
                        {c.rechecked ? " (re-checked)" : ""}.
                      </span>{" "}
                      {c.suspect}. Kept, not used: the snapshot below is the last good check.
                      {c.checkUrl && (
                        <a href={c.checkUrl} target="_blank" rel="noreferrer noopener" className="ml-1 underline">
                          Open that search in Google
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          <Section title="Checked from">
            <p className="text-sm">
              {check.checkedFrom ? check.checkedFrom.label : `${check.locationName.split(",")[0]} (city center)`}
              {check.checkedFrom?.kind === "city-center" || !check.checkedFrom ? <span className="text-muted-foreground"> · the middle of the city, not an exact spot</span> : null}
            </p>
            {check.checkedFrom?.lat != null && check.checkedFrom?.lng != null && (
              <div className="mt-2">
                <PinMap center={{ lat: check.checkedFrom.lat, lng: check.checkedFrom.lng }} zoom={15} height={150} label={`Where this check was run from: ${check.checkedFrom.label}`} markers={[{ id: "from", lat: check.checkedFrom.lat, lng: check.checkedFrom.lng, label: check.checkedFrom.label }]} />
              </div>
            )}
            {check.checkUrl ? (
              <div className="mt-2 text-xs">
                <a href={check.checkUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline">
                  Open this search in Google <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
                <span className="block text-muted-foreground">Tip: open it in a private window, so your own history and location don't change what you see.</span>
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">No Google link was kept for this check (it was made before 6 Oct 2026).</p>
            )}
            {check.resultsCount != null && <p className="mt-1 text-xs text-muted-foreground">Google reported about {check.resultsCount.toLocaleString()} results{check.seDomain ? ` on ${check.seDomain}` : ""}.</p>}
          </Section>

          {!check.error && <ShotSection check={check} />}

          {lsa.shown && (
            <Section title="Local Services Ads">
              <p className="text-sm">{lsa.text}</p>
              {lsa.advertisers.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                  {lsa.advertisers.map((a, i) => (
                    <li key={i} className={cn("[overflow-wrap:anywhere]", a.mine && "font-medium text-emerald-700")}>
                      {a.name}
                      {a.rating != null ? ` · ★ ${a.rating}${a.votes != null ? ` (${a.votes})` : ""}` : ""}
                      {a.mine ? " · you" : ""}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-[11px] text-muted-foreground">Read free from every Google check. These are paid ads, so a competitor listed here is buying the leads you want.</p>
            </Section>
          )}

          <Section title={`What Google showed (${check.items.length} element${check.items.length === 1 ? "" : "s"})`}>
            {check.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {check.error ? "No snapshot — the check failed." : "Google returned no elements for this keyword+location."}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {check.items.map((it, i) => {
                  const mine = isDomainMatch(it, projectDomain, identity);
                  return (
                    <li
                      key={i}
                      className={cn(
                        "rounded-lg border p-2 text-sm",
                        mine && "border-emerald-400 bg-emerald-50",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant={it.type === "local_pack" ? "default" : "outline"}>{ITEM_WORDS[it.type] ?? it.type.replace(/_/g, " ")}</Badge>
                        <span className="text-xs text-muted-foreground">
                          {/* Organic results by their organic rank (rank_group), the same number the
                              table shows; everything else by its place on the page. */}
                          {it.type === "local_pack"
                            ? `#${it.rankGroup ?? "—"} in the map pack`
                            : it.type === "organic"
                              ? `#${it.rankGroup ?? it.rankAbsolute ?? "—"}`
                              : `#${it.rankAbsolute ?? it.rankGroup ?? "—"} on page`}
                        </span>
                      </div>
                      <div className="mt-1 font-medium [overflow-wrap:anywhere]">{it.title || it.domain || it.url || "—"}</div>
                      {/* The full address of the page that ranks, clickable (opens in a new tab). */}
                      {(it.url || it.domain) && <ResultLink url={it.url} domain={it.domain} className="mt-0.5" />}
                      {it.description && <div className="mt-0.5 truncate text-xs text-muted-foreground">{it.description}</div>}
                      {it.phone && <div className="text-xs text-muted-foreground">{it.phone}</div>}
                      {it.ratingValue != null && (
                        <div className="text-xs text-muted-foreground">
                          ★ {it.ratingValue} ({it.ratingVotes ?? 0})
                        </div>
                      )}
                      {mine && <div className="mt-1 text-xs font-medium text-emerald-700">This is you</div>}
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
