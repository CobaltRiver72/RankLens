// Small wording helpers for the research views.
import { fmtAgo, fmtDate } from "@/lib/ui/format";

/** "3 days ago" within a fortnight, else the date: a read's age at a glance. */
export function fmtAgoDay(ms: number): string {
  return Date.now() - ms < 14 * 86_400_000 ? fmtAgo(ms) : fmtDate(ms);
}

/** "example.com" from a URL, for a competitor's page. */
export function hostOfUrl(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
}

/** The path of a URL to show under a host ("/ceramic-coating/"). */
export function pathOfUrl(u: string): string {
  try {
    const x = new URL(u);
    return `${x.pathname}${x.search}` || "/";
  } catch {
    return u;
  }
}
