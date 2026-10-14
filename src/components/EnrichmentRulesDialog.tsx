import * as React from "react";
import { X, Tags, Sparkles, Loader2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { setEnrichmentRules, reEnrichProject } from "@/lib/rules";
import { setCompetitorNames } from "@/lib/local/localRules";
import { suggestCompetitorNames } from "@/lib/local/competitorSeed";
import { projectDomain } from "@/lib/projectDomain";
import { deriveBrandTerms } from "@/lib/engine/enrich";
import { fmtInt } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";

function TagEditor({
  label,
  hint,
  tags,
  onChange,
}: {
  label: string;
  hint: string;
  tags: string[];
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = React.useState("");
  function add() {
    const parts = draft
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (!parts.length) return;
    onChange(Array.from(new Set([...tags, ...parts])));
    setDraft("");
  }
  return (
    <div className="space-y-2">
      <Field label={label} help={hint}>
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
          placeholder={tags.length ? "Add another…" : "Type and press Enter"}
        />
      </Field>
      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {tags.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onChange(tags.filter((x) => x !== t))}
              aria-label={`Remove ${t}`}
              title={`Remove ${t}`}
              className="max-w-full rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Chip variant="tag" className="hover:bg-bad-soft hover:text-bad">
                {t}
                <X className="ml-1 inline h-3 w-3" aria-hidden />
              </Chip>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type Status = { tone: "info" | "good" | "bad"; text: string };

export function EnrichmentRulesDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Project | undefined;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [brand, setBrand] = React.useState<string[]>([]);
  const [services, setServices] = React.useState<string[]>([]);
  const [cities, setCities] = React.useState<string[]>([]);
  const [competitors, setCompetitors] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [status, setStatus] = React.useState<Status | null>(null);
  const [suggestedCompetitors, setSuggestedCompetitors] = React.useState<string[]>([]);
  // What the lists held when the dialog opened: a close with changes asks first.
  const [initial, setInitial] = React.useState("");
  const [askDiscard, setAskDiscard] = React.useState(false);
  const snapshot = JSON.stringify([brand, services, cities, competitors]);
  const dirty = open && initial !== "" && snapshot !== initial;

  // Loaded when the dialog opens (or the project behind it changes), not on
  // every new copy of the record: the Sidebar's live query hands over a fresh
  // object on ANY project write — a vault pull, another save — and each one
  // used to throw away the rules being edited.
  React.useEffect(() => {
    if (open && project) {
      // Same rule as rulesFor(): a saved empty list is a choice, not "unset".
      const b = project.brandTerms !== undefined ? project.brandTerms : deriveBrandTerms(project.name, project.client);
      const s = project.serviceTerms ?? [];
      const c = project.cities ?? [];
      const n = project.competitorNames ?? [];
      setBrand(b);
      setServices(s);
      setCities(c);
      setCompetitors(n);
      setInitial(JSON.stringify([b, s, c, n]));
      setSuggestedCompetitors([]);
      setStatus(null);
      setAskDiscard(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id]);

  /** Every way of closing (Cancel, the X, a click outside) comes through here: a dialog with edits asks first. */
  function requestOpenChange(v: boolean) {
    if (!v && dirty && !busy) {
      setAskDiscard(true);
      return;
    }
    onOpenChange(v);
  }

  async function suggestCompetitors() {
    if (!project) return;
    setBusy(true);
    setStatus(null);
    try {
      const checks = await db.serpCheck.where("projectId").equals(project.id).toArray();
      const found = suggestCompetitorNames(checks, projectDomain(project), competitors);
      setSuggestedCompetitors(found);
      if (!found.length) setStatus({ tone: "info", text: "No new competitor names found in this client's Google checks." });
    } catch (e) {
      console.error("[ranklens] competitor suggestions failed:", e);
      setStatus({ tone: "bad", text: "Could not look for competitor names. Try again." });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!project) return;
    setBusy(true);
    setSaving(true);
    try {
      setStatus({ tone: "info", text: "Saving…" });
      await setEnrichmentRules(project.id, { brandTerms: brand, serviceTerms: services, cities });
      await setCompetitorNames(project.id, competitors);
      setStatus({ tone: "info", text: "Sorting your keywords again…" });
      const n = await reEnrichProject({ ...project, brandTerms: brand, serviceTerms: services, cities });
      setStatus({ tone: "good", text: `Sorted ${fmtInt(n)} keywords again.` });
      onOpenChange(false);
    } catch (e) {
      // The re-tag is one transaction, so a failure changed no keyword. Say so
      // rather than sitting on "Working…" with Cancel disabled forever.
      console.error("[ranklens] client terms save failed:", e);
      setStatus({ tone: "bad", text: "No keywords were changed. Try saving again." });
    } finally {
      setBusy(false);
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={requestOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Tags className="h-5 w-5 text-primary" />
            <DialogTitle>Client terms</DialogTitle>
          </div>
          <DialogDescription>
            The words that tell RankLens what belongs to this client: its brand, services and cities. Saving sorts every
            keyword in this project again with them.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <TagEditor
            label="Brand names"
            hint="Words that mean someone searched for the brand, e.g. “blessed touches”, “blessedtouches”."
            tags={brand}
            onChange={setBrand}
          />
          <TagEditor
            label="Services"
            hint="Your services, e.g. “ceramic coating”, “paint correction”. A search that is only a service counts as commercial."
            tags={services}
            onChange={setServices}
          />
          <TagEditor
            label="Cities you serve"
            hint="Cities you target without a state, e.g. “keller”, “euless”. (City plus state, like “keller tx”, is found on its own.)"
            tags={cities}
            onChange={setCities}
          />
          <div className="space-y-2">
            <TagEditor
              label="Competitor names"
              hint="Other businesses' names, e.g. “oasis naples boat detailing”, “detailers of naples”. The Map grid marks a search as a competitor's, and keeps it out of demand, when one of these appears in it."
              tags={competitors}
              onChange={setCompetitors}
            />
            <Button type="button" variant="outline" onClick={suggestCompetitors} disabled={busy || !project}>
              <Sparkles /> Suggest from Google checks
            </Button>
            {suggestedCompetitors.length > 0 && (
              <div className="space-y-2 rounded-lg border border-dashed p-3">
                <p className="text-xs text-muted-foreground">Seen in this client&apos;s 3-pack results. Click one to add it:</p>
                <div className="flex flex-wrap gap-2">
                  {suggestedCompetitors.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => {
                        setCompetitors([...competitors, name]);
                        setSuggestedCompetitors(suggestedCompetitors.filter((n) => n !== name));
                      }}
                      title={`Add ${name}`}
                      className="max-w-full rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Chip variant="tag" className="hover:bg-accent">
                        + {name}
                      </Chip>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        {status && <Note tone={status.tone}>{status.text}</Note>}
        {askDiscard && (
          <Note
            tone="warning"
            actions={
              <>
                <Button type="button" size="sm" variant="ghost" onClick={() => setAskDiscard(false)}>
                  Keep editing
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() => {
                    setAskDiscard(false);
                    onOpenChange(false);
                  }}
                >
                  Discard changes
                </Button>
              </>
            }
          >
            You have unsaved changes.
          </Note>
        )}
        {/* The Save bar stays at the foot of the dialog while the four lists scroll (docs/DESIGN-SYSTEM.md §2.4). */}
        <DialogFooter className="sticky bottom-0 -mx-4 -mb-4 items-center border-t bg-card p-3 sm:-mx-6 sm:-mb-6">
          {dirty && <span className="mr-auto text-xs text-muted-foreground">Unsaved changes</span>}
          <Button variant="ghost" onClick={() => requestOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy}>
            {saving && <Loader2 className="animate-spin" aria-hidden />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
