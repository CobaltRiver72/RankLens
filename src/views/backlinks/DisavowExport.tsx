// Your links → Spam → Export disavow.txt (moved from the Action queue, docs/BACKLINKS-PLAN.md §2.A). Only links and sites marked
// "Disavow review" in the Action queue go into the file, and exporting asks first. The plan (which lines, what is held back) is the
// same one the Action queue always built: src/lib/backlinks/disavow.ts.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ShieldAlert } from "lucide-react";
import type { LinkAction, LinkEntity } from "@/lib/backlinks/types";
import { useLinkEntities } from "@/lib/useBacklinks";
import { downloadDisavow, planDisavow, renderDisavow } from "@/lib/backlinks/disavow";
import { db } from "@/lib/db";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { fmtInt } from "@/lib/utils";

const NO_ACTIONS: LinkAction[] = [];

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project";
}

/** "a, b, c and 4 more": a refusal list that fits a sentence. */
function listSome(items: string[], max = 3): string {
  const shown = items.slice(0, max).join(", ");
  return items.length > max ? `${shown} and ${items.length - max} more` : shown;
}

export function DisavowExport({ projectId }: { projectId: string }) {
  const actions = useLiveQuery(() => db.linkAction.where("projectId").equals(projectId).toArray(), [projectId]) ?? NO_ACTIONS;
  const entities = useLinkEntities(projectId);
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);

  const entityByKey = React.useMemo(() => {
    const m = new Map<string, LinkEntity>();
    for (const e of entities) m.set(e.sourceUrlKey, e);
    return m;
  }, [entities]);
  const disavowActions = React.useMemo(() => actions.filter((a) => a.status !== "dismissed" && a.kind === "disavow-review"), [actions]);

  /**
   * The client's own sites, which are never disavowed: the GSC property, the client domain, and every host its backlinks point AT
   * (by definition of what was imported, those are the client's pages: see linkFlow.ts).
   */
  const ownDomains = React.useMemo(() => {
    const s = new Set<string>();
    for (const v of [project?.gscProperty, project?.client]) if (v) s.add(v);
    for (const e of entities) if (e.targetUrlKey) s.add(e.targetUrlKey.split("/")[0]);
    return [...s];
  }, [project?.gscProperty, project?.client, entities]);

  // ONLY explicit disavow-review actions. The old fallback ("everything queued") produced a disavow.txt of force-index links, the
  // links the user WANTS Google to count: one upload away from disavowing their own profile.
  const plan = React.useMemo(() => {
    const domains: string[] = [];
    const urls: string[] = [];
    for (const a of disavowActions) {
      if (a.subjectKind === "domain") domains.push(a.subjectKey);
      // The live entity's URL, else the one stored at queue time. A bare key is passed through only so the plan can list it as not exportable.
      else urls.push(entityByKey.get(a.subjectKey)?.displayUrl ?? a.subjectUrl ?? a.subjectKey);
    }
    return planDisavow({ domains, urls, ownDomains });
  }, [disavowActions, entityByKey, ownDomains]);
  const lines = plan.domains.length + plan.urls.length;
  const refusedOwn = plan.refused.filter((r) => r.reason === "own-domain").map((r) => r.entry);
  const refusedInvalid = plan.refused.filter((r) => r.reason === "invalid").map((r) => r.entry);

  function exportDisavow() {
    if (lines === 0) return;
    const name = project?.name ?? "project";
    downloadDisavow(renderDisavow(plan, name), slugify(name));
  }

  return (
    <Section
      title="Disavow file"
      description="Only links and sites marked Disavow review in the Action queue go into disavow.txt."
      actions={
        <ConfirmCost
          label="Export disavow.txt"
          variant="destructive"
          icon={<ShieldAlert aria-hidden />}
          disabled={lines === 0}
          title={lines === 0 ? "Mark links as Disavow review first: only those are exported" : "Download a Google disavow.txt of the links marked for disavow review"}
          onConfirm={exportDisavow}
        />
      }
    >
      {disavowActions.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing is marked for disavow review yet. Mark links in the Action queue; only marked links are exported.</p>
      ) : (
        <Note tone="warning">
          <div className="space-y-1">
            <p>
              {fmtInt(disavowActions.length)} link{disavowActions.length === 1 ? " is" : "s are"} marked for disavow review. Exporting writes {fmtInt(lines)} line
              {lines === 1 ? "" : "s"} for Google's disavow file. Disavowing tells Google to ignore a link; it can hurt rankings and is hard to undo, so only
              disavow links you are sure are harmful.
            </p>
            {refusedOwn.length > 0 && <p>Left out because they are on this client's own sites: {listSome(refusedOwn)}</p>}
            {refusedInvalid.length > 0 && <p>Left out because Google needs a full URL, one per line: {listSome(refusedInvalid)}</p>}
          </div>
        </Note>
      )}
    </Section>
  );
}
