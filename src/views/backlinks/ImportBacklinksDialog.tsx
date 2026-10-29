import * as React from "react";
import { addManualLinkPairs, parseLinkPairs } from "@/lib/backlinks/manualLinks";
import { db } from "@/lib/db";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Upload,
  FileSpreadsheet,
  FileArchive,
  FileText,
  CheckCircle2,
  AlertCircle,
  Wand2,
} from "lucide-react";
import { parseBacklinkFiles, commitParsedBacklinks } from "@/lib/backlinks/importer";
import { classifyBacklinkHeader } from "@/lib/backlinks/detect";
import { capBadge, TOOL_PLAIN } from "@/lib/backlinks/copy";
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
import { Chip } from "@/components/ui/chip";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Progress } from "@/components/ui/progress";
import { Section } from "@/components/ui/section";
import { Textarea } from "@/components/ui/textarea";
import { cn, fmtInt } from "@/lib/utils";
import { competitorReportOf, uploadCompetitorFile } from "@/lib/market/backlinks";
import { sameSite, whoseWords, wrongSite } from "@/lib/backlinks/whose";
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

/** Where to export a competitor's links in each tool (one line, shown when the dialog is opened for a tool). */
export const EXPORT_HINT: Record<"ahrefs" | "semrush" | "mangools", string> = {
  ahrefs: "In Ahrefs: Site Explorer → their domain → Backlinks → Export (CSV).",
  semrush: "In Semrush: Backlink Analytics → their domain → Backlinks tab → Export (CSV).",
  mangools: "In Mangools: LinkMiner → their domain → Export → CSV.",
};

type Phase = "idle" | "parsing" | "review" | "committing" | "summary" | "error";

