import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Upload, FileSpreadsheet, FileArchive, FileText, Sparkles, Database, Link2 } from "lucide-react";
import { db, type SourceType, type Snapshot } from "@/lib/db";
import { rulesFor } from "@/lib/rules";
import { projectDomain } from "@/lib/projectDomain";
import { importFiles, deleteSnapshot } from "@/lib/import/importer";
import { loadSampleData } from "@/lib/import/sampleData";
import { useAppState, useScreenTab } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { ScrollView } from "@/components/ViewContainer";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { GscConnect } from "@/components/GscConnect";
import { GscStorageCard } from "@/components/GscStorageCard";
import { Ga4Connect } from "@/components/Ga4Connect";
import { BacklinkImports } from "@/components/BacklinkImports";
import { ApiConnections } from "@/components/ApiConnections";
import { IntegrationTokens } from "@/components/IntegrationTokens";
import { SignIns } from "@/components/SignIns";
import { BackupsCard } from "@/components/BackupsCard";
import { TimeZoneCard } from "@/components/TimeZoneCard";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Progress } from "@/components/ui/progress";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { COL_W, ROW_H, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtRange } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn, fmtInt } from "@/lib/utils";

type Phase = "idle" | "configuring" | "running" | "done" | "error";

const TABS = [
  { id: "gsc", label: "Search Console" },
  { id: "files", label: "Files" },
  { id: "backlinks", label: "Backlinks" },
  { id: "keys", label: "Keys and tokens" },
  { id: "backups", label: "Backups" },
] as const;
type Tab = (typeof TABS)[number]["id"];

function sourceLabel(s: SourceType) {
  return { zip: "ZIP", csv: "CSV", xlsx: "Excel", sample: "Sample", api: "Search Console API" }[s];
}
function detectSource(files: File[]): SourceType {
  const names = files.map((f) => f.name.toLowerCase());
  if (names.some((n) => n.endsWith(".zip"))) return "zip";
  if (names.some((n) => n.endsWith(".xlsx") || n.endsWith(".xls"))) return "xlsx";
  return "csv";
}

