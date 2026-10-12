// The one domain every check matches this client on: SERP and Rank positions, AI answers, the map grid, backlinks. It is
// project.domain (projectDomain reads it first). Nothing in the app could set it, so a client that moved domain kept being
// matched on the old one, whatever its Website box said.

import * as React from "react";
import { db, type Project } from "@/lib/db";
import { Input } from "@/components/ui/input";
import { normalizeDomain, projectDomain, projectDomainSource } from "@/lib/projectDomain";

const SOURCE: Record<string, string> = {
  domain: "set here",
  client: "from the project's client field",
  gscProperty: "from the Search Console property",
  website: "from the Website box",
};

export function MatchedDomain({ project }: { project: Project }) {
  const current = projectDomain(project) ?? "";
  const source = projectDomainSource(project);
  const [draft, setDraft] = React.useState(current);
  const [note, setNote] = React.useState<string | null>(null);
  React.useEffect(() => setDraft(current), [current]);

  async function commit() {
    const raw = draft.trim();
    if (raw === current) return;
    const next = normalizeDomain(raw);
    if (!next) {
      setNote("That isn't a domain (e.g. example.com), so nothing was changed.");
      setDraft(current);
      return;
    }
    if (next === current) {
      setDraft(current);
      return;
    }
    if (current && !window.confirm(`Match ${project.name} on ${next} instead of ${current}? Rank, SERP, AI, map and backlink checks will look for ${next} from now on.`)) {
      setDraft(current);
      return;
    }
    try {
      await db.project.update(project.id, { domain: next, updatedAt: Date.now() });
      setNote(`Saved. Checks now match this client on ${next}.`);
    } catch (e) {
      setNote(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
      setDraft(current);
    }
  }

  return (
    <div className="mb-4 space-y-1 rounded-xl border bg-card p-4 shadow-soft">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Matched domain</span>
        <Input
          value={draft}
          placeholder="example.com"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          className="max-w-sm"
          aria-label="Matched domain"
        />
      </label>
      <p className="text-xs text-muted-foreground">
        The site every rank, SERP, AI, map and backlink check matches this client on{current && source ? ` (now ${current}, ${SOURCE[source]})` : ""}. Change it when the client moves domain.
      </p>
      {note && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{note}</p>}
    </div>
  );
}
