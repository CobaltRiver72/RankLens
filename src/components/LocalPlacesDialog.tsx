import * as React from "react";
import { X, MapPin, Sparkles, Loader2 } from "lucide-react";
import type { Project, LocalPlace } from "@/lib/db";
import { effectiveLocalPlaces, setLocalPlaces } from "@/lib/local/localRules";
import { suggestPlaces } from "@/lib/local/suggestPlaces";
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

const SOURCE_LABEL: Record<LocalPlace["source"], string> = {
  address: "Address",
  "city-page": "Site page",
  gbp: "Google Business Profile",
  "tracked-keyword": "Tracked keyword",
  manual: "Added by hand",
};

type Status = { tone: "info" | "good" | "bad"; text: string };

const keyOf = (places: LocalPlace[]) => places.map((p) => `${p.name}|${p.region}`).join("\n");

/**
 * The Map grid's curated place list (round-5 Local rebuild, Step 1) —
 * distinct from EnrichmentRulesDialog's plain "Cities you serve" tag list:
 * each entry here carries a source and a region, and this list is what
 * matchPlace() trusts outright (src/lib/local/matchPlace.ts's rule c).
 */
export function LocalPlacesDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Project | undefined;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [places, setPlaces] = React.useState<LocalPlace[]>([]);
  const [name, setName] = React.useState("");
  const [region, setRegion] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [status, setStatus] = React.useState<Status | null>(null);
  // What the list held when the dialog opened: a close with changes asks first.
  const [initial, setInitial] = React.useState<string | null>(null);
  const [askDiscard, setAskDiscard] = React.useState(false);
  const dirty = open && initial !== null && keyOf(places) !== initial;

  React.useEffect(() => {
    if (open && project) {
      const list = effectiveLocalPlaces(project);
      setPlaces(list);
      setInitial(keyOf(list));
      setName("");
      setRegion("");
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

  function addManual() {
    const n = name.trim();
    if (!n) return;
    const r = region.trim().toUpperCase().slice(0, 2);
    const exists = places.some((p) => p.name.toLowerCase() === n.toLowerCase() && p.region.toLowerCase() === r.toLowerCase());
    if (!exists) setPlaces([...places, { name: n, region: r, source: "manual", addedAt: Date.now() }]);
    setName("");
    setRegion("");
  }

  function remove(p: LocalPlace) {
    setPlaces(places.filter((x) => x !== p));
  }

  async function suggest() {
    if (!project) return;
    setBusy(true);
    setStatus({ tone: "info", text: "Looking at the address and site pages…" });
    try {
      const found = await suggestPlaces(project.id, places);
      setPlaces([...places, ...found]);
      setStatus(
        found.length
          ? { tone: "good", text: `Added ${found.length} place${found.length === 1 ? "" : "s"}.` }
          : { tone: "info", text: "Nothing new found." },
      );
    } catch (e) {
      console.error("[ranklens] place suggestions failed:", e);
      setStatus({ tone: "bad", text: "Could not look for places. Try again." });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!project) return;
    setBusy(true);
    setSaving(true);
    setStatus(null);
    try {
      await setLocalPlaces(project.id, places);
      onOpenChange(false);
    } catch (e) {
      console.error("[ranklens] places save failed:", e);
      setStatus({ tone: "bad", text: "The places were not saved. Try again." });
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
            <MapPin className="h-5 w-5 text-primary" />
            <DialogTitle>Map grid places</DialogTitle>
          </div>
          <DialogDescription>
            The places this client serves. The Map grid trusts this list as it is, so no state is needed. Places found in
            searches that are not on it show as &ldquo;outside area&rdquo;.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="divide-y rounded-lg border">
            {places.length === 0 && <p className="px-3 py-3 text-center text-xs text-muted-foreground">No places yet.</p>}
            {places.map((p) => (
              <div key={`${p.name}|${p.region}`} className="flex h-11 items-center justify-between gap-2 pl-3 pr-1 text-sm">
                <span className="min-w-0 truncate" title={p.region ? `${p.name}, ${p.region}` : p.name}>
                  {p.name}
                  {p.region && <span className="text-muted-foreground">, {p.region}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <Chip>{SOURCE_LABEL[p.source]}</Chip>
                  <Button type="button" variant="ghost" size="icon" onClick={() => remove(p)} aria-label={`Remove ${p.name}`} title={`Remove ${p.name}`}>
                    <X />
                  </Button>
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-end gap-2">
            <Field label="Place name" className="flex-1">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Estero" />
            </Field>
            <Field label="State" className="w-20">
              <Input value={region} onChange={(e) => setRegion(e.target.value)} placeholder="FL" maxLength={2} />
            </Field>
            <Button type="button" variant="outline" onClick={addManual} disabled={!name.trim()}>
              Add
            </Button>
          </div>

          <Button type="button" variant="outline" onClick={suggest} disabled={busy || !project}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles />} Suggest from address and site pages
          </Button>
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

        {/* The Save bar stays at the foot of the dialog while a long list scrolls (docs/DESIGN-SYSTEM.md §2.4). */}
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
