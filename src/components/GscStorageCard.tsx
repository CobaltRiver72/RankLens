import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { HardDrive } from "lucide-react";
import { gscHoldings, keepGscOnlyFor, type GscHoldings, type PruneReport } from "@/lib/gsc/prune";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CheckRow } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { COL_W, ICON, ROW_H, TABLE_MEDIA } from "@/lib/ui/sizes";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt } from "@/lib/utils";

const plural = (n: number, word: string) => `${fmtInt(n)} ${word}${n === 1 ? "" : "s"}`;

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
  const wide = useMediaQuery(TABLE_MEDIA);

  async function load() {
    setPhase("loading");
    setError(null);
    try {
      const h = await gscHoldings();
      setRows(h);
      setKeep(new Set());
      setPhase("idle");
    } catch {
      setError("Couldn't count the Search Console data in this browser. Try again.");
      setPhase("error");
    }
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

  function setKept(projectId: string, on: boolean) {
    const next = new Set(keep);
    if (on) next.add(projectId);
    else next.delete(projectId);
    setKeep(next);
  }

  const running = phase === "running";
  const columns = React.useMemo<ColumnDef<GscHoldings, unknown>[]>(
    () => [
      {
        id: "keep",
        header: "Keep",
        size: COL_W.narrow,
        enableSorting: false,
        accessorFn: (r) => (keep.has(r.projectId) ? 1 : 0),
        cell: ({ row }) => (
          <input
            type="checkbox"
            aria-label={`Keep Search Console data for ${row.original.name}`}
            className="h-4 w-4 accent-primary"
            checked={keep.has(row.original.projectId)}
            disabled={running}
            onChange={(e) => setKept(row.original.projectId, e.target.checked)}
          />
        ),
        meta: { label: "Keep", exportSkip: true } satisfies ColumnMetaRL,
      },
      {
        id: "client",
        header: "Client",
        size: COL_W.primary,
        accessorFn: (r) => r.name,
        cell: ({ row }) => (
          <span className="block truncate font-medium" title={row.original.name}>
            {row.original.name}
          </span>
        ),
        meta: { label: "Client", filterType: "text" } satisfies ColumnMetaRL,
      },
      { id: "snapshots", header: "Snapshots", size: COL_W.number, accessorFn: (r) => r.snapshots, cell: ({ row }) => fmtInt(row.original.snapshots), meta: { label: "Snapshots", align: "right" } satisfies ColumnMetaRL },
      { id: "rows", header: "Search Console rows", size: COL_W.status, accessorFn: (r) => r.rows, cell: ({ row }) => fmtInt(row.original.rows), meta: { label: "Search Console rows", align: "right" } satisfies ColumnMetaRL },
    ],
    // setKept reads the current `keep`, which is a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keep, running],
  );

  const keptNames = withData.filter((r) => keep.has(r.projectId)).map((r) => r.name).join(", ") || "none";

  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <HardDrive className={`${ICON.card} text-muted-foreground`} aria-hidden /> Search Console data in this browser
          </h3>
          <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
            Keep Search Console data only for the clients you check. The rest is deleted here and on the server copy, and can be
            synced again from Google any time. Links, backlinks, the marketplace, work items and client profiles are not
            touched.
          </p>
        </div>
        {rows === null && (
          <Button variant="outline" size="sm" onClick={load} disabled={phase === "loading"}>
            {phase === "loading" ? "Counting…" : "Review"}
          </Button>
        )}
      </div>

      {rows === null && phase === "error" && error && <Note tone="bad">{error}</Note>}

      {rows !== null && (
        <>
          {wide ? (
            <TableFrame
              rows={withData.length}
              density="compact"
              empty={{ icon: HardDrive, title: "No Search Console data in this browser", description: "Nothing here to keep or delete." }}
            >
              <DataTable<GscHoldings>
                data={withData}
                columns={columns}
                getRowId={(r) => r.projectId}
                searchText={(r) => r.name}
                searchPlaceholder="Search clients…"
                exportName="ranklens-gsc-holdings"
                rowHeight={ROW_H.compact}
              />
            </TableFrame>
          ) : withData.length === 0 ? (
            <p className="text-sm text-muted-foreground">No Search Console data in this browser.</p>
          ) : (
            <PhoneCards
              rows={withData}
              getId={(r) => r.projectId}
              title={(r) => <CheckRow checked={keep.has(r.projectId)} disabled={running} onChange={(on) => setKept(r.projectId, on)} label={<span className="font-medium">{r.name}</span>} help="Keep its data" />}
              stats={(r) => [
                { label: "Snapshots", value: fmtInt(r.snapshots) },
                { label: "Search Console rows", value: fmtInt(r.rows) },
              ]}
            />
          )}

          <CheckRow
            checked={oneEach}
            disabled={running}
            onChange={setOneEach}
            label="Kept clients keep only one snapshot each: their latest 28-day window"
          />

          {(removing.length > 0 || trimming) && phase !== "running" && phase !== "confirm" && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                Keeping {keep.size}
                {trimming ? ", trimmed to one snapshot each" : ""}
                {removing.length > 0 ? ` · deleting Search Console data for ${plural(removing.length, "client")}, ${fmtInt(removingRows)} rows` : ""}.
              </p>
              <Button variant="destructive" size="sm" onClick={() => setPhase("confirm")}>
                Delete for unchecked clients
              </Button>
            </div>
          )}

          {phase === "confirm" && (
            <Note tone="bad">
              <p>
                {removing.length > 0 ? (
                  <>
                    Delete Search Console data for <span className="font-medium">{plural(removing.length, "client")}</span> ({fmtInt(removingRows)} rows), keeping{" "}
                  </>
                ) : (
                  <>Keep only the latest 28-day snapshot for </>
                )}
                <span className="font-medium">{keptNames}</span>
                {oneEach && removing.length > 0 ? ", each trimmed to its latest 28-day snapshot" : ""}? Type <span className="font-medium">DELETE</span> to confirm.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Input aria-label="Type DELETE to confirm" value={typed} onChange={(e) => setTyped(e.target.value)} className="max-w-40" />
                <Button variant="destructive" size="sm" disabled={typed !== "DELETE"} onClick={run}>
                  Delete
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setPhase("idle");
                    setTyped("");
                  }}
                >
                  Cancel
                </Button>
              </div>
            </Note>
          )}

          {phase === "running" && <p className="text-sm text-muted-foreground">Deleting and saving. This can take a few minutes for a large database. Keep this tab open.</p>}

          {phase === "done" && report && (
            <Note tone="good">
              Done. Kept {report.kept.join(", ") || "none"}; removed {plural(report.removedRows.snapshot ?? 0, "snapshot")} and{" "}
              {fmtInt(
                Object.entries(report.removedRows)
                  .filter(([t]) => t !== "snapshot")
                  .reduce((a, [, n]) => a + n, 0),
              )}{" "}
              Search Console rows. Every other table is unchanged, and the server copy is saved.
            </Note>
          )}
          {phase === "error" && error && <Note tone="bad">{error}</Note>}
        </>
      )}
    </Card>
  );
}
