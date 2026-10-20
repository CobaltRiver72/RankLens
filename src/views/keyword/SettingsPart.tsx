// This keyword's settings, in one place: where it is checked and on which device, how deep, how often, and its note (the same note as on the
// Game Plan and in Search Console keywords). Each box is the SERP Tracker sheet's own and writes only this keyword.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { ItemNoteField } from "@/components/ItemNoteField";
import { Note } from "@/components/ui/note";
import { projectDomain } from "@/lib/projectDomain";
import { matchDomainInItems } from "@/lib/serp/serpCheck";
import { rosterKey } from "@/lib/rank/types";
import { CheckedFromEditor } from "@/views/rank/CheckedFrom";
import { KeywordDepth } from "@/views/rank/KeywordDepth";
import { KeywordLocationEditor } from "@/views/rank/KeywordLocation";
import type { SerpCheckRow } from "@/views/serp/columns";
import { CadenceSelect } from "./CadenceSelect";
import { Part } from "./Part";

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

export function SettingsPart({ project, query, tracked }: { project: Project; query: string; tracked: TrackedKeyword | null }) {
  const own = projectDomain(project);
  const stored = useLiveQuery(() => (tracked ? db.serpCheck.where("projectId").equals(project.id).toArray() : []), [project.id, !!tracked]);
  const identity = React.useMemo(() => (project.business?.telephone || project.business?.gmbName ? { phone: project.business?.telephone, name: project.business?.gmbName } : undefined), [project.business?.telephone, project.business?.gmbName]);
  const rows: SerpCheckRow[] = React.useMemo(() => (stored ?? []).filter((c) => rosterKey(c.keyword) === rosterKey(query)).map((c) => ({ ...c, domainMatch: matchDomainInItems(c.items, own, identity) })), [stored, query, own, identity]);
  return (
    <Part id="settings" title="Settings" description="Where and how this keyword is checked." what="the settings">
      {tracked ? (
        <div className="space-y-5">
          <Box title="Location and device">
            <KeywordLocationEditor project={project} keyword={tracked} />
          </Box>
          <Box title="Checked from">
            <CheckedFromEditor project={project} keyword={tracked} />
          </Box>
          <Box title="How many Google results its checks read">
            <KeywordDepth project={project} keyword={tracked} rows={rows} />
          </Box>
          <Box title="How often it is checked">
            <CadenceSelect project={project} keyword={tracked} />
            {!tracked.location && <Note tone="warning">No location set: it can't be checked on Google. Set one above.</Note>}
          </Box>
          <Box title="Note">
            <ItemNoteField projectId={project.id} kind="keyword" value={tracked.query} />
          </Box>
        </div>
      ) : (
        <div className="space-y-3">
          <Note tone="info">This keyword is not tracked, so it has no location, device, depth or schedule. Track it above to set them.</Note>
          <Box title="Note">
            <ItemNoteField projectId={project.id} kind="keyword" value={query} />
          </Box>
        </div>
      )}
    </Part>
  );
}
