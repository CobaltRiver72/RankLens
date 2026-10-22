// ---------------------------------------------------------------------------
// Backlinks → Work → Imports: the backlink files and API pulls already stored for THIS client (moved from the bottom of Overview), and the
// one "Import backlinks" dialog: files or an API, for this client or for a competitor (docs/BACKLINKS-PLAN.md §2.C).
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2, RefreshCw, Upload } from "lucide-react";
import { useBacklinkImports } from "@/lib/useBacklinks";
import { currentImportIds, deleteBacklinkImport } from "@/lib/backlinks/importer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { fmtInt } from "@/lib/utils";

/**
 * Every stored import, with a way to delete one.
 *
 * There was none: deleteBacklinkImport existed and nothing called it, so a file
 * imported into the wrong project — which the importer only WARNS about, then
 * imports anyway — or a bad mapping stayed in the reconciled set for good. The
 * confirm names the import, because deleting one removes its rows for real.
 * "Not in use" marks history that a newer import of the same report superseded.
 */
function ImportsList({ projectId }: { projectId: string }) {
  const imports = useBacklinkImports(projectId);
  const current = React.useMemo(() => currentImportIds(imports), [imports]);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");

  async function remove(id: string) {
    setBusyId(id);
    setError("");
    try {
      await deleteBacklinkImport(id);
    } catch {
      setError("Couldn't delete that import. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  if (imports.length === 0) return <p className="text-sm text-muted-foreground">Nothing imported for this client yet.</p>;
  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">Imports</h3>
      <ul className="divide-y">
        {imports.map((imp) => (
          <li key={imp.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium" title={imp.label}>
                {imp.label}
              </div>
              <div className="truncate text-xs text-muted-foreground" title={imp.fileName}>
                {imp.fileName ?? "—"} · {fmtInt(imp.rowCount)} rows
                {!current.has(imp.id) && " · not in use, a newer import of this report replaced it"}
              </div>
            </div>
            <ConfirmCost
              label="Delete"
              variant="destructive"
              size="sm"
              busy={busyId === imp.id}
              disabled={busyId != null}
              title={`Delete “${imp.label}” and its ${fmtInt(imp.rowCount)} rows`}
              onConfirm={() => remove(imp.id)}
            />
          </li>
        ))}
      </ul>
      {error && <Note tone="bad">{error}</Note>}
    </Card>
  );
}


export function ImportsTab({ projectId, onImport, onRebuild, rebuilding }: { projectId: string; onImport: () => void; onRebuild: () => void; rebuilding: boolean }) {
  return (
    <div className="space-y-6">
      <Section
        title="Your link imports"
        description="Every file and API pull stored for this client. Import backlinks adds more: files from Search Console, Ahrefs, Semrush or Mangools, or a pull from DataForSEO, for this client or for a competitor. API keys: Imports → Keys and tokens → API connections."
        actions={
          <>
            {/* Rebuild the derived layer from the raw rows already imported. Reconciliation runs on import, verify and manual add, so a fix to
                HOW rows are matched could otherwise only reach a client by re-importing everything. Reads no API and costs nothing. */}
            <Button variant="outline" onClick={onRebuild} disabled={rebuilding} title="Re-match the imported rows into sites and links. Free: it reads no API.">
              {rebuilding ? <Loader2 className="animate-spin" /> : <RefreshCw />} Rebuild
            </Button>
            <Button onClick={onImport}>
              <Upload /> Import backlinks
            </Button>
          </>
        }
      >
        <ImportsList projectId={projectId} />
      </Section>
    </div>
  );
}
