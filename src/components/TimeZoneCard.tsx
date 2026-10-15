// ---------------------------------------------------------------------------
// Imports → Keys and tokens → Time zone: the one zone every time in RankLens is shown in (the app, the Log, the clock in the header, the MCP's local times). The server
// stores every moment in UTC; this only says how a person reads them. Default Pacific. Saved on change, once, on the server (server/ownerSettings.mjs).
// ---------------------------------------------------------------------------

import * as React from "react";
import { Clock } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { DEFAULT_ZONE, fmtDateTime, zoneName } from "@/lib/ui/format";
import { saveOwnerZone, useOwnerZone } from "@/lib/ui/useOwnerZone";
import { ICON } from "@/lib/ui/sizes";

/** The zones offered: the US ones first, then where the clients and the team are likely to be. Any other zone the server holds still shows as the current one. */
const ZONES: { id: string; label: string }[] = [
  { id: "America/Los_Angeles", label: "Pacific (Los Angeles)" },
  { id: "America/Denver", label: "Mountain (Denver)" },
  { id: "America/Phoenix", label: "Arizona (Phoenix, no daylight saving)" },
  { id: "America/Chicago", label: "Central (Chicago)" },
  { id: "America/New_York", label: "Eastern (New York)" },
  { id: "America/Anchorage", label: "Alaska (Anchorage)" },
  { id: "Pacific/Honolulu", label: "Hawaii (Honolulu)" },
  { id: "America/Toronto", label: "Toronto" },
  { id: "America/Vancouver", label: "Vancouver" },
  { id: "Europe/London", label: "London" },
  { id: "Europe/Paris", label: "Paris, Berlin, Madrid" },
  { id: "Asia/Kolkata", label: "India (Kolkata)" },
  { id: "Asia/Dubai", label: "Dubai" },
  { id: "Asia/Singapore", label: "Singapore" },
  { id: "Asia/Tokyo", label: "Tokyo" },
  { id: "Australia/Sydney", label: "Sydney" },
  { id: "Pacific/Auckland", label: "Auckland" },
  { id: "UTC", label: "UTC" },
];

export function TimeZoneCard() {
  const zone = useOwnerZone();
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const options = ZONES.some((z) => z.id === zone) ? ZONES : [{ id: zone, label: zone }, ...ZONES];

  async function change(next: string) {
    setBusy(true);
    setNote(null);
    try {
      await saveOwnerZone(next);
      setNote({ tone: "good", text: "Saved. Every time in the app and in Claude's reads now shows in this zone." });
    } catch (e) {
      setNote({ tone: "bad", text: e instanceof Error ? e.message : "The time zone could not be saved. Try again in a minute." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3 p-4" aria-label="Time zone">
      <div className="flex items-start gap-2">
        <Clock className={`mt-0.5 ${ICON.card} shrink-0 text-muted-foreground`} aria-hidden />
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Time zone</h3>
          <p className="text-xs text-muted-foreground">
            Every date and time in RankLens is shown in this one zone, and Claude's reads give the same local time beside the UTC one. The server keeps everything in UTC. It is {fmtDateTime(Date.now())} now.
          </p>
        </div>
      </div>
      <Field label="Show times in" help={busy ? "Saving…" : `${zoneName(Date.now(), zone)}${zone === DEFAULT_ZONE ? " (the default)" : ""}.`} className="max-w-sm">
        <Select value={zone} disabled={busy} onChange={(e) => void change(e.target.value)} className="w-full">
          {options.map((z) => (
            <option key={z.id} value={z.id}>
              {z.label}
            </option>
          ))}
        </Select>
      </Field>
      {note && <Note tone={note.tone}>{note.text}</Note>}
    </Card>
  );
}
