// The one domain every check matches this client on: SERP and Rank positions, AI answers, the map grid, backlinks. It is
// project.domain (projectDomain reads it first). Nothing in the app could set it, so a client that moved domain kept being
// matched on the old one, whatever its Website box said.
//
// It saves the moment you leave the box (no Save bar), and says so. Changing a domain that is already set asks first, in the card.

import * as React from "react";
import { db, type Project } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { normalizeDomain, projectDomain, projectDomainSource } from "@/lib/projectDomain";

const SOURCE: Record<string, string> = {
  domain: "set here",
  client: "from the project's client field",
  gscProperty: "from the Search Console property",
  website: "from the Website box",
};

type Say = { tone: "good" | "warning" | "bad"; text: string };

export function MatchedDomain({ project }: { project: Project }) {
  const current = projectDomain(project) ?? "";
  const source = projectDomainSource(project);
  const [draft, setDraft] = React.useState(current);
  const [note, setNote] = React.useState<Say | null>(null);
  // A new domain waiting for the "yes" (only when one is already set).
  const [pending, setPending] = React.useState<string | null>(null);
  React.useEffect(() => setDraft(current), [current]);

  async function write(next: string) {
    try {
      await db.project.update(project.id, { domain: next, updatedAt: Date.now() });
      setNote({ tone: "good", text: `Saved. Checks now match this client on ${next}.` });
    } catch {
      setNote({ tone: "bad", text: "Couldn't save the domain. Your old one is still in use. Try again." });
      setDraft(current);
    }
  }

  async function commit() {
    if (pending) return;
    const raw = draft.trim();
    if (raw === current) return;
    const next = normalizeDomain(raw);
    if (!next) {
      setNote({ tone: "warning", text: "That isn't a domain (like example.com), so nothing was changed." });
      setDraft(current);
      return;
    }
    if (next === current) {
      setDraft(current);
      return;
    }
    setNote(null);
    if (current) {
      setPending(next);
      return;
    }
    await write(next);
  }

  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">Client's domain</h3>
      <Field
        label="Domain every check looks for"
        help={`Saves when you leave the box. The site every rank, SERP, AI, map and backlink check matches this client on${current && source ? ` (now ${current}, ${SOURCE[source]})` : ""}. Change it when the client moves domain.`}
      >
        <Input
          value={draft}
          placeholder="example.com"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          className="sm:max-w-sm"
        />
      </Field>
      {pending && (
        <Note
          tone="warning"
          actions={
            <>
              <Button
                size="sm"
                onClick={() => {
                  const next = pending;
                  setPending(null);
                  void write(next);
                }}
              >
                Yes, use {pending}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setPending(null);
                  setDraft(current);
                }}
              >
                Cancel
              </Button>
            </>
          }
        >
          Match {project.name} on {pending} instead of {current}? Rank, SERP, AI, map and backlink checks will look for {pending} from now on.
        </Note>
      )}
      {note && <Note tone={note.tone}>{note.text}</Note>}
    </Card>
  );
}
