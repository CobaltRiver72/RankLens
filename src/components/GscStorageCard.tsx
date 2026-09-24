import * as React from "react";
import { HardDrive, AlertCircle, CheckCircle2 } from "lucide-react";
import { gscHoldings, keepGscOnlyFor, type GscHoldings, type PruneReport } from "@/lib/gsc/prune";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtInt } from "@/lib/utils";

/**
 * "Search Console data in this browser": how much each client holds, and a way
 * to keep it for only the clients you pick. Everything removed here can be
 * downloaded again from Google; nothing outside the GSC tables is touched (see
 * lib/gsc/prune.ts, which verifies that before it saves).
 *
 * Counting 30-odd clients across eight tables is not free, so it only runs when
 * asked.
 */
export function GscStorageCard() {
  const [rows, setRows] = React.useState<GscHoldings[] | null>(null);
  const [keep, setKeep] = React.useState<Set<string>>(new Set());
  const [phase, setPhase] = React.useState<"idle" | "loading" | "confirm" | "running" | "done" | "error">("idle");
  const [typed, setTyped] = React.useState("");
  const [report, setReport] = React.useState<PruneReport | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [oneEach, setOneEach] = React.useState(false);

  async function load() {
    setPhase("loading");
    const h = await gscHoldings();
    setRows(h);
    setKeep(new Set());
    setPhase("idle");
  }

  const withData = (rows ?? []).filter((r) => r.rows > 0 || r.snapshots > 0);
  const removing = withData.filter((r) => !keep.has(r.projectId));
  // Something to do: another client to clear, or kept clients with extra snapshots.
  const trimming = oneEach && withData.some((r) => keep.has(r.projectId) && r.snapshots > 1);
  const removingRows = removing.reduce((a, r) => a + r.rows, 0);

  async function run() {
    setPhase("running");
    setError(null);
    try {
      const r = await keepGscOnlyFor([...keep], { oneSnapshotEach: oneEach });
      setReport(r);
      setPhase(r.saveStatus === "synced" || r.saveStatus === "off" ? "done" : "error");
      if (r.saveStatus !== "synced" && r.saveStatus !== "off") {
        setError(`Removed from this browser, but the save to the server ended as "${r.saveStatus}". It retries on its own; check the sidebar.`);
      }
      setRows(await gscHoldings());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  return (
    <div className="rounded-xl border bg-card p-5 shadow-soft">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <HardDrive className="h-4 w-4 text-muted-foreground" /> Search Console data in this browser
          </h2>
          <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
            Keep GSC data only for the clients you check. The rest is deleted here and on the server copy, and can be
            re-synced from Google any time. Links, backlinks, the marketplace, work items and client profiles are not
            touched.
          </p>
        </div>
        {rows === null && (
          <Button variant="outline" size="sm" onClick={load} disabled={phase === "loading"}>
            {phase === "loading" ? "Counting…" : "Review"}
          </Button>
        )}
      </div>

      {rows !== null && (
        <>
          <div className="mt-4 max-h-80 overflow-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Keep</th>
                  <th className="px-3 py-2 text-left font-medium">Client</th>
                  <th className="px-3 py-2 text-right font-medium">Snapshots</th>
                  <th className="px-3 py-2 text-right font-medium">GSC rows</th>
                </tr>
              </thead>
              <tbody>
                {withData.map((r) => (
                  <tr key={r.projectId} className="border-t">
                    <td className="px-3 py-1.5">
                      <input
                        type="checkbox"
                        aria-label={`Keep Search Console data for ${r.name}`}
                        className="h-4 w-4 accent-primary"
                        checked={keep.has(r.projectId)}
                        disabled={phase === "running"}
                        onChange={(e) => {
                          const next = new Set(keep);
                          if (e.target.checked) next.add(r.projectId);
                          else next.delete(r.projectId);
                          setKeep(next);
                        }}
                      />
                    </td>
                    <td className="px-3 py-1.5">{r.name}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{fmtInt(r.snapshots)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{fmtInt(r.rows)}</td>
                  </tr>
                ))}
                {withData.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-3 py-4 text-center text-muted-foreground">
                      No Search Console data in this browser.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              aria-label="Kept clients keep only one snapshot each"
              className="h-4 w-4 accent-primary"
              checked={oneEach}
              disabled={phase === "running"}
              onChange={(e) => setOneEach(e.target.checked)}
            />
            Kept clients keep only one snapshot each: their latest 28-day window
          </label>

          {(removing.length > 0 || trimming) && phase !== "running" && phase !== "confirm" && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                Keeping {keep.size}
                {trimming ? ", trimmed to one snapshot each" : ""}
                {removing.length > 0 ? ` · deleting GSC data for ${removing.length} client(s), ${fmtInt(removingRows)} rows` : ""}.
              </p>
              <Button variant="destructive" size="sm" onClick={() => setPhase("confirm")}>
                Delete for unchecked clients
              </Button>
            </div>
          )}

          {phase === "confirm" && (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <p>
                {removing.length > 0 ? (
                  <>
                    Delete Search Console data for <b>{removing.length}</b> client(s) ({fmtInt(removingRows)} rows),
                    keeping{" "}
                  </>
                ) : (
                  <>Keep only the latest 28-day snapshot for </>
                )}
                <b>{withData.filter((r) => keep.has(r.projectId)).map((r) => r.name).join(", ") || "none"}</b>
                {oneEach && removing.length > 0 ? " — each trimmed to its latest 28-day snapshot" : ""}? Type <b>DELETE</b> to
                confirm.
              </p>
              <div className="mt-2 flex items-center gap-2">
                <Input
                  aria-label="Type DELETE to confirm"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  className="h-8 max-w-40 bg-white"
                />
                <Button variant="destructive" size="sm" disabled={typed !== "DELETE"} onClick={run}>
                  Delete
                </Button>
                <Button variant="ghost" size="sm" onClick={() => { setPhase("idle"); setTyped(""); }}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {phase === "running" && (
            <p className="mt-3 text-sm text-muted-foreground">
              Deleting and saving… this can take a few minutes for a large database. Keep this tab open.
            </p>
          )}

          {phase === "done" && report && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Done. Kept {report.kept.join(", ") || "none"}; removed {fmtInt(report.removedRows.snapshot ?? 0)}{" "}
                snapshots and{" "}
                {fmtInt(
                  Object.entries(report.removedRows)
                    .filter(([t]) => t !== "snapshot")
                    .reduce((a, [, n]) => a + n, 0),
                )}{" "}
                GSC rows. Every other table is unchanged, and the server copy is saved.
              </p>
            </div>
          )}
          {phase === "error" && error && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{error}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
