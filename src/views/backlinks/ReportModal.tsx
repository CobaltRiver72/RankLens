// ---------------------------------------------------------------------------
// Backlinks — client report modal.
//
// Two local-only deliverables for handing results to a client:
//   1. A per-link CSV (one row per reconciled LinkEntity).
//   2. A printable, self-contained HTML summary opened in a new window.
//
// Everything is built in-memory from the already-reconciled entities — no data
// leaves the device. Copy obeys the module's GSC-sampling rules (see copy.ts):
// absence from a GSC export is "not in the export", never "Google ignores it";
// "not indexed" is used only for a verified page-index check.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { FileDown, Printer } from "lucide-react";
import { db } from "@/lib/db";
import type { LinkEntity, LinkBucket } from "@/lib/backlinks/types";
import { useBacklinkStats } from "@/lib/useBacklinks";
import { BUCKET_LABEL } from "@/lib/backlinks/copy";
import { downloadCsv, type CsvColumn } from "@/lib/export";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { fmtDate } from "@/lib/ui/format";
import { CLIENT_BUCKET_LABEL, renderBacklinkReportHtml } from "@/lib/backlinks/clientReportHtml";
import { choiceOf, resolveBrand } from "@/lib/report/brand/brands";

/** yyyy-mm-dd for filenames and the printable header. */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Kebab slug from a project/client name, safe for a filename. */
function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "project"
  );
}

/** rel string from the OR-unioned flags; no restrictions ⇒ "dofollow". */
function relOf(le: LinkEntity): string {
  const parts: string[] = [];
  if (le.nofollow) parts.push("nofollow");
  if (le.ugc) parts.push("ugc");
  if (le.sponsored) parts.push("sponsored");
  return parts.length ? parts.join(" ") : "dofollow";
}

/**
 * Verified index status. "not indexed" is used ONLY here, gated on a real
 * verified check (pageIndexed === false); an unverified link is "—".
 */
function verificationOf(le: LinkEntity): string {
  if (le.pageIndexed === true) return "indexed";
  if (le.pageIndexed === false) return "not indexed";
  return "—";
}

const CSV_COLUMNS: CsvColumn<LinkEntity>[] = [
  { key: "referring_url", label: "referring_url", value: (r) => r.displayUrl },
  { key: "referring_domain", label: "referring_domain", value: (r) => r.sourceDomainKey },
  { key: "target", label: "target", value: (r) => r.targetUrlKey ?? "" },
  { key: "anchor", label: "anchor", value: (r) => r.anchor ?? "" },
  { key: "rel", label: "rel", value: (r) => relOf(r) },
  // TRUE only for the URL itself. A domain-level match (the site is in GSC's Top
  // linking sites, this page is not in any GSC export) read TRUE here too, which
  // told a client Google had reported links it had not; gsc_match keeps the detail.
  { key: "in_gsc", label: "in_gsc", value: (r) => (r.gsc === "url" ? "TRUE" : "FALSE") },
  { key: "gsc_match", label: "gsc_match", value: (r) => r.gsc },
  { key: "in_ahrefs", label: "in_ahrefs", value: (r) => (r.inAhrefs ? "TRUE" : "FALSE") },
  { key: "in_semrush", label: "in_semrush", value: (r) => (r.inSemrush ? "TRUE" : "FALSE") },
  { key: "in_mangools", label: "in_mangools", value: (r) => (r.inMangools ? "TRUE" : "FALSE") },
  { key: "in_dataforseo", label: "in_dataforseo", value: (r) => (r.inDataforseo ? "TRUE" : "FALSE") },
  { key: "first_seen", label: "first_seen", value: (r) => r.firstSeen ?? "" },
  { key: "dr", label: "dr", value: (r) => r.domainRating ?? "" },
  { key: "semrush_as", label: "semrush_as", value: (r) => r.pageAscore ?? "" },
  { key: "trust_flow", label: "trust_flow", value: (r) => r.trustFlow ?? "" },
  { key: "citation_flow", label: "citation_flow", value: (r) => r.citationFlow ?? "" },
  { key: "classification", label: "classification", value: (r) => BUCKET_LABEL[r.bucket] },
  { key: "verification", label: "verification", value: (r) => verificationOf(r) },
  { key: "note", label: "note", value: (r) => r.reasons.join("; ") },
];

const NO_LINKS: LinkEntity[] = [];

/** Order the classification breakdown is presented in. */
const BUCKET_ORDER: LinkBucket[] = [
  "confirmed",
  "gsc-only",
  "crawler-indexed",
  "crawler-unverified",
  "crawler-not-indexed",
];

