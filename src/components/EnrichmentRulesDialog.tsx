import * as React from "react";
import { X, Tags } from "lucide-react";
import type { Project } from "@/lib/db";
import { setEnrichmentRules, reEnrichProject } from "@/lib/rules";
import { deriveBrandTerms } from "@/lib/engine/enrich";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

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
    <div className="space-y-1.5">
      <label className="text-sm font-medium">{label}</label>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-input bg-card p-2">
        {tags.map((t) => (
          <span key={t} className="flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs">
            {t}
            <button onClick={() => onChange(tags.filter((x) => x !== t))} className="text-muted-foreground hover:text-destructive">
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
          placeholder={tags.length ? "add…" : "type and press Enter"}
          className="min-w-[8rem] flex-1 bg-transparent text-sm outline-none"
        />
      </div>
    </div>
  );
}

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
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState("");

  // Loaded when the dialog opens (or the project behind it changes), not on
  // every new copy of the record: the Sidebar's live query hands over a fresh
  // object on ANY project write — a vault pull, another save — and each one
  // used to throw away the rules being edited.
  React.useEffect(() => {
    if (open && project) {
      // Same rule as rulesFor(): a saved empty list is a choice, not "unset".
      setBrand(project.brandTerms !== undefined ? project.brandTerms : deriveBrandTerms(project.name, project.client));
      setServices(project.serviceTerms ?? []);
      setCities(project.cities ?? []);
      setStatus("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id]);

  async function save() {
    if (!project) return;
    setBusy(true);
    try {
      setStatus("Saving rules…");
      await setEnrichmentRules(project.id, { brandTerms: brand, serviceTerms: services, cities });
      setStatus("Re-tagging keywords…");
      const n = await reEnrichProject({ ...project, brandTerms: brand, serviceTerms: services, cities });
      setStatus(`Re-tagged ${n.toLocaleString()} keywords.`);
      onOpenChange(false);
    } catch (e) {
      // The re-tag is one transaction, so a failure changed no keyword. Say so
      // rather than sitting on "Working…" with Cancel disabled forever.
      setStatus(`Re-tag failed — no keywords changed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Tags className="h-5 w-5 text-primary" />
            <DialogTitle>Enrichment rules</DialogTitle>
          </div>
          <DialogDescription>
            Teach RankLens this client's brand, services, and service-area cities. Saving re-tags every keyword
            (branded / intent / geo) in this project.
          </DialogDescription>
        </DialogHeader>
        <div className="mt-4 space-y-4">
          <TagEditor
            label="Brand terms"
            hint="Words/phrases that mean a branded search, e.g. “blessed touches”, “blessedtouches”."
            tags={brand}
            onChange={setBrand}
          />
          <TagEditor
            label="Services"
            hint="Your services, e.g. “ceramic coating”, “paint correction”. Bare service queries are tagged commercial."
            tags={services}
            onChange={setServices}
          />
          <TagEditor
            label="Service-area cities"
            hint="Cities you target without a state, e.g. “keller”, “euless”. (City + state like “keller tx” is auto-detected.)"
            tags={cities}
            onChange={setCities}
          />
        </div>
        <DialogFooter className="mt-6 items-center">
          {status && <span className="mr-auto text-xs text-muted-foreground">{status}</span>}
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy}>
            {busy ? "Working…" : "Save & re-tag"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
