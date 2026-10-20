// How often one keyword is checked: "Same as the client (…)" or its own cadence. Lifted out of the SERP Tracker's keyword sheet (Checks tab).

import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { CADENCE_LABEL, type RankCadence } from "@/lib/rank/schedule";
import { Select } from "@/components/ui/field";

export function CadenceSelect({ project, keyword }: { project: Project; keyword: TrackedKeyword }) {
  async function setCadence(v: string) {
    const now = Date.now();
    await db.trackedKeyword.update(keyword.id, { schedule: v === "client" ? undefined : { cadence: v as RankCadence, ...(v === "custom" ? { everyDays: 3 } : {}) }, updatedAt: now });
  }
  return (
    <Select size="sm" value={keyword.schedule?.cadence ?? "client"} onChange={(e) => void setCadence(e.target.value)} aria-label="How often this keyword is checked">
      <option value="client">Same as the client ({CADENCE_LABEL[project.rankSchedule?.cadence ?? "off"]})</option>
      {(["daily", "weekly", "biweekly", "monthly", "off"] as const).map((c) => (
        <option key={c} value={c}>
          {CADENCE_LABEL[c]}
        </option>
      ))}
    </Select>
  );
}