export function ImportBacklinksDialog({
  open,
  onOpenChange,
  projectId,
  onDone,
  initialOwner = "client",
  initialTool,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
  onDone?: () => void;
  /** "client", or a competitor's domain (Imports → Backlinks opens the dialog for a chosen competitor). */
  initialOwner?: string;
  /** The tool the export should come from (the coverage grid's Upload CSV): a one-line hint on where to export it, and a warning if the file is from another tool. */
  initialTool?: "ahrefs" | "semrush" | "mangools";
}) {
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [dragging, setDragging] = React.useState(false);
  const [pct, setPct] = React.useState(0);
  const [progressMsg, setProgressMsg] = React.useState("");
  // What went wrong in plain words, and the tool's own text (kept for the hover).
  const [error, setError] = React.useState("");
  const [errorRaw, setErrorRaw] = React.useState("");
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
  // "Save anyway" after the warning that a file is another site's links (whose.ts). Cleared whenever the owner or the files change.
  const [anyway, setAnyway] = React.useState(false);

  function reset() {
    setPhase("idle");
    setDragging(false);
    setPct(0);
    setProgressMsg("");
    setError("");
    setErrorRaw("");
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

  function fail(plain: string, raw?: unknown) {
    setError(plain);
    setErrorRaw(raw == null ? "" : raw instanceof Error ? raw.message : String(raw));
    setPhase("error");
  }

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
    setErrorRaw("");
    try {
      const result = await parseBacklinkFiles(picked, (p, m) => {
        setPct(p);
        setProgressMsg(m);
      });
      setParsed(result);
      setPhase("review");
    } catch (e) {
      fail("We couldn't read those files. Check they are CSV, Excel or ZIP exports and try again.", e);
    }
  }

  /** Apply a user column mapping to one unrecognized file and re-parse everything. */
  async function applyMapping(fileName: string, mapping: BacklinkManualMapping) {
    const next = { ...manualMappings, [fileName]: mapping };
    setManualMappings(next);
    setRemapping(true);
    setError("");
    setErrorRaw("");
    try {
      const result = await parseBacklinkFiles(files, undefined, next);
      setParsed(result);
    } catch (e) {
      fail("We couldn't apply that column choice. Check the columns and try again.", e);
    } finally {
      setRemapping(false);
    }
  }

  const recognized = parsed?.files.filter((f) => f.tool !== null) ?? [];
  // Whose links each file holds, against whose they are about to be saved as: the client's site or the chosen competitor's.
  // A file that is another site's links is stopped here (detaillounge.com's file saved as roughrate.com's, 2026-10-29).
  const clientSite = project ? projectDomain(project) ?? null : null;
  const expected = competitorDomain ?? (owner === "client" ? clientSite : null);
  const mismatches = React.useMemo(
    () => (expected ? recognized.flatMap((f) => { const w = wrongSite(f, expected); return w ? [{ f, w }] : []; }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parsed, expected],
  );
  React.useEffect(() => setAnyway(false), [parsed, expected]);
  // When every stopped file is one other site's: the one-click fix is to save them as that site's links.
  const otherSite = mismatches.length && mismatches.every(({ w }) => sameSite(w.site, mismatches[0].w.site)) ? mismatches[0].w.site : null;
  function saveAsSite(site: string) {
    if (clientSite && sameSite(site, clientSite)) return setOwner("client");
    const listed = (project?.competitorDomains ?? []).find((d) => sameSite(d, site));
    if (listed) return setOwner(listed);
    setOwner("__other__");
    setOwnerOther(site);
  }

  async function runCompetitorImport(competitor: string) {
    if (!parsed) return;
    if (competitor === normalizeDomain(project ? projectDomain(project) : undefined)) {
      fail("That is this client's own domain. Choose \"This client\" instead.");
      return;
    }
    setPhase("committing");
    setPct(0);
    setError("");
    setErrorRaw("");
    try {
      const usable = recognized.filter((f) => competitorReportOf(f));
      const skipped = recognized.filter((f) => !competitorReportOf(f)).map((f) => f.fileName);
      if (!usable.length) {
        fail("None of these files can describe a competitor. Use an Ahrefs, Semrush or Mangools backlinks or referring-domains export of their site.");
        return;
      }
      let rows = 0;
      for (const [i, f] of usable.entries()) {
        setProgressMsg(`${f.fileName}…`);
        rows += await uploadCompetitorFile(projectId, competitor, f, (p) => setPct(Math.round(((i + p / 100) / usable.length) * 100)), anyway);
      }
      // Offered for the client's other keywords and imports from now on.
      if (project && !(project.competitorDomains ?? []).includes(competitor)) {
        await db.project.update(project.id, { competitorDomains: [...(project.competitorDomains ?? []), competitor], updatedAt: Date.now() });
      }
      setCompResult({ competitor, files: usable.length, rows, skipped });
      setPhase("summary");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      fail(/not saved/i.test(msg) ? msg : "The competitor's links couldn't be saved. Try again.", e);
    }
  }

  async function runImport() {
    if (!parsed) return;
    if (competitorDomain) return runCompetitorImport(competitorDomain);
    setPhase("committing");
    setPct(0);
    setError("");
    setErrorRaw("");
    try {
      const res = await commitParsedBacklinks(projectId, parsed, (p, m) => {
        setPct(p);
        setProgressMsg(m);
      });
      setSummary(res);
      setPhase("summary");
    } catch (e) {
      fail("The import didn't finish. Try again.", e);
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
  const [pasteResult, setPasteResult] = React.useState<{ tone: "good" | "bad"; text: string; raw?: string } | null>(null);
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
      setPasteResult({ tone: "good", text: `${bits.join(" · ")}. That makes ${fmtInt(r.links)} links across ${fmtInt(r.domains)} sites.` });
      setPasteText("");
    } catch (e) {
      setPasteResult({ tone: "bad", text: "Couldn't add those links. Check them and try again.", raw: e instanceof Error ? e.message : String(e) });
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
            Drop your Search Console, Ahrefs, Semrush or Mangools link exports. We spot each report and combine them across tools. DataForSEO links come in by API (Imports → Backlinks).
          </DialogDescription>
        </DialogHeader>

        {phase === "idle" && (
          <Section
            title="Or paste a list of links"
            description="For links Search Console counted but did not export, and links built too recently for any tool to have found."
            actions={
              <Button variant="outline" size="sm" onClick={() => setPasteOpen((v) => !v)}>
                {pasteOpen ? "Hide" : "Paste links"}
              </Button>
            }
          >
            {pasteOpen && (
              <div className="space-y-3">
                <Field label="Links" help="One link per line. To say which page of yours a link points at, add it after a comma.">
                  <Textarea
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    rows={5}
                    className="font-mono text-xs"
                    placeholder={
                      "https://forum.example.com/thread/99, https://yoursite.com/ceramic-coating\n" +
                      "https://somesite.com/profile/you"
                    }
                  />
                </Field>

                {/* The page a line with no target of its own falls back to. */}
                <Field label="Points at" help="The page of yours that lines with no page of their own point at. Leave it empty to group them by site only.">
                  <Input
                    list="ranklens-service-pages"
                    value={defaultTarget}
                    onChange={(e) => setDefaultTarget(e.target.value)}
                    placeholder="https://yoursite.com/ceramic-coating"
                  />
                </Field>
                <datalist id="ranklens-service-pages">
                  {services
                    .filter((sv) => sv.url)
                    .map((sv) => (
                      <option key={sv.id} value={sv.url}>
                        {sv.name}
                      </option>
                    ))}
                </datalist>

                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <span className="min-w-0 text-xs text-muted-foreground">
                    {preview.pairs.length > 0
                      ? `${fmtInt(preview.pairs.length)} link${preview.pairs.length === 1 ? "" : "s"} recognised · ${fmtInt(preview.pairs.filter((x) => x.target).length)} matched to a page${preview.rejected.length ? ` · ${fmtInt(preview.rejected.length)} ignored (not a URL)` : ""}`
                      : "Full URLs. A link matched to a page counts towards that page's link total."}
                  </span>
                  <Button disabled={pasteBusy || preview.pairs.length === 0} onClick={() => void runPaste()}>
                    {pasteBusy ? "Adding…" : `Add ${preview.pairs.length || ""} link${preview.pairs.length === 1 ? "" : "s"}`}
                  </Button>
                </div>
                {pasteResult && (
                  <Note tone={pasteResult.tone}>
                    <span title={pasteResult.raw}>{pasteResult.text}</span>
                  </Note>
                )}
              </div>
            )}
          </Section>
        )}

        {/* Dropzone (idle): a button for the keyboard too. */}
        {phase === "idle" && (
          <div
            role="button"
            tabIndex={0}
            aria-label="Choose backlink export files"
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
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInput.current?.click();
              }
            }}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed bg-card/50 px-6 py-10 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
              <Upload className="h-6 w-6" aria-hidden />
            </div>
            <h3 className="mt-4 text-base font-semibold">{initialTool ? `Drop the ${TOOL_PLAIN[initialTool]} export here` : "Drop backlink exports here"}</h3>
            {initialTool && <p className="mt-1 max-w-md text-sm font-medium">{EXPORT_HINT[initialTool]}</p>}
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              CSV, Excel or ZIP from Search Console, Ahrefs, Semrush or Mangools (DataForSEO comes by API). You can import several at once.
            </p>
            <div className="mt-4 flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><FileText className="h-3.5 w-3.5" aria-hidden /> .csv</span>
              <span className="flex items-center gap-1"><FileSpreadsheet className="h-3.5 w-3.5" aria-hidden /> .xlsx</span>
              <span className="flex items-center gap-1"><FileArchive className="h-3.5 w-3.5" aria-hidden /> .zip</span>
            </div>
          </div>
        )}

        {/* Progress (parsing / committing) */}
        {busy && (
          <div className="rounded-xl border bg-card p-4 shadow-soft">
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="font-medium">{phase === "parsing" ? "Detecting…" : "Importing…"}</span>
              <span className="tabular-nums text-muted-foreground">{pct}%</span>
            </div>
            <Progress value={pct} />
            <p className="mt-2 text-xs text-muted-foreground">{progressMsg}</p>
          </div>
        )}

        {/* Detection review */}
        {phase === "review" && parsed && (
          <div className="space-y-3">
            <Field label="Whose links are these?">
              <Select value={owner} onChange={(e) => setOwner(e.target.value)} className="w-full">
                <option value="client">This client{project ? ` (${projectDomain(project) ?? project.name})` : ""}</option>
                {(project?.competitorDomains ?? []).map((d) => (
                  <option key={d} value={d}>
                    Competitor: {d}
                  </option>
                ))}
                <option value="__other__">Another competitor…</option>
              </Select>
            </Field>
            {owner === "__other__" && (
              <Field label="Competitor's website">
                <Input value={ownerOther} onChange={(e) => setOwnerOther(e.target.value)} placeholder="rival.com" />
              </Field>
            )}
            {competitorDomain && (
              <p className="text-xs text-muted-foreground">
                Kept apart from this client's own links, for comparing (Backlinks, then Compare). Search Console exports can't describe a competitor and are skipped.
              </p>
            )}
          </div>
        )}
        {phase === "review" && parsed && expected && mismatches.length > 0 && (
          <Note
            tone="bad"
            actions={
              <>
                {otherSite && (
                  <Button size="sm" onClick={() => saveAsSite(otherSite)}>
                    Save as {clientSite && sameSite(otherSite, clientSite) ? "this client's" : `${otherSite}'s`} links instead
                  </Button>
                )}
                <Button size="sm" variant={anyway ? "outline" : "ghost"} aria-pressed={anyway} onClick={() => setAnyway((v) => !v)}>
                  {anyway ? `Will save as ${expected}'s anyway` : `Save as ${expected}'s anyway`}
                </Button>
              </>
            }
          >
            <p className="font-medium">Wrong site? Not saved yet.</p>
            <ul className="mt-1 space-y-0.5 text-xs">
              {mismatches.map(({ f, w }) => (
                <li key={f.fileName} className="[overflow-wrap:anywhere]">
                  {f.fileName} is {whoseWords(w)}, not {expected}'s.
                </li>
              ))}
            </ul>
          </Note>
        )}
        {phase === "review" && parsed && initialTool && recognized.some((f) => f.tool !== initialTool) && (
          <Note tone="warning">
            You asked for a {TOOL_PLAIN[initialTool]} export, but {recognized.filter((f) => f.tool !== initialTool).map((f) => `${f.fileName} looks like ${f.tool ? TOOL_PLAIN[f.tool] : "another tool"}`).join("; ")}. It will be saved under the tool it looks like.
          </Note>
        )}
        {phase === "review" && parsed && (
          <div className="space-y-2">
            {parsed.files.map((f, i) => {
              const cap = f.reportType ? capBadge(f.reportType) : null;
              const unrecognized = f.tool === null;
              const wrongType = f.notBacklinks; // recognizably not a backlinks export
              const mappable =
                unrecognized && !wrongType && !!f.headers && f.headers.length > 0 && !!f.sampleRows;
              const mapped = !unrecognized && manualMappings[f.fileName] !== undefined;
              const reportLabel = REPORT_OPTIONS.find((r) => r.value === f.reportType)?.label ?? "Backlinks report";
              // One status chip a file, the most important one.
              const chip = wrongType ? (
                <Chip variant="neutral">Not backlinks</Chip>
              ) : unrecognized ? (
                <Chip variant="warning">Unrecognized</Chip>
              ) : f.truncated ? (
                <Chip variant="warning">Truncated</Chip>
              ) : mapped ? (
                <Chip variant="good">Mapped</Chip>
              ) : null;
              return (
                <div key={`${f.fileName}-${i}`} className="rounded-lg border bg-card text-sm shadow-soft">
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <div className="flex min-w-0 items-center gap-2">
                      {unrecognized ? (
                        <AlertCircle className="h-4 w-4 shrink-0 text-warning" aria-hidden />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-good" aria-hidden />
                      )}
                      <div className="min-w-0">
                        <div className="truncate font-medium" title={f.fileName}>{f.fileName}</div>
                        <div className="text-xs text-muted-foreground" title={f.parseNote ?? cap?.tooltip}>
                          {wrongType === "gsc-performance"
                            ? "A Search Console performance export, not a backlinks file"
                            : f.parseNote
                              ? "Couldn't read this file"
                              : unrecognized
                                ? "We don't recognise this format"
                                : `${reportLabel} · ${fmtInt(f.rowCount)} rows${cap ? ` · ${cap.label}` : ""}`}
                        </div>
                      </div>
                    </div>
                    {chip}
                  </div>
                  {wrongType === "gsc-performance" && (
                    <div className="border-t px-3 py-2 text-xs text-muted-foreground">
                      This is a Search Console <strong>Performance on Search</strong> export (queries, pages,
                      clicks and impressions). It has no backlinks. Import it under{" "}
                      <strong>Keywords / Pages</strong> instead. For Search Console backlinks, use Search Console →{" "}
                      <strong>Links</strong> → export (Top linking sites or Latest links).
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
                  These look like Search Console performance exports, not backlink files, so there is nothing to import
                  here. Import them under Keywords / Pages, or drop a backlinks export (Ahrefs or Semrush
                  “Backlinks”, or Search Console “Links”).
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  We didn't recognise any of these files. Use “Choose columns” on a file below to import it, or
                  cancel.
                </p>
              ))}
          </div>
        )}

        {/* Summary */}
        {phase === "summary" && compResult && (
          <Note tone="good">
            <p className="font-medium">Saved as {compResult.competitor}'s links</p>
            <p>
              {fmtInt(compResult.rows)} rows from {compResult.files} file{compResult.files === 1 ? "" : "s"}. This client's own backlinks are unchanged.
              {compResult.skipped.length ? ` Skipped (not a competitor export): ${compResult.skipped.join(", ")}.` : ""}
            </p>
          </Note>
        )}
        {phase === "summary" && summary && (
          <div className="space-y-3">
            <Note tone="good">
              <p className="font-medium">Import complete</p>
              <p>
                {fmtInt(summary.totalRows)} rows · {fmtInt(summary.uniqueLinks)} unique links ·{" "}
                {fmtInt(summary.refDomains)} referring sites · {fmtInt(summary.matchedMultiTool)} found by 2 or more tools
              </p>
            </Note>
            {summary.warnings.length > 0 && (
              <Note tone="warning">
                <ul className="list-disc space-y-0.5 pl-4 text-xs">
                  {summary.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Note>
            )}
          </div>
        )}

        {/* Error banner */}
        {phase === "error" && (
          <Note tone="bad">
            <span title={errorRaw || undefined}>{error || "The import didn't finish. Try again."}</span>
          </Note>
        )}

        <DialogFooter>
          {phase === "review" && (
            <>
              <Button variant="ghost" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={runImport} disabled={recognized.length === 0 || (owner === "__other__" && !competitorDomain) || (mismatches.length > 0 && !anyway)}>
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
              {compResult ? "Done" : "View links"}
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

/**
 * Expander shown under an unrecognized file: pick a report type, then say what each column is (pre-filled from a best-guess header
 * match), then Apply to re-parse the file with the choice. Requires a source URL/domain (+ target for link reports) before it can be
 * applied. One list, column by column, with a few sample values under each name: nothing scrolls sideways.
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
      <Button type="button" variant="ghost" size="sm" className="w-full justify-start rounded-none text-primary" onClick={() => setOpen((o) => !o)}>
        <Wand2 aria-hidden />
        {open ? "Hide column choices" : "Choose columns"}
      </Button>
      {open && (
        <div className="space-y-3 border-t p-3">
          <Field label="Report type">
            <Select value={reportType} onChange={(e) => setReportType(e.target.value as BacklinkReportType | "")} className="w-full">
              <option value="">Choose a report…</option>
              {REPORT_OPTIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
          </Field>

          <ul className="divide-y rounded-md border">
            {headers.map((h, i) => {
              const examples = sample
                .map((row) => row[i] ?? "")
                .filter(Boolean)
                .slice(0, 3)
                .join(" · ");
              return (
                <li key={i} className="grid gap-2 p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)] sm:items-center">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium" title={h}>
                      {h || `Column ${i + 1}`}
                    </div>
                    <div className="truncate text-xs text-muted-foreground" title={examples}>
                      {examples || "No sample values"}
                    </div>
                  </div>
                  <Select
                    size="sm"
                    aria-label={`What is “${h || `column ${i + 1}`}”?`}
                    value={fieldByCol[i] || IGNORE}
                    onChange={(e) => setCol(i, e.target.value)}
                    className="w-full"
                  >
                    <option value={IGNORE}>Ignore</option>
                    {FIELD_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </Select>
                </li>
              );
            })}
          </ul>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 text-xs text-muted-foreground">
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
              {busy ? "Applying…" : "Apply choices"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
