// ---------------------------------------------------------------------------
// Backlinks → Compare: this client's links against its competitors'
// (docs/COMPETITOR-PLAN.md, Phase 2).
//
// One row per site: referring domains, links, dofollow share and the anchor
// mix, every site's anchors classified by the SAME rules as the Anchors tab
// (this client's keywords; "branded" is each site's own name). Then the link
// gap: sites that link to two or more competitors and not to this client —
// the outreach and paid-PR shortlist, each one click from a Link Plan item.
//
// Competitors' links come from the server's market store (imported from
// Ahrefs / Semrush / Mangools exports with "Whose links are these?"), never
// from this client's own tables. Reads only, except "Plan a link".
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Link2, Loader2 } from "lucide-react";
import { db } from "@/lib/db";
import { ANCHOR_TYPES, type AnchorType } from "@/lib/backlinks/anchors";
import { competitorClassifier } from "@/lib/market/competitorAnchors";
import { useCompetitorSpam } from "@/lib/market/useCompetitorSpam";
import { measureBacklinkSite, type BgSite } from "@/lib/market/backlinkGap";
import { lenientUrlKey } from "@/lib/backlinks/urlKey";
import { buildClientIndex, gapRowPages, homeUrlOf, matchWhy, type GapRowPages, type PageMatch } from "@/lib/backlinks/matchPage";
import type { PageKind } from "@/lib/schema/pageKinds";
import { competitorDomains, competitorLinks, competitorSummaries, linkGap, pullEstimate, pullNow, pullSources, type CompetitorDomain, type CompetitorSummary, type PullEstimate, type PullSource } from "@/lib/market/backlinks";
import { addLinkPlanItem } from "@/lib/linkplan/store";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { SPAM_REASON_LABEL, type CompetitorSpamReason } from "@/lib/market/spam";
import { clearDomainFlag, setDomainFlag } from "@/lib/backlinks/quarantine";
import type { CompetitorLink } from "@/lib/market/backlinks";
import { injectedDomains, type InjectedDomain } from "@/lib/backlinks/injected";
import { liveStatus } from "@/lib/gsc/live";
import { DEFAULT_PULL_SCHEDULE, competitorsOf, monthlyPullCost, normalizePullSchedule, type CompetitorPullSchedule } from "@/lib/market/pullSchedule";
import type { Project } from "@/lib/db";
import { projectDomain } from "@/lib/projectDomain";
import { useDomainEntities } from "@/lib/useBacklinks";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { TableFrame } from "@/components/ui/table-frame";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtMoney } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt, fmtPct } from "@/lib/utils";
import { TYPE_COLOR, useClassifier, useReportLinks } from "./Anchors";
import { StackedBar } from "@/components/charts/BarTip";

type Mix = Record<AnchorType, number>;
interface SiteRow {
  site: string;
  you: boolean;
  referringDomains: number;
  links: number;
  dofollowShare: number | null;
  mix: Mix | null;
  source: string;
}

const spreadText = (m: BgSite | null) => (m?.pagesWithBacklinks ? `Home ${m.pagesWithBacklinks.home} · service ${m.pagesWithBacklinks.service} · city ${m.pagesWithBacklinks.city} · blog ${m.pagesWithBacklinks.blog} · other ${m.pagesWithBacklinks.other}` : undefined);

const emptyMix = (): Mix => ({ branded: 0, naked: 0, exact: 0, partial: 0, generic: 0, empty: 0, other: 0 });

function MixBar({ mix }: { mix: Mix | null }) {
  if (!mix) return <span className="text-muted-foreground">—</span>;
  const total = Object.values(mix).reduce((a, b) => a + b, 0);
  if (!total) return <span className="text-[11px] text-muted-foreground">no anchors</span>;
  const legend = ANCHOR_TYPES.filter((t) => mix[t.type] / total >= 0.05).map((t) => `${t.label} ${fmtPct(mix[t.type] / total, 0)}`).join(" · ");
  return (
    <div className="min-w-0 space-y-1">
      <StackedBar
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
        title="Anchor mix"
        unit="link"
        total={total}
        segments={ANCHOR_TYPES.map((t) => ({ key: t.type, label: t.label, value: mix[t.type], className: TYPE_COLOR[t.type] }))}
      />
      <div className="truncate text-[11px] text-muted-foreground" title={legend}>
        {legend}
      </div>
    </div>
  );
}

/** What "link strength" means, in the words a shop owner uses (the estimate itself is lib/market/backlinkGap.ts). */
const STRENGTH_HINT = "A rough score of how strong each site's links are: stronger links count more, followed links count in full, nofollow links a little, spam and lost links not at all.";

const SOURCE_LABEL: Record<PullSource, string> = { dataforseo: "DataForSEO", ahrefs: "Ahrefs", semrush: "Semrush", mangools: "Mangools" };
/** What each source charges, in the list a source is picked from (Mangools has no dollars: it draws on the plan's monthly Backlink rows). */
const SOURCE_PRICE: Record<PullSource, string> = { dataforseo: "about $0.06 per 1,000 rows", ahrefs: "about 6 API units a row", semrush: "40 API units a line", mangools: "backlink rows from the monthly plan, no dollars" };

/** A failure in a sentence a shop owner reads; the reason the call gave stays in the hover text. */
interface Said {
  text: string;
  detail: string;
}
const said = (text: string, e: unknown): Said => ({ text, detail: e instanceof Error ? e.message : String(e) });

/**
 * Pull one competitor's backlinks from an API (Phase 3). The price shows first (free); the paid button that then appears carries it
 * and asks once more before it spends, inside the server's daily ceiling. A source without a key on the server is listed and disabled.
 */
