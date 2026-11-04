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
import { Card } from "@/components/ui/card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PinMap, type PinMarker } from "@/components/PinMap";
import { findListing, findListingEstimate, ownListings, type OwnListing } from "@/lib/market/client";
import { toSerpLocation } from "@/lib/serp/location";
import { validPoint, type HomePoint } from "@/lib/serp/point";
import { projectDomain } from "@/lib/projectDomain";
import { fmtDate, fmtMoney } from "@/lib/ui/format";
import { ICON } from "@/lib/ui/sizes";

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
  const whoRef = React.useRef(who);
  whoRef.current = who;
  const [listings, setListings] = React.useState<OwnListing[] | null>(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [moving, setMoving] = React.useState<{ lat: number; lng: number } | null>(null);
  const [picking, setPicking] = React.useState(false);
  const [findCost, setFindCost] = React.useState<number | null>(null);
  const [findFailed, setFindFailed] = React.useState(false);
  const [manual, setManual] = React.useState({ lat: "", lng: "" });

  // The stored map checks for this client. A slower answer for a client you have already left is ignored.
  React.useEffect(() => {
    let alive = true;
    ownListings(project.id, who)
      .then((l) => alive && setListings(l))
      .catch(() => {
        if (!alive) return;
        setListings([]);
        setError("Couldn't read the stored map checks. Reload to try again.");
      });
    return () => {
      alive = false;
    };
  }, [project.id, who]);

  async function save(next: HomePoint | undefined) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { homePoint: next, updatedAt: Date.now() });
      setMoving(null);
      setPicking(false);
    } catch {
      setError("Couldn't save the pin. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const fromListing = (l: OwnListing): HomePoint => ({ lat: l.lat, lng: l.lng, ...(l.cid ? { cid: l.cid } : {}), ...(l.placeId ? { placeId: l.placeId } : {}), title: l.title, ...(l.address ? { address: l.address } : {}), source: "gbp" });

  const suggestion = home ?? (listings && listings[0] ? fromListing(listings[0]) : null);
  const confirmed = !!home?.confirmedAt;

  const loc = city ? toSerpLocation(city) : null;
  const findQuery = `${who.names[0]} ${project.business?.addressLocality ?? ""}`.trim();
  async function doFind() {
    if (!loc) return;
    setBusy(true);
    setError("");
    try {
      const r = await findListing(project.id, who, findQuery, loc.locationName);
      setListings(r.listings);
      if (!r.listings.length) setError(`Google Maps returned ${r.businesses} businesses and none looked like this one. Place the pin by hand below.`);
    } catch {
      setError("Couldn't look for the listing. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  const center = moving ?? (suggestion ? { lat: suggestion.lat, lng: suggestion.lng } : null);
  const markers: PinMarker[] = [];
  if (center) markers.push({ id: "shop", lat: center.lat, lng: center.lng, label: suggestion?.title ?? "Shop", kind: "shop", draggable: !!moving });
  if (picking) for (const l of listings ?? []) markers.push({ id: `l:${l.cid ?? l.placeId ?? l.title}`, lat: l.lat, lng: l.lng, label: l.title, kind: "other" });

  // The price of looking for the listing is worked out when the button appears (a free preview), so the button can say it.
  const wantsFind = listings !== null && !center && !!loc;
  const locName = loc?.locationName ?? "";
  React.useEffect(() => {
    if (!wantsFind) return;
    let alive = true;
    setFindCost(null);
    setFindFailed(false);
    findListingEstimate(project.id, whoRef.current, findQuery, locName)
      .then((c) => alive && setFindCost(c))
      .catch(() => alive && setFindFailed(true));
    return () => {
      alive = false;
    };
  }, [wantsFind, project.id, findQuery, locName]);

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <MapPin className={ICON.card} aria-hidden /> Where rankings are checked from
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Google shows different results a mile apart. The shop's pin makes the map pack and the map grid run from the shop itself instead of the middle of {city ?? "the city"}. Where the ordinary Google checks run from is the Check location below.
        </p>
      </div>

      {!confirmed && <Note tone="warning">The map pack and the map grid are checked from the middle of {city ?? "the city"}. Confirm your shop's pin for exact results.</Note>}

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
                ? `Confirmed ${fmtDate(home!.confirmedAt!)}${home!.source === "gbp" ? " · from your Google listing" : " · placed by hand"}.`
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
                <Button disabled={busy} onClick={() => void save({ ...(home ?? suggestion!), ...moving, source: "manual", confirmedAt: undefined })}>
                  Save this position
                </Button>
                <Button variant="ghost" onClick={() => setMoving(null)}>
                  Cancel
                </Button>
                <span className="text-xs text-muted-foreground">You'll confirm it after saving.</span>
              </>
            ) : (
              <>
                {!confirmed && suggestion && (
                  <Button disabled={busy} onClick={() => void save({ ...suggestion, confirmedAt: Date.now() })}>
                    <Check aria-hidden /> Confirm this is the shop
                  </Button>
                )}
                <Button variant="outline" disabled={busy} onClick={() => setMoving({ lat: center.lat, lng: center.lng })}>
                  <Move aria-hidden /> Move pin
                </Button>
                {(listings?.length ?? 0) > 0 && (
                  <Button variant="outline" disabled={busy} onClick={() => setPicking((v) => !v)}>
                    Use another listing
                  </Button>
                )}
                {home && (
                  <Button variant="ghost" disabled={busy} onClick={() => void save(undefined)}>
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
              {!loc ? (
                <>
                  <Button variant="outline" disabled>
                    <Search aria-hidden /> Find my listing
                  </Button>
                  <span className="text-xs text-muted-foreground">Add the shop's city and state under Business first: the search needs them.</span>
                </>
              ) : findCost !== null ? (
                <>
                  <ConfirmCost variant="outline" icon={<Search aria-hidden />} label="Find my listing" cost={`about ${fmtMoney(findCost)}`} busy={busy} onConfirm={doFind} />
                  <span className="text-xs text-muted-foreground">One Google Maps check.</span>
                </>
              ) : (
                <Button variant="outline" disabled>
                  {findFailed ? <Search aria-hidden /> : <Loader2 className="animate-spin" aria-hidden />} Find my listing
                  {findFailed ? "" : " · working out the cost…"}
                </Button>
              )}
            </div>
          )}
          {project.business?.latitude != null && project.business?.longitude != null && (
            <Button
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
          <div className="grid max-w-md gap-3 sm:grid-cols-2">
            <Field label="Latitude">
              <Input value={manual.lat} onChange={(e) => setManual((m) => ({ ...m, lat: e.target.value }))} inputMode="decimal" placeholder="26.1420" />
            </Field>
            <Field label="Longitude">
              <Input value={manual.lng} onChange={(e) => setManual((m) => ({ ...m, lng: e.target.value }))} inputMode="decimal" placeholder="-81.7948" />
            </Field>
          </div>
          <Button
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
      )}

      {findFailed && !center && listings !== null && <Note tone="warning">Couldn't work out the price of the search. Reload to try again.</Note>}
      {error && <Note tone="bad">{error}</Note>}
    </Card>
  );
}
