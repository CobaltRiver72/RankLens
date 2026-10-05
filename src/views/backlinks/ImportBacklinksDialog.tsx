import * as React from "react";
import { addManualLinkPairs, parseLinkPairs } from "@/lib/backlinks/manualLinks";
import { db } from "@/lib/db";
import { useLiveQuery } from "dexie-react-hooks";
import * as Select from "@radix-ui/react-select";
import {
  Upload,
  FileSpreadsheet,
  FileArchive,
  FileText,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  Check,
  Wand2,
} from "lucide-react";
import { parseBacklinkFiles, commitParsedBacklinks } from "@/lib/backlinks/importer";
import { classifyBacklinkHeader } from "@/lib/backlinks/detect";
import { TOOL_SHORT, capBadge } from "@/lib/backlinks/copy";
import type {
  ParsedBacklinkImport,
  ParsedBacklinkFile,
  BacklinkImportSummary,
  BacklinkField,
  BacklinkReportType,
  BacklinkTool,
  BacklinkColumnMap,
  BacklinkManualMapping,
  LinkGranularity,
} from "@/lib/backlinks/types";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { cn, fmtInt } from "@/lib/utils";
import { competitorReportOf, uploadCompetitorFile } from "@/lib/market/backlinks";
import { normalizeDomain, projectDomain } from "@/lib/projectDomain";

const IGNORE = "__ignore__";

/** Column → logical field choices offered in the manual-mapping grid. */
const FIELD_OPTIONS: Array<{ value: BacklinkField; label: string }> = [
  { value: "sourceUrl", label: "Source / referring page URL" },
  { value: "sourceDomain", label: "Source / referring domain" },
  { value: "targetUrl", label: "Target URL (your page)" },
  { value: "anchor", label: "Anchor text" },
  { value: "firstSeen", label: "First seen / discovered" },
  { value: "lastSeen", label: "Last seen" },
  { value: "domainRating", label: "Domain Rating (DR)" },
  { value: "urlRating", label: "URL Rating (UR)" },
  { value: "authorityScore", label: "Authority Score / AScore" },
  { value: "nofollow", label: "Nofollow" },
  { value: "ugc", label: "UGC" },
  { value: "sponsored", label: "Sponsored" },
  { value: "linkType", label: "Link type" },
  { value: "lostStatus", label: "Lost status" },
  { value: "httpCode", label: "HTTP status code" },
  { value: "linkCount", label: "Link count" },
  { value: "targetCount", label: "Target-page count" },
  { value: "externalLinks", label: "External links" },
  { value: "internalLinks", label: "Internal links" },
];

/** Report-type choices; each carries its tool + granularity (drives validation). */
const REPORT_OPTIONS: Array<{
  value: BacklinkReportType;
  tool: BacklinkTool;
  label: string;
  granularity: LinkGranularity;
}> = [
  { value: "ahrefs_backlinks", tool: "ahrefs", label: "Ahrefs — Backlinks", granularity: "link" },
  { value: "ahrefs_refdomains", tool: "ahrefs", label: "Ahrefs — Referring domains", granularity: "domain" },
  { value: "semrush_backlinks", tool: "semrush", label: "Semrush — Backlinks", granularity: "link" },
  { value: "semrush_refdomains", tool: "semrush", label: "Semrush — Referring domains", granularity: "domain" },
  { value: "mangools_backlinks", tool: "mangools", label: "Mangools — LinkMiner backlinks", granularity: "link" },
  { value: "gsc_latest_links", tool: "gsc", label: "GSC — Latest / sample links", granularity: "sourcePage" },
  { value: "gsc_top_target_pages", tool: "gsc", label: "GSC — Top target pages", granularity: "targetPage" },
  { value: "gsc_top_linking_sites", tool: "gsc", label: "GSC — Top linking sites", granularity: "domain" },
];

/** First column claiming each field wins (mirrors detectBacklinkTable). */
function buildColumns(fieldByCol: string[]): BacklinkColumnMap {
  const columns: BacklinkColumnMap = {};
  fieldByCol.forEach((f, i) => {
    if (f && f !== IGNORE && !(f in columns)) columns[f as BacklinkField] = i;
  });
  return columns;
}

/** Minimum-column requirement per granularity (matches the worker's row builder). */
function requirementMet(granularity: LinkGranularity, columns: BacklinkColumnMap): boolean {
  const has = (f: BacklinkField) => columns[f] !== undefined;
  if (granularity === "domain") return has("sourceDomain");
  if (granularity === "targetPage") return has("targetUrl");
  if (granularity === "link") return has("sourceUrl") && has("targetUrl");
  return has("sourceUrl"); // sourcePage
}

