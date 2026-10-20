// A tracked keyword's location, device and priority, set in the app (docs/PROMPT-SERP-TRACKER-REDESIGN.md, part 3). Until now only
// the MCP (update_tracked_keyword) could set the location, and a keyword without one is skipped by every scheduled check.
//
// The choices: the client's keyword location (Client → Location, "Wilmington, NC"), another city, the state, or the whole country.
// Local is the default because service keywords bring leads only from local searches; the state or the country is a choice.
// A city is read the way the checks read it (lib/serp/location.ts, toSerpLocation). Saving moves the next check there; the change
// log starts a new baseline at the new place (it compares a check only with the one before it at the same place and device), the
// same rule as "Checked from". `SetLocationPanel` is the same choice for several keywords at once (the SERP Tracker's "Set location…").

import * as React from "react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { locationLabel, toSerpLocation } from "@/lib/serp/location";
import { clientKeywordLocation, keywordScopeOf, samePlace, stateOf } from "@/lib/rank/keywordLocation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/utils";
import { DEVICE_CHOICES, DEVICE_LABEL, deviceChoiceOf, effectiveSchedule, isDeviceChoice, type DeviceChoice } from "@/lib/rank/schedule";
import { trackingMonthlyCost } from "@/lib/rank/trackingCost";
import { fmtMoney } from "@/lib/ui/format";

type Choice = "default" | "city" | "state" | "nationwide";

/** The sentence every location choice carries. */
export const LOCATION_COST_NOTE = "A state or the whole country costs the same per check, but a city keyword gives the local result people see.";

function choiceOf(project: Project, location: string | undefined): Choice | null {
  if (!location) return null;
  const def = clientKeywordLocation(project);
  if (def && samePlace(location, def.location)) return "default";
  const scope = keywordScopeOf(location);
  return scope === "nationwide" ? "nationwide" : scope === "state" ? "state" : "city";
}

/** What a choice writes on a keyword, or an error. */
function locationFor(project: Project, choice: Choice, city: string, current?: string): { location: string } | { error: string } {
  const def = clientKeywordLocation(project);
  if (choice === "default") return def ? { location: def.location } : { error: "The client has no keyword location yet: set it in Client → Location." };
  if (choice === "nationwide") return { location: "United States" };
  if (choice === "state") {
    const st = stateOf(current) ?? stateOf(def?.location);
    return st ? { location: st } : { error: "Which state? Choose another city in it first, or set the client's keyword location." };
  }
  const typed = city.trim();
  const l = toSerpLocation(typed);
  if (!typed) return { error: "Type the city (\"Wilmington, NC\")." };
  if (!l) return { error: `“${typed}” can't be read as a place: use “City, ST” (“Wilmington, NC”).` };
  if (l.scope !== "local") return { error: `“${typed}” is not a city: choose the state or the whole country for that.` };
  return { location: typed };
}

/** The choices as a radio list, shared by one keyword's panel and "Set location…" for several. */
function Choices({ project, name, choice, onChoice, city, onCity, current, disabled }: { project: Project; name: string; choice: Choice | null; onChoice: (c: Choice) => void; city: string; onCity: (v: string) => void; current?: string; disabled?: boolean }) {
  const def = clientKeywordLocation(project);
  const st = stateOf(current) ?? stateOf(def?.location);
  const opts: { c: Choice; label: React.ReactNode; off?: boolean }[] = [
    { c: "default", label: def ? <>Client default ({locationLabel(def.location)})</> : <>Client default (not set: Client → Location)</>, off: !def },
    { c: "city", label: "Another city" },
    { c: "state", label: st ? <>The state ({st}, statewide)</> : "The state", off: !st },
    { c: "nationwide", label: "Nationwide (the whole country)" },
  ];
  return (
    <div role="radiogroup" aria-label="Where this is checked" className="space-y-1">
      {opts.map((o) => (
        <label key={o.c} className={cn("flex flex-wrap items-center gap-2 text-sm", o.off && "text-muted-foreground")}>
          <input type="radio" name={name} className="h-4 w-4" checked={choice === o.c} disabled={disabled || o.off} onChange={() => onChoice(o.c)} />
          {o.label}
          {o.c === "city" && choice === "city" && (
            <Input value={city} onChange={(e) => onCity(e.target.value)} placeholder="Wilmington, NC" aria-label="City" className="w-48 max-w-full" />
          )}
        </label>
      ))}
    </div>
  );
}

