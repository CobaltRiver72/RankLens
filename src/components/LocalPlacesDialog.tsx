import * as React from "react";
import { X, MapPin, Sparkles } from "lucide-react";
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
import { Input } from "@/components/ui/input";

const SOURCE_LABEL: Record<LocalPlace["source"], string> = {
  address: "address",
  "city-page": "site page",
  gbp: "GBP",
  "tracked-keyword": "tracked keyword",
  manual: "manual",
};

/**
 * The Local grid's curated place list (round-5 Local rebuild, Step 1) —
 * distinct from EnrichmentRulesDialog's plain "Service-area cities" tag list:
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
  const [status, setStatus] = React.useState("");

  React.useEffect(() => {
    if (open && project) {
      setPlaces(effectiveLocalPlaces(project));
      setName("");
      setRegion("");
      setStatus("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id]);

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
    setStatus("Looking at the address and site pages…");
    try {
      const found = await suggestPlaces(project.id, places);
      setPlaces([...places, ...found]);
      setStatus(found.length ? `Added ${found.length} place${found.length === 1 ? "" : "s"}.` : "Nothing new found.");
    } catch (e) {
      setStatus(`Could not suggest places: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!project) return;
    setBusy(true);
    try {
      await setLocalPlaces(project.id, places);
      onOpenChange(false);
    } catch (e) {
      setStatus(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <MapPin className="h-5 w-5 text-primary" />
            <DialogTitle>Local grid places</DialogTitle>
          </div>
          <DialogDescription>
            The client's actual service area — Local's place matching trusts this list outright, no state needed.
            "Outside service area" cells in the grid are places found in search data that aren't on this list yet.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 space-y-3">
          <div className="max-h-64 space-y-1 overflow-y-auto rounded-md border p-2">
            {places.length === 0 && <p className="px-1 py-2 text-center text-xs text-muted-foreground">No places yet.</p>}
            {places.map((p) => (
              <div key={`${p.name}|${p.region}`} className="flex items-center justify-between gap-2 rounded px-1.5 py-1 text-sm hover:bg-accent/50">
                <span className="min-w-0 truncate">
                  {p.name}
                  {p.region && <span className="text-muted-foreground">, {p.region}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] text-muted-foreground">{SOURCE_LABEL[p.source]}</span>
                  <button onClick={() => remove(p)} className="text-muted-foreground hover:text-destructive">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Place name, e.g. Estero" className="flex-1" />
            <Input
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder="FL"
              maxLength={2}
              className="w-16"
            />
            <Button type="button" variant="outline" onClick={addManual} disabled={!name.trim()}>
              Add
            </Button>
          </div>

          <Button type="button" variant="outline" onClick={suggest} disabled={busy || !project} className="gap-1.5">
            <Sparkles className="h-3.5 w-3.5" /> Suggest places from address &amp; site pages
          </Button>
        </div>

        <DialogFooter className="mt-6 items-center">
          {status && <span className="mr-auto text-xs text-muted-foreground">{status}</span>}
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy}>
            {busy ? "Working…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
