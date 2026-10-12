import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Upload, FileSpreadsheet, FileArchive, FileText, Trash2, Sparkles, CheckCircle2, AlertCircle, Database } from "lucide-react";
import { db, type SourceType } from "@/lib/db";
import { rulesFor } from "@/lib/rules";
import { projectDomain } from "@/lib/projectDomain";
import { importFiles, deleteSnapshot } from "@/lib/import/importer";
import { loadSampleData } from "@/lib/import/sampleData";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { ScrollView } from "@/components/ViewContainer";
import { GscConnect } from "@/components/GscConnect";
import { GscStorageCard } from "@/components/GscStorageCard";
import { BacklinkImports } from "@/components/BacklinkImports";
import { ApiConnections } from "@/components/ApiConnections";
import { IntegrationTokens } from "@/components/IntegrationTokens";
import { BackupsCard } from "@/components/BackupsCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { cn, fmtInt } from "@/lib/utils";

type Phase = "idle" | "configuring" | "running" | "done" | "error";

function sourceLabel(s: SourceType) {
  return { zip: "ZIP", csv: "CSV", xlsx: "Excel", sample: "Sample", api: "GSC API" }[s];
}
function detectSource(files: File[]): SourceType {
  const names = files.map((f) => f.name.toLowerCase());
  if (names.some((n) => n.endsWith(".zip"))) return "zip";
  if (names.some((n) => n.endsWith(".xlsx") || n.endsWith(".xls"))) return "xlsx";
  return "csv";
}

export function Imports() {
  const { projectId, activeSnapshotId, setActiveSnapshotId, setProjectId, createProject, setView } = useAppState();
  const snapshots =
    useLiveQuery(
      () => (projectId ? db.snapshot.where("projectId").equals(projectId).toArray() : []),
      [projectId],
    ) ?? [];
  snapshots.sort((a, b) => b.importedAt - a.importedAt);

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

  async function removeSnapshot(id: string, label: string) {
    if (!confirm(`Delete snapshot "${label}"? This removes its rows.`)) return;
    // Was unguarded: a failed delete surfaced as an unhandled rejection and
    // nothing on screen.
    try {
      await deleteSnapshot(id);
      if (activeSnapshotId === id) {
        const rest = snapshots.filter((x) => x.id !== id);
        setActiveSnapshotId(rest[0]?.id ?? null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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

  return (
    <ScrollView>
      <PageHeader
        title="Imports"
        subtitle="Bring in GSC exports (each becomes a dated snapshot), backlinks from exports or APIs, and the API keys they use."
        actions={
          <Button variant="outline" onClick={handleLoadSample} disabled={busy}>
            <Sparkles className="h-4 w-4" /> Load sample data
          </Button>
        }
      />

      <GscConnect />

      <div className="flex items-center gap-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <div className="h-px flex-1 bg-border" /> or import a file <div className="h-px flex-1 bg-border" />
      </div>

      {/* Dropzone */}
      <div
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
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed bg-card/50 px-6 py-12 text-center transition-colors",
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
          onChange={(e) => pickFiles(e.target.files)}
        />
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-primary">
          <Upload className="h-6 w-6" />
        </div>
        <h3 className="mt-4 text-base font-semibold">Drop a GSC export here</h3>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          ZIP (the GSC bulk export), CSV, or Excel. We auto-detect the Queries / Pages / Dates tables.
        </p>
        <div className="mt-4 flex items-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1"><FileArchive className="h-3.5 w-3.5" /> .zip</span>
          <span className="flex items-center gap-1"><FileText className="h-3.5 w-3.5" /> .csv</span>
          <span className="flex items-center gap-1"><FileSpreadsheet className="h-3.5 w-3.5" /> .xlsx</span>
        </div>
      </div>

      {/* Configure step */}
      {phase === "configuring" && files.length > 0 && (
        <div className="rounded-xl border bg-card p-5 shadow-soft">
          <div className="mb-4 flex flex-wrap gap-2">
            {files.map((f) => (
              <Badge key={f.name} variant="secondary">{f.name}</Badge>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-3">
              <label className="text-sm font-medium">Snapshot label</label>
              <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. May 2024" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Range start (optional)</label>
              <Input type="date" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Range end (optional)</label>
              <Input type="date" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} />
            </div>
            <div className="flex items-end gap-2">
              <Button onClick={runImport} className="flex-1">Import snapshot</Button>
              <Button variant="ghost" onClick={() => { resetForm(); setPhase("idle"); }}>Cancel</Button>
            </div>
          </div>
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={normalizeUrls}
              onChange={(e) => setNormalizeUrls(e.target.checked)}
              className="h-4 w-4 rounded border-input accent-primary"
            />
            Consolidate URLs — merge www/non-www, drop tracking params &amp; trailing slashes
          </label>
          <p className="mt-3 text-xs text-muted-foreground">
            Dates are auto-detected from a Dates table when present; the range fields are an override.
          </p>
        </div>
      )}

      {/* Progress */}
      {phase === "running" && (
        <div className="rounded-xl border bg-card p-5 shadow-soft">
          <div className="mb-2 flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">Importing…</span>
            <span className="flex items-center gap-2 text-muted-foreground">
              {pct}%
              {/* File imports only: the sample loads from memory in a moment. */}
              {abortRef.current && (
                <Button size="sm" variant="ghost" onClick={() => abortRef.current?.abort()}>
                  Cancel
                </Button>
              )}
            </span>
          </div>
          <Progress value={pct} />
          <p className="mt-2 text-xs text-muted-foreground">{progressMsg}</p>
        </div>
      )}

      {/* Result banners */}
      {phase === "done" && (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-medium">Import complete</p>
            <p className="text-emerald-700">{summary}</p>
            <button className="mt-1 font-medium underline" onClick={() => setView("today")}>
              Go to Today's Focus →
            </button>
          </div>
        </div>
      )}
      {phase === "error" && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-medium">Import problem</p>
            <p className="text-red-700">{error}</p>
          </div>
        </div>
      )}

      {/* Snapshot list */}
      <div>
        <h2 className="mb-3 text-sm font-semibold">
          Snapshots in this project
        </h2>
        {snapshots.length === 0 ? (
          <EmptyState
            icon={Database}
            title="No snapshots yet"
            description="Import a GSC export above, or load the sample data to explore the app."
          />
        ) : (
          <div className="space-y-2">
            {snapshots.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-4 rounded-xl border bg-card p-4 shadow-soft">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{s.label}</span>
                    <Badge variant="muted">{sourceLabel(s.sourceType)}</Badge>
                    {s.searchType && <Badge variant="secondary">{s.searchType}</Badge>}
                    {s.queriesCapped && <Badge variant="warning">top 1,000 (GSC cap)</Badge>}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {s.rangeStart ? `${s.rangeStart} → ${s.rangeEnd}` : "no date range"} ·{" "}
                    {fmtInt(s.tables.queries)} queries · {fmtInt(s.tables.pages)} pages · {fmtInt(s.tables.dates)} days
                    {s.urlsNormalized ? " · URLs consolidated" : ""}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={busy}
                  onClick={() => void removeSnapshot(s.id, s.label)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <GscStorageCard />

      {/* Backlinks: exports and API fetches for this client or its competitors, and the keys they use. */}
      {projectId && <BacklinkImports projectId={projectId} />}
      <ApiConnections />
      <IntegrationTokens />
      <BackupsCard />
    </ScrollView>
  );
}
