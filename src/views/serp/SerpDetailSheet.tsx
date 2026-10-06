// ---------------------------------------------------------------------------
// SERP Tracker — check detail sidebar. Shows the raw SERP snapshot (organic +
// local_pack + anything else Google returned) for one keyword+location+device
// check, with the project's own domain highlighted inline. Mirrors the
// Section helper pattern already used in backlinks/DetailSheet.tsx and
// marketplace/VendorDetailSheet.tsx.
// ---------------------------------------------------------------------------

import * as React from "react";
import { isDomainMatch, type ListingIdentity } from "@/lib/serp/serpCheck";
import type { SerpCheckRow } from "@/views/serp/columns";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { ResultLink } from "@/components/ResultLink";
import { keywordHistory, type MarketCheck } from "@/lib/market/client";
import { PinMap } from "@/components/PinMap";
import { ExternalLink } from "lucide-react";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t px-6 py-3 first:border-t-0">
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
    </div>
  );
}

export function SerpDetailSheet({
  open,
  onOpenChange,
  check,
  projectDomain,
  identity,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  check: SerpCheckRow | null;
  projectDomain?: string;
  identity?: ListingIdentity;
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
  if (!check) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent width="max-w-lg">
        <div className="border-b px-6 py-4 pr-12">
          <h3 className="truncate text-base font-semibold">{check.keyword}</h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {check.locationName} · {check.device} · {new Date(check.checkedAt).toLocaleString()}
          </p>
        </div>
        <div className="min-h-0 flex-1 overflow-auto scrollbar-thin py-1">
          {check.error && (
            <Section title="Error">
              <p className="text-sm text-amber-700">{check.error}</p>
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

          <Section title={`SERP snapshot (${check.items.length} element${check.items.length === 1 ? "" : "s"})`}>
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
                        <Badge variant={it.type === "local_pack" ? "default" : "outline"}>{it.type}</Badge>
                        <span className="text-xs text-muted-foreground">
                          {/* Organic results by their organic rank (rank_group), the same number the
                              table shows; everything else by its place on the page. */}
                          {it.type === "local_pack"
                            ? `#${it.rankGroup ?? "—"} in pack`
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
