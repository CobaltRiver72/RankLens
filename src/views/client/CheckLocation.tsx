// Client → Location: where this client's own-city and "near me" Google checks are made from (docs/RANK-ACCURACY.md).
//
// One choice per type of keyword: the client's own city (default: the city name) and its "near me" searches (default: the shop pin, because a
// city-name check of a near-me keyword came back statewide), each the city name, the shop's ZIP code, or the shop's pin. Other cities' keywords are always checked by
// their city name, and Maps, the Local Finder and the map grid always use the pin. A keyword's own "checked from" still wins over this.
// Changing it starts a new baseline in the change log (positions from two places are not compared); nothing already stored changes.

import * as React from "react";
import { Loader2, Target } from "lucide-react";
import type { Project } from "@/lib/db";
import { db } from "@/lib/db";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { SettingRow } from "@/components/ui/setting-row";
import { Select } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { cityNameLabel, checkLocationMode, confirmedHome, homeZip, zip5, type CheckLocationMode, type CheckLocationSetting } from "@/lib/serp/point";
import { ICON } from "@/lib/ui/sizes";

const WORDS: Record<CheckLocationMode, string> = {
  city: "The city name",
  zip: "The shop's ZIP code",
  pin: "The shop pin (an exact spot)",
};

export function CheckLocation({ project }: { project: Project }) {
  const own = checkLocationMode(project);
  const nearMe = checkLocationMode(project, "nearMe");
  const [zip, setZip] = React.useState(project.checkLocation?.zip ?? project.business?.postalCode ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const city = project.business?.addressLocality ? cityNameLabel(`${project.business.addressLocality}, ${project.business.addressRegion ?? ""}`) : "the city";
  const pinned = !!confirmedHome(project);
  const usesZip = own === "zip" || nearMe === "zip";
  const zipOk = !!homeZip({ ...project, checkLocation: { mode: own, zip } });

  async function save(patch: Partial<CheckLocationSetting>) {
    setBusy(true);
    setError("");
    try {
      const next = { mode: own, nearMe, ...(project.checkLocation?.zip ? { zip: project.checkLocation.zip } : {}), ...patch, setAt: Date.now(), by: "person" };
      await db.project.update(project.id, { checkLocation: next, updatedAt: Date.now() });
    } catch {
      setError("That did not save. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const help = (m: CheckLocationMode) => (m === "pin" && !pinned ? "The pin is not confirmed yet, so these checks use the city name until it is." : m === "zip" && !zipOk ? "No ZIP code is saved for the shop, so these checks use the city name until one is." : undefined);
  const pick = (id: string, value: CheckLocationMode, dflt: CheckLocationMode, onPick: (m: CheckLocationMode) => void) => (
    <div className="flex flex-wrap items-center gap-2">
      <Select id={id} value={value} disabled={busy} onChange={(e) => onPick(e.target.value as CheckLocationMode)}>
        {(Object.keys(WORDS) as CheckLocationMode[]).map((m) => (
          <option key={m} value={m}>
            {WORDS[m]}
            {m === dflt ? " (default)" : ""}
          </option>
        ))}
      </Select>
      {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
    </div>
  );
  const info = "Changing it starts a new baseline in the change log: positions from two places are not compared. Checks already stored keep the place they were made from.";

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Target className={ICON.card} aria-hidden /> Check location
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          How Google is asked about searches in {city}. Every other city is asked by its name, and the map pack and the grid always use the shop pin.
        </p>
      </div>
      <SettingRow label={`Searches for ${city}`} info={info} help={help(own)}>
        {pick(`check-location-${project.id}`, own, "city", (m) => void save({ mode: m }))}
      </SettingRow>
      <SettingRow label="“Near me” searches" info={`${info} A city-name check of a “near me” search came back with results from all over the state, so these stay on the shop pin until the comparison test (docs/RANK-ACCURACY.md) says otherwise.`} help={help(nearMe)}>
        {pick(`check-location-near-${project.id}`, nearMe, "pin", (m) => void save({ nearMe: m }))}
      </SettingRow>
      {usesZip && (
        <SettingRow label="ZIP code" help="Five digits. Defaults to the postal code in the client's business facts.">
          <div className="flex flex-wrap items-center gap-2">
            <Input className="w-28" value={zip} inputMode="numeric" maxLength={10} onChange={(e) => setZip(e.target.value)} aria-label="ZIP code" />
            <Button variant="outline" disabled={busy || !zip5(zip) || zip5(zip) === (project.checkLocation?.zip ?? zip5(project.business?.postalCode))} onClick={() => void save({ zip: zip5(zip)! })}>
              Save
            </Button>
          </div>
        </SettingRow>
      )}
      {error && <Note tone="bad">{error}</Note>}
    </Card>
  );
}
