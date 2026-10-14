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
import { BUCKET_LABEL, SAMPLING_FOOTNOTE, TOOL_SHORT } from "@/lib/backlinks/copy";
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
import { fmtInt, fmtPct } from "@/lib/utils";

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

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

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
    const coverage = fmtPct(stats.gscCoverageOfDofollow, 0);
    const confirmed = stats.bucketCounts["confirmed"] ?? 0;

    const kpiRows = [
      // URL-level only, for the same reason as the CSV's in_gsc.
      [`${TOOL_SHORT.gsc} links (in export)`, fmtInt(links.filter((l) => l.gsc === "url").length)],
      [`${TOOL_SHORT.ahrefs} links`, fmtInt(stats.toolCounts.ahrefs)],
      [`${TOOL_SHORT.semrush} links`, fmtInt(stats.toolCounts.semrush)],
      ...(stats.hasMangools ? [[`${TOOL_SHORT.mangools} links`, fmtInt(stats.toolCounts.mangools)]] : []),
      ...(stats.hasDataforseo ? [[`${TOOL_SHORT.dataforseo} links`, fmtInt(stats.toolCounts.dataforseo)]] : []),
      ["Confirmed (in Search Console and another tool)", fmtInt(confirmed)],
      ["Referring sites", fmtInt(stats.totalDomains)],
      ["Found by 2 or more tools", fmtInt(stats.matchedMultiTool)],
      ["Search Console coverage of dofollow links found by other tools", coverage],
    ]
      .map(
        ([label, val]) =>
          `<tr><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(val)}</td></tr>`,
      )
      .join("");

    const breakdownRows = BUCKET_ORDER.filter((b) => (stats.bucketCounts[b] ?? 0) > 0)
      .map(
        (b) =>
          `<li><span>${escapeHtml(BUCKET_LABEL[b])}</span><span>${fmtInt(
            stats.bucketCounts[b] ?? 0,
          )}</span></li>`,
      )
      .join("");

    const topConfirmed = [...links]
      .filter((le) => le.bucket === "confirmed")
      .sort((a, b) => (b.domainRating ?? 0) - (a.domainRating ?? 0))
      .slice(0, 20);

    const topRows = topConfirmed.length
      ? topConfirmed
          .map(
            (le) =>
              `<tr><td>${escapeHtml(le.sourceDomainKey)}</td><td>${escapeHtml(
                le.targetUrlKey ?? "—",
              )}</td><td class="num">${le.domainRating != null ? escapeHtml(String(le.domainRating)) : "—"}</td></tr>`,
          )
          .join("")
      : `<tr><td colspan="3" class="empty">No confirmed links yet. A link is confirmed once it appears in a Search Console export and in another tool.</td></tr>`;

    const notIndexed = stats.bucketCounts["crawler-not-indexed"] ?? 0;
    const unverified = stats.bucketCounts["crawler-unverified"] ?? 0;
    const gscOnly = stats.bucketCounts["gsc-only"] ?? 0;

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Backlink report — ${escapeHtml(reportName)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: #ffffff;
    color: #1a1a1a;
    font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    padding: 40px;
    max-width: 900px;
    margin-inline: auto;
  }
  header { border-bottom: 2px solid #111; padding-bottom: 16px; margin-bottom: 28px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 15px; text-transform: uppercase; letter-spacing: 0.04em; color: #555; margin: 32px 0 12px; }
  .meta { color: #666; font-size: 13px; }
  table { border-collapse: collapse; width: 100%; }
  .kpi th, .kpi td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e5e5e5; }
  .kpi th[scope="row"] { font-weight: 500; color: #333; }
  .kpi td { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
  ul.breakdown { list-style: none; padding: 0; margin: 0; border: 1px solid #e5e5e5; border-radius: 8px; overflow: hidden; }
  ul.breakdown li { display: flex; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid #eee; }
  ul.breakdown li:last-child { border-bottom: 0; }
  ul.breakdown li span:last-child { font-variant-numeric: tabular-nums; font-weight: 600; }
  table.links { font-size: 13px; }
  table.links th, table.links td { text-align: left; padding: 7px 10px; border-bottom: 1px solid #e5e5e5; word-break: break-word; }
  table.links th { background: #f6f6f6; font-size: 12px; text-transform: uppercase; letter-spacing: 0.03em; color: #555; }
  table.links td.num { text-align: right; font-variant-numeric: tabular-nums; }
  table.links td.empty { color: #888; font-style: italic; }
  .footnote { font-size: 12px; color: #666; background: #f6f6f6; border-left: 3px solid #bbb; padding: 10px 14px; border-radius: 0 6px 6px 0; margin: 12px 0; }
  .actions p { margin: 6px 0; }
  footer { margin-top: 40px; padding-top: 14px; border-top: 1px solid #e5e5e5; font-size: 12px; color: #888; text-align: center; }
  @media print {
    body { padding: 0; }
    h2 { page-break-after: avoid; }
    table.links tr, ul.breakdown li { page-break-inside: avoid; }
    a[href]:after { content: ""; }
  }
</style>
</head>
<body>
  <header>
    <h1>Backlink report</h1>
    <div class="meta">${escapeHtml(reportName)} · ${escapeHtml(fmtDate(date))}</div>
  </header>

  <section>
    <h2>At a glance</h2>
    <table class="kpi"><tbody>${kpiRows}</tbody></table>
  </section>

  <section>
    <h2>Classification breakdown</h2>
    ${breakdownRows ? `<ul class="breakdown">${breakdownRows}</ul>` : `<p class="meta">No links yet.</p>`}
    <p class="footnote">${escapeHtml(SAMPLING_FOOTNOTE)}</p>
  </section>

  <section>
    <h2>Top 20 confirmed links</h2>
    <table class="links">
      <thead><tr><th>Referring domain</th><th>Target</th><th class="num">DR</th></tr></thead>
      <tbody>${topRows}</tbody>
    </table>
  </section>

  <section class="actions">
    <h2>Gaps &amp; actions</h2>
    <p>${notIndexed > 0
        ? `<strong>${fmtInt(notIndexed)}</strong> link(s) sit on pages verified as not indexed by Google. These are the first to fix: ask Google to index them, or contact the site.`
        : `No links are currently on pages verified as not indexed.`}</p>
    <p>${unverified > 0
        ? `<strong>${fmtInt(unverified)}</strong> link(s) found by other tools are not in the Search Console export and have not been checked. Not being in the export is not proof Google ignores them. Run a check to confirm whether the pages are indexed.`
        : `Every link found by other tools is either confirmed in Search Console or has been checked.`}</p>
    <p>${gscOnly > 0
        ? `<strong>${fmtInt(gscOnly)}</strong> link(s) appear in Search Console but in none of the other tools' exports. Ahrefs and Semrush simply haven't found them yet.`
        : `No Search Console-only links. The other tools cover everything Search Console reported.`}</p>
  </section>

  <footer>Made on this computer by RankLens. No data left it.</footer>
</body>
</html>`;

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
