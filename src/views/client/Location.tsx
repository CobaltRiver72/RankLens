// Client → Location: the shop's pin, where rankings are checked from (docs/LOCAL-AND-AI-PLAN.md, phase L0).
//
// A typed city puts Google "somewhere in Naples"; the pin puts it at the shop. The pin comes from the client's own
// Google listing (found in the map checks we already store, free), and it only counts once the USER confirms it here:
// until then checks keep using the city, and this page says so.

import * as React from "react";
import { Check, Loader2, MapPin, Move, Search } from "lucide-react";
import type { Project } from "@/lib/db";
import { db } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { PinMap, type PinMarker } from "@/components/PinMap";
import { findListing, findListingEstimate, ownListings, type OwnListing } from "@/lib/market/client";
import { toSerpLocation } from "@/lib/serp/location";
import { validPoint, type HomePoint } from "@/lib/serp/point";
import { projectDomain } from "@/lib/projectDomain";
import { cn } from "@/lib/utils";

const usd = (n: number) => `$${n < 0.01 ? n.toFixed(4) : n.toFixed(2)}`;
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function cityOf(p: Project): string | null {
  const b = p.business;
  if (b?.addressLocality) return b.addressRegion ? `${b.addressLocality}, ${b.addressRegion}` : b.addressLocality;
  return null;
}

