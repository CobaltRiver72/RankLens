// ---------------------------------------------------------------------------
// Client → Service areas (2026-10-20: "where the heck did the city keywords go?"): every filed keyword that is not a service's, under
// the page it targets, with the same Money and Track switches as Services:
// - one card per city page (the site's location pages), its service pages under it;
// - Other pages: keywords aimed at the home page, a blog post, the FAQ, or a page the sitemap no longer lists;
// - No page yet: keywords no page and no service holds ("car ceramic coating atlanta"), each with "Put on a page".
// Services = the main service pages (also the home city's); Service areas = every other city, and what has no page yet. The switches
// write the one keyword roster, so a keyword tracked here is tracked everywhere. Grouping: lib/client/serviceAreas.ts.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, ExternalLink, MapPin, X } from "lucide-react";
import { db } from "@/lib/db";
import { cityKeywordCount, serviceAreas, type AreaPage } from "@/lib/client/serviceAreas";
import { setKeywordPage, setKeywordTier, trackKeyword, untrackKeyword } from "@/lib/rank/roster";
import type { TrackedKeyword } from "@/lib/rank/types";
import { PAGE_KIND_LABEL, type PageKind } from "@/lib/schema/pageKinds";
import { safeHref } from "@/lib/safeHref";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Section } from "@/components/ui/section";
import { EmptyState } from "@/components/EmptyState";
import { KeywordLink } from "@/views/keyword/KeywordLink";
import { KeywordStateChip, ScheduledKeysContext, useScheduledKeys } from "@/components/KeywordStateChip";
import { keywordState } from "@/lib/rank/keywordState";
import { rosterKey } from "@/lib/rank/types";

const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";

