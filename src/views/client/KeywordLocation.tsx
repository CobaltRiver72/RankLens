// Client → Location → "Keyword location" (docs/PROMPT-SERP-TRACKER-REDESIGN.md, part 3): where this client's keywords are checked by
// default. Local (the city) is the default, pre-filled from the business address; the state or the whole country is a choice.
// New keywords are given it (lib/rank/roster.ts trackKeyword, the MCP's add_tracked_keyword); keywords that already have a location
// keep theirs. After a save it offers, in one click each, to give it to the keywords with no location and to move the keywords that
// were on the old default. Saving spends nothing.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { MapPinned } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { locationLabel } from "@/lib/serp/location";
import { addressLocation, clientKeywordLocation, resolveKeywordLocation, samePlace, stateOf, type KeywordScope } from "@/lib/rank/keywordLocation";
import { LOCATION_COST_NOTE } from "@/views/rank/KeywordLocation";
import { cn } from "@/lib/utils";

const SCOPES: { s: KeywordScope; label: string; hint: string }[] = [
  { s: "local", label: "Local (city)", hint: "the default: service keywords bring leads only from local searches" },
  { s: "state", label: "State", hint: "the whole state" },
  { s: "nationwide", label: "Nationwide", hint: "the whole country" },
];

export function KeywordLocationSetting({ project }: { project: Project }) {
  const saved = project.keywordLocation ?? null;
  const resolvedNow = clientKeywordLocation(project);
  const address = addressLocation(project.business);
  const [scope, setScope] = React.useState<KeywordScope>(saved?.scope ?? "local");
  const [city, setCity] = React.useState(saved?.scope === "local" ? saved.place ?? "" : resolvedNow?.scope === "local" ? resolvedNow.location : address ?? "");
  const [state, setState] = React.useState(saved?.scope === "state" ? saved.place ?? "" : stateOf(resolvedNow?.location ?? address) ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [note, setNote] = React.useState("");
  // The default before the last save, so its keywords can be moved to the new one.
  const [movedFrom, setMovedFrom] = React.useState<string | null>(null);
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(project.id).filter((k) => k.status === "active").toArray(), [project.id]);

  const savedKey = JSON.stringify(saved);
  React.useEffect(() => {
    setScope(saved?.scope ?? "local");
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, savedKey]);

  const setting = { scope, place: scope === "local" ? city.trim() : scope === "state" ? state.trim() : undefined };
  const r = resolveKeywordLocation(setting, project.business);
  const dirty = JSON.stringify({ scope: setting.scope, place: setting.place || undefined }) !== JSON.stringify({ scope: saved?.scope ?? "local", place: saved?.place || undefined }) || !saved;
  const noLocation = (tracked ?? []).filter((k) => !k.location);
  const onOld = movedFrom && resolvedNow ? (tracked ?? []).filter((k) => samePlace(k.location, movedFrom) && !samePlace(k.location, resolvedNow.location)) : [];

  async function save() {
    if (!r.ok) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      const before = resolvedNow?.location ?? null;
      await db.project.update(project.id, { keywordLocation: { scope, ...(setting.place ? { place: setting.place } : {}) }, updatedAt: Date.now() });
      setMovedFrom(before && !samePlace(before, r.value.location) ? before : null);
      setNote(`Saved: new keywords are checked ${scope === "nationwide" ? "across the whole country" : scope === "state" ? `across ${r.value.location}` : `in ${locationLabel(r.value.location)}`}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function give(list: { id: string }[], msg: string) {
    if (!resolvedNow) return;
    setBusy(true);
    try {
      const now = Date.now();
      await db.transaction("rw", db.trackedKeyword, async () => {
        for (const k of list) await db.trackedKeyword.update(k.id, { location: resolvedNow.location, updatedAt: now });
      });
      setNote(msg);
      setMovedFrom(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 shadow-soft" aria-label="Keyword location">
      <div>
        <h3 className="flex items-center gap-1.5 font-semibold leading-tight">
          <MapPinned className="h-4 w-4" aria-hidden /> Keyword location
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Where this client's keywords are checked on Google unless a keyword says otherwise. New keywords take it; a keyword's own location is set in its SERP Tracker panel.
        </p>
      </div>
      <div role="radiogroup" aria-label="Keyword location scope" className="space-y-1.5">
        {SCOPES.map((o) => (
          <label key={o.s} className="flex flex-wrap items-center gap-2 text-sm">
            <input type="radio" name={`kwloc-${project.id}`} className="h-4 w-4" checked={scope === o.s} disabled={busy} onChange={() => (setScope(o.s), setError(""), setNote(""))} />
            <span className="font-medium">{o.label}</span>
            <span className="text-xs text-muted-foreground">{o.hint}</span>
            {o.s === "local" && scope === "local" && (
              <input value={city} onChange={(e) => setCity(e.target.value)} placeholder={address ?? "Wilmington, NC"} aria-label="City" className="h-8 w-52 max-w-full rounded-md border bg-background px-2 text-sm" />
            )}
            {o.s === "state" && scope === "state" && (
              <input value={state} onChange={(e) => setState(e.target.value)} placeholder="North Carolina" aria-label="State" className="h-8 w-44 max-w-full rounded-md border bg-background px-2 text-sm" />
            )}
          </label>
        ))}
      </div>
      <p className={cn("text-xs", r.ok ? "text-muted-foreground" : "text-destructive")} role={r.ok ? undefined : "alert"}>
        {r.ok ? (
          <>
            Checked in <strong className="text-foreground">{r.value.serp.locationName.replace(/,/g, ", ")}</strong>
            {r.value.scope === "local" && !saved && address && samePlace(r.value.location, address) ? " (from the business address)" : ""}.
          </>
        ) : (
          r.error
        )}
      </p>
      <p className="text-xs text-muted-foreground">{LOCATION_COST_NOTE}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || !r.ok || !dirty} onClick={() => void save()}>
          Save keyword location
        </Button>
        {!saved && resolvedNow && <span className="text-xs text-muted-foreground">Not saved yet: {locationLabel(resolvedNow.location)} from the business address is used until it is.</span>}
      </div>
      {resolvedNow && noLocation.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {noLocation.length} tracked keyword{noLocation.length === 1 ? " has" : "s have"} no location, so automatic checks skip {noLocation.length === 1 ? "it" : "them"}.
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void give(noLocation, `${noLocation.length} keyword${noLocation.length === 1 ? " is" : "s are"} now checked in ${locationLabel(resolvedNow.location)}.`)}>
            Use {locationLabel(resolvedNow.location)} for {noLocation.length}
          </Button>
        </div>
      )}
      {resolvedNow && onOld.length > 0 && movedFrom && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {onOld.length} keyword{onOld.length === 1 ? " is" : "s are"} still checked in {locationLabel(movedFrom)} (the old default).
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void give(onOld, `${onOld.length} keyword${onOld.length === 1 ? "" : "s"} moved to ${locationLabel(resolvedNow.location)}: each starts a new baseline in the change log.`)}>
            Move {onOld.length} to {locationLabel(resolvedNow.location)}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMovedFrom(null)}>
            Keep them
          </Button>
        </div>
      )}
      {note && <p className="text-xs text-emerald-700 dark:text-emerald-300">{note}</p>}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