export function ReportModal({
  open,
  onOpenChange,
  projectId,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
}) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  // Drawn in the brand this client's reports carry (Reports → Report brand).
  const agencies = useLiveQuery(() => db.reportAgency.toArray(), []);
  // Read directly rather than through useLinkEntities so "still loading" stays
  // distinguishable from "no links": this modal is mounted only while open (see
  // Backlinks.tsx), so its first render IS the load, and on a big project the
  // "nothing to report yet" line would otherwise show for a second or two.
  const linksLive = useLiveQuery(() => db.linkEntity.where("projectId").equals(projectId).toArray(), [projectId]);
  const links = linksLive ?? NO_LINKS;
  const stats = useBacklinkStats(projectId);
  // The browser can block the report tab: said here, in the dialog.
  const [blocked, setBlocked] = React.useState(false);

  const projectName = project?.name ?? "Project";
  const clientName = project?.client;
  const reportName = clientName ? `${clientName} · ${projectName}` : projectName;

  function onDownloadCsv() {
    const rows = [...links].sort((a, b) => (b.domainRating ?? 0) - (a.domainRating ?? 0));
    downloadCsv(`${slugify(clientName || projectName)}-backlinks-${today()}.csv`, CSV_COLUMNS, rows);
  }

  function onPrintable() {
    // NOT "noopener": with it window.open returns null by spec, so this button
    // returned here on every click and the report never opened. The opener is
    // cut by hand instead, which isolates the tab just the same and keeps a
    // handle to write into.
    setBlocked(false);
    const w = window.open("", "_blank");
    if (!w) {
      setBlocked(true);
      return;
    }
    try {
      w.opener = null;
    } catch {
      /* already detached */
    }

    const date = today();
    const confirmed = stats.bucketCounts["confirmed"] ?? 0;

    const html = renderBacklinkReportHtml({
      reportName,
      date,
      dateText: fmtDate(date),
      totalLinks: links.length,
      totalDomains: stats.totalDomains,
      confirmed,
      multiSource: stats.matchedMultiTool,
      coveragePct: stats.gscCoverageOfDofollow == null ? null : stats.gscCoverageOfDofollow * 100,
      buckets: BUCKET_ORDER.filter((b) => (stats.bucketCounts[b] ?? 0) > 0).map((b) => ({ label: CLIENT_BUCKET_LABEL[b] ?? BUCKET_LABEL[b], count: stats.bucketCounts[b] ?? 0 })),
      top: [...links]
        .filter((le) => le.bucket === "confirmed")
        .sort((a, b) => (b.domainRating ?? 0) - (a.domainRating ?? 0))
        .slice(0, 20)
        .map((le) => ({ domain: le.sourceDomainKey, target: le.targetUrlKey ?? null, strength: le.domainRating ?? null })),
      notListed: stats.bucketCounts["crawler-not-indexed"] ?? 0,
      unchecked: stats.bucketCounts["crawler-unverified"] ?? 0,
      onlyInGoogle: stats.bucketCounts["gsc-only"] ?? 0,
    }, resolveBrand(choiceOf(project), agencies));

    w.document.open();
    w.document.write(html);
    w.document.close();
  }

  const hasLinks = links.length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Client report</DialogTitle>
          <DialogDescription>
            Two files for your client, made from the links you have imported. Nothing is uploaded: they are built on this computer.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <Button
            type="button"
            variant="outline"
            onClick={onDownloadCsv}
            disabled={!hasLinks}
            className="h-auto w-full justify-start gap-3 whitespace-normal p-4 text-left"
          >
            <FileDown aria-hidden />
            <span className="min-w-0">
              <span className="block">Download CSV</span>
              <span className="block text-sm font-normal text-muted-foreground">
                One row per link: which tools found it, DR and AS, its classification and whether it was checked. Opens in Sheets or Excel.
              </span>
            </span>
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={onPrintable}
            disabled={!hasLinks}
            className="h-auto w-full justify-start gap-3 whitespace-normal p-4 text-left"
          >
            <Printer aria-hidden />
            <span className="min-w-0">
              <span className="block">Printable summary</span>
              <span className="block text-sm font-normal text-muted-foreground">
                A one-page overview with the top confirmed links. Opens in a new tab: print it or save it as a PDF.
              </span>
            </span>
          </Button>
        </div>

        {linksLive === undefined && <p className="text-sm text-muted-foreground">Loading links…</p>}
        {!hasLinks && linksLive !== undefined && (
          <p className="text-sm text-muted-foreground">Import backlink exports first. There is nothing to report on yet.</p>
        )}
        {blocked && <Note tone="warning">Your browser blocked the report tab. Allow pop-ups for this site, then click Printable summary again.</Note>}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