function PullPanel({ projectId, competitors, onPulled }: { projectId: string; competitors: string[]; onPulled: () => void }) {
  const [sources, setSources] = React.useState<Record<PullSource, boolean> | null>(null);
  const [competitor, setCompetitor] = React.useState(competitors[0] ?? "");
  const [source, setSource] = React.useState<PullSource>("dataforseo");
  const [perDomain, setPerDomain] = React.useState(false);
  const [limit, setLimit] = React.useState(1000);
  const [estimate, setEstimate] = React.useState<PullEstimate | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ ok: boolean; text: string; detail?: string } | null>(null);
  const [progress, setProgress] = React.useState<string | null>(null);
  const alive = React.useRef(true);
  React.useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  React.useEffect(() => {
    let live = true;
    void pullSources().then(
      (v) => live && setSources(v),
      () => live && setSources(null),
    );
    return () => {
      live = false;
    };
  }, []);
  React.useEffect(() => {
    if (!competitor && competitors[0]) setCompetitor(competitors[0]);
  }, [competitors, competitor]);
  React.useEffect(() => setEstimate(null), [competitor, source, perDomain, limit]);

  async function price() {
    setNote(null);
    setBusy(true);
    try {
      const e = await pullEstimate(projectId, competitor, source, perDomain, limit);
      if (alive.current) setEstimate(e);
    } catch (e) {
      const s = said("Couldn't work out the price. Try again in a minute.", e);
      if (alive.current) setNote({ ok: false, text: s.text, detail: s.detail });
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  async function pull() {
    setNote(null);
    setBusy(true);
    try {
      const r = await pullNow(projectId, competitor, source, perDomain, limit, (pr) => alive.current && setProgress(`Pulling in the background: page ${fmtInt(Math.min(pr.pages + 1, pr.expectedPages))} of up to ${fmtInt(pr.expectedPages)}, ${fmtInt(pr.rows)} links so far. It can take a few minutes (Mangools allows one request every 11 seconds).`));
      if (!alive.current) return;
      setEstimate(null);
      if (!r.ok) setNote({ ok: false, text: "Nothing was pulled. Check the API key in Imports, then try again.", detail: String(r.stopped ?? r.message ?? "refused") });
      else {
        const spent = r.spent?.dataforseoUsd != null ? fmtMoney(r.spent.dataforseoUsd) : r.spent?.ahrefsUnits != null ? `${r.spent.ahrefsUnits} Ahrefs units` : r.spent?.semrushUnits != null ? `${r.spent.semrushUnits} Semrush units` : r.spent?.mangoolsRows != null ? `${fmtInt(r.spent.mangoolsRows)} Mangools backlink rows` : "cost not reported";
        const of = r.total != null ? ` of ${fmtInt(r.total)} it knows about` : r.pageCap ? `, ${fmtInt(r.pageCap)} a request on this plan, fetched page by page` : "";
        setNote({ ok: true, text: `${fmtInt(r.rows ?? 0)} ${r.report === "refdomains" ? "linking sites" : "links"} from ${SOURCE_LABEL[source]} for ${competitor} (${spent}${of}).${r.stopped ? ` Stopped early: ${r.stopped}.` : ""}` });
        onPulled();
      }
    } catch (e) {
      const s = said("The pull failed. Try again in a minute.", e);
      if (alive.current) setNote({ ok: false, text: s.text, detail: s.detail });
    } finally {
      if (alive.current) {
        setBusy(false);
        setProgress(null);
      }
    }
  }

  if (!competitors.length) return <p className="text-xs text-muted-foreground">Choose competitors first (SERP Tracker → a keyword's Competitors, or import one here) to pull their links from an API.</p>;
  const unavailable = sources ? !sources[source] : false;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Competitor">
          <Select size="sm" value={competitor} onChange={(e) => setCompetitor(e.target.value)} className="max-w-[14rem]">
            {competitors.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Pull from">
          <Select size="sm" value={source} onChange={(e) => setSource(e.target.value as PullSource)}>
            {(Object.keys(SOURCE_LABEL) as PullSource[]).map((s) => (
              <option key={s} value={s} disabled={sources ? !sources[s] : false}>
                {SOURCE_LABEL[s]} ({SOURCE_PRICE[s]})
                {sources && !sources[s] ? " (no key yet: Imports → Keys and tokens → API connections)" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="How many rows">
          <Select size="sm" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            {[250, 1000, 2500, 5000, 10000, 20000].map((n) => (
              <option key={n} value={n}>
                up to {fmtInt(n)} rows
              </option>
            ))}
          </Select>
        </Field>
        <CheckRow checked={perDomain} onChange={setPerDomain} label="One per linking site" className="pb-1.5" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {estimate ? (
          <ConfirmCost label="Pull" cost={estimate.label} size="sm" busy={busy} disabled={!competitor || unavailable} onConfirm={() => pull()} />
        ) : (
          <Button size="sm" variant="outline" onClick={() => void price()} disabled={busy || !competitor || unavailable}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            See the price
          </Button>
        )}
        {unavailable && <span className="text-xs text-muted-foreground">There is no key for {SOURCE_LABEL[source]} yet. Add it in Imports → Keys and tokens → API connections.</span>}
      </div>
      {busy && progress && <p className="text-xs text-muted-foreground">{progress}</p>}
      {note && (
        <Note tone={note.ok ? "good" : "bad"}>
          <span title={note.detail}>{note.text}</span>
        </Note>
      )}
    </div>
  );
}

/**
 * Keep competitors fresh: a monthly re-pull of the competitors chosen on this client's active keywords
 * (lib/market/pullSchedule.ts), run by the server inside the daily spend limit. Off until switched on;
 * switching on shows the monthly total before and after and takes a second click.
 */
function AutoPulls({ project }: { project: Project }) {
  const keywords = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(project.id).toArray(), [project.id]);
  const saved = project.competitorPulls ?? DEFAULT_PULL_SCHEDULE;
  const [draft, setDraft] = React.useState<CompetitorPullSchedule>(saved);
  const [error, setError] = React.useState<string | null>(null);
  const savedKey = JSON.stringify(project.competitorPulls ?? null);
  React.useEffect(() => {
    setDraft(project.competitorPulls ?? DEFAULT_PULL_SCHEDULE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  if (!keywords) return null;
  const competitors = competitorsOf(project, keywords);
  const cost = monthlyPullCost({ ...draft, cadence: "monthly" }, competitors.length);
  const before = saved.cadence === "monthly" ? monthlyPullCost(saved, competitors.length).label : "nothing";
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const turningOn = draft.cadence === "monthly" && (saved.cadence !== "monthly" || changed);

  async function save() {
    setError(null);
    try {
      await db.project.update(project.id, { competitorPulls: normalizePullSchedule(draft), updatedAt: Date.now() });
    } catch {
      setError("Couldn't save that. Try again.");
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Automatic pulls">
          <Select size="sm" value={draft.cadence} onChange={(e) => setDraft((d) => ({ ...d, cadence: e.target.value as "off" | "monthly" }))}>
            <option value="off">Off</option>
            <option value="monthly">Monthly</option>
          </Select>
        </Field>
        {draft.cadence === "monthly" && (
          <>
            <Field label="Pull from">
              <Select size="sm" value={draft.source} onChange={(e) => setDraft((d) => ({ ...d, source: e.target.value as CompetitorPullSchedule["source"] }))}>
                {(Object.keys(SOURCE_LABEL) as PullSource[]).map((x) => (
                  <option key={x} value={x}>
                    {SOURCE_LABEL[x]} ({SOURCE_PRICE[x]})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Rows per competitor">
              <Select size="sm" value={draft.limit} onChange={(e) => setDraft((d) => ({ ...d, limit: Number(e.target.value) }))}>
                {[250, 1000, 2500, 5000].map((n) => (
                  <option key={n} value={n}>
                    up to {fmtInt(n)} rows each
                  </option>
                ))}
              </Select>
            </Field>
            <CheckRow checked={draft.perDomain} onChange={(v) => setDraft((d) => ({ ...d, perDomain: v }))} label="One per linking site" className="pb-1.5" />
          </>
        )}
        {changed &&
          (turningOn ? (
            <ConfirmCost label="Save" cost={`${before} → ${cost.label}`} size="sm" onConfirm={() => save()} />
          ) : (
            <Button size="sm" onClick={() => void save()}>
              Save
            </Button>
          ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {draft.cadence === "monthly"
          ? `Once a month the server re-pulls the ${competitors.length} competitor${competitors.length === 1 ? "" : "s"} chosen on this client's keywords (${cost.label}), inside the daily spend limit.`
          : `Off. Switch on to re-pull the ${competitors.length} competitor${competitors.length === 1 ? "" : "s"} chosen on this client's keywords once a month.`}
        {!competitors.length ? " Choose competitors in SERP Tracker → a keyword's Competitors first." : ""}
      </p>
      {error && <Note tone="bad">{error}</Note>}
    </div>
  );
}

/** Gap rows shown (the page and its competitor pages are matched for these only). */
const GAP_SHOWN = 300;

/** "page not known" and why, from the gap row's note: "page not known (a referring-domains report)". */
const unknownWhy = (why: string) => /\((.*)\)/.exec(why)?.[1] ?? why;
const linksWord = (n: number) => `${fmtInt(n)} link${n === 1 ? "" : "s"}`;

/** The page(s) on the competitors' sites a gap row's site links to: the best one, "+N more", and under it the anchor and the link count. */
function WhereCell({ pages }: { pages: GapRowPages }) {
  const first = pages.pages[0];
  if (!first) {
    const u = pages.unknown[0];
    return (
      <div className="min-w-0" title={u?.why}>
        <div className="truncate text-muted-foreground">Page not known</div>
        <div className="truncate text-[11px] text-muted-foreground">{u ? unknownWhy(u.why) : "—"}</div>
      </div>
    );
  }
  const more = pages.pages.length - 1 + pages.more;
  const anchor = first.anchors[0];
  return (
    <div className="min-w-0" title={pages.pages.map((p) => `${p.shown} (${linksWord(p.links)}${p.anchors[0] ? `, “${p.anchors[0]}”` : ""})`).join("\n")}>
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span className="truncate font-medium">{first.shown}</span>
        {more > 0 && <span className="shrink-0 text-[11px] text-muted-foreground">+{fmtInt(more)} more</span>}
      </div>
      <div className="truncate text-[11px] text-muted-foreground">
        {anchor ? `“${anchor}” · ` : ""}
        {linksWord(first.links)}
      </div>
    </div>
  );
}

/** The client's page that matches: its path, and under it what matched (or why it is the home page). */
function YourPageCell({ match }: { match: PageMatch }) {
  const under = match.home ? matchWhy(match) : [match.city, match.service].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0" title={match.reason}>
      {match.home ? <div className="truncate text-muted-foreground">home (no matching page)</div> : <div className="truncate font-medium">{match.path}</div>}
      <div className="truncate text-[11px] text-muted-foreground">{under}</div>
    </div>
  );
}

/** Every competitor page one site links to, each with the page of yours it would be matched to. */
function GapPagesSheet({ d, pages, spam, actions, onClose }: { d: CompetitorDomain; pages: GapRowPages; spam?: string; actions: React.ReactNode; onClose: () => void }) {
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-lg">
        <div className="border-b px-4 py-4 pr-12">
          <h3 className="truncate text-base font-semibold" title={d.domain}>
            {d.domain}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Links to {d.competitors.map((c) => c.domain).join(", ")}. Each page they link to, and the page of yours it would match.
          </p>
          {spam && (
            <div className="mt-2">
              <Chip variant="bad">{spam}</Chip>
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">{actions}</div>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {pages.pages.map((p) => (
            <div key={`${p.competitor}|${p.url}`} className="space-y-1 border-b pb-3 last:border-b-0">
              <a href={p.url} target="_blank" rel="noreferrer" className="block truncate text-sm font-medium text-primary hover:underline" title={p.url}>
                {p.shown}
              </a>
              <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {linksWord(p.links)}
                {p.anchors.length > 0 ? ` · anchors: ${p.anchors.map((a) => `“${a}”`).join(", ")}` : ""}
              </div>
              <div className="text-sm [overflow-wrap:anywhere]">
                <span className="text-muted-foreground">Your page: </span>
                {p.match.home ? <span className="text-muted-foreground">home (no matching page)</span> : <span className="font-medium">{p.match.path}</span>}
              </div>
              <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{matchWhy(p.match)}</div>
            </div>
          ))}
          {pages.more > 0 && <p className="text-xs text-muted-foreground">+{fmtInt(pages.more)} more page{pages.more === 1 ? "" : "s"} not listed here; the strongest are shown.</p>}
          {pages.unknown.map((u) => (
            <p key={u.competitor} className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
              <span className="font-medium text-foreground">{u.competitor}:</span> {u.why}
            </p>
          ))}
          {pages.pages.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Plan a link aims at {pages.plan.match.home ? "your home page" : pages.plan.match.path}; change the page in Link Plan. The competitor's anchor is saved in the item's notes as a model, not as the anchor.
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function Compare({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const tracking = useTrackingLock(projectId);
  const ourLinks = useReportLinks(projectId);
  const ourDomains = useDomainEntities(projectId);
  const { classify: ourClassify, ready } = useClassifier(projectId);
  const [summaries, setSummaries] = React.useState<CompetitorSummary[] | null>(null);
  const [domains, setDomains] = React.useState<CompetitorDomain[] | null>(null);
  const [error, setError] = React.useState<Said | null>(null);
  const [min, setMin] = React.useState(2);
  const [planned, setPlanned] = React.useState<Set<string>>(new Set());
  const [reload, setReload] = React.useState(0);
  const [compLinks, setCompLinks] = React.useState<Map<string, CompetitorLink[]>>(new Map());
  // Spam is hidden unless asked for: the same flags, verdicts and Ahrefs marks the client's own links use,
  // plus the competitor data's own spam signals (lib/market/spam.ts).
  const [hideSpam, setHideSpam] = React.useState(true);
  // Links to pages this client's site doesn't have (lib/backlinks/injected.ts): every page Search Console has
  // ever shown, plus its service pages and crawled site pages, is a page it has.
  const servicePages = useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const sitePages = useLiveQuery(() => db.sitePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const trackedKeywords = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]);
  const [openGap, setOpenGap] = React.useState<string | null>(null);
  const [gscPages, setGscPages] = React.useState<string[] | null>(null);
  const [marking, setMarking] = React.useState(false);
  const [showInjected, setShowInjected] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [planning, setPlanning] = React.useState<string | null>(null);
  const wide = useMediaQuery(TABLE_MEDIA);
  const alive = React.useRef(true);
  React.useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  React.useEffect(() => {
    let live = true;
    void (async () => {
      const c = (await liveStatus(true)).byProject.get(projectId);
      if (!c?.stored?.firstDay || !c.stored.lastDay) return live && setGscPages([]);
      const res = await fetch(`/api/gsc/pages?${new URLSearchParams({ client: projectId, start: c.stored.firstDay, end: c.stored.lastDay, limit: "500000" })}`, { cache: "no-store" });
      const rows = res.ok ? (((await res.json()) as { rows?: { page: string }[] }).rows ?? []) : [];
      if (live) setGscPages(rows.map((r) => r.page));
    })().catch(() => live && setGscPages([]));
    return () => {
      live = false;
    };
  }, [projectId]);

  React.useEffect(() => {
    let live = true;
    setError(null);
    Promise.all([competitorSummaries(projectId), competitorDomains(projectId)]).then(
      ([s, d]) => live && (setSummaries(s), setDomains(d)),
      (e) => live && (setError(said("Competitors' links couldn't be read. Reload to try again.", e)), setSummaries([]), setDomains([])),
    );
    return () => {
      live = false;
    };
  }, [projectId, reload]);

  // Each competitor's links (for the anchor mix), read once per refresh.
  React.useEffect(() => {
    if (!summaries?.length) return;
    let live = true;
    void (async () => {
      const out = new Map<string, CompetitorLink[]>();
      for (const s of summaries) if (s.links) out.set(s.competitor, await competitorLinks(projectId, s.competitor).catch(() => []));
      if (live) setCompLinks(out);
    })();
    return () => {
      live = false;
    };
  }, [summaries, projectId]);

  // Why each competitor's referring domain is spam (null = not).
  const spamOf = useCompetitorSpam(projectId, domains);
  const isSpam = (domain: string) => hideSpam && spamOf.has(domain);

  // Each competitor's anchor mix, with this client's keywords and the competitor's own name as "branded".
  const mixes = React.useMemo(() => {
    const out = new Map<string, Mix>();
    if (!ready) return out;
    for (const [competitor, links] of compLinks) {
      const classify = competitorClassifier(competitor, ourClassify);
      const mix = emptyMix();
      for (const l of links) {
        if (isSpam(l.sourceDomain)) continue;
        mix[classify(l.anchor)]++; // their own name is branded; keyword types by this client's keywords (lib/market/competitorAnchors.ts)
      }
      out.set(competitor, mix);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compLinks, ready, ourClassify, spamOf, hideSpam]);

  const own = project ? projectDomain(project) : undefined;
  const ours = React.useMemo(() => new Set(ourDomains.map((d) => d.domainKey)), [ourDomains]);
  // Only once Search Console's pages are read: without them every page would look made-up.
  const injected: InjectedDomain[] = React.useMemo(() => {
    if (!ourLinks || gscPages === null || !servicePages || !sitePages || gscPages.length === 0) return [];
    const known = [...gscPages, ...servicePages.map((p) => p.url ?? ""), ...sitePages.map((p) => p.url), ...sitePages.map((p) => p.urlKey)];
    return injectedDomains(ourLinks.filter((l) => !l.quarantined), known, { clientDomain: own });
  }, [ourLinks, gscPages, servicePages, sitePages, own]);
  const injectedSet = React.useMemo(() => new Set(injected.map((d) => d.domain)), [injected]);
  const injectedLinks = injected.reduce((n, d) => n + d.links, 0);
  async function markInjected() {
    // The mark is global: every client and competitor that has a link from these sites sees it in the Spam tab. Asked first (ConfirmCost).
    setMarking(true);
    setProblem(null);
    try {
      for (const d of injected) await setDomainFlag(d.domain, "spam", "links to pages the client's site doesn't have (Compare)");
    } catch {
      if (alive.current) setProblem("Couldn't mark all of them as spam. Try again.");
    } finally {
      if (alive.current) setMarking(false);
    }
  }
  const ourRow: SiteRow | null = React.useMemo(() => {
    if (!ourLinks) return null;
    const clean = ourLinks.filter((l) => !l.quarantined && !(hideSpam && injectedSet.has(l.sourceDomainKey)));
    const spamDomains = new Set(ourLinks.filter((l) => l.quarantined).map((l) => l.sourceDomainKey));
    const withRel = clean.filter((l) => l.nofollow !== undefined);
    const mix = emptyMix();
    for (const l of clean) mix[ourClassify(l.anchor)]++;
    return {
      site: own ?? "this client",
      you: true,
      // Without the quarantined (spam) domains, like the links: the same footing as the competitors' rows.
      referringDomains: ourDomains.filter((d) => !spamDomains.has(d.domainKey) && !(hideSpam && injectedSet.has(d.domainKey))).length,
      links: clean.length,
      dofollowShare: withRel.length ? withRel.filter((l) => !l.nofollow).length / withRel.length : null,
      mix: clean.length ? mix : null,
      source: "this client's imports",
    };
  }, [ourLinks, ourDomains, ourClassify, own, hideSpam, injectedSet]);

  const rows: SiteRow[] = [
    ...(ourRow ? [ourRow] : []),
    ...(summaries ?? []).map((s) => {
      // Counted from the referring domains, so hiding spam changes every number on the row.
      const mine = (domains ?? []).filter((d) => !isSpam(d.domain)).map((d) => d.competitors.find((c) => c.domain === s.competitor)).filter((c): c is CompetitorDomain["competitors"][number] => !!c);
      const links = mine.reduce((n, c) => n + c.links, 0);
      const followed = mine.reduce((n, c) => n + c.dofollow, 0);
      return {
      site: s.competitor,
      you: false,
      referringDomains: domains ? mine.length : s.referringDomains,
      links: domains ? links : s.links,
      dofollowShare: s.links && links ? followed / links : s.links ? 0 : null,
      mix: mixes.get(s.competitor) ?? null,
      source: s.imports.map((i) => `${i.tool} ${i.report}${i.asOf ? ` (${i.asOf})` : ""}`).join(", "),
      };
    }),
  ];
  // The page spread and the weight (lib/market/backlinkGap.ts, External Authority v0): each site's links, spam and lost counted 0.
  // Site-wide here; a keyword's Competitors panel → Backlink gap compares one page against one page.
  const measures = React.useMemo(() => {
    const out = new Map<string, BgSite>();
    if (!ready) return out;
    const byDomain = new Map((domains ?? []).map((d) => [d.domain, d]));
    if (ourLinks) {
      const kinds = new Map<string, PageKind>();
      for (const sp of sitePages ?? []) {
        const k = sp.url ? lenientUrlKey(sp.url) : null;
        if (k && sp.kind) kinds.set(k, sp.kind);
      }
      out.set("\u0000you", measureBacklinkSite({ domain: own ?? "this client", hasLinkData: true, classify: ourClassify, kinds, links: ourLinks.map((l) => ({ sourceDomain: l.sourceDomainKey, targetUrl: l.targetDisplayUrl ?? (l.targetUrlKey ? `https://${l.targetUrlKey}` : null), anchor: l.anchor, nofollow: l.nofollow ?? null, firstSeen: l.firstSeen ?? null, dr: l.domainRating ?? null, lost: l.linkLive === "lost", spam: !!l.quarantined || (hideSpam && injectedSet.has(l.sourceDomainKey)) })) }));
    }
    for (const [competitor, links] of compLinks) {
      out.set(competitor, measureBacklinkSite({ domain: competitor, hasLinkData: true, classify: competitorClassifier(competitor, ourClassify), links: links.map((l) => ({ sourceDomain: l.sourceDomain, targetUrl: l.targetUrl, anchor: l.anchor, nofollow: l.nofollow === undefined ? null : l.nofollow, firstSeen: l.firstSeen, dr: l.dr, rank: byDomain.get(l.sourceDomain)?.rank ?? null, pageRank: l.pageRank ?? null, placement: l.placement ?? null, lost: l.lost, spam: isSpam(l.sourceDomain) })) }));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compLinks, domains, ourLinks, ready, ourClassify, sitePages, spamOf, hideSpam, injectedSet, own]);
  const measureOf = (r: SiteRow) => measures.get(r.you ? "\u0000you" : r.site) ?? null;

  const fullGap = React.useMemo(() => (domains ? linkGap(domains, ours, min) : null), [domains, ours, min]);
  const gap = React.useMemo(() => (fullGap ? fullGap.filter((d) => !isSpam(d.domain)) : null), [fullGap, spamOf, hideSpam]); // eslint-disable-line react-hooks/exhaustive-deps
  const spamTotal = domains ? domains.filter((d) => spamOf.has(d.domain)).length : 0;
  const spamInGap = fullGap ? fullGap.filter((d) => spamOf.has(d.domain)).length : 0;

  // The client's own pages, indexed once: each gap row's competitor pages are matched to one of them (lib/backlinks/matchPage.ts).
  const pageIndex = React.useMemo(
    () => buildClientIndex({ home: project ? homeUrlOf(project.client, own) : "", sitePages: sitePages ?? [], services: servicePages ?? [], keywords: trackedKeywords ?? [] }),
    [project, own, sitePages, servicePages, trackedKeywords],
  );
  const gapPages = React.useMemo(() => new Map((gap ?? []).slice(0, GAP_SHOWN).map((d) => [d.domain, gapRowPages(d.competitors, pageIndex)] as const)), [gap, pageIndex]);
  const pagesOf = (d: CompetitorDomain): GapRowPages => gapPages.get(d.domain) ?? gapRowPages(d.competitors, pageIndex);

  async function plan(d: CompetitorDomain) {
    if (!project) return;
    setPlanning(d.domain);
    setProblem(null);
    try {
      const month = new Date().toISOString().slice(0, 7);
      // Aimed at the client's page that matches the competitor page they link to, the home page when none does (the owner can change it in Link Plan).
      const { plan: aim } = pagesOf(d);
      const anchor = aim.from?.anchors[0];
      const notes = aim.from ? `From Compare's link gap. ${aim.from.competitor} has this link on ${aim.from.shown}${anchor ? `, anchor "${anchor}" (a model to write from, not to copy)` : ""}. Aimed at ${aim.match.home ? "your home page: no matching page" : aim.match.path}: ${aim.match.reason}.` : "From Compare's link gap. The page they link to on the competitor's site is not known, so it is aimed at your home page.";
      // Keyed by month and site: a second click (or a visit later this month) finds the planned link instead of adding another.
      await addLinkPlanItem({ projectId, month, targetPage: aim.match.url || homeUrlOf(project.client, own), anchorType: "branded", vendorDomain: d.domain, notes, dedupeKey: `compare:${month}:${d.domain}` });
      if (alive.current) setPlanned((p) => new Set(p).add(d.domain));
    } catch (e) {
      if (alive.current) setProblem(e instanceof Error && /^Tracking isn't ready/.test(e.message) ? e.message : `Couldn't add ${d.domain} to the Link Plan. Try again.`);
    } finally {
      if (alive.current) setPlanning(null);
    }
  }

  const siteColumns = React.useMemo<ColumnDef<SiteRow, unknown>[]>(
    () => [
      {
        id: "site",
        header: "Site",
        accessorFn: (r) => r.site,
        size: COL_W.primary,
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className={row.original.you ? "truncate font-medium text-primary" : "truncate font-medium"} title={row.original.site}>
              {row.original.you ? `You (${row.original.site})` : row.original.site}
            </div>
            <div className="truncate text-[11px] text-muted-foreground" title={row.original.source}>
              {row.original.source}
            </div>
          </div>
        ),
        meta: { label: "Site" } satisfies ColumnMetaRL,
      },
      { id: "domains", header: "Linking sites", accessorFn: (r) => r.referringDomains, size: COL_W.number, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Linking sites", align: "right" } satisfies ColumnMetaRL },
      { id: "links", header: "Links", accessorFn: (r) => r.links, size: COL_W.number, cell: ({ getValue }) => ((getValue() as number) ? fmtInt(getValue() as number) : "—"), meta: { label: "Links", align: "right" } satisfies ColumnMetaRL },
      {
        id: "followed",
        header: "Followed",
        accessorFn: (r) => r.dofollowShare ?? -1,
        size: COL_W.narrow,
        cell: ({ row }) => (row.original.dofollowShare == null ? "—" : fmtPct(row.original.dofollowShare, 0)),
        meta: { label: "Followed share", align: "right", exportValue: (r: SiteRow) => (r.dofollowShare == null ? "" : Math.round(r.dofollowShare * 100)) } satisfies ColumnMetaRL,
      },
      {
        id: "pages",
        header: "Pages with links",
        accessorFn: (r) => measureOf(r)?.pagesWithBacklinks?.count ?? -1,
        size: COL_W.number,
        cell: ({ row }) => {
          const m = measureOf(row.original);
          return <span title={spreadText(m)}>{m?.pagesWithBacklinks ? `${fmtInt(m.pagesWithBacklinks.count)} (${m.pagesWithBacklinks.home} home)` : "—"}</span>;
        },
        meta: { label: "Pages with links", align: "right", exportValue: (r: SiteRow) => measureOf(r)?.pagesWithBacklinks?.count ?? "" } satisfies ColumnMetaRL,
      },
      {
        id: "strength",
        header: "Link strength",
        accessorFn: (r) => (measureOf(r) ? Math.round(measureOf(r)!.weight.site) : -1),
        size: COL_W.number,
        cell: ({ row }) => {
          const m = measureOf(row.original);
          return <span title={STRENGTH_HINT}>{m ? fmtInt(Math.round(m.weight.site)) : "—"}</span>;
        },
        meta: { label: "Link strength", align: "right", exportValue: (r: SiteRow) => (measureOf(r) ? Math.round(measureOf(r)!.weight.site) : "") } satisfies ColumnMetaRL,
      },
      {
        id: "mix",
        header: "Anchor mix",
        accessorFn: (r) => (r.mix ? r.mix.branded / Math.max(1, Object.values(r.mix).reduce((a, b) => a + b, 0)) : -1),
        size: COL_W.text,
        cell: ({ row }) => <MixBar mix={row.original.mix} />,
        meta: { label: "Anchor mix", exportValue: (r: SiteRow) => (r.mix ? ANCHOR_TYPES.map((t) => `${t.label} ${r.mix![t.type]}`).join("; ") : "") } satisfies ColumnMetaRL,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [measures],
  );

  const spamToggle = (d: CompetitorDomain) =>
    spamOf.has(d.domain) ? (
      <Button type="button" variant="ghost" size="xs" onClick={() => void (spamOf.get(d.domain) === "override" ? clearDomainFlag(d.domain) : setDomainFlag(d.domain, "clean"))} title="Takes it off the spam list for every client and competitor">
        Not spam
      </Button>
    ) : (
      <Button type="button" variant="ghost" size="xs" className="text-muted-foreground" onClick={() => void setDomainFlag(d.domain, "spam")} title="Marks this domain spam for every client and competitor (the same mark as the Spam tab)">
        Mark as spam
      </Button>
    );
  const planTitle = (d: CompetitorDomain) => {
    const { match } = pagesOf(d).plan;
    return `Adds a planned link from this site to ${match.home ? "your home page (no page of yours matches)" : `${match.path} (${match.reason})`}, branded anchor, this month. Change the page in Link Plan.`;
  };
  const planButton = (d: CompetitorDomain) =>
    planned.has(d.domain) ? (
      <Chip variant="good">In Link Plan</Chip>
    ) : (
      <Button size="xs" variant="outline" disabled={planning === d.domain || tracking.locked} onClick={() => void plan(d)} aria-label={`Plan a link from ${d.domain}`} title={tracking.locked ? "Tracking isn't ready for this client yet: finish its setup first (Client → Setup)." : planTitle(d)}>
        {planning === d.domain && <Loader2 className="animate-spin" />}
        Plan a link
      </Button>
    );
  const ratingOf = (d: CompetitorDomain) => d.dr ?? (d.rank ? `rank ${Math.round(d.rank)}` : "—");
  const ratingTitle = (d: CompetitorDomain) => (d.dr == null && d.rank != null ? `No Ahrefs domain rating on file. DataForSEO rank ${Math.round(d.rank)} of 1000${d.rank === 0 ? ": no authority at all" : ""}.` : undefined);
  const anchorsOf = (d: CompetitorDomain) => d.competitors.flatMap((c) => c.anchors.map((a) => a.anchor));
  const spamWhy = (d: CompetitorDomain) => SPAM_REASON_LABEL[spamOf.get(d.domain) as CompetitorSpamReason];

  const gapColumns = React.useMemo<ColumnDef<CompetitorDomain, unknown>[]>(
    () => [
    {
      id: "site",
      header: "Site",
      accessorFn: (d) => d.domain,
      size: COL_W.text,
      cell: ({ row }) => {
        const names = row.original.competitors.map((c) => c.domain).join(", ");
        return (
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium" title={row.original.domain}>
                {row.original.domain}
              </span>
              {spamOf.has(row.original.domain) && (
                <Chip variant="bad" title={spamWhy(row.original)}>
                  spam
                </Chip>
              )}
            </div>
            <div className="truncate text-[11px] text-muted-foreground" title={`${ratingTitle(row.original) ?? (row.original.dr != null ? `Domain rating ${row.original.dr}. ` : "")}Links to ${names}`}>
              {row.original.dr != null ? `DR ${row.original.dr} · ` : row.original.rank ? `rank ${Math.round(row.original.rank)} · ` : ""}
              {names}
            </div>
          </div>
        );
      },
      meta: { label: "Site" } satisfies ColumnMetaRL,
    },
    {
      id: "dr",
      header: "Rating",
      accessorFn: (d) => d.dr ?? d.rank ?? -1,
      size: COL_W.number,
      cell: ({ row }) => (
        <span className={row.original.dr == null && row.original.rank ? "text-muted-foreground" : undefined} title={ratingTitle(row.original)}>
          {ratingOf(row.original)}
        </span>
      ),
      // Shown on the Site column's second line (the table is as wide as the page allows); this column sorts and exports it.
      meta: { label: "Domain rating", align: "right", defaultHidden: true, exportValue: (d: CompetitorDomain) => d.dr ?? "" } satisfies ColumnMetaRL,
    },
    {
      id: "where",
      header: "Where they link",
      accessorFn: (d) => pagesOf(d).pages[0]?.shown ?? "",
      size: COL_W.text,
      cell: ({ row }) => <WhereCell pages={pagesOf(row.original)} />,
      meta: {
        label: "Where they link",
        exportValue: (d: CompetitorDomain) => {
          const p = pagesOf(d);
          return [...p.pages.map((x) => `${x.shown} (${linksWord(x.links)}${x.anchors[0] ? `, "${x.anchors[0]}"` : ""})`), ...p.unknown.map((u) => `${u.competitor}: ${u.why}`), ...(p.more ? [`+${p.more} more`] : [])].join(" | ");
        },
      } satisfies ColumnMetaRL,
    },
    {
      id: "yourPage",
      header: "Your page",
      accessorFn: (d) => pagesOf(d).plan.match.path,
      size: COL_W.text,
      cell: ({ row }) => <YourPageCell match={pagesOf(row.original).plan.match} />,
      meta: { label: "Your page", exportValue: (d: CompetitorDomain) => { const m = pagesOf(d).plan.match; return m.home ? "home (no matching page)" : m.url; } } satisfies ColumnMetaRL,
    },
    {
      id: "linksTo",
      header: "Links to",
      accessorFn: (d) => d.competitors.map((c) => c.domain).join(", "),
      size: COL_W.text,
      cell: ({ row }) => <span className="block truncate">{row.original.competitors.map((c) => c.domain).join(", ")}</span>,
      meta: { label: "Links to", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL,
    },
    {
      id: "anchors",
      header: "Anchors used",
      accessorFn: (d) => anchorsOf(d).join(" · "),
      size: COL_W.text,
      cell: ({ row }) => (
        <span className="block truncate text-muted-foreground" title={anchorsOf(row.original).join(" · ")}>
          {anchorsOf(row.original).slice(0, 3).join(" · ") || "—"}
        </span>
      ),
      meta: { label: "Anchors used", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL,
    },
    {
      id: "spam",
      header: "Spam",
      accessorFn: (d) => (spamOf.has(d.domain) ? 1 : 0),
      size: COL_W.status,
      cell: ({ row }) => (spamOf.has(row.original.domain) ? <span className="block truncate text-bad">{spamWhy(row.original)}</span> : <span className="text-muted-foreground">—</span>),
      meta: { label: "Spam", defaultHidden: true, exportAlways: true, exportValue: (d: CompetitorDomain) => (spamOf.has(d.domain) ? spamWhy(d) : "") } satisfies ColumnMetaRL,
    },
    {
      id: "actions",
      header: "",
      size: COL_W.text,
      enableSorting: false,
      cell: ({ row }) => (
        // The row opens the sheet; the buttons inside it are their own clicks.
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {spamToggle(row.original)}
          {planButton(row.original)}
        </div>
      ),
      meta: { align: "right" } satisfies ColumnMetaRL,
    },
  ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [spamOf, planned, planning, project, own, projectId, gapPages, pageIndex],
  );

  const injectedColumns = React.useMemo<ColumnDef<InjectedDomain, unknown>[]>(
    () => [
    {
      id: "site",
      header: "Site",
      accessorFn: (d) => d.domain,
      size: COL_W.primary,
      cell: ({ row }) => (
        <span className="block truncate font-medium" title={row.original.domain}>
          {row.original.domain}
        </span>
      ),
      meta: { label: "Site" } satisfies ColumnMetaRL,
    },
    { id: "links", header: "Links", accessorFn: (d) => d.links, size: COL_W.narrow, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Links", align: "right" } satisfies ColumnMetaRL },
    { id: "pages", header: "Made-up pages", accessorFn: (d) => d.missingPages, size: COL_W.number, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Made-up pages", align: "right" } satisfies ColumnMetaRL },
    {
      id: "example",
      header: "For example",
      accessorFn: (d) => d.examples[0] ?? "",
      size: COL_W.text,
      cell: ({ row }) => (
        <span className="block truncate font-mono text-xs text-muted-foreground" title={row.original.examples[0]}>
          {row.original.examples[0] ?? "—"}
        </span>
      ),
      meta: { label: "For example" } satisfies ColumnMetaRL,
    },
  ],
    [],
  );

  if (summaries === null) {
    return (
      <TableFrame rows={0} loading>
        {null}
      </TableFrame>
    );
  }

  const gapShown = gap ? gap.slice(0, GAP_SHOWN) : [];

  return (
    <div className="space-y-6">
      {error && (
        <Note tone="bad">
          <span title={error.detail}>{error.text}</span>
        </Note>
      )}
      {problem && <Note tone="bad">{problem}</Note>}

      <Section
        title="You vs your competitors"
        actions={
          <>
            {spamTotal > 0 && (
              <CheckRow
                checked={hideSpam}
                onChange={setHideSpam}
                label={`Hide spam (${fmtInt(spamTotal)} linking site${spamTotal === 1 ? "" : "s"})`}
                className="shrink-0"
              />
            )}
            <Button type="button" variant="ghost" size="sm" onClick={() => setReload((n) => n + 1)}>
              Refresh
            </Button>
          </>
        }
      >
        {!summaries.length ? (
          <EmptyState
            compact
            icon={Link2}
            title="No competitor links yet"
            description="Export a competitor's backlinks or linking sites from Ahrefs, Semrush or Mangools, then use Import backlinks and choose “Whose links are these?” and the competitor."
          />
        ) : (
          <>
            {wide ? (
              <TableFrame rows={rows.length} density="twoLine">
                <DataTable<SiteRow>
                  data={rows}
                  columns={siteColumns}
                  getRowId={(r) => r.site}
                  searchText={(r) => r.site}
                  searchPlaceholder="Search sites…"
                  exportName="ranklens-competitor-comparison"
                  density="twoLine"
                />
              </TableFrame>
            ) : (
              <PhoneCards
                rows={rows}
                getId={(r) => r.site}
                title={(r) => (
                  <>
                    <div className={r.you ? "font-medium text-primary [overflow-wrap:anywhere]" : "font-medium [overflow-wrap:anywhere]"}>{r.you ? `You (${r.site})` : r.site}</div>
                    <div className="text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{r.source}</div>
                  </>
                )}
                stats={(r) => {
                  const m = measureOf(r);
                  return [
                    { label: "Linking sites", value: <span className="tabular-nums">{fmtInt(r.referringDomains)}</span> },
                    { label: "Links", value: <span className="tabular-nums">{r.links ? fmtInt(r.links) : "—"}</span> },
                    { label: "Followed", value: <span className="tabular-nums">{r.dofollowShare == null ? "—" : fmtPct(r.dofollowShare, 0)}</span> },
                    { label: "Pages with links", value: <span className="tabular-nums">{m?.pagesWithBacklinks ? `${fmtInt(m.pagesWithBacklinks.count)} (${m.pagesWithBacklinks.home} home)` : "—"}</span> },
                    { label: "Link strength", value: <span className="tabular-nums" title={STRENGTH_HINT}>{m ? fmtInt(Math.round(m.weight.site)) : "—"}</span> },
                    { label: "Anchor mix", value: <MixBar mix={r.mix} /> },
                  ];
                }}
              />
            )}
            <p className="text-xs text-muted-foreground">
              Link strength is a rough score of how strong each site's links are. Pages with links counts the pages that get at least one link. Anchors are sorted by the Anchors tab's rules with this client's keywords; “branded” is each site's own name, and a list of linking sites has no anchors, so its mix is empty. For one page against one page, open a keyword's Competitors panel and its Backlink gap.
            </p>
          </>
        )}
      </Section>

      {injected.length > 0 && (
        <Section title="Spam pointed at this site">
          <Note
            tone="warning"
            actions={
              <>
                <ConfirmCost label={`Mark all ${fmtInt(injected.length)} as spam`} variant="destructive" size="sm" busy={marking} onConfirm={() => markInjected()} />
                <Button type="button" variant="ghost" size="sm" onClick={() => setShowInjected((v) => !v)}>
                  {showInjected ? "Hide the list" : "Show them"}
                </Button>
              </>
            }
          >
            <p>
              <strong>
                {fmtInt(injected.length)} site{injected.length === 1 ? "" : "s"} send {fmtInt(injectedLinks)} links to pages this site doesn't have
              </strong>{" "}
              (made-up addresses like <span className="font-mono">{injected[0].examples[0]}</span>, often with random anchors). Search Console has never shown those pages: it's spam pointed at the site (negative SEO, or what an old hack left).{" "}
              {hideSpam ? "They are left out of your row above." : "Tick Hide spam to leave them out of your row."}
            </p>
            <p className="mt-1 text-xs">The mark applies to every client and competitor: their links move to the Spam tab everywhere, and each one can be taken back there.</p>
          </Note>
          {showInjected &&
            (wide ? (
              <TableFrame rows={injected.length} density="compact">
                <DataTable<InjectedDomain>
                  data={injected}
                  columns={injectedColumns}
                  getRowId={(d) => d.domain}
                  searchText={(d) => `${d.domain} ${d.examples[0] ?? ""}`}
                  searchPlaceholder="Search sites…"
                  exportName="ranklens-made-up-page-links"
                  density="compact"
                />
              </TableFrame>
            ) : (
              <PhoneCards
                rows={injected}
                getId={(d) => d.domain}
                title={(d) => <span className="block truncate font-medium">{d.domain}</span>}
                stats={(d) => [
                  { label: "Links", value: <span className="tabular-nums">{fmtInt(d.links)}</span> },
                  { label: "Made-up pages", value: <span className="tabular-nums">{fmtInt(d.missingPages)}</span> },
                  { label: "For example", value: <span className="block truncate font-mono text-xs" title={d.examples[0]}>{d.examples[0] ?? "—"}</span> },
                ]}
              />
            ))}
        </Section>
      )}

      <Section title="Get competitor links" description="Pull a competitor's links from an API now, or have them pulled again every month.">
        <Card className="space-y-4 p-4">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold">Pull now</h3>
            <PullPanel projectId={projectId} competitors={project?.competitorDomains ?? []} onPulled={() => setReload((n) => n + 1)} />
          </div>
          {project && (
            <div className="space-y-3 border-t pt-4">
              <h3 className="text-sm font-semibold">Keep competitors fresh</h3>
              <AutoPulls project={project} />
            </div>
          )}
        </Card>
      </Section>

      {summaries.length > 0 && (
        <Section
          title="Link gap"
          description={`Sites that link to competitors and not to you: who to ask, or where to buy.${hideSpam && spamInGap > 0 ? ` ${fmtInt(spamInGap)} spam site${spamInGap === 1 ? "" : "s"} hidden.` : ""}`}
          actions={
            <Field label="Linking to at least">
              <Select size="sm" value={min} onChange={(e) => setMin(Number(e.target.value))}>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} competitor{n === 1 ? "" : "s"}
                  </option>
                ))}
              </Select>
            </Field>
          }
        >
          {!gap ? null : !gap.length ? (
            <p className="text-sm text-muted-foreground">
              Nothing at this level{min > 1 && summaries.length < min ? ` (only ${summaries.length} competitor${summaries.length === 1 ? "" : "s"} imported)` : ""}.
              {min > 1 ? ` No site links to ${min} competitors and not to you: choose “1 competitor” above to see sites that link to any one of them.` : ""}
            </p>
          ) : wide ? (
            <>
              <TableFrame rows={gapShown.length} density="twoLine">
                <DataTable<CompetitorDomain>
                  data={gapShown}
                  columns={gapColumns}
                  getRowId={(d) => d.domain}
                  searchText={(d) => `${d.domain} ${d.competitors.map((c) => c.domain).join(" ")} ${pagesOf(d).pages.map((p) => `${p.shown} ${p.anchors.join(" ")} ${p.match.path}`).join(" ")}`}
                  searchPlaceholder="Search sites, pages…"
                  exportName="ranklens-link-gap"
                  density="twoLine"
                  onRowClick={(d) => setOpenGap(d.domain)}
                />
              </TableFrame>
              <p className="text-xs text-muted-foreground">Click a row to see every page the site links to and the page of yours each one matches.</p>
            </>
          ) : (
            <PhoneCards
              rows={gapShown}
              getId={(d) => d.domain}
              title={(d) => <span className="block truncate font-medium" title={d.domain}>{d.domain}</span>}
              stats={(d) => [
                { label: "Domain rating", value: <span title={ratingTitle(d)}>{ratingOf(d)}</span> },
                { label: "Links to", value: <span className="block truncate" title={d.competitors.map((c) => c.domain).join(", ")}>{d.competitors.map((c) => c.domain).join(", ")}</span> },
                { label: "Where they link", value: <WhereCell pages={pagesOf(d)} /> },
                { label: "Your page", value: <YourPageCell match={pagesOf(d).plan.match} /> },
                { label: "Spam", value: spamOf.has(d.domain) ? <Chip variant="bad" title={spamWhy(d)}>{spamWhy(d)}</Chip> : "—" },
                { label: "Mark", value: spamToggle(d) },
                { label: "Link Plan", value: planButton(d) },
              ]}
              onOpen={(d) => setOpenGap(d.domain)}
              openLabel="See every page"
            />
          )}
          {gap && gap.length > GAP_SHOWN && <p className="text-xs text-muted-foreground">Showing {fmtInt(GAP_SHOWN)} of {fmtInt(gap.length)}. Raise the bar to see the strongest.</p>}
          {(() => {
            const d = openGap ? gapShown.find((x) => x.domain === openGap) : undefined;
            return d ? (
              <GapPagesSheet
                d={d}
                pages={pagesOf(d)}
                spam={spamOf.has(d.domain) ? spamWhy(d) : undefined}
                actions={
                  <>
                    {planButton(d)}
                    {spamToggle(d)}
                  </>
                }
                onClose={() => setOpenGap(null)}
              />
            ) : null;
          })()}
        </Section>
      )}
    </div>
  );
}
