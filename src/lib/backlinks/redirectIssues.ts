// ---------------------------------------------------------------------------
// What is wrong with a target URL, in words, derived from its trace.
//
// A status code and a hop count tell you something is off; they do not tell you
// what to do about it. "301 · 3 hops · loop" and "404 · 1 hop" are different
// jobs for different people on different days, and at 28 rows you can hold that
// in your head — at 500 you cannot.
//
// Pure functions over a stored trace, deliberately: the diagnosis changes as the
// rules improve, and re-deriving it from the trace is free while re-fetching 500
// URLs to re-diagnose them is not.
// ---------------------------------------------------------------------------

import { hostOf, type RedirectResult } from "@/lib/backlinks/redirects";

export type IssueSeverity = "critical" | "warning" | "ok";

export interface RedirectIssue {
  key: string;
  label: string;
  /** What it means and what to do, in one sentence. */
  detail: string;
  severity: IssueSeverity;
}

/** Filterable issue keys, in the order they should be offered. */
export const ISSUE_KEYS = [
  "dead",
  "loop",
  "unreachable",
  "cross-domain",
  "chain",
  "to-homepage",
  "temporary",
  "protocol-hop",
  "www-hop",
  "ok",
] as const;
export type IssueKey = (typeof ISSUE_KEYS)[number];

export const ISSUE_LABEL: Record<IssueKey, string> = {
  dead: "Dead",
  loop: "Loop",
  unreachable: "Unreachable",
  "cross-domain": "Cross-domain",
  chain: "Redirect chain",
  "to-homepage": "Sent to homepage",
  temporary: "Temporary redirect",
  "protocol-hop": "http → https hop",
  "www-hop": "www hop",
  ok: "Fine",
};

function pathOf(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).pathname.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

function isWww(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase().startsWith("www.");
  } catch {
    return false;
  }
}

function protocolOf(url: string): string {
  try {
    return new URL(url).protocol;
  } catch {
    return "";
  }
}

/**
 * Every issue this trace exhibits, worst first.
 *
 * `startHost` is passed rather than re-derived from the trace: the row is keyed
 * by the TARGET the backlinks name, and a trace that redirected immediately
 * would otherwise be compared against its own destination and never look
 * cross-domain.
 */
export function issuesFor(trace: RedirectResult | undefined, startHost: string): RedirectIssue[] {
  if (!trace) return [];
  const out: RedirectIssue[] = [];

  if (trace.error) {
    out.push({
      key: "unreachable",
      label: ISSUE_LABEL.unreachable,
      detail: `Could not be fetched — ${trace.error}. Every link pointing here is unverifiable until this resolves.`,
      severity: "critical",
    });
    return out;
  }

  if (trace.loop) {
    out.push({
      key: "loop",
      label: ISSUE_LABEL.loop,
      detail:
        "The redirects come back to a URL already visited, so this never reaches a page. Browsers and crawlers both give up; every link pointing here is wasted.",
      severity: "critical",
    });
  }

  const status = trace.finalStatus;
  if (typeof status === "number" && status >= 400) {
    out.push({
      key: "dead",
      label: ISSUE_LABEL.dead,
      detail:
        status === 404
          ? "The chain ends on a 404. The links pointing here are passing authority to a page that does not exist — redirect it to the closest live page."
          : `The chain ends on HTTP ${status}. Nothing useful is being served to the links pointing here.`,
      severity: "critical",
    });
  }

  const redirectHops = trace.chain.filter((h) => h.status >= 300 && h.status < 400);
  const landedHost = hostOf(trace.finalUrl);

  if (landedHost && landedHost !== startHost) {
    out.push({
      key: "cross-domain",
      label: ISSUE_LABEL["cross-domain"],
      detail: `Only reaches its destination because ${startHost} forwards to ${landedHost}. Remove that redirect and every link pointing here stops counting.`,
      severity: "warning",
    });
  }

  if (redirectHops.length > 1) {
    out.push({
      key: "chain",
      label: ISSUE_LABEL.chain,
      detail: `${redirectHops.length} redirects before landing. Point the first one straight at the final URL — each extra hop is a place for this to break later.`,
      severity: "warning",
    });
  }

  // Classic soft-404: the old page is gone and everything is swept to "/".
  if (redirectHops.length > 0 && pathOf(trace.finalUrl) === "" && pathOf(trace.url) !== "") {
    out.push({
      key: "to-homepage",
      label: ISSUE_LABEL["to-homepage"],
      detail:
        "A deep page redirects to the homepage. Google treats that as a soft 404 and discounts it — send it to the closest matching page instead.",
      severity: "warning",
    });
  }

  if (redirectHops.some((h) => h.status === 302 || h.status === 307)) {
    out.push({
      key: "temporary",
      label: ISSUE_LABEL.temporary,
      detail:
        "A temporary redirect (302/307) on a permanent move. Make it a 301 so the destination is what gets consolidated.",
      severity: "warning",
    });
  }

  if (redirectHops.some((h) => protocolOf(h.url) === "http:" && protocolOf(trace.finalUrl ?? "") === "https:")) {
    out.push({
      key: "protocol-hop",
      label: ISSUE_LABEL["protocol-hop"],
      detail: "One hop exists only to upgrade http to https. Harmless alone, but it is a hop that can be removed.",
      severity: "ok",
    });
  }

  if (redirectHops.some((h) => isWww(h.url) !== isWww(trace.finalUrl ?? h.url))) {
    out.push({
      key: "www-hop",
      label: ISSUE_LABEL["www-hop"],
      detail: "One hop exists only to add or drop www. Harmless alone, but it is a hop that can be removed.",
      severity: "ok",
    });
  }

  if (out.length === 0) {
    out.push({
      key: "ok",
      label: ISSUE_LABEL.ok,
      detail:
        redirectHops.length === 0
          ? "Resolves directly with no redirect."
          : "One clean redirect to a live page on the same domain.",
      severity: "ok",
    });
  }

  const rank: Record<IssueSeverity, number> = { critical: 0, warning: 1, ok: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** The worst severity present — what the row should be coloured by. */
export function worstSeverity(issues: RedirectIssue[]): IssueSeverity {
  if (issues.some((i) => i.severity === "critical")) return "critical";
  if (issues.some((i) => i.severity === "warning")) return "warning";
  return "ok";
}
