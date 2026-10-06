// Where one keyword is checked from (docs/LOCAL-AND-AI-PLAN.md, phase L0): the shop, another city's center, or a point.
// The default needs no choice: the shop's confirmed pin for "near me" searches and the client's own city, otherwise
// the city's center. Saved on the keyword; the next check runs from the new place, and the change log starts a new
// baseline there (positions from two places are not comparable).

import * as React from "react";
import { Loader2, MapPin } from "lucide-react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { geocode } from "@/lib/market/client";
import { checkedFromLabel, confirmedHome, resolveCheckPoint, validPoint, type CheckFrom } from "@/lib/serp/point";
import { Button } from "@/components/ui/button";

type Mode = "auto" | "home" | "city" | "point";

const modeOf = (k: TrackedKeyword): Mode => (k.checkFrom ? k.checkFrom.kind : "auto");

/** The chip: "Shop", "Estero center", "Naples (city center)". */
export function CheckedFromChip({ project, keyword }: { project: Project; keyword: TrackedKeyword }) {
  const r = resolveCheckPoint(project, keyword);
  return (
    <span
      className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-px text-[10px] font-medium text-foreground"
      title={r ? `Checked from ${r.label}: ${r.why}` : "Checked from the middle of the city. Confirm the shop's pin (Client → Location) for an exact spot."}
    >
      <MapPin className="h-3 w-3" aria-hidden />
      {checkedFromLabel(r, keyword.location)}
    </span>
  );
}

export function CheckedFromEditor({ project, keyword }: { project: Project; keyword: TrackedKeyword }) {
  const [mode, setMode] = React.useState<Mode>(modeOf(keyword));
  const [city, setCity] = React.useState("");
  const [found, setFound] = React.useState<{ lat: number; lng: number; label: string }[] | null>(null);
  const [pt, setPt] = React.useState({ lat: String(keyword.checkFrom?.lat ?? ""), lng: String(keyword.checkFrom?.lng ?? ""), label: keyword.checkFrom?.label ?? "" });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const home = confirmedHome(project);
  React.useEffect(() => {
    setMode(modeOf(keyword));
    setFound(null);
    setError("");
  }, [keyword.id, keyword.checkFrom?.kind, keyword.checkFrom?.lat, keyword.checkFrom?.lng]);

  async function save(next: CheckFrom | null) {
    setBusy(true);
    setError("");
    try {
      await db.trackedKeyword.update(keyword.id, { checkFrom: next ?? undefined, updatedAt: Date.now() });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function look() {
    setBusy(true);
    setError("");
    try {
      const r = await geocode(city);
      setFound(r);
      if (!r.length) setError(`No place found for "${city}". Try "Estero, FL", or enter a point.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <CheckedFromChip project={project} keyword={keyword} />
        <label className="sr-only" htmlFor={`from-${keyword.id}`}>
          Check this keyword from
        </label>
        <select
          id={`from-${keyword.id}`}
          value={mode}
          disabled={busy}
          onChange={(e) => {
            const m = e.target.value as Mode;
            setMode(m);
            if (m === "auto") void save(null);
            if (m === "home" && home) void save({ kind: "home", label: "Shop" });
          }}
          className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm"
        >
          <option value="auto">Automatic</option>
          <option value="home" disabled={!home}>
            The shop{home ? "" : " (confirm the pin first)"}
          </option>
          <option value="city">Another city's center…</option>
          <option value="point">A point I choose…</option>
        </select>
      </div>
      {mode === "auto" && (
        <p className="text-xs text-muted-foreground">
          The shop for “near me” searches and {project.business?.addressLocality ?? "the shop's own city"}; any other city from that city's center.
          {!home && " The shop's pin isn't confirmed yet, so every check uses the middle of the city."}
        </p>
      )}
      {mode === "city" && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Estero, FL" aria-label="City" className="h-8 w-44 rounded-md border bg-background px-2 text-sm" />
            <Button size="sm" variant="outline" disabled={busy || city.trim().length < 3} onClick={() => void look()}>
              {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />} Look up
            </Button>
          </div>
          {found?.map((f) => (
            <Button key={`${f.lat},${f.lng}`} size="sm" variant="ghost" className="block h-auto w-full whitespace-normal text-left" onClick={() => void save({ kind: "city", lat: f.lat, lng: f.lng, label: `${city.split(",")[0].trim()} center` })}>
              Use {f.label} ({f.lat.toFixed(4)}, {f.lng.toFixed(4)})
            </Button>
          ))}
        </div>
      )}
      {mode === "point" && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            Latitude
            <input value={pt.lat} onChange={(e) => setPt((p) => ({ ...p, lat: e.target.value }))} inputMode="decimal" className="h-8 w-28 rounded-md border bg-background px-2 text-sm text-foreground" />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            Longitude
            <input value={pt.lng} onChange={(e) => setPt((p) => ({ ...p, lng: e.target.value }))} inputMode="decimal" className="h-8 w-28 rounded-md border bg-background px-2 text-sm text-foreground" />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            Name
            <input value={pt.label} onChange={(e) => setPt((p) => ({ ...p, label: e.target.value }))} placeholder="Fort Myers Beach pier" className="h-8 w-44 rounded-md border bg-background px-2 text-sm text-foreground" />
          </label>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !validPoint(pt.lat, pt.lng)}
            onClick={() => {
              const v = validPoint(pt.lat, pt.lng);
              if (v) void save({ kind: "point", ...v, label: pt.label.trim() || "Custom point" });
            }}
          >
            Save
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Changing where a keyword is checked from starts a new baseline in the change log: positions from two places aren't compared.</p>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
