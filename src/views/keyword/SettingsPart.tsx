// This keyword's settings, in one card: where it is checked (location, checked from) and how it is checked (device, how many results, how
// often, priority), then its note. Each row is the SERP Tracker sheet's own and writes only this keyword; the location waits for its one Save,
// the rest save when changed.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { ItemNoteField } from "@/components/ItemNoteField";
import { Note } from "@/components/ui/note";
import { SettingRow } from "@/components/ui/setting-row";
import { projectDomain } from "@/lib/projectDomain";
import { matchDomainInItems } from "@/lib/serp/serpCheck";
import { rosterKey } from "@/lib/rank/types";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { TABLE_MEDIA } from "@/lib/ui/sizes";
import { CheckedFromRow } from "@/views/rank/CheckedFrom";
import { KeywordDepth } from "@/views/rank/KeywordDepth";
import { DeviceRow, LocationRow, PriorityRow, SettingsNotes, useKeywordSettings } from "@/views/rank/KeywordLocation";
import type { SerpCheckRow } from "@/views/serp/columns";
import { CadenceSelect } from "./CadenceSelect";
import { Part } from "./Part";

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

function TrackedSettings({ project, tracked }: { project: Project; tracked: TrackedKeyword }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const own = projectDomain(project);
  const s = useKeywordSettings(project, tracked);
  const stored = useLiveQuery(() => db.serpCheck.where("projectId").equals(project.id).toArray(), [project.id]);
  const identity = React.useMemo(() => (project.business?.telephone || project.business?.gmbName ? { phone: project.business?.telephone, name: project.business?.gmbName } : undefined), [project.business?.telephone, project.business?.gmbName]);
  const rows: SerpCheckRow[] = React.useMemo(() => (stored ?? []).filter((c) => rosterKey(c.keyword) === rosterKey(tracked.query)).map((c) => ({ ...c, domainMatch: matchDomainInItems(c.items, own, identity) })), [stored, tracked.query, own, identity]);
  return (
    <div className="space-y-4">
      <div className={wide ? "grid grid-cols-2 items-start gap-x-10" : "space-y-5"}>
        <Group title="Where it's checked">
          <LocationRow s={s} />
          <CheckedFromRow project={project} keyword={tracked} />
        </Group>
        <Group title="How it's checked">
          <DeviceRow s={s} />
          <SettingRow label="Results read" info="DataForSEO bills per 10 results, so reading more costs more on every check of this keyword. Raise it for a keyword the client is found for deep down.">
            <KeywordDepth project={project} keyword={tracked} rows={rows} />
          </SettingRow>
          <SettingRow label="How often">
            <CadenceSelect project={project} keyword={tracked} />
          </SettingRow>
          <PriorityRow s={s} />
        </Group>
      </div>
      <SettingsNotes s={s} />
      <div className="space-y-1.5 border-t pt-3">
        <h3 className="text-sm font-semibold">Note</h3>
        <ItemNoteField projectId={project.id} kind="keyword" value={tracked.query} />
      </div>
    </div>
  );
}

export function SettingsPart({ project, query, tracked }: { project: Project; query: string; tracked: TrackedKeyword | null }) {
  return (
    <Part id="settings" title="Settings" description="Where and how this keyword is checked." what="the settings">
      {tracked ? (
        <TrackedSettings project={project} tracked={tracked} />
      ) : (
        <div className="space-y-3">
          <Note tone="info">This keyword is not tracked, so it has no location, device, depth or schedule. Track it above to set them.</Note>
          <div className="space-y-1.5">
            <h3 className="text-sm font-semibold">Note</h3>
            <ItemNoteField projectId={project.id} kind="keyword" value={query} />
          </div>
        </div>
      )}
    </Part>
  );
}