export function Location({ project }: { project: Project }) {
  const home = project.homePoint ?? null;
  const city = cityOf(project);
  const who = React.useMemo(
    () => ({ domain: projectDomain(project) ?? undefined, names: [...new Set([project.business?.gmbName, project.business?.legalName, project.name].filter((n): n is string => !!n))] }),
    [project],
  );
  const [listings, setListings] = React.useState<OwnListing[] | null>(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [moving, setMoving] = React.useState<{ lat: number; lng: number } | null>(null);
  const [picking, setPicking] = React.useState(false);
  const [findCost, setFindCost] = React.useState<number | null>(null);
  const [manual, setManual] = React.useState({ lat: "", lng: "" });

  const load = React.useCallback(async () => {
    try {
      setListings(await ownListings(project.id, who));
    } catch (e) {
      setListings([]);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [project.id, who]);
  React.useEffect(() => {
    void load();
  }, [load]);

  async function save(next: HomePoint | undefined) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { homePoint: next, updatedAt: Date.now() });
      setMoving(null);
      setPicking(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const fromListing = (l: OwnListing): HomePoint => ({ lat: l.lat, lng: l.lng, ...(l.cid ? { cid: l.cid } : {}), ...(l.placeId ? { placeId: l.placeId } : {}), title: l.title, ...(l.address ? { address: l.address } : {}), source: "gbp" });

  const suggestion = home ?? (listings && listings[0] ? fromListing(listings[0]) : null);
  const confirmed = !!home?.confirmedAt;

  async function askFind() {
    setError("");
    const loc = city ? toSerpLocation(city) : null;
    if (!loc) return setError("Add the shop's city and state under Business first: the search needs them.");
    try {
      setFindCost(await findListingEstimate(project.id, who, `${who.names[0]} ${project.business?.addressLocality ?? ""}`.trim(), loc.locationName));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function doFind() {
    const loc = city ? toSerpLocation(city) : null;
    if (!loc) return;
    setBusy(true);
    setError("");
    try {
      const r = await findListing(project.id, who, `${who.names[0]} ${project.business?.addressLocality ?? ""}`.trim(), loc.locationName);
      setListings(r.listings);
      setFindCost(null);
      if (!r.listings.length) setError(`Google Maps returned ${r.businesses} businesses and none looked like this one. Place the pin by hand below.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const center = moving ?? (suggestion ? { lat: suggestion.lat, lng: suggestion.lng } : null);
  const markers: PinMarker[] = [];
  if (center) markers.push({ id: "shop", lat: center.lat, lng: center.lng, label: suggestion?.title ?? "Shop", kind: "shop", draggable: !!moving });
  if (picking) for (const l of listings ?? []) markers.push({ id: `l:${l.cid ?? l.placeId ?? l.title}`, lat: l.lat, lng: l.lng, label: l.title, kind: "other" });

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 shadow-soft">
      <div>
        <h3 className="flex items-center gap-1.5 font-semibold leading-tight">
          <MapPin className="h-4 w-4" aria-hidden /> Where rankings are checked from
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Google shows different results a mile apart. The shop's pin makes every check run from the shop itself instead of the middle of {city ?? "the city"}.
        </p>
      </div>

      {!confirmed && (
        <div role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          Rankings are checked from the middle of {city ?? "the city"}. Confirm your shop's pin for exact results.
        </div>
      )}

      {center ? (
        <>
          <PinMap
            center={center}
            zoom={16}
            markers={markers}
            label={`Map with the pin for ${project.name}`}
            onMove={(_id, p) => setMoving(validPoint(p.lat, p.lng))}
            onPick={(id) => {
              const l = (listings ?? []).find((x) => id === `l:${x.cid ?? x.placeId ?? x.title}`);
              if (l) void save(fromListing(l));
            }}
          />
          <div className="text-sm">
            {suggestion?.title && <div className="font-medium">{suggestion.title}</div>}
            {suggestion?.address && <div className="text-muted-foreground">{suggestion.address}</div>}
            <div className="text-xs text-muted-foreground">
              {confirmed
                ? `Confirmed ${day(home!.confirmedAt!)}${home!.source === "gbp" ? " · from your Google listing" : " · placed by hand"}.`
                : home
                  ? "Suggested, not confirmed yet."
                  : "Found from your Google listing."}
              {" "}
              {center.lat.toFixed(5)}, {center.lng.toFixed(5)}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {moving ? (
              <>
                <Button size="sm" disabled={busy} onClick={() => void save({ ...(home ?? suggestion!), ...moving, source: "manual", confirmedAt: undefined })}>
                  Save this position
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setMoving(null)}>
                  Cancel
                </Button>
                <span className="text-xs text-muted-foreground">You'll confirm it after saving.</span>
              </>
            ) : (
              <>
                {!confirmed && suggestion && (
                  <Button size="sm" disabled={busy} onClick={() => void save({ ...suggestion, confirmedAt: Date.now() })}>
                    <Check className="mr-1 h-4 w-4" aria-hidden /> Confirm this is the shop
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setMoving({ lat: center.lat, lng: center.lng })}>
                  <Move className="mr-1 h-4 w-4" aria-hidden /> Move pin
                </Button>
                {(listings?.length ?? 0) > 0 && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setPicking((v) => !v)}>
                    Use another listing
                  </Button>
                )}
                {home && (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(undefined)}>
                    Stop using this pin
                  </Button>
                )}
              </>
            )}
          </div>
          {moving && <p className="text-xs text-muted-foreground">Drag the red pin to the shop's door, then save.</p>}
          {picking && <p className="text-xs text-muted-foreground">Click a grey dot on the map to use that listing.</p>}
        </>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {listings === null ? "Looking for your Google listing in the map checks already stored…" : "No Google listing for this business in the stored map checks yet."}
          </p>
          {listings !== null && (
            <div className="flex flex-wrap items-center gap-2">
              {findCost === null ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void askFind()}>
                  <Search className="mr-1 h-4 w-4" aria-hidden /> Find my listing
                </Button>
              ) : (
                <>
                  <span className="text-sm">One Google Maps check, about {usd(findCost)}.</span>
                  <Button size="sm" disabled={busy} onClick={() => void doFind()}>
                    {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />} Yes, look for it ({usd(findCost)})
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setFindCost(null)}>
                    Cancel
                  </Button>
                </>
              )}
            </div>
          )}
          {project.business?.latitude != null && project.business?.longitude != null && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                const pt = validPoint(project.business!.latitude, project.business!.longitude);
                if (pt) void save({ ...pt, source: "manual" });
              }}
            >
              Use the coordinates saved under Business
            </Button>
          )}
          <div className="flex flex-wrap items-end gap-2 text-sm">
            <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
              Latitude
              <input value={manual.lat} onChange={(e) => setManual((m) => ({ ...m, lat: e.target.value }))} inputMode="decimal" placeholder="26.1420" className="h-8 w-28 rounded-md border bg-background px-2 text-sm text-foreground" />
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
              Longitude
              <input value={manual.lng} onChange={(e) => setManual((m) => ({ ...m, lng: e.target.value }))} inputMode="decimal" placeholder="-81.7948" className="h-8 w-28 rounded-md border bg-background px-2 text-sm text-foreground" />
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !validPoint(manual.lat, manual.lng)}
              onClick={() => {
                const pt = validPoint(manual.lat, manual.lng);
                if (pt) void save({ ...pt, source: "manual" });
              }}
            >
              Place the pin
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className={cn("text-sm text-destructive")}>
          {error}
        </p>
      )}
    </section>
  );
}
