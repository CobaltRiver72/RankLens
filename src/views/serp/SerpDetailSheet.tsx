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
                {[...setAside].reverse().map((c) => (
                  <li key={c.id} className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">
                    <span className="font-medium">{new Date(c.checkedAt).toLocaleString()}: suspect check{c.rechecked ? " (re-checked)" : ""}.</span> {c.suspect}. Kept, not used: the snapshot below is the last good check.
                  </li>
                ))}
              </ul>
            </Section>
          )}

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
