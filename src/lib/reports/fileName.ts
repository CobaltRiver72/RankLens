// The file name a report is saved under. The browser's print-to-PDF dialog proposes the page's <title> as the file name, so the report page's
// title IS the name: "NVS-Customs-October-2026-SEO-Report". Pure (no DOM), shared by the Reports screen and the private-link page on the server.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Letters and digits only, words joined by one hyphen: spaces become hyphens, quotes are dropped, / \ : * ? " < > | and any other mark are a break. */
export function fileSafe(text: string, fallback = "Client"): string {
  const words = String(text ?? "")
    .normalize("NFC")
    .replace(/['’‘`"“”]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return words || fallback;
}

/** "2026-10" or "2026-10-22" → { year: "2026", month: "October" }; anything else is empty. */
function parts(ym: string | undefined | null): { year: string; month: string } {
  const m = /^(\d{4})-(\d{2})/.exec(String(ym ?? ""));
  const i = m ? Number(m[2]) - 1 : -1;
  return m && i >= 0 && i < 12 ? { year: m[1], month: MONTHS[i] } : { year: "", month: "" };
}

export type ReportFileSpec =
  /** A monthly report: month "2026-10". */
  | { kind: "monthly"; client: string; month: string }
  /** Since we started: asOf is the day its numbers run to ("2026-10-22"). */
  | { kind: "since"; client: string; asOf: string }
  /** Year in review: asOf is a month ("2026-09") or a day; the name carries its year. */
  | { kind: "year"; client: string; asOf: string }
  /** The all-clients report for a day or a month. */
  | { kind: "portfolio"; asOf: string };

/** The file name (no extension) of a report. */
export function reportFileName(s: ReportFileSpec): string {
  if (s.kind === "portfolio") {
    const p = parts(s.asOf);
    return ["RankLens", "Portfolio", p.month, p.year].filter(Boolean).join("-");
  }
  const client = fileSafe(s.client);
  if (s.kind === "monthly") {
    const p = parts(s.month);
    return [client, p.month, p.year, "SEO", "Report"].filter(Boolean).join("-");
  }
  const p = parts(s.asOf);
  if (s.kind === "year") return [client, "Year", p.year, "Review"].filter(Boolean).join("-");
  return [client, "Since", "We", "Started", "Report", p.month, p.year].filter(Boolean).join("-");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The same page with its <title> replaced (added when it has none). */
export function withHtmlTitle(html: string, title: string): string {
  const tag = `<title>${esc(title)}</title>`;
  if (/<title[\s>][\s\S]*?<\/title>/i.test(html)) return html.replace(/<title[\s>][\s\S]*?<\/title>/i, () => tag);
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}${tag}`);
  return html;
}

/** The title for a stored report as the server holds it (kind, its month or day, and the report body with the client's name); null when the name isn't there. */
export function storedReportTitle(hit: { kind?: string; month?: string; report?: { client?: { name?: string } } | null }): string | null {
  const name = hit?.report?.client?.name;
  if (!name || !hit.month) return null;
  if (hit.kind === "since" || hit.kind === "year") return reportFileName({ kind: hit.kind, client: name, asOf: hit.month });
  return reportFileName({ kind: "monthly", client: name, month: hit.month });
}
