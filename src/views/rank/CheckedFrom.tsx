// Where one keyword is checked from (docs/LOCAL-AND-AI-PLAN.md, phase L0): the shop, another city's center, or a point.
// The default needs no choice: the shop's confirmed pin for "near me" searches and the client's own city, otherwise
// the city's center. Saved on the keyword; the next check runs from the new place, and the change log starts a new
// baseline there (positions from two places are not comparable).

import * as React from "react";
import { Loader2, MapPin } from "lucide-react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { geocode } from "@/lib/market/client";
import { confirmedHome, organicPlace, validPoint, type CheckFrom } from "@/lib/serp/point";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { SettingRow } from "@/components/ui/setting-row";

type Mode = "auto" | "home" | "city" | "point";

const modeOf = (k: TrackedKeyword): Mode => (k.checkFrom ? k.checkFrom.kind : "auto");

/** The chip: "Shop", "Estero center", "Naples (city center)". */
export function CheckedFromChip({ project, keyword }: { project: Project; keyword: TrackedKeyword }) {
  const r = organicPlace(project, keyword);
  return (
    <Chip title={`Checked from ${r.label}: ${r.why}. Change the client's Check location in Client → Location.`}>
      <MapPin className="h-3 w-3 shrink-0" aria-hidden />
      {r.label}
    </Chip>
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
      setError(`That did not save. Try again. (${e instanceof Error ? e.message : String(e)})`);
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
      setError(`The place lookup did not answer. Try again in a minute. (${e instanceof Error ? e.message : String(e)})`);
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
        <Select
          id={`from-${keyword.id}`}
          value={mode}
          disabled={busy}
          onChange={(e) => {
            const m = e.target.value as Mode;
            setMode(m);
            if (m === "auto") void save(null);
            if (m === "home" && home) void save({ kind: "home", label: "Shop" });
          }}
        >
          <option value="auto">Automatic</option>
          <option value="home" disabled={!home}>
            The shop{home ? "" : " (confirm the pin first)"}
          </option>
          <option value="city">Another city's center…</option>
          <option value="point">A point I choose…</option>
        </Select>
      </div>
      {mode === "auto" && (
        <p className="text-xs text-muted-foreground">
          {project.checkLocation?.mode === "pin" ? "The shop pin" : project.checkLocation?.mode === "zip" ? "The shop's ZIP code" : "The city name"} for “near me” searches and {project.business?.addressLocality ?? "the shop's own city"}; the city name for any other city (the client's Check location, in Client → Location).
          {project.checkLocation?.mode === "pin" && !home && " The shop's pin isn't confirmed yet, so every check uses the city name."}
        </p>
      )}
      {mode === "city" && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="City" className="w-44">
              <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Estero, FL" />
            </Field>
            <Button variant="outline" disabled={busy || city.trim().length < 3} onClick={() => void look()}>
              {busy && <Loader2 className="animate-spin" aria-hidden />} Look up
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
          <Field label="Latitude" className="w-28">
            <Input value={pt.lat} onChange={(e) => setPt((p) => ({ ...p, lat: e.target.value }))} inputMode="decimal" />
          </Field>
          <Field label="Longitude" className="w-28">
            <Input value={pt.lng} onChange={(e) => setPt((p) => ({ ...p, lng: e.target.value }))} inputMode="decimal" />
          </Field>
          <Field label="Name" className="w-44">
            <Input value={pt.label} onChange={(e) => setPt((p) => ({ ...p, label: e.target.value }))} placeholder="Fort Myers Beach pier" />
          </Field>
          <Button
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
      {error && <Note tone="bad">{error}</Note>}
    </div>
  );
}

/** The sentence behind the "i" next to Checked from. */
export const CHECKED_FROM_NOTE = "Changing where a keyword is checked from starts a new baseline in the change log: positions from two places aren't compared.";

/** Checked from as a row of a settings list (the Keyword page's Settings card). */
export function CheckedFromRow({ project, keyword }: { project: Project; keyword: TrackedKeyword }) {
  return (
    <SettingRow label="Checked from" info={CHECKED_FROM_NOTE}>
      <CheckedFromEditor project={project} keyword={keyword} />
    </SettingRow>
  );
}
