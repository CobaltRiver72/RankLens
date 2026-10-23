// The drawer a Links row opens (docs/BACKLINKS-PLAN.md §2.B): one link, or one linking site with everything it links to, the page of yours each
// competitor page matches, who found it, and a button to each competitor's own Links.

import * as React from "react";
import type { PageMatch } from "@/lib/backlinks/matchPage";
import { SPAM_REASON_LABEL, type CompetitorSpamReason } from "@/lib/spam/engine";
import type { LinkSite, LinkSpam, MergedCompetitorLink } from "@/lib/market/backlinks";
import { displayPage } from "@/lib/backlinks/matchPage";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";
import { CompetitorToolChips, linksWord, type PageMatcher } from "./shared";

export const spamWords = (s: LinkSpam | undefined) => (s?.is ? (s.label ?? (s.reason ? SPAM_REASON_LABEL[s.reason as CompetitorSpamReason] : "spam")) : "");

function Head({ title, line, spam, actions, onClose }: { title: string; line: React.ReactNode; spam?: string; actions: React.ReactNode; onClose: () => void }) {
  void onClose;
  return (
    <div className="border-b px-4 py-4 pr-12">
      <h3 className="truncate text-base font-semibold" title={title}>
        {title}
      </h3>
      <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{line}</p>
      {spam && (
        <div className="mt-2">
          <Chip variant="bad">{spam}</Chip>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
}

function YourPage({ match }: { match: PageMatch | null }) {
  if (!match) return null;
  return (
    <div className="text-sm [overflow-wrap:anywhere]">
      <span className="text-muted-foreground">Your page: </span>
      {match.home ? <span className="text-muted-foreground">home (no matching page)</span> : <span className="font-medium">{match.path}</span>}
      <div className="text-xs text-muted-foreground">{match.home ? match.reason.replace(/^home \(no matching page\): /, "") : match.reason}</div>
    </div>
  );
}

const when = (d: string | null | undefined) => (d ? fmtDate(d) : "—");

/** One link: the page it is on, the page it points to, the anchor, who found it and when. */
export function LinkSheet({ l, match, actions, onOpenCompetitor, onClose }: { l: MergedCompetitorLink; match: PageMatch | null; actions: React.ReactNode; onOpenCompetitor: (competitor: string) => void; onClose: () => void }) {
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-lg">
        <Head title={l.sourceDomain} line={`A link to ${l.competitor}${l.siteOnly ? " from a referring-domains report" : ""}.`} spam={spamWords(l.spam)} actions={actions} onClose={onClose} />
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Linking page</dt>
              <dd className="[overflow-wrap:anywhere]">
                {l.sourceUrl ? (
                  <a href={l.sourceUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                    {displayPage(l.sourceUrl)}
                  </a>
                ) : (
                  <span className="text-muted-foreground">Not known: only the site is in the report{l.linksFromSite ? ` (${linksWord(l.linksFromSite)} from it)` : ""}.</span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Anchor</dt>
              <dd className="[overflow-wrap:anywhere]">{l.anchor ? `“${l.anchor}”` : <span className="text-muted-foreground">none</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Their page</dt>
              <dd className="[overflow-wrap:anywhere]">
                {l.targetUrl ? (
                  <a href={l.targetUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                    {displayPage(l.targetUrl)}
                  </a>
                ) : (
                  <span className="text-muted-foreground">Not known</span>
                )}
              </dd>
            </div>
            <YourPage match={match} />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <dt className="text-xs text-muted-foreground">Domain rating</dt>
                <dd className="tabular-nums">{l.dr ?? (l.rank ? `rank ${Math.round(l.rank)}` : "—")}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Followed</dt>
                <dd>{l.nofollow === undefined ? "—" : l.nofollow ? "No (nofollow)" : "Yes"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">First seen</dt>
                <dd className="tabular-nums">{when(l.firstSeen)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Last seen</dt>
                <dd className="tabular-nums">
                  {when(l.lastSeen)}
                  {l.lost ? " · lost" : ""}
                </dd>
              </div>
            </div>
            <div>
              <dt className="mb-1 text-xs text-muted-foreground">Found by</dt>
              <dd>
                <CompetitorToolChips tools={l.tools} />
              </dd>
            </div>
            {l.clientHasLink != null && <div className="text-sm text-muted-foreground">{l.clientHasLink ? "This site also links to you." : "This site does not link to you."}</div>}
          </dl>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenCompetitor(l.competitor)}>
            See all of {l.competitor}'s links
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** One linking site: every competitor page it links to with the page of yours each matches, and who it links to. */
export function SiteSheet({ s, matcher, actions, onOpenCompetitor, onClose }: { s: LinkSite; matcher: PageMatcher | null; actions: React.ReactNode; onOpenCompetitor: (competitor: string) => void; onClose: () => void }) {
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-lg">
        <Head
          title={s.sourceDomain}
          line={`${linksWord(s.links)} to ${s.competitors.map((c) => c.competitor).join(", ")}. Each page they link to, and the page of yours it would match.`}
          spam={spamWords(s.spam)}
          actions={actions}
          onClose={onClose}
        />
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span>
              <span className="text-muted-foreground">Rating </span>
              <span className="tabular-nums">{s.bestDr ?? (s.rank ? `rank ${Math.round(s.rank)}` : "—")}</span>
            </span>
            <span>
              <span className="text-muted-foreground">First seen </span>
              <span className="tabular-nums">{when(s.firstSeen)}</span>
            </span>
            <span>
              <span className="text-muted-foreground">Last seen </span>
              <span className="tabular-nums">{when(s.lastSeen)}</span>
            </span>
            <CompetitorToolChips tools={s.tools} />
          </div>
          {s.clientHasLink != null && <p className="text-sm text-muted-foreground">{s.clientHasLink ? "This site also links to you." : "This site does not link to you."}</p>}
          {s.targets.length === 0 ? (
            <p className="text-sm text-muted-foreground">The page it links to is not known: only the site is in a referring-domains report.</p>
          ) : (
            s.targets.map((t) => {
              const m = matcher?.match(t.url, s.anchors.map((a) => a.anchor)) ?? null;
              return (
                <div key={t.url} className="space-y-1 border-b pb-3 last:border-b-0">
                  <a href={t.url} target="_blank" rel="noreferrer" className="block truncate text-sm font-medium text-primary hover:underline" title={t.url}>
                    {displayPage(t.url)}
                  </a>
                  <div className="text-xs text-muted-foreground">{linksWord(t.links)}</div>
                  <YourPage match={m} />
                </div>
              );
            })
          )}
          {s.targetCount > s.targets.length && <p className="text-xs text-muted-foreground">+{fmtInt(s.targetCount - s.targets.length)} more page{s.targetCount - s.targets.length === 1 ? "" : "s"} not listed here; the most linked are shown.</p>}
          {s.anchors.length > 0 && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Anchors: {s.anchors.map((a) => `“${a.anchor}”`).join(", ")}</p>}
          <div className="space-y-2">
            <div className="text-xs text-muted-foreground">Their links, by competitor</div>
            <div className="flex flex-wrap gap-2">
              {s.competitors.map((c) => (
                <Button key={c.competitor} type="button" variant="outline" size="sm" onClick={() => onOpenCompetitor(c.competitor)} title={`${linksWord(c.links)} to ${c.competitor}. Opens ${c.competitor}'s Links.`}>
                  {c.competitor} · {fmtInt(c.links)}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