export function KeywordLocationEditor({ project, keyword, autoFocus = false }: { project: Project; keyword: TrackedKeyword; autoFocus?: boolean }) {
  const saved = choiceOf(project, keyword.location);
  const [choice, setChoice] = React.useState<Choice | null>(saved);
  const [city, setCity] = React.useState(saved === "city" ? keyword.location ?? "" : "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [done, setDone] = React.useState("");
  // A device change that costs more waits for a second click, with the monthly cost before → after (Both is twice the checks).
  const [askDevice, setAskDevice] = React.useState<DeviceChoice | "default" | null>(null);
  const box = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const c = choiceOf(project, keyword.location);
    setChoice(c);
    setCity(c === "city" ? keyword.location ?? "" : "");
    setError("");
    setDone("");
    setAskDevice(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyword.id, keyword.location]);
  // Opened from "Review keyword": bring the box into view and focus the first choice.
  React.useEffect(() => {
    if (!autoFocus) return;
    const t = window.setTimeout(() => {
      box.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      box.current?.querySelector<HTMLInputElement>("input:not([disabled])")?.focus();
    }, 150);
    return () => window.clearTimeout(t);
  }, [autoFocus, keyword.id]);

  const unreadable = !!keyword.location && !toSerpLocation(keyword.location);
  const pending = choice && (choice !== saved || (choice === "city" && city.trim() !== (keyword.location ?? "")));

  async function patch(p: Partial<TrackedKeyword>, msg: string) {
    setBusy(true);
    setError("");
    setDone("");
    try {
      await db.trackedKeyword.update(keyword.id, { ...p, updatedAt: Date.now() });
      setDone(msg);
    } catch (e) {
      setError(`That did not save. Try again. (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setBusy(false);
    }
  }
  // What this keyword's own checks cost a month on a device choice: Google, Maps and More businesses, as Tracking setup adds them up.
  const costOn = (device: DeviceChoice | undefined) => {
    const l = trackingMonthlyCost(project, [{ ...keyword, device }]).lines;
    return l.google + l.maps + l.finder;
  };
  const scheduled = !!effectiveSchedule(project, keyword);
  const chosen = (v: string): DeviceChoice | undefined => (isDeviceChoice(v) ? v : undefined);
  async function saveDevice(device: DeviceChoice | undefined) {
    setAskDevice(null);
    await patch({ device }, device === "both" ? "Device saved: the next check runs on a computer and on a phone." : "Device saved: the next check uses it.");
  }
  function pickDevice(v: string) {
    const device = chosen(v);
    if (scheduled && costOn(device) > costOn(keyword.device) + 1e-9) setAskDevice(device ?? "default");
    else void saveDevice(device);
  }
  async function save() {
    if (!choice) return;
    const r = locationFor(project, choice, city, keyword.location);
    if ("error" in r) return setError(r.error);
    await patch({ location: r.location }, `Saved: the next check runs ${choice === "nationwide" ? "across the whole country" : choice === "state" ? `across ${r.location}` : `in ${locationLabel(r.location)}`}.`);
  }

  return (
    <div ref={box} className="space-y-2 text-sm">
      {!keyword.location && <Note tone="warning">No location: automatic checks skip this keyword.</Note>}
      {unreadable && <Note tone="bad">“{keyword.location}” can't be read, so automatic checks skip it. Choose a city below, like “Wilmington, NC”.</Note>}
      {keyword.location && !unreadable && (
        <p className="text-xs text-muted-foreground">
          Now: <strong className="text-foreground">{locationLabel(keyword.location)}</strong>
        </p>
      )}
      <Choices project={project} name={`loc-${keyword.id}`} choice={choice} onChoice={(c) => (setChoice(c), setError(""), setDone(""))} city={city} onCity={(v) => (setCity(v), setError(""))} current={keyword.location} disabled={busy} />
      <div className="flex flex-wrap items-end gap-2">
        <Button size="sm" variant={pending ? "default" : "outline"} disabled={busy || !pending} onClick={() => void save()}>
          Save location
        </Button>
        <Field label="Device">
          <Select
            size="sm"
            value={keyword.device ?? ""}
            disabled={busy}
            onChange={(e) => pickDevice(e.target.value)}
          >
            <option value="">The client's default ({DEVICE_LABEL[deviceChoiceOf(project, null)].toLowerCase()})</option>
            {DEVICE_CHOICES.map((c) => (
              <option key={c} value={c}>
                {DEVICE_LABEL[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority">
          <Select
            size="sm"
            value={keyword.priority ?? ""}
            disabled={busy}
            onChange={(e) => void patch({ priority: (e.target.value || undefined) as TrackedKeyword["priority"] }, "Priority saved.")}
          >
            <option value="">None</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </Select>
        </Field>
      </div>
      {askDevice != null && (
        <Note
          tone="warning"
          actions={
            <>
              <Button size="sm" onClick={() => void saveDevice(askDevice === "default" ? undefined : askDevice)}>
                Yes, check {askDevice === "default" ? "on the client's default" : DEVICE_LABEL[askDevice].toLowerCase()} · about {fmtMoney(costOn(askDevice === "default" ? undefined : askDevice))} a month, was {fmtMoney(costOn(keyword.device))}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAskDevice(null)}>
                Cancel
              </Button>
            </>
          }
        >
          This keyword's checks cost more: computer and phone are two checks every time, and Maps and More businesses follow.
        </Note>
      )}
      <p className="text-xs text-muted-foreground">{LOCATION_COST_NOTE} A new place or device starts a new baseline in the change log: positions from two places aren't compared.</p>
      {done && <Note tone="good">{done}</Note>}
      {error && <Note tone="bad">{error}</Note>}
    </div>
  );
}

/** "Set location…" for the rows ticked in the SERP Tracker table: the same choices, written on each. */
export function SetLocationPanel({ project, keywords, onDone, onCancel }: { project: Project; keywords: readonly TrackedKeyword[]; onDone: (msg: string) => void; onCancel: () => void }) {
  const [choice, setChoice] = React.useState<Choice | null>(clientKeywordLocation(project) ? "default" : null);
  const [city, setCity] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  // "The state" is the state of the first keyword that has one, else the client's.
  const current = keywords.map((k) => k.location).find((l) => !!stateOf(l));

  async function apply() {
    if (!choice) return;
    const r = locationFor(project, choice, city, current);
    if ("error" in r) return setError(r.error);
    setBusy(true);
    setError("");
    try {
      const now = Date.now();
      await db.transaction("rw", db.trackedKeyword, async () => {
        for (const k of keywords) await db.trackedKeyword.update(k.id, { location: r.location, updatedAt: now });
      });
      onDone(`${keywords.length} keyword${keywords.length === 1 ? "" : "s"} now checked ${choice === "nationwide" ? "across the whole country" : choice === "state" ? `across ${r.location}` : `in ${locationLabel(r.location)}`}.`);
    } catch (e) {
      setError(`That did not save. Try again. (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3 p-4 text-sm" role="group" aria-label="Set location for the selected keywords">
      <p className="text-sm font-semibold">
        Set the location of {keywords.length} keyword{keywords.length === 1 ? "" : "s"}
      </p>
      <Choices project={project} name="bulk-location" choice={choice} onChoice={(c) => (setChoice(c), setError(""))} city={city} onCity={(v) => (setCity(v), setError(""))} current={current} disabled={busy} />
      <p className="text-xs text-muted-foreground">{LOCATION_COST_NOTE} Each moved keyword starts a new baseline in the change log.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !choice || !keywords.length} onClick={() => void apply()}>
          Apply to {keywords.length}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {error && <Note tone="bad">{error}</Note>}
    </Card>
  );
}
