// Client → Location: where this client's own-city and "near me" Google checks are made from (docs/RANK-ACCURACY.md).
//
// One choice per client: the city name (the default), the shop's ZIP code, or the shop's pin. Other cities' keywords are always checked by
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
import { cityNameLabel, checkLocationMode, confirmedHome, homeZip, zip5, type CheckLocationMode } from "@/lib/serp/point";
import { ICON } from "@/lib/ui/sizes";

const WORDS: Record<CheckLocationMode, string> = {
  city: "The city name",
  zip: "The shop's ZIP code",
  pin: "The shop pin (an exact spot)",
};

export function CheckLocation({ project }: { project: Project }) {
  const mode = checkLocationMode(project);
  const [zip, setZip] = React.useState(project.checkLocation?.zip ?? project.business?.postalCode ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const city = project.business?.addressLocality ? cityNameLabel(`${project.business.addressLocality}, ${project.business.addressRegion ?? ""}`) : "the city";
  const pinned = !!confirmedHome(project);
  const zipOk = !!homeZip({ ...project, checkLocation: { mode, zip } });

  async function save(next: CheckLocationMode, z: string | undefined = project.checkLocation?.zip) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { checkLocation: { mode: next, ...(z && zip5(z) ? { zip: zip5(z)! } : {}), setAt: Date.now(), by: "person" }, updatedAt: Date.now() });
    } catch {
      setError("That did not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Target className={ICON.card} aria-hidden /> Check location
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          How Google is asked about {city} and “near me” searches. Every other city is asked by its name, and the map pack and the grid always use the shop pin.
        </p>
      </div>
      <SettingRow
        label="Google checks from"
        info="Changing it starts a new baseline in the change log: positions from two places are not compared. Checks already stored keep the place they were made from."
        help={mode === "pin" && !pinned ? "The pin is not confirmed yet, so these checks use the city name until it is." : mode === "zip" && !zipOk ? "No ZIP code is saved for the shop, so these checks use the city name until one is." : undefined}
      >
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor={`check-location-${project.id}`}>
            Google checks from
          </label>
          <Select id={`check-location-${project.id}`} value={mode} disabled={busy} onChange={(e) => void save(e.target.value as CheckLocationMode)}>
            {(Object.keys(WORDS) as CheckLocationMode[]).map((m) => (
              <option key={m} value={m}>
                {WORDS[m]}
                {m === "city" ? " (default)" : ""}
              </option>
            ))}
          </Select>
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        </div>
      </SettingRow>
      {mode === "zip" && (
        <SettingRow label="ZIP code" help="Five digits. Defaults to the postal code in the client's business facts.">
          <div className="flex flex-wrap items-center gap-2">
            <Input className="w-28" value={zip} inputMode="numeric" maxLength={10} onChange={(e) => setZip(e.target.value)} aria-label="ZIP code" />
            <Button variant="outline" disabled={busy || !zip5(zip) || zip5(zip) === (project.checkLocation?.zip ?? zip5(project.business?.postalCode))} onClick={() => void save("zip", zip)}>
              Save
            </Button>
          </div>
        </SettingRow>
      )}
      {error && <Note tone="bad">{error}</Note>}
    </Card>
  );
}