export function Imports() {
  const { projectId, activeSnapshotId, setActiveSnapshotId, setProjectId, createProject, setView } = useAppState();
  const snapshotRows = useLiveQuery(
    () => (projectId ? db.snapshot.where("projectId").equals(projectId).toArray() : []),
    [projectId],
  );
  const snapshots = React.useMemo(() => [...(snapshotRows ?? [])].sort((a, b) => b.importedAt - a.importedAt), [snapshotRows]);
  const [tab, setTab] = useScreenTab<Tab>("gsc", TABS.map((t) => t.id));
  const wide = useMediaQuery(TABLE_MEDIA);

  const [phase, setPhase] = React.useState<Phase>("idle");
  const [dragging, setDragging] = React.useState(false);
  const [files, setFiles] = React.useState<File[]>([]);
  const [label, setLabel] = React.useState("");
  const [rangeStart, setRangeStart] = React.useState("");
  const [rangeEnd, setRangeEnd] = React.useState("");
  const [normalizeUrls, setNormalizeUrls] = React.useState(true);
  const [pct, setPct] = React.useState(0);
  const [progressMsg, setProgressMsg] = React.useState("");
  const [error, setError] = React.useState("");
  const [summary, setSummary] = React.useState<string>("");
  const fileInput = React.useRef<HTMLInputElement>(null);
  // Cancel for a running file import, and a guard so a double-click on Load sample data can't start two.
  const abortRef = React.useRef<AbortController | null>(null);
  const sampleBusy = React.useRef(false);

  // An import finishes after its own await; by then the user may have switched
  // client. Its snapshot belongs to the client it started on, and selecting it
  // under another one showed that other client someone else's data.
  const projectIdRef = React.useRef(projectId);
  projectIdRef.current = projectId;
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const stillOn = (pid: string) => mounted.current && projectIdRef.current === pid;

  function pickFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const arr = Array.from(list);
    setFiles(arr);
    setLabel(defaultLabel(arr));
    setPhase("configuring");
    setError("");
  }

  function defaultLabel(arr: File[]): string {
    const today = new Date().toISOString().slice(0, 10);
    if (arr.length === 1) {
      const base = arr[0].name.replace(/\.[^.]+$/, "");
      return base.length > 3 ? base : `Import ${today}`;
    }
    return `Import ${today}`;
  }

  async function runImport() {
    if (!projectId || files.length === 0) return;
    const forProject = projectId;
    const abort = new AbortController();
    abortRef.current = abort;
    setPhase("running");
    setPct(0);
    setError("");
    try {
      const project = await db.project.get(forProject);
      const rules = rulesFor(project);
      const res = await importFiles({
        signal: abort.signal,
        domain: project ? projectDomain(project) : undefined,
        confirmOtherDomain: (m) => window.confirm(m),
        projectId: forProject,
        files,
        brandTerms: rules.brandTerms,
        cities: rules.cities,
        services: rules.services,
        label: label.trim() || "Untitled import",
        sourceType: detectSource(files),
        rangeStart: rangeStart || undefined,
        rangeEnd: rangeEnd || undefined,
        normalizeUrls,
        onProgress: (p, m) => {
          setPct(p);
          setProgressMsg(m);
        },
      });
      // importFiles() refuses an import with nothing recognized, so reaching
      // here means at least one of these has rows.
      const stored = new Set(["queries", "pages", "dates", "queryPages"]);
      const recognized = res.detected.filter((d) => stored.has(d.type) && d.rows > 0);
      if (!mounted.current) return;
      const copies = res.detected.filter((d) => d.duplicateOf);
      setSummary(
        recognized.map((d) => `${d.type} (${fmtInt(d.rows)})`).join(" · ") +
          (copies.length ? ` — skipped ${copies.length} exact cop${copies.length === 1 ? "y" : "ies"} (${copies.map((d) => d.fileName).join(", ")}) so nothing was counted twice` : ""),
      );
      if (stillOn(forProject)) setActiveSnapshotId(res.snapshotId);
      setPhase("done");
      resetForm();
    } catch (e) {
      if (!mounted.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
    }
  }

  async function removeSnapshot(id: string) {
    // Was unguarded: a failed delete surfaced as an unhandled rejection and
    // nothing on screen.
    try {
      await deleteSnapshot(id);
      if (activeSnapshotId === id) {
        const rest = snapshots.filter((x) => x.id !== id);
        setActiveSnapshotId(rest[0]?.id ?? null);
      }
    } catch {
      setError("The snapshot could not be deleted. Try again.");
      setPhase("error");
    }
  }

  function resetForm() {
    setFiles([]);
    setRangeStart("");
    setRangeEnd("");
    if (fileInput.current) fileInput.current.value = "";
  }

  async function handleLoadSample() {
    if (sampleBusy.current) return;
    sampleBusy.current = true;
    setTab("files");
    setPhase("running");
    setPct(0);
    setProgressMsg("Preparing sample…");
    try {
      // Each click used to make another "Acme Plumbing (Sample)" client. The one already here (not in trash) is opened instead.
      const projects = await db.project.toArray();
      const samples = new Set((await db.snapshot.filter((x) => x.sourceType === "sample").toArray()).map((x) => x.projectId));
      const existing = projects.find((p) => !p.trashedAt && samples.has(p.id));
      if (existing) {
        if (!mounted.current) return;
        setProjectId(existing.id);
        setSummary(`The sample client is already here (“${existing.name}”): opened it instead of making another.`);
        setPhase("done");
        return;
      }
      const pid = await createProject("Acme Plumbing (Sample)", "acmeplumbing.com");
      const snapId = await loadSampleData(pid, (p, m) => {
        setPct(p);
        setProgressMsg(m);
      });
      if (!mounted.current) return;
      if (stillOn(pid)) setActiveSnapshotId(snapId);
      setSummary("Loaded 2 snapshots (April & May 2024) for a sample plumbing client.");
      setPhase("done");
    } catch (e) {
      if (!mounted.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    } finally {
      sampleBusy.current = false;
    }
  }

  const busy = phase === "running";

  // One row per snapshot. The source is the same on most rows, so a chip says only what is unusual (a search type, the Search Console cap).
  const columns = React.useMemo<ColumnDef<Snapshot, unknown>[]>(() => [
    {
      id: "label",
      header: "Snapshot",
      size: COL_W.primary,
      accessorFn: (s) => s.label,
      cell: ({ row }) => (
        <span className="block truncate font-medium" title={row.original.urlsNormalized ? `${row.original.label} (URLs consolidated)` : row.original.label}>
          {row.original.label}
        </span>
      ),
      meta: { label: "Snapshot", filterType: "text" } satisfies ColumnMetaRL,
    },
    { id: "source", header: "Source", size: COL_W.status, accessorFn: (s) => sourceLabel(s.sourceType), meta: { label: "Source" } satisfies ColumnMetaRL },
    {
      id: "range",
      header: "Dates",
      size: COL_W.text,
      accessorFn: (s) => s.rangeStart ?? "",
      cell: ({ row }) => (row.original.rangeStart ? fmtRange(row.original.rangeStart, row.original.rangeEnd) : <span className="text-muted-foreground">No date range</span>),
      meta: { label: "Dates", exportValue: (s: Snapshot) => (s.rangeStart ? `${s.rangeStart} to ${s.rangeEnd ?? ""}` : "") } satisfies ColumnMetaRL,
    },
    { id: "queries", header: "Queries", size: COL_W.number, accessorFn: (s) => s.tables.queries, cell: ({ row }) => fmtInt(row.original.tables.queries), meta: { label: "Queries", align: "right" } satisfies ColumnMetaRL },
    { id: "pages", header: "Pages", size: COL_W.number, accessorFn: (s) => s.tables.pages, cell: ({ row }) => fmtInt(row.original.tables.pages), meta: { label: "Pages", align: "right" } satisfies ColumnMetaRL },
    { id: "days", header: "Days", size: COL_W.number, accessorFn: (s) => s.tables.dates, cell: ({ row }) => fmtInt(row.original.tables.dates), meta: { label: "Days", align: "right" } satisfies ColumnMetaRL },
    {
      id: "notes",
      header: "Notes",
      size: COL_W.text,
      enableSorting: false,
      cell: ({ row }) => <SnapshotNotes s={row.original} />,
      meta: { label: "Notes", exportSkip: true } satisfies ColumnMetaRL,
    },
    {
      id: "delete",
      header: "Delete",
      size: COL_W.text,
      enableSorting: false,
      cell: ({ row }) => <ConfirmCost variant="destructive" size="xs" label="Delete" disabled={busy} title="Delete this snapshot and its rows" onConfirm={() => removeSnapshot(row.original.id)} />,
      meta: { label: "Delete", exportSkip: true } satisfies ColumnMetaRL,
    },
    // removeSnapshot reads the snapshots and the active one; the columns change only with those and with `busy`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [busy, snapshots, activeSnapshotId]);

  const tabItems: TabItem<Tab>[] = TABS.map((t) => (t.id === "files" ? { id: t.id, label: t.label, count: snapshots.length } : { id: t.id, label: t.label }));

  return (
    <ScrollView>
      <PageHeader
        title="Imports"
        subtitle="Bring in Search Console exports (each becomes a dated snapshot), backlinks from exports or APIs, and the API keys they use."
        actions={
          <Button variant="outline" onClick={handleLoadSample} disabled={busy}>
            <Sparkles /> Load sample data
          </Button>
        }
      />
      <Tabs label="Imports" tabs={tabItems} value={tab} onChange={setTab} />

      {tab === "gsc" && (
        <>
          <GscConnect />
          <GscStorageCard />
          <Ga4Connect />
        </>
      )}

      {tab === "files" && (
        <>
          <Section title="Import a file" description="Each import becomes a dated snapshot of this client's Search Console data.">
            {/* Dropzone */}
            <div
              role="button"
              tabIndex={busy ? -1 : 0}
              aria-disabled={busy}
              aria-label="Choose Search Console export files"
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                pickFiles(e.dataTransfer.files);
              }}
              onClick={() => !busy && fileInput.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !busy) {
                  e.preventDefault();
                  fileInput.current?.click();
                }
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed bg-card/50 px-6 py-12 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                dragging ? "border-primary bg-accent" : "hover:border-primary/50",
                busy && "pointer-events-none opacity-60",
              )}
            >
              <input
                ref={fileInput}
                type="file"
                multiple
                accept=".zip,.csv,.tsv,.txt,.xlsx,.xls"
                className="hidden"
                tabIndex={-1}
                onChange={(e) => pickFiles(e.target.files)}
              />
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-primary">
                <Upload className="h-6 w-6" aria-hidden />
              </div>
              <h3 className="mt-4 text-base font-semibold">Drop a Search Console export here</h3>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                ZIP (the Search Console bulk export), CSV, or Excel. We find the Queries, Pages and Dates tables ourselves.
              </p>
              <div className="mt-4 flex items-center gap-4 text-xs text-muted-foreground">
                <span className="flex items-center gap-1"><FileArchive className="h-3.5 w-3.5" aria-hidden /> .zip</span>
                <span className="flex items-center gap-1"><FileText className="h-3.5 w-3.5" aria-hidden /> .csv</span>
                <span className="flex items-center gap-1"><FileSpreadsheet className="h-3.5 w-3.5" aria-hidden /> .xlsx</span>
              </div>
            </div>

            {/* Configure step */}
            {phase === "configuring" && files.length > 0 && (
              <Card className="space-y-4 p-4">
                <div className="flex flex-wrap gap-2">
                  {files.map((f) => (
                    <Chip key={f.name} variant="neutral" title={f.name}>
                      {f.name}
                    </Chip>
                  ))}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Snapshot label" className="sm:col-span-3">
                    <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. May 2024" />
                  </Field>
                  <Field label="Range start (optional)">
                    <Input type="date" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} />
                  </Field>
                  <Field label="Range end (optional)">
                    <Input type="date" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} />
                  </Field>
                  <div className="flex items-end gap-2">
                    <Button onClick={runImport} className="flex-1">Import snapshot</Button>
                    <Button variant="ghost" onClick={() => { resetForm(); setPhase("idle"); }}>Cancel</Button>
                  </div>
                </div>
                <CheckRow checked={normalizeUrls} onChange={setNormalizeUrls} label="Consolidate URLs: merge www and non-www, drop tracking parameters and trailing slashes" />
                <p className="text-xs text-muted-foreground">
                  Dates are read from a Dates table when there is one; the range fields override them.
                </p>
              </Card>
            )}

            {/* Progress */}
            {phase === "running" && (
              <Card className="space-y-2 p-4">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-medium">Importing…</span>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <span className="tabular-nums">{pct}%</span>
                    {/* File imports only: the sample loads from memory in a moment. */}
                    {abortRef.current && (
                      <Button size="sm" variant="ghost" onClick={() => abortRef.current?.abort()}>
                        Cancel
                      </Button>
                    )}
                  </span>
                </div>
                <Progress value={pct} />
                <p className="text-xs text-muted-foreground">{progressMsg}</p>
              </Card>
            )}

            {/* Results */}
            {phase === "done" && (
              <Note
                tone="good"
                actions={
                  <Button variant="outline" size="sm" onClick={() => setView("today")}>
                    Go to Today's Focus
                  </Button>
                }
              >
                <span className="font-medium">Import complete.</span> {summary}
              </Note>
            )}
            {phase === "error" && <Note tone="bad">{error}</Note>}
          </Section>

          <Section title="Snapshots in this client" description="Delete a snapshot to remove its rows. The reports that used it then read the next one.">
            {wide ? (
              <TableFrame
                rows={snapshots.length}
                density="compact"
                loading={snapshotRows === undefined}
                empty={{ icon: Database, title: "No snapshots yet", description: "Import a Search Console export above, or load the sample data to explore the app." }}
              >
                <DataTable<Snapshot>
                  data={snapshots}
                  columns={columns}
                  getRowId={(s) => s.id}
                  searchText={(s) => `${s.label} ${sourceLabel(s.sourceType)}`}
                  searchPlaceholder="Search snapshots…"
                  exportName="ranklens-snapshots"
                  rowHeight={ROW_H.compact}
                />
              </TableFrame>
            ) : snapshotRows === undefined ? (
              <TableFrame rows={0} loading>
                <span />
              </TableFrame>
            ) : snapshots.length === 0 ? (
              <EmptyState icon={Database} title="No snapshots yet" description="Import a Search Console export above, or load the sample data to explore the app." />
            ) : (
              <PhoneCards
                rows={snapshots}
                getId={(s) => s.id}
                title={(s) => (
                  <span className="block truncate font-medium" title={s.label}>
                    {s.label}
                  </span>
                )}
                stats={(s) => [
                  { label: "Source", value: sourceLabel(s.sourceType) },
                  { label: "Dates", value: s.rangeStart ? fmtRange(s.rangeStart, s.rangeEnd) : "No date range" },
                  { label: "Queries", value: fmtInt(s.tables.queries) },
                  { label: "Pages", value: fmtInt(s.tables.pages) },
                  { label: "Days", value: fmtInt(s.tables.dates) },
                  { label: "Notes", value: s.searchType || s.queriesCapped ? <SnapshotNotes s={s} /> : null },
                  { label: "Delete", value: <ConfirmCost variant="destructive" size="xs" label="Delete" disabled={busy} onConfirm={() => removeSnapshot(s.id)} /> },
                ]}
              />
            )}
          </Section>
        </>
      )}

      {tab === "backlinks" &&
        (projectId ? (
          <BacklinkImports projectId={projectId} />
        ) : (
          <EmptyState icon={Link2} title="Pick a client" description="Backlink imports belong to a client. Choose one in the sidebar." />
        ))}

      {tab === "keys" && (
        <>
          <ApiConnections />
          <IntegrationTokens />
          <SignIns />
          <TimeZoneCard />
        </>
      )}

      {tab === "backups" && <BackupsCard />}
    </ScrollView>
  );
}

/** What is unusual about a snapshot, in chips: its search type, and the 1,000-query cap Search Console puts on an export. Empty when it is plain. */
function SnapshotNotes({ s }: { s: Snapshot }) {
  if (!s.searchType && !s.queriesCapped) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {s.searchType && <Chip variant="neutral">{s.searchType}</Chip>}
      {s.queriesCapped && (
        <Chip variant="warning" title="Search Console gives only the top 1,000 queries in an export.">
          Top 1,000 queries only
        </Chip>
      )}
    </span>
  );
}