export function ServiceAreas({ projectId }: { projectId: string }) {
  const { setView } = useAppState();
  const scheduled = useScheduledKeys(projectId);
  const sitePages = useLiveQuery(() => db.sitePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const roster = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]);
  const services = useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const areas = React.useMemo(
    () => (sitePages && roster && services ? serviceAreas({ sitePages, roster, services: services.map((s) => ({ url: s.url, keywords: s.keywords })) }) : null),
    [sitePages, roster, services],
  );
  if (!areas) return <p className="text-sm text-muted-foreground">Reading this client's pages…</p>;
  const locationPages = (sitePages ?? []).filter((p) => p.kind === "location").sort((a, b) => a.url.localeCompare(b.url));

  return (
    <ScheduledKeysContext.Provider value={scheduled}>
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Keywords for the client&rsquo;s other cities and pages. The main service pages (also the home city&rsquo;s) are on Services. Track
        and Money work as they do there: one keyword list for all of RankLens.
      </p>

      <Section title="City pages" description={`${areas.cities.length} cities with their own page on the website (from its sitemap).`}>
        {areas.cities.length === 0 ? (
          <EmptyState
            compact
            icon={MapPin}
            title="No city pages found"
            description="RankLens finds them in the website's sitemap: read it on the Schema screen (free). Until then, city keywords wait under No page yet."
            action={
              <Button size="sm" variant="outline" onClick={() => setView("schema")}>
                Open Schema
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {areas.cities.map((c) => (
              <CityCard key={c.key} projectId={projectId} city={c} />
            ))}
          </div>
        )}
      </Section>

      {areas.noPage.length > 0 && (
        <Section
          title="No page yet"
          description="Keywords no page and no service holds: often a city the website has no page for. Put one on a page, or see the city's searches in Search Console keywords → By city."
          actions={
            <Button size="sm" variant="link" onClick={() => setView("keywords", { tab: "bycity" })}>
              Possible new targets
            </Button>
          }
        >
          <Card className="p-4">
            <ul className="divide-y">
              {areas.noPage.map((k) => (
                <KeywordRow key={k.id} projectId={projectId} k={k} pageUrl={undefined} pages={locationPages} />
              ))}
            </ul>
          </Card>
        </Section>
      )}

      {areas.other.length > 0 && (
        <Section title="Other pages" description="Keywords aimed at a page that is neither a service nor a city: the home page, a blog post, the FAQ.">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {areas.other.map((o) => (
              <Card key={o.url} className="space-y-2 p-4">
                <PageHead url={o.url} title={o.label} chip={o.missing ? <Chip variant="warning">not in the sitemap</Chip> : o.kind ? <Chip>{PAGE_KIND_LABEL[o.kind as PageKind] ?? o.kind}</Chip> : null} />
                <ul className="divide-y">
                  {o.keywords.map((k) => (
                    <KeywordRow key={k.id} projectId={projectId} k={k} pageUrl={o.url} />
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        </Section>
      )}
    </div>
    </ScheduledKeysContext.Provider>
  );
}

function PageHead({ url, title, chip }: { url: string; title: string; chip?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <h3 className="min-w-0 truncate text-sm font-semibold" title={title}>
        {title}
      </h3>
      {chip}
      <a href={safeHref(url)} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground hover:underline" title={url}>
        {pathOf(url)} <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
      </a>
    </div>
  );
}

/** A city page and its service pages, each with its keywords and a box to add more. */
function CityCard({ projectId, city }: { projectId: string; city: AreaPage }) {
  const n = cityKeywordCount(city);
  return (
    <Card className="space-y-3 p-4">
      <PageHead url={city.url} title={city.label} chip={<Chip>{n === 0 ? "no keywords yet" : `${n} keyword${n === 1 ? "" : "s"}`}</Chip>} />
      <PageKeywords projectId={projectId} page={city} />
      {city.children.map((s) => (
        <div key={s.key} className="space-y-2 border-l-2 border-border pl-3">
          <PageHead url={s.url} title={s.label} />
          <PageKeywords projectId={projectId} page={s} />
        </div>
      ))}
    </Card>
  );
}

function PageKeywords({ projectId, page }: { projectId: string; page: AreaPage }) {
  const [draft, setDraft] = React.useState("");
  const add = () => {
    for (const k of draft.split(/[,\n]/).map((x) => x.trim()).filter(Boolean)) void setKeywordPage(projectId, k, page.url);
    setDraft("");
  };
  return (
    <div className="space-y-1.5">
      {page.keywords.length > 0 && (
        <ul className="divide-y">
          {page.keywords.map((k) => (
            <KeywordRow key={k.id} projectId={projectId} k={k} pageUrl={page.url} />
          ))}
        </ul>
      )}
      <Input
        value={draft}
        aria-label={`Add keywords to ${page.label}`}
        placeholder="Add keywords, separated by commas. Press Enter."
        className="h-8 text-xs"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && draft.trim()) {
            e.preventDefault();
            add();
          }
        }}
      />
    </div>
  );
}

/**
 * One keyword: Money (a label, never starts tracking), Track (its rankings in SERP Tracker), and either "take it off this page" (it moves
 * to No page yet) or, with no page, "Put on a page".
 */
function KeywordRow({ projectId, k, pageUrl, pages }: { projectId: string; k: TrackedKeyword; pageUrl: string | undefined; pages?: { url: string }[] }) {
  const isMoney = k.tier === "money";
  const isTracked = k.status === "active";
  const scheduled = React.useContext(ScheduledKeysContext);
  return (
    <li className="flex flex-wrap items-center gap-2 py-1.5">
      <span className="min-w-0 flex-1 basis-40 truncate text-sm" title={k.location ? `${k.query} · checked from ${k.location}` : k.query}>
        <KeywordLink query={k.query} className="hover:text-primary hover:underline">
          {k.query}
        </KeywordLink>
      </span>
      {/* The Track button says "tracking"; filed is the plain case. Only a retired keyword (tracking stopped) is named. */}
      {keywordState(k, scheduled.has(rosterKey(k.query))) === "retired" && <KeywordStateChip state="retired" />}
      {pages && pages.length > 0 && (
        <Select size="sm" className="w-44" value="" aria-label={`Put ${k.query} on a page`} onChange={(e) => e.target.value && void setKeywordPage(projectId, k.query, e.target.value)}>
          <option value="">Put on a page…</option>
          {pages.map((p) => (
            <option key={p.url} value={p.url}>
              {pathOf(p.url)}
            </option>
          ))}
        </Select>
      )}
      <Button
        type="button"
        size="xs"
        variant={isMoney ? "secondary" : "outline"}
        aria-pressed={isMoney}
        title={isMoney ? "Money keyword. Click to unmark it." : "Mark as a money keyword (one that brings leads). It does not start tracking."}
        onClick={() => void (isMoney ? setKeywordTier(projectId, k.query, undefined) : trackKeyword(projectId, k.query, { tier: "money", ...(pageUrl ? { pageUrl } : {}) }, { track: false }))}
      >
        {isMoney && <Check aria-hidden />}
        Money
      </Button>
      <Button
        type="button"
        size="xs"
        variant={isTracked ? "secondary" : "outline"}
        aria-pressed={isTracked}
        title={isTracked ? "Tracked in SERP Tracker. Click to stop." : "Track rankings for this keyword in SERP Tracker"}
        onClick={() => void (isTracked ? untrackKeyword(projectId, k.query) : trackKeyword(projectId, k.query, pageUrl ? { pageUrl } : {}))}
      >
        {isTracked && <Check aria-hidden />}
        {isTracked ? "Tracked" : "Track"}
      </Button>
      {pageUrl && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="text-muted-foreground hover:text-bad"
          aria-label={`Take ${k.query} off this page`}
          title="Take it off this page (it moves to No page yet; nothing is deleted)"
          onClick={() => void setKeywordPage(projectId, k.query, undefined)}
        >
          <X aria-hidden />
        </Button>
      )}
    </li>
  );
}
