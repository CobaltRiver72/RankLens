// ---------------------------------------------------------------------------
// What a LinkMap crawl found, on the opened issue (docs/ISSUES-HISTORY-PLAN.md §7): the affected pages (up to 200, then "and N more"), the fix, and
// the crawl the issue was last seen in. One issue per rule per client: the count shrinks as pages are fixed, and every change of count is in the
// issue's history. The pages are kept by the server beside the vault (the vault stays small), read here when the issue is opened.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ExternalLink } from "lucide-react";
import type { Issue } from "@/lib/issues/model";
import { safeHref } from "@/lib/safeHref";
import { ICON } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

interface PagesData {
  snapshotId: string;
  crawledAt: number;
  total: number;
  fix: string | null;
  items: { url: string; detail: string | null; target: string | null }[];
}

export function FindingPages({ issue }: { issue: Issue }) {
  const [data, setData] = React.useState<PagesData | null | undefined>(undefined);
  React.useEffect(() => {
    let live = true;
    setData(undefined);
    fetch(`/api/history/finding-pages?issue=${encodeURIComponent(issue.id)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => live && setData(b?.ok ? (b.pages as PagesData | null) : null))
      .catch(() => live && setData(null));
    return () => {
      live = false;
    };
  }, [issue.id, issue.lastSnapshotId]);
  if (!issue.rule) return null;
  const more = data ? Math.max(0, data.total - data.items.length) : 0;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">What the crawl found</h3>
      <p className="text-xs text-muted-foreground">
        Found by the site crawl on {issue.count ?? 0} {issue.count === 1 ? "page" : "pages"}
        {issue.lastSeenOn ? `, last seen in the crawl of ${fmtDate(issue.lastSeenOn)}` : ""}.
      </p>
      {data?.fix ? (
        <p>
          <span className="font-medium">The fix: </span>
          {data.fix}
        </p>
      ) : null}
      {data === undefined ? (
        <p className="text-muted-foreground">Reading the pages…</p>
      ) : !data || !data.items.length ? (
        <p className="text-muted-foreground">{issue.count ? "The pages are not kept for this issue yet." : "No page has this problem in the newest crawl."}</p>
      ) : (
        <ul className="space-y-1">
          {data.items.map((p) => {
            const href = safeHref(p.url);
            return (
              <li key={p.url} className="rounded-md border px-3 py-2">
                {href ? (
                  <a className="inline-flex items-center gap-1 break-all text-primary hover:underline" href={href} target="_blank" rel="noreferrer">
                    {p.url} <ExternalLink className={cn(ICON.inline, "shrink-0")} aria-hidden />
                  </a>
                ) : (
                  <span className="break-all">{p.url}</span>
                )}
                {p.detail ? <span className="block text-xs text-muted-foreground">{p.detail}</span> : null}
              </li>
            );
          })}
          {more > 0 ? <li className="text-xs text-muted-foreground">and {more} more</li> : null}
        </ul>
      )}
    </section>
  );
}