function requirementHint(granularity: LinkGranularity): string {
  if (granularity === "domain") return "Map a referring / source domain column.";
  if (granularity === "targetPage") return "Map a target URL column.";
  if (granularity === "link") return "Map a source URL and a target URL column.";
  return "Map a source / referring page URL column.";
}

type Phase = "idle" | "parsing" | "review" | "committing" | "summary" | "error";

export function ImportBacklinksDialog({
  open,
  onOpenChange,
  projectId,
  onDone,
  initialOwner = "client",
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
  onDone?: () => void;
  /** "client", or a competitor's domain (Imports → Backlinks opens the dialog for a chosen competitor). */
  initialOwner?: string;
}) {
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [dragging, setDragging] = React.useState(false);
  const [pct, setPct] = React.useState(0);
  const [progressMsg, setProgressMsg] = React.useState("");
  const [error, setError] = React.useState("");
  const [parsed, setParsed] = React.useState<ParsedBacklinkImport | null>(null);
  const [summary, setSummary] = React.useState<BacklinkImportSummary | null>(null);
  const [files, setFiles] = React.useState<File[]>([]);
  const [manualMappings, setManualMappings] = React.useState<Record<string, BacklinkManualMapping>>({});
  const [remapping, setRemapping] = React.useState(false);
  const fileInput = React.useRef<HTMLInputElement>(null);
  // Whose links these are: the client's (the normal import and reconcile), or one of its competitors'
  // (sent to the server's market store, never mixed into the client's numbers). docs/COMPETITOR-PLAN.md Phase 2.
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [owner, setOwner] = React.useState<string>("client");
  const [ownerOther, setOwnerOther] = React.useState("");
  const [compResult, setCompResult] = React.useState<{ competitor: string; files: number; rows: number; skipped: string[] } | null>(null);
  const competitorDomain = owner === "client" ? null : owner === "__other__" ? normalizeDomain(ownerOther) ?? null : owner;

  function reset() {
    setPhase("idle");
    setDragging(false);
    setPct(0);
    setProgressMsg("");
    setError("");
    setParsed(null);
    setSummary(null);
    setFiles([]);
    setManualMappings({});
    setRemapping(false);
    setCompResult(null);
    // Every opening starts as the client's own import unless a competitor was chosen before opening.
    const known = initialOwner === "client" || (project?.competitorDomains ?? []).includes(initialOwner);
    setOwner(known ? initialOwner : "__other__");
    setOwnerOther(known ? "" : initialOwner);
    if (fileInput.current) fileInput.current.value = "";
  }

  // Fresh slate whenever the dialog is (re)opened.
  React.useEffect(() => {
    if (open) reset();
  }, [open]);

  function handleOpenChange(v: boolean) {
    if (!v) reset();
    onOpenChange(v);
  }

  async function pickFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const picked = Array.from(list);
    setFiles(picked);
    setManualMappings({});
    setPhase("parsing");
    setPct(0);
    setError("");
    try {
      const result = await parseBacklinkFiles(picked, (p, m) => {
        setPct(p);
        setProgressMsg(m);
      });
      setParsed(result);
      setPhase("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  /** Apply a user column mapping to one unrecognized file and re-parse everything. */
  async function applyMapping(fileName: string, mapping: BacklinkManualMapping) {
    const next = { ...manualMappings, [fileName]: mapping };
    setManualMappings(next);
    setRemapping(true);
    setError("");
    try {
      const result = await parseBacklinkFiles(files, undefined, next);
      setParsed(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    } finally {
      setRemapping(false);
    }
  }

  const recognized = parsed?.files.filter((f) => f.tool !== null) ?? [];

  async function runCompetitorImport(competitor: string) {
    if (!parsed) return;
    if (competitor === normalizeDomain(project ? projectDomain(project) : undefined)) {
      setError("That is this client's own domain: choose \"This client\" instead.");
      setPhase("error");
      return;
    }
    setPhase("committing");
    setPct(0);
    setError("");
    try {
      const usable = recognized.filter((f) => competitorReportOf(f));
      const skipped = recognized.filter((f) => !competitorReportOf(f)).map((f) => f.fileName);
      if (!usable.length) throw new Error("None of these files can describe a competitor: use an Ahrefs, Semrush or Mangools backlinks or referring-domains export of their site.");
      let rows = 0;
      for (const [i, f] of usable.entries()) {
        setProgressMsg(`${f.fileName}…`);
        rows += await uploadCompetitorFile(projectId, competitor, f, (p) => setPct(Math.round(((i + p / 100) / usable.length) * 100)));
      }
      // Offered for the client's other keywords and imports from now on.
      if (project && !(project.competitorDomains ?? []).includes(competitor)) {
        await db.project.update(project.id, { competitorDomains: [...(project.competitorDomains ?? []), competitor], updatedAt: Date.now() });
      }
      setCompResult({ competitor, files: usable.length, rows, skipped });
      setPhase("summary");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  async function runImport() {
    if (!parsed) return;
    if (competitorDomain) return runCompetitorImport(competitorDomain);
    setPhase("committing");
    setPct(0);
    setError("");
    try {
      const res = await commitParsedBacklinks(projectId, parsed, (p, m) => {
        setPct(p);
        setProgressMsg(m);
      });
      setSummary(res);
      setPhase("summary");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  const busy = phase === "parsing" || phase === "committing";

  // --- paste-a-list path ----------------------------------------------------
  //
  // Here rather than on its own screen because "bring links in" is one job, and
  // a file and a pasted list are two shapes of it. Reconcile does the rest: a
  // pasted URL is grouped under its domain automatically, joining the existing
  // row when that domain is already known.
  const [pasteOpen, setPasteOpen] = React.useState(false);
  const [pasteText, setPasteText] = React.useState("");
  const [pasteBusy, setPasteBusy] = React.useState(false);
  const [pasteResult, setPasteResult] = React.useState<string | null>(null);
  /**
   * The page these links point at.
   *
   * A link built by hand this morning is in no index anywhere, so nothing can
   * ever discover what it points at. The moment it is pasted is the only moment
   * that knowledge is free — after that it is a manual audit.
   */
  const [defaultTarget, setDefaultTarget] = React.useState("");
  const services =
    useLiveQuery(
      () => (projectId ? db.servicePage.where("projectId").equals(projectId).toArray() : []),
      [projectId],
    ) ?? [];
  const preview = React.useMemo(
    () => parseLinkPairs(pasteText, defaultTarget || undefined),
    [pasteText, defaultTarget],
  );

  const runPaste = React.useCallback(async () => {
    if (!projectId) return;
    setPasteBusy(true);
    setPasteResult(null);
    try {
      const { pairs, rejected } = parseLinkPairs(pasteText, defaultTarget || undefined);
      const r = await addManualLinkPairs(projectId, pairs);
      const mapped = pairs.filter((x) => x.target).length;
      const bits = [`${r.added} added`];
      if (mapped) bits.push(`${mapped} mapped to a page`);
      if (r.alreadyPresent) bits.push(`${r.alreadyPresent} already there`);
      if (rejected.length) bits.push(`${rejected.length} not a URL`);
      setPasteResult(`${bits.join(" · ")} — reconciled into ${r.links} links across ${r.domains} domains.`);
      setPasteText("");
    } catch (e) {
      setPasteResult(e instanceof Error ? e.message : String(e));
    } finally {
      setPasteBusy(false);
    }
  }, [projectId, pasteText, defaultTarget]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import backlinks</DialogTitle>
          <DialogDescription>
            Drop your GSC, Ahrefs, and Semrush link exports. We auto-detect each report and reconcile
            them across tools.
          </DialogDescription>
        </DialogHeader>

        {phase === "idle" && (
          <div className="rounded-lg border bg-card p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">Or paste a list of links</div>
                <p className="text-xs text-muted-foreground">
                  For URLs Search Console counted but did not export, and for links built too recently for any
                  tool to have indexed them.
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setPasteOpen((v) => !v)}>
                {pasteOpen ? "Hide" : "Paste links"}
              </Button>
            </div>
            {pasteOpen && (
              <div className="mt-3 space-y-2">
                <textarea
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  rows={5}
                  placeholder={
                    "One link per line. Add the page it points at after a comma:\n" +
                    "https://forum.example.com/thread/99, https://yoursite.com/ceramic-coating\n" +
                    "https://somesite.com/profile/you"
                  }
                  className="w-full rounded-md border bg-background p-2 font-mono text-xs"
                />

                {/* The page a line with no target of its own falls back to. */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">Points at</span>
                  <input
                    list="ranklens-service-pages"
                    value={defaultTarget}
                    onChange={(e) => setDefaultTarget(e.target.value)}
                    placeholder="(no page — grouped by domain only)"
                    className="h-8 min-w-[18rem] flex-1 rounded-md border bg-background px-2 text-xs outline-none focus:ring-1 focus:ring-ring"
                  />
                  <datalist id="ranklens-service-pages">
                    {services
                      .filter((sv) => sv.url)
                      .map((sv) => (
                        <option key={sv.id} value={sv.url}>
                          {sv.name}
                        </option>
                      ))}
                  </datalist>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-muted-foreground">
                    {preview.pairs.length > 0
                      ? `${preview.pairs.length} link${preview.pairs.length === 1 ? "" : "s"} recognised · ${preview.pairs.filter((x) => x.target).length} mapped to a page${preview.rejected.length ? ` · ${preview.rejected.length} ignored (not a URL)` : ""}`
                      : "Full URLs. A mapped link counts towards that page's link total."}
                  </span>
                  <Button size="sm" disabled={pasteBusy || preview.pairs.length === 0} onClick={() => void runPaste()}>
                    {pasteBusy ? "Adding…" : `Add ${preview.pairs.length || ""} link${preview.pairs.length === 1 ? "" : "s"}`}
                  </Button>
                </div>
                {pasteResult && <p className="text-xs text-emerald-700">{pasteResult}</p>}
              </div>
            )}
          </div>
        )}

        {/* Dropzone (idle) */}
        {phase === "idle" && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void pickFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInput.current?.click()}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed bg-card/50 px-6 py-10 text-center transition-colors",
              dragging ? "border-primary bg-accent" : "hover:border-primary/50",
            )}
          >
            <input
              ref={fileInput}
              type="file"
              multiple
              accept=".csv,.tsv,.txt,.xlsx,.xls,.zip"
              className="hidden"
              onChange={(e) => void pickFiles(e.target.files)}
            />
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-primary">
              <Upload className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-base font-semibold">Drop backlink exports here</h3>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              CSV, Excel, or ZIP from Google Search Console, Ahrefs, or Semrush. Import several at once.
            </p>
            <div className="mt-4 flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><FileText className="h-3.5 w-3.5" /> .csv</span>
              <span className="flex items-center gap-1"><FileSpreadsheet className="h-3.5 w-3.5" /> .xlsx</span>
              <span className="flex items-center gap-1"><FileArchive className="h-3.5 w-3.5" /> .zip</span>
            </div>
          </div>
        )}

        {/* Progress (parsing / committing) */}
        {busy && (
          <div className="rounded-xl border bg-card p-5 shadow-soft">
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="font-medium">{phase === "parsing" ? "Detecting…" : "Importing…"}</span>
              <span className="text-muted-foreground">{pct}%</span>
            </div>
            <Progress value={pct} />
            <p className="mt-2 text-xs text-muted-foreground">{progressMsg}</p>
          </div>
        )}

        {/* Detection review */}
        {phase === "review" && parsed && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 text-sm">
            <label htmlFor="bl-owner" className="font-medium">
              Whose links are these?
            </label>
            <select id="bl-owner" value={owner} onChange={(e) => setOwner(e.target.value)} className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm">
              <option value="client">This client{project ? ` (${projectDomain(project) ?? project.name})` : ""}</option>
              {(project?.competitorDomains ?? []).map((d) => (
                <option key={d} value={d}>
                  Competitor: {d}
                </option>
              ))}
              <option value="__other__">Another competitor…</option>
            </select>
            {owner === "__other__" && (
              <input value={ownerOther} onChange={(e) => setOwnerOther(e.target.value)} placeholder="their domain, e.g. rival.com" className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" aria-label="Competitor domain" />
            )}
            {competitorDomain && (
              <p className="w-full text-xs text-muted-foreground">
                Kept apart from this client's own links, for comparing (Backlinks → Compare). Search Console exports can't describe a competitor and are skipped.
              </p>
            )}
          </div>
        )}
        {phase === "review" && parsed && (
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {parsed.files.map((f, i) => {
              const cap = f.reportType ? capBadge(f.reportType) : null;
              const unrecognized = f.tool === null;
              const wrongType = f.notBacklinks; // recognizably not a backlinks export
              const mappable =
                unrecognized && !wrongType && !!f.headers && f.headers.length > 0 && !!f.sampleRows;
              const mapped = !unrecognized && manualMappings[f.fileName] !== undefined;
              return (
                <div key={`${f.fileName}-${i}`} className="rounded-lg border bg-card text-sm shadow-soft">
                  <div className="flex items-center justify-between gap-3 p-3">
                    <div className="flex min-w-0 items-center gap-2">
                      {unrecognized ? (
                        <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate font-medium">{f.fileName}</div>
                        <div className="text-xs text-muted-foreground">
                          {wrongType === "gsc-performance"
                            ? "GSC Search-performance export — not a backlinks file"
                            : f.parseNote
                              ? `couldn't read: ${f.parseNote}`
                              : unrecognized
                                ? "unrecognized format"
                                : `${TOOL_SHORT[f.tool!]} · ${f.reportType} — ${fmtInt(f.rowCount)} rows`}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {mapped && <Badge variant="success">mapped</Badge>}
                      {wrongType ? (
                        <Badge variant="muted">not backlinks</Badge>
                      ) : (
                        unrecognized && <Badge variant="warning">unrecognized</Badge>
                      )}
                      {f.truncated && <Badge variant="warning">truncated</Badge>}
                      {cap && (
                        <Badge variant="muted" title={cap.tooltip}>
                          {cap.label}
                        </Badge>
                      )}
                    </div>
                  </div>
                  {wrongType === "gsc-performance" && (
                    <div className="border-t px-3 py-2 text-xs text-muted-foreground">
                      This is a Search Console <strong>Performance-on-Search</strong> export (queries, pages,
                      clicks &amp; impressions) — it contains no backlinks. Import it under{" "}
                      <strong>Keywords / Pages</strong> instead. For GSC backlinks, use Search Console →{" "}
                      <strong>Links</strong> → export (Top linking sites / Latest links).
                    </div>
                  )}
                  {mappable && (
                    <ColumnMapper
                      file={f}
                      busy={remapping}
                      onApply={(m) => void applyMapping(f.fileName, m)}
                    />
                  )}
                </div>
              );
            })}
            {recognized.length === 0 &&
              (parsed.files.some((f) => f.notBacklinks) ? (
                <p className="text-sm text-muted-foreground">
                  These look like Search Console performance exports, not backlink files — nothing to import
                  here. Import them under Keywords / Pages, or drop a backlinks export (Ahrefs / Semrush
                  “Backlinks”, or GSC “Links”).
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  None of these files were auto-recognized. Use “Map columns” on a file below to import it, or
                  cancel.
                </p>
              ))}
          </div>
        )}

        {/* Summary */}
        {phase === "summary" && compResult && (
          <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="min-w-0">
              <p className="font-medium">Saved as {compResult.competitor}'s links</p>
              <p className="text-emerald-700">
                {fmtInt(compResult.rows)} rows from {compResult.files} file{compResult.files === 1 ? "" : "s"}. This client's own backlinks are unchanged.
                {compResult.skipped.length ? ` Skipped (not a competitor export): ${compResult.skipped.join(", ")}.` : ""}
              </p>
            </div>
          </div>
        )}
        {phase === "summary" && summary && (
          <div className="space-y-3">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-medium">Import complete</p>
                <p className="text-emerald-700">
                  {fmtInt(summary.totalRows)} rows · {fmtInt(summary.uniqueLinks)} unique links ·{" "}
                  {fmtInt(summary.refDomains)} referring domains · {fmtInt(summary.matchedMultiTool)} matched
                  across 2+ tools
                </p>
              </div>
            </div>
            {summary.warnings.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                <ul className="list-disc space-y-0.5 pl-4">
                  {summary.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Error banner */}
        {phase === "error" && (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-medium">Import problem</p>
              <p className="text-red-700">{error}</p>
            </div>
          </div>
        )}

        <DialogFooter>
          {phase === "review" && (
            <>
              <Button variant="ghost" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={runImport} disabled={recognized.length === 0 || (owner === "__other__" && !competitorDomain)}>
                {competitorDomain ? `Save as ${competitorDomain}'s links` : `Import ${recognized.length} ${recognized.length === 1 ? "file" : "files"}`}
              </Button>
            </>
          )}
          {phase === "summary" && (
            <Button
              onClick={() => {
                onDone?.();
                onOpenChange(false);
              }}
            >
              {compResult ? "Done" : "View reconciliation"}
            </Button>
          )}
          {phase === "error" && (
            <Button variant="outline" onClick={reset}>
              Try again
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// --- Manual column mapping (unrecognized files) -----------------------------

/** Small styled Radix Select wrapper (matches the app's inline selects). */
function PickSelect({
  value,
  onValueChange,
  placeholder,
  className,
  children,
}: {
  value: string;
  onValueChange: (v: string) => void;
  placeholder: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Select.Root value={value || undefined} onValueChange={onValueChange}>
      <Select.Trigger
        className={cn(
          "inline-flex items-center justify-between gap-1 rounded-md border border-input bg-card px-2 py-1 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        <Select.Value placeholder={placeholder} />
        <Select.Icon>
          <ChevronDown className="h-3 w-3 opacity-60" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          className="z-[60] max-h-64 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-md"
        >
          <Select.Viewport className="p-1">{children}</Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

function PickItem({ value, label }: { value: string; label: string }) {
  return (
    <Select.Item
      value={value}
      className="relative flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 pr-7 text-xs outline-none data-[highlighted]:bg-accent"
    >
      <Select.ItemText>{label}</Select.ItemText>
      <Select.ItemIndicator className="absolute right-2">
        <Check className="h-3 w-3 text-primary" />
      </Select.ItemIndicator>
    </Select.Item>
  );
}

/**
 * Expander shown under an unrecognized file: pick a report type, map each column
 * to a logical field (pre-filled from a best-guess header match), then Apply to
 * re-parse the file with the mapping. Requires a source URL/domain (+ target for
 * link reports) before it can be applied.
 */
function ColumnMapper({
  file,
  busy,
  onApply,
}: {
  file: ParsedBacklinkFile;
  busy: boolean;
  onApply: (m: BacklinkManualMapping) => void;
}) {
  const headers = file.headers ?? [];
  const sample = file.sampleRows ?? [];
  const [open, setOpen] = React.useState(false);
  const [reportType, setReportType] = React.useState<BacklinkReportType | "">("");
  const [fieldByCol, setFieldByCol] = React.useState<string[]>(() =>
    headers.map((h) => classifyBacklinkHeader(h) ?? IGNORE),
  );

  const report = REPORT_OPTIONS.find((r) => r.value === reportType) ?? null;
  const columns = buildColumns(fieldByCol);
  const valid = report !== null && requirementMet(report.granularity, columns);

  function setCol(i: number, v: string) {
    setFieldByCol((prev) => {
      const next = [...prev];
      next[i] = v;
      return next;
    });
  }

  return (
    <div className="border-t">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 px-3 py-2 text-xs font-medium text-primary hover:bg-accent/50"
      >
        <Wand2 className="h-3.5 w-3.5" />
        {open ? "Hide column mapping" : "Map columns"}
      </button>
      {open && (
        <div className="space-y-3 border-t p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">Report type</span>
            <PickSelect
              value={reportType}
              onValueChange={(v) => setReportType(v as BacklinkReportType)}
              placeholder="Choose report…"
              className="min-w-56"
            >
              {REPORT_OPTIONS.map((r) => (
                <PickItem key={r.value} value={r.value} label={r.label} />
              ))}
            </PickSelect>
          </div>

          <div className="overflow-x-auto rounded-md border">
            <table className="border-collapse text-left text-xs">
              <thead>
                <tr className="border-b bg-muted/40">
                  {headers.map((h, i) => (
                    <th key={i} className="min-w-40 p-2 align-top font-normal">
                      <div className="mb-1 max-w-48 truncate font-medium" title={h}>
                        {h || `Column ${i + 1}`}
                      </div>
                      <PickSelect
                        value={fieldByCol[i] || IGNORE}
                        onValueChange={(v) => setCol(i, v)}
                        placeholder="Ignore"
                        className="w-full"
                      >
                        <PickItem value={IGNORE} label="Ignore" />
                        {FIELD_OPTIONS.map((f) => (
                          <PickItem key={f.value} value={f.value} label={f.label} />
                        ))}
                      </PickSelect>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sample.map((row, ri) => (
                  <tr key={ri} className="border-b last:border-0">
                    {headers.map((_, ci) => (
                      <td key={ci} className="max-w-48 truncate p-2 text-muted-foreground" title={row[ci] ?? ""}>
                        {row[ci] ?? ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              {report
                ? valid
                  ? "Ready to import this file."
                  : requirementHint(report.granularity)
                : "Pick a report type to continue."}
            </p>
            <Button
              size="sm"
              disabled={!valid || busy}
              onClick={() => {
                if (report) onApply({ tool: report.tool, reportType: report.value, columns });
              }}
            >
              {busy ? "Applying…" : "Apply mapping"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
