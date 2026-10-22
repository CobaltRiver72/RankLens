// ---------------------------------------------------------------------------
// Backlinks → Competitors → Links, and Link gap (docs/BACKLINKS-PLAN.md §2.B, decision 5).
//
// Every competitor link, each ONCE across tools, from the server's merged answer: one competitor's or all of them in one list (the picker, kept in
// the address as &competitor=). Show: Sites (one row per linking site) or Links. The server filters, sorts and pages; Show spam (N) is off by
// default and a spam row says why. Link gap is this same list pre-filtered to sites that do not link to you: same columns, same actions.
//
// Reads only, except Mark as spam / Not spam (the one global domain mark) and Plan a link (a Link Plan item).
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, Link2, Loader2, SlidersHorizontal } from "lucide-react";
import { displayPage } from "@/lib/backlinks/matchPage";
import { downloadCsv, type CsvColumn } from "@/lib/export";
import { TOOL_PLAIN } from "@/lib/backlinks/copy";
import type { BacklinkTool, LinkQuery, LinkSite, MergedCompetitorLink } from "@/lib/market/backlinks";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Segmented } from "@/components/ui/segmented";
import { TableFrame } from "@/components/ui/table-frame";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt } from "@/lib/utils";
import { ShowSpamToggle, useShowSpam } from "../spamView";
import { LinkSheet, SiteSheet, spamWords } from "./LinkSheets";
import { readAll, useLinkList, type ListView } from "./useLinkList";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { ALL, CompetitorPicker, CompetitorToolChips, YourPageCell, linkKey, linksWord, matchOf, planLink, planTitle, said, theirPage, toggleSpam, useClientPages, type PageMatcher, type Said } from "./shared";

const PAGE = 100;
const TOOLS: BacklinkTool[] = ["ahrefs", "semrush", "mangools", "dataforseo"];

type Sort = NonNullable<LinkQuery["sort"]>;
const SORTS: { id: Sort; label: (v: ListView) => string }[] = [
  { id: "dr", label: () => "Domain rating" },
  { id: "links", label: () => "Links from the site" },
  { id: "firstSeen", label: () => "First seen" },
  { id: "lastSeen", label: () => "Last seen" },
  { id: "anchor", label: (v) => (v === "sites" ? "Site name" : "Anchor") },
];

const ratingOf = (dr: number | null | undefined, rank: number | null | undefined) => dr ?? (rank ? `rank ${Math.round(rank)}` : "—");
const ratingTitle = (dr: number | null | undefined, rank: number | null | undefined) => (dr == null && rank != null ? `No domain rating on file. DataForSEO rank ${Math.round(rank)} of 1000${rank === 0 ? ": no authority at all" : ""}.` : undefined);
const followedWord = (nofollow: boolean | undefined) => (nofollow === undefined ? "—" : nofollow ? "Nofollow" : "Followed");

export interface LinksProps {
  projectId: string;
  /** "gap": the same list pre-filtered to sites that do not link to you. */
  mode: "links" | "gap";
  competitor: string;
  onCompetitor: (c: string) => void;
  competitors: string[];
  /** Spam marks changed: the page's counts are read again. */
  onSpamChanged: () => void;
  /** Open one competitor's Links (from a sheet). */
  onOpenCompetitor: (c: string) => void;
  /** Counts beside the picker's names, when known (spam sites per competitor). */
  pickerHint?: (c: string) => string | undefined;
  /** Get links, for an empty competitor. */
  onGetLinks: (competitor?: string) => void;
}

/** The text field and the numbers a person types: sent to the server after a short pause, not on every key. */
function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
const num = (s: string) => {
  const n = Number(s);
  return s.trim() !== "" && Number.isFinite(n) ? n : undefined;
};

/** The competitor page of a site's links that a "Plan a link" should be aimed at: the best that matches one of your pages, else the most linked. */
function bestTarget(s: LinkSite, matcher: PageMatcher): { url: string | null; anchor: string | null } {
  const anchors = s.anchors.map((a) => a.anchor);
  const matched = s.targets.map((t) => ({ t, m: matcher.match(t.url, anchors) })).sort((a, b) => Number(a.m.home) - Number(b.m.home) || b.t.links - a.t.links);
  return { url: matched[0]?.t.url ?? null, anchor: s.anchors[0]?.anchor ?? null };
}

export function LinksTab({ projectId, mode, competitor, onCompetitor, competitors, onSpamChanged, onOpenCompetitor, pickerHint, onGetLinks }: LinksProps) {
  const gap = mode === "gap";
  const wide = useMediaQuery(TABLE_MEDIA);
  const matcher = useClientPages(projectId);
  const [view, setView] = React.useState<ListView>(gap ? "sites" : "links");
  // One switch for every Backlinks list (filters.backlinksShowSpam), off by default.
  const [showSpam, setShowSpam] = useShowSpam();
  const [tool, setTool] = React.useState<"" | BacklinkTool>("");
  const [followed, setFollowed] = React.useState<"" | "yes" | "no">("");
  const [lost, setLost] = React.useState<"" | "yes" | "no">("");
  const [fresh, setFresh] = React.useState(false);
  const [yours, setYours] = React.useState<"" | "not" | "also">(gap ? "not" : "");
  const [minDrText, setMinDrText] = React.useState("");
  const [maxDrText, setMaxDrText] = React.useState("");
  const [targetText, setTargetText] = React.useState("");
  const [sort, setSort] = React.useState<Sort>("dr");
  const [dir, setDir] = React.useState<"asc" | "desc">("desc");
  const [atLeast, setAtLeast] = React.useState(1);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [reload, setReload] = React.useState(0);
  const [open, setOpen] = React.useState<string | null>(null);
  const [planned, setPlanned] = React.useState<Set<string>>(new Set());
  const [working, setWorking] = React.useState<string | null>(null);
  const tracking = useTrackingLock(projectId);
  const [problem, setProblem] = React.useState<Said | null>(null);
  const [exported, setExported] = React.useState<{ busy: boolean; text?: string }>({ busy: false });
  const alive = React.useRef(true);
  React.useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  // A switch between the two modes of this component (Links ⇄ Link gap) starts from that mode's own preset.
  React.useEffect(() => {
    setYours(gap ? "not" : "");
    setView(gap ? "sites" : "links");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gap]);

  const minDr = useDebounced(minDrText);
  const maxDr = useDebounced(maxDrText);
  const target = useDebounced(targetText.trim().toLowerCase());
  // Only the server can page, so a filter it cannot apply (sites that also link to you, sites linking to several competitors) reads the whole list.
  const minComp = view === "sites" && competitor === ALL ? atLeast : 1;
  const needAll = yours === "also" || minComp > 1;
  const query = React.useMemo<LinkQuery>(
    () => ({
      competitor,
      includeSpam: showSpam,
      ...(tool ? { tool } : {}),
      ...(followed ? { followed: followed === "yes" } : {}),
      ...(lost ? { lost: lost === "yes" } : {}),
      ...(fresh ? { newDays: 90 } : {}),
      ...(yours === "not" ? { notToClient: true } : {}),
      ...(num(minDr) != null ? { minDr: num(minDr) } : {}),
      ...(num(maxDr) != null ? { maxDr: num(maxDr) } : {}),
      ...(target ? { target } : {}),
      sort,
      dir,
    }),
    [competitor, showSpam, tool, followed, lost, fresh, yours, minDr, maxDr, target, sort, dir],
  );
  const list = useLinkList(projectId, view, query, { pageSize: needAll ? 1000 : PAGE, all: needAll, reload });

  // The filters only the app can apply, on the rows read.
  const items = React.useMemo(() => {
    let rows = list.items as (MergedCompetitorLink | LinkSite)[];
    if (yours === "also") rows = rows.filter((r) => r.clientHasLink === true);
    if (minComp > 1) rows = rows.filter((r) => (r as LinkSite).competitorsLinked >= minComp);
    return rows;
  }, [list.items, yours, minComp]);
  const complete = !list.hasMore;
  const exactTotal = needAll ? (complete ? items.length : null) : list.total;

  async function mark(domain: string, spam: MergedCompetitorLink["spam"]) {
    setWorking(`spam:${domain}`);
    setProblem(null);
    try {
      await toggleSpam(domain, spam);
      setReload((n) => n + 1);
      onSpamChanged();
    } catch (e) {
      if (alive.current) setProblem(said(`Couldn't ${spam.is ? "take the spam mark off" : "mark"} ${domain}. Try again.`, e));
    } finally {
      if (alive.current) setWorking(null);
    }
  }
  async function plan(domain: string, from: { theirUrl: string | null; anchor?: string | null; competitor: string }) {
    if (!matcher) return;
    setWorking(`plan:${domain}`);
    setProblem(null);
    try {
      await planLink(projectId, matcher, { domain, ...from });
      if (alive.current) setPlanned((p) => new Set(p).add(domain));
    } catch (e) {
      if (alive.current) setProblem(said(`Couldn't add ${domain} to the Link Plan. Try again.`, e));
    } finally {
      if (alive.current) setWorking(null);
    }
  }

  const spamButton = (domain: string, spam: MergedCompetitorLink["spam"]) =>
    spam.is ? (
      <Button type="button" variant="ghost" size="xs" disabled={working === `spam:${domain}`} onClick={() => void mark(domain, spam)} title="Takes it off the spam list for every client and competitor">
        {working === `spam:${domain}` && <Loader2 className="animate-spin" />}
        Not spam
      </Button>
    ) : (
      <Button type="button" variant="ghost" size="xs" className="text-muted-foreground" disabled={working === `spam:${domain}`} onClick={() => void mark(domain, spam)} title="Marks this site spam for every client and competitor (the same mark as the Spam tab)">
        {working === `spam:${domain}` && <Loader2 className="animate-spin" />}
        Mark as spam
      </Button>
    );
  const planButton = (domain: string, from: { theirUrl: string | null; anchor?: string | null; competitor: string }) =>
    planned.has(domain) ? (
      <Chip variant="good">In Link Plan</Chip>
    ) : (
      <Button type="button" size="xs" variant="outline" disabled={!matcher || tracking.locked || working === `plan:${domain}`} onClick={() => void plan(domain, from)} aria-label={`Plan a link from ${domain}`} title={tracking.locked ? "Tracking isn't ready for this client yet: finish its setup first (Client → Setup)." : planTitle(from.theirUrl && matcher ? matcher.match(from.theirUrl, from.anchor ? [from.anchor] : []) : null)}>
        {working === `plan:${domain}` && <Loader2 className="animate-spin" />}
        Plan a link
      </Button>
    );

  // Row actions per kind of row.
  const linkActions = (l: MergedCompetitorLink) => (
    <>
      {spamButton(l.sourceDomain, l.spam)}
      {planButton(l.sourceDomain, { theirUrl: l.targetUrl, anchor: l.anchor, competitor: l.competitor })}
    </>
  );
  const siteActions = (s: LinkSite) => {
    const best = matcher ? bestTarget(s, matcher) : { url: s.targets[0]?.url ?? null, anchor: s.anchors[0]?.anchor ?? null };
    return (
      <>
        {spamButton(s.sourceDomain, s.spam)}
        {planButton(s.sourceDomain, { theirUrl: best.url, anchor: best.anchor, competitor: s.competitors[0]?.competitor ?? competitor })}
      </>
    );
  };

  const spamChip = (spam: MergedCompetitorLink["spam"]) =>
    spam.is ? (
      <Chip variant="bad" title={spamWords(spam)}>
        spam
      </Chip>
    ) : null;

  // --- columns -----------------------------------------------------------------------------------------------------------------------
  const linkColumns = React.useMemo<ColumnDef<MergedCompetitorLink, unknown>[]>(
    () => [
      {
        id: "site",
        header: "Linking site",
        accessorFn: (l) => l.sourceDomain,
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => {
          const l = row.original;
          return (
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-medium" title={l.sourceDomain}>
                  {l.sourceDomain}
                </span>
                {spamChip(l.spam)}
              </div>
              <div className="truncate text-[11px] text-muted-foreground" title={l.sourceUrl ?? undefined}>
                {l.sourceUrl ? displayPage(l.sourceUrl) : "site only (a linking-sites report)"}
              </div>
            </div>
          );
        },
        meta: { label: "Linking site", sticky: true, exportValue: (l: MergedCompetitorLink) => l.sourceUrl ?? l.sourceDomain } satisfies ColumnMetaRL,
      },
      ...(competitor === ALL
        ? ([
            {
              id: "competitor",
              header: "Competitor",
              accessorFn: (l) => l.competitor,
              size: COL_W.text,
              enableSorting: false,
              cell: ({ row }) => (
                <span className="block truncate" title={row.original.competitor}>
                  {row.original.competitor}
                </span>
              ),
              meta: { label: "Competitor" } satisfies ColumnMetaRL,
            },
          ] as ColumnDef<MergedCompetitorLink, unknown>[])
        : []),
      {
        id: "theirPage",
        header: "Their page",
        accessorFn: (l) => l.targetUrl ?? "",
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="block truncate" title={row.original.targetUrl ?? undefined}>
            {theirPage(row.original.targetUrl) ?? <span className="text-muted-foreground">Page not known</span>}
          </span>
        ),
        meta: { label: "Their page", exportValue: (l: MergedCompetitorLink) => l.targetUrl ?? "" } satisfies ColumnMetaRL,
      },
      {
        id: "yourPage",
        header: "Your page",
        accessorFn: (l) => matchOf(matcher, l)?.path ?? "",
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => <YourPageCell match={matchOf(matcher, row.original)} />,
        meta: { label: "Your page", exportValue: (l: MergedCompetitorLink) => { const m = matchOf(matcher, l); return !m ? "" : m.home ? "home (no matching page)" : m.url; } } satisfies ColumnMetaRL,
      },
      {
        id: "anchor",
        header: "Anchor",
        accessorFn: (l) => l.anchor,
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="block truncate" title={row.original.anchor}>
            {row.original.anchor ? `“${row.original.anchor}”` : <span className="text-muted-foreground">—</span>}
          </span>
        ),
        meta: { label: "Anchor" } satisfies ColumnMetaRL,
      },
      {
        id: "dr",
        header: "Rating",
        accessorFn: (l) => l.dr ?? l.rank ?? -1,
        size: COL_W.narrow,
        enableSorting: false,
        cell: ({ row }) => (
          <span className={row.original.dr == null && row.original.rank ? "text-muted-foreground" : "tabular-nums"} title={ratingTitle(row.original.dr, row.original.rank)}>
            {ratingOf(row.original.dr, row.original.rank)}
          </span>
        ),
        meta: { label: "Domain rating", align: "right", exportValue: (l: MergedCompetitorLink) => l.dr ?? "" } satisfies ColumnMetaRL,
      },
      {
        id: "followed",
        header: "Followed",
        accessorFn: (l) => followedWord(l.nofollow),
        size: COL_W.number,
        enableSorting: false,
        cell: ({ row }) => <span className="text-muted-foreground">{followedWord(row.original.nofollow)}</span>,
        meta: { label: "Followed", defaultHidden: true } satisfies ColumnMetaRL,
      },
      {
        id: "firstSeen",
        header: "First seen",
        accessorFn: (l) => l.firstSeen ?? "",
        size: COL_W.number,
        enableSorting: false,
        cell: ({ row }) => <span className="tabular-nums">{row.original.firstSeen ? fmtDate(row.original.firstSeen) : "—"}</span>,
        meta: { label: "First seen", align: "right", defaultHidden: true, exportValue: (l: MergedCompetitorLink) => l.firstSeen ?? "" } satisfies ColumnMetaRL,
      },
      {
        id: "tools",
        header: "Found by",
        accessorFn: (l) => l.tools.map((t) => t.tool).join(" "),
        size: COL_W.status,
        enableSorting: false,
        cell: ({ row }) => <CompetitorToolChips tools={row.original.tools} />,
        meta: { label: "Found by", exportValue: (l: MergedCompetitorLink) => l.tools.map((t) => TOOL_PLAIN[t.tool as keyof typeof TOOL_PLAIN] ?? t.tool).join(", ") } satisfies ColumnMetaRL,
      },
      {
        id: "lastSeen",
        header: "Last seen",
        accessorFn: (l) => l.lastSeen ?? "",
        size: COL_W.number,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="text-right">
            <div className="tabular-nums">{row.original.lastSeen ? fmtDate(row.original.lastSeen) : "—"}</div>
            {row.original.lost && <div className="text-[11px] text-bad">lost</div>}
          </div>
        ),
        meta: { label: "Last seen", align: "right", exportValue: (l: MergedCompetitorLink) => l.lastSeen ?? "" } satisfies ColumnMetaRL,
      },
      ...(showSpam
        ? ([
            {
              id: "spam",
              header: "Spam",
              accessorFn: (l) => spamWords(l.spam),
              size: COL_W.text,
              enableSorting: false,
              cell: ({ row }) => (row.original.spam.is ? <span className="block truncate text-bad" title={spamWords(row.original.spam)}>{spamWords(row.original.spam)}</span> : <span className="text-muted-foreground">—</span>),
              meta: { label: "Spam", exportAlways: true, exportValue: (l: MergedCompetitorLink) => spamWords(l.spam) } satisfies ColumnMetaRL,
            },
          ] as ColumnDef<MergedCompetitorLink, unknown>[])
        : []),
      {
        id: "actions",
        header: "",
        size: COL_W.status,
        enableSorting: false,
        cell: ({ row }) => (
          // The row opens the drawer; the buttons inside it are their own clicks.
          <div className="flex flex-col items-end gap-1" onClick={(e) => e.stopPropagation()}>
            {linkActions(row.original)}
          </div>
        ),
        meta: { align: "right" } satisfies ColumnMetaRL,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [competitor, showSpam, matcher, planned, working],
  );

  const siteColumns = React.useMemo<ColumnDef<LinkSite, unknown>[]>(
    () => [
      {
        id: "site",
        header: "Linking site",
        accessorFn: (s) => s.sourceDomain,
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => {
          const s = row.original;
          const anchors = s.anchors.slice(0, 2).map((a) => `“${a.anchor}”`).join(" · ");
          return (
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-medium" title={s.sourceDomain}>
                  {s.sourceDomain}
                </span>
                {spamChip(s.spam)}
              </div>
              <div className="truncate text-[11px] text-muted-foreground" title={s.anchors.map((a) => a.anchor).join(" · ")}>
                {anchors || "no anchors"}
              </div>
            </div>
          );
        },
        meta: { label: "Linking site", sticky: true } satisfies ColumnMetaRL,
      },
      {
        id: "competitors",
        header: competitor === ALL ? "Links to" : "Competitor",
        accessorFn: (s) => s.competitors.map((c) => c.competitor).join(", "),
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => {
          const names = row.original.competitors.map((c) => c.competitor);
          return (
            <div className="min-w-0" title={names.join(", ")}>
              <div className="truncate">{names[0]}</div>
              {names.length > 1 && <div className="truncate text-[11px] text-muted-foreground">+{names.length - 1} more</div>}
            </div>
          );
        },
        meta: { label: competitor === ALL ? "Links to" : "Competitor", exportAlways: true } satisfies ColumnMetaRL,
      },
      {
        id: "theirPage",
        header: "Their page",
        accessorFn: (s) => s.targets[0]?.url ?? "",
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => {
          const t = row.original.targets[0];
          if (!t) return <span className="text-muted-foreground">Page not known</span>;
          const more = row.original.targetCount - 1;
          return (
            <div className="min-w-0" title={row.original.targets.map((x) => `${displayPage(x.url)} (${linksWord(x.links)})`).join("\n")}>
              <div className="truncate">{displayPage(t.url)}</div>
              {more > 0 && <div className="truncate text-[11px] text-muted-foreground">+{fmtInt(more)} more page{more === 1 ? "" : "s"}</div>}
            </div>
          );
        },
        meta: { label: "Their page", exportValue: (s: LinkSite) => s.targets.map((x) => `${displayPage(x.url)} (${linksWord(x.links)})`).join(" | ") } satisfies ColumnMetaRL,
      },
      {
        id: "yourPage",
        header: "Your page",
        accessorFn: (s) => (matcher && s.targets[0] ? matcher.match(s.targets[0].url, s.anchors.map((a) => a.anchor)).path : ""),
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => {
          const s = row.original;
          if (!matcher || !s.targets.length) return <span className="text-muted-foreground">—</span>;
          const best = bestTarget(s, matcher);
          return <YourPageCell match={best.url ? matcher.match(best.url, s.anchors.map((a) => a.anchor)) : null} />;
        },
        meta: { label: "Your page", exportValue: (s: LinkSite) => { if (!matcher || !s.targets.length) return ""; const b = bestTarget(s, matcher); const m = b.url ? matcher.match(b.url, s.anchors.map((a) => a.anchor)) : null; return !m ? "" : m.home ? "home (no matching page)" : m.url; } } satisfies ColumnMetaRL,
      },
      {
        id: "dr",
        header: "Rating",
        accessorFn: (s) => s.bestDr ?? s.rank ?? -1,
        size: COL_W.narrow,
        enableSorting: false,
        cell: ({ row }) => (
          <span className={row.original.bestDr == null && row.original.rank ? "text-muted-foreground" : "tabular-nums"} title={ratingTitle(row.original.bestDr, row.original.rank)}>
            {ratingOf(row.original.bestDr, row.original.rank)}
          </span>
        ),
        meta: { label: "Domain rating", align: "right", exportValue: (s: LinkSite) => s.bestDr ?? "" } satisfies ColumnMetaRL,
      },
      {
        id: "links",
        header: "Links",
        accessorFn: (s) => s.links,
        size: COL_W.narrow,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="text-right">
            <div className="tabular-nums">{fmtInt(row.original.links)}</div>
            {row.original.followed < row.original.links && <div className="text-[11px] tabular-nums text-muted-foreground">{fmtInt(row.original.followed)} followed</div>}
          </div>
        ),
        meta: { label: "Links", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "firstSeen",
        header: "First seen",
        accessorFn: (s) => s.firstSeen ?? "",
        size: COL_W.number,
        enableSorting: false,
        cell: ({ row }) => <span className="tabular-nums">{row.original.firstSeen ? fmtDate(row.original.firstSeen) : "—"}</span>,
        meta: { label: "First seen", align: "right", defaultHidden: true, exportValue: (s: LinkSite) => s.firstSeen ?? "" } satisfies ColumnMetaRL,
      },
      {
        id: "tools",
        header: "Found by",
        accessorFn: (s) => s.tools.map((t) => t.tool).join(" "),
        size: COL_W.status,
        enableSorting: false,
        cell: ({ row }) => <CompetitorToolChips tools={row.original.tools} />,
        meta: { label: "Found by", exportValue: (s: LinkSite) => s.tools.map((t) => TOOL_PLAIN[t.tool as keyof typeof TOOL_PLAIN] ?? t.tool).join(", ") } satisfies ColumnMetaRL,
      },
      {
        id: "lastSeen",
        header: "Last seen",
        accessorFn: (s) => s.lastSeen ?? "",
        size: COL_W.number,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="text-right">
            <div className="tabular-nums">{row.original.lastSeen ? fmtDate(row.original.lastSeen) : "—"}</div>
            {row.original.lost && <div className="text-[11px] text-bad">lost</div>}
          </div>
        ),
        meta: { label: "Last seen", align: "right", exportValue: (s: LinkSite) => s.lastSeen ?? "" } satisfies ColumnMetaRL,
      },
      ...(showSpam
        ? ([
            {
              id: "spam",
              header: "Spam",
              accessorFn: (s) => spamWords(s.spam),
              size: COL_W.text,
              enableSorting: false,
              cell: ({ row }) => (row.original.spam.is ? <span className="block truncate text-bad" title={spamWords(row.original.spam)}>{spamWords(row.original.spam)}</span> : <span className="text-muted-foreground">—</span>),
              meta: { label: "Spam", exportAlways: true, exportValue: (s: LinkSite) => spamWords(s.spam) } satisfies ColumnMetaRL,
            },
          ] as ColumnDef<LinkSite, unknown>[])
        : []),
      {
        id: "actions",
        header: "",
        size: COL_W.status,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-col items-end gap-1" onClick={(e) => e.stopPropagation()}>
            {siteActions(row.original)}
          </div>
        ),
        meta: { align: "right" } satisfies ColumnMetaRL,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [competitor, showSpam, matcher, planned, working],
  );

  // --- export: every row of the filtered list, not only the pages on screen ---------------------------------------------------------------------
  async function exportAll() {
    setExported({ busy: true });
    setProblem(null);
    try {
      const got = await readAll(projectId, view, query);
      let rows = got.items as (MergedCompetitorLink | LinkSite)[];
      if (yours === "also") rows = rows.filter((r) => r.clientHasLink === true);
      if (minComp > 1) rows = rows.filter((r) => (r as LinkSite).competitorsLinked >= minComp);
      const toolsOf = (t: { tool: BacklinkTool }[]) => t.map((x) => TOOL_PLAIN[x.tool as keyof typeof TOOL_PLAIN] ?? x.tool).join(", ");
      const name = `ranklens-competitor-${gap ? "link-gap" : "links"}-${competitor === ALL ? "all" : competitor}-${view}`;
      if (view === "links") {
        const cols: CsvColumn<MergedCompetitorLink>[] = [
          { key: "competitor", label: "Competitor", value: (l) => l.competitor },
          { key: "site", label: "Linking site", value: (l) => l.sourceDomain },
          { key: "page", label: "Linking page", value: (l) => l.sourceUrl ?? "" },
          { key: "anchor", label: "Anchor", value: (l) => l.anchor },
          { key: "their", label: "Their page", value: (l) => l.targetUrl ?? "" },
          { key: "your", label: "Your page", value: (l) => { const m = matchOf(matcher, l); return !m ? "" : m.home ? "home (no matching page)" : m.url; } },
          { key: "dr", label: "Domain rating", value: (l) => l.dr ?? "" },
          { key: "followed", label: "Followed", value: (l) => (l.nofollow === undefined ? "" : l.nofollow ? "no" : "yes") },
          { key: "first", label: "First seen", value: (l) => l.firstSeen ?? "" },
          { key: "last", label: "Last seen", value: (l) => l.lastSeen ?? "" },
          { key: "lost", label: "Lost", value: (l) => (l.lost ? "yes" : "no") },
          { key: "tools", label: "Found by", value: (l) => toolsOf(l.tools) },
          { key: "spam", label: "Spam", value: (l) => spamWords(l.spam) },
        ];
        downloadCsv(name, cols, rows as MergedCompetitorLink[]);
      } else {
        const cols: CsvColumn<LinkSite>[] = [
          { key: "site", label: "Linking site", value: (s) => s.sourceDomain },
          { key: "competitors", label: "Links to", value: (s) => s.competitors.map((c) => c.competitor).join(", ") },
          { key: "links", label: "Links", value: (s) => s.links },
          { key: "followed", label: "Followed links", value: (s) => s.followed },
          { key: "dr", label: "Domain rating", value: (s) => s.bestDr ?? "" },
          { key: "their", label: "Their pages", value: (s) => s.targets.map((x) => `${displayPage(x.url)} (${linksWord(x.links)})`).join(" | ") },
          { key: "anchors", label: "Anchors", value: (s) => s.anchors.map((a) => a.anchor).join(" | ") },
          { key: "first", label: "First seen", value: (s) => s.firstSeen ?? "" },
          { key: "last", label: "Last seen", value: (s) => s.lastSeen ?? "" },
          { key: "tools", label: "Found by", value: (s) => toolsOf(s.tools) },
          { key: "spam", label: "Spam", value: (s) => spamWords(s.spam) },
        ];
        downloadCsv(name, cols, rows as LinkSite[]);
      }
      if (alive.current) setExported({ busy: false, text: `Exported ${fmtInt(rows.length)} ${view === "links" ? "links" : "sites"}.` });
    } catch (e) {
      if (alive.current) {
        setExported({ busy: false });
        setProblem(said("Couldn't export the list. Try again.", e));
      }
    }
  }

  // --- the row that is open ----------------------------------------------------------------------------------------------------------------
  const openLink = view === "links" && open ? (items as MergedCompetitorLink[]).find((l) => linkKey(l) === open) : undefined;
  const openSite = view === "sites" && open ? (items as LinkSite[]).find((s) => s.sourceDomain === open) : undefined;

  const hasCompetitors = competitors.length > 0;
  const anyFilter = !!(tool || followed || lost || fresh || minDrText || maxDrText || targetText || (yours && !gap) || minComp > 1);
  const activeFilters = [tool, followed, lost, fresh, minDrText || maxDrText, targetText, yours && !gap, minComp > 1].filter(Boolean).length;
  const clearFilters = () => {
    setTool("");
    setFollowed("");
    setLost("");
    setFresh(false);
    setYours(gap ? "not" : "");
    setMinDrText("");
    setMaxDrText("");
    setTargetText("");
    setAtLeast(1);
  };
  const noun = view === "sites" ? "linking sites" : "links";
  const empty = list.error
    ? undefined
    : !hasCompetitors
      ? { icon: Link2, title: "No competitors yet", description: "Choose competitors in SERP Tracker (a keyword's Competitors), or import a competitor's export with Import backlinks." }
      : { icon: Link2, title: anyFilter ? `No ${noun} match` : competitor === ALL ? "No competitor links yet" : `No links for ${competitor} yet`, description: anyFilter ? "Loosen a filter, or clear them." : "Get links from an API, or import an export with Import backlinks.", action: anyFilter ? <Button type="button" variant="outline" onClick={clearFilters}>Clear filters</Button> : <Button type="button" onClick={() => onGetLinks(competitor === ALL ? undefined : competitor)}>Get links</Button> };

  const shownCount = items.length;
  const filteredNote = exactTotal != null ? `${fmtInt(exactTotal)} ${noun}` : `${fmtInt(shownCount)} ${noun} so far`;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {gap
          ? "Sites that link to your competitors and not to you: who to ask, or where to buy. The same list as Links, with your matching page and a way to plan the link."
          : "Every link to your competitors, each one once however many tools found it. One competitor, or all of them in one list."}
      </p>
      {problem && (
        <Note tone="bad">
          <span title={problem.detail}>{problem.text}</span>
        </Note>
      )}
      {list.warnings.length > 0 && <Note tone="warning">{list.warnings[0]}</Note>}

      <div className="flex flex-wrap items-end gap-3">
        <CompetitorPicker value={competitor} onChange={onCompetitor} competitors={competitors} hint={pickerHint} />
        <Field label="Show">
          <Segmented
            size="sm"
            options={[
              { value: "sites", label: "Sites" },
              { value: "links", label: "Links" },
            ]}
            value={view}
            onChange={(v) => setView(v)}
            label="Show"
          />
        </Field>
        <ShowSpamToggle checked={showSpam} onChange={setShowSpam} count={list.spamInList} what={view === "sites" ? "linking sites" : "links"} className="shrink-0 whitespace-nowrap pb-1.5" />
        {gap && view === "sites" && competitor === ALL && (
          <Field label="Linking to at least">
            <Select size="sm" value={atLeast} onChange={(e) => setAtLeast(Number(e.target.value))}>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n} competitor{n === 1 ? "" : "s"}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Sort by">
          <div className="flex items-center gap-1">
            <Select size="sm" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label(view)}
                </option>
              ))}
            </Select>
            <Button type="button" variant="outline" size="sm" onClick={() => setDir((d) => (d === "desc" ? "asc" : "desc"))} title="Flip the order">
              {dir === "desc" ? "High to low" : "Low to high"}
            </Button>
          </div>
        </Field>
        <Button type="button" variant={filtersOpen || anyFilter ? "secondary" : "outline"} size="sm" onClick={() => setFiltersOpen((v) => !v)} aria-expanded={filtersOpen} className="mb-0.5">
          <SlidersHorizontal /> Filters{activeFilters ? ` (${activeFilters})` : ""}
        </Button>
      </div>

      {filtersOpen && (
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3">
        <Field label="Found by">
          <Select size="sm" value={tool} onChange={(e) => setTool(e.target.value as "" | BacklinkTool)}>
            <option value="">Any tool</option>
            {TOOLS.map((t) => (
              <option key={t} value={t}>
                {TOOL_PLAIN[t as keyof typeof TOOL_PLAIN]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Followed">
          <Select size="sm" value={followed} onChange={(e) => setFollowed(e.target.value as "" | "yes" | "no")}>
            <option value="">Any</option>
            <option value="yes">Followed</option>
            <option value="no">Nofollow</option>
          </Select>
        </Field>
        <Field label="Rating from">
          <Input className="h-8 w-20" inputMode="numeric" placeholder="0" value={minDrText} onChange={(e) => setMinDrText(e.target.value.replace(/[^\d]/g, ""))} aria-label="Domain rating from" />
        </Field>
        <Field label="to">
          <Input className="h-8 w-20" inputMode="numeric" placeholder="100" value={maxDrText} onChange={(e) => setMaxDrText(e.target.value.replace(/[^\d]/g, ""))} aria-label="Domain rating to" />
        </Field>
        <Field label="Their page contains">
          <Input className="h-8 w-44" placeholder="/ceramic-coating" value={targetText} onChange={(e) => setTargetText(e.target.value)} />
        </Field>
        <Field label="Lost">
          <Select size="sm" value={lost} onChange={(e) => setLost(e.target.value as "" | "yes" | "no")}>
            <option value="">Any</option>
            <option value="no">Still there</option>
            <option value="yes">Lost</option>
          </Select>
        </Field>
        {!gap && (
          <Field label="Your links">
            <Select size="sm" value={yours} onChange={(e) => setYours(e.target.value as "" | "not" | "also")}>
              <option value="">Any site</option>
              <option value="not">Not linking to you</option>
              <option value="also">Also linking to you</option>
            </Select>
          </Field>
        )}
        {!gap && view === "sites" && competitor === ALL && (
          <Field label="Linking to at least">
            <Select size="sm" value={atLeast} onChange={(e) => setAtLeast(Number(e.target.value))}>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n} competitor{n === 1 ? "" : "s"}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <CheckRow checked={fresh} onChange={setFresh} label="New in 90 days" className="pb-1.5" />
        {anyFilter && (
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters} className="mb-0.5">
            Clear filters
          </Button>
        )}
      </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {list.loading ? "Reading…" : list.error ? "" : `${filteredNote}${!showSpam && list.spamInList > 0 ? `, ${fmtInt(list.spamInList)} spam left out` : ""}.`}
          {needAll && list.hasMore && !list.capped ? " Reading the whole list for this filter…" : ""}
          {list.capped ? " Stopped at 20,000 rows: narrow the filters to see the rest." : ""}
        </p>
        <div className="flex items-center gap-2">
          {exported.text && <span className="text-xs text-muted-foreground">{exported.text}</span>}
          <Button type="button" variant="outline" size="sm" onClick={() => void exportAll()} disabled={exported.busy || list.loading || (list.total === 0 && !list.hasMore)} title="Every row of this list, not only the ones on screen">
            {exported.busy ? <Loader2 className="animate-spin" /> : <Download />} Export all
          </Button>
        </div>
      </div>

      {list.error ? (
        <TableFrame rows={0} error={`Competitors' links couldn't be read. Reload to try again. (${list.error})`}>
          {null}
        </TableFrame>
      ) : wide ? (
        view === "links" ? (
          <TableFrame rows={items.length} density="twoLine" loading={list.loading} empty={empty}>
            <DataTable<MergedCompetitorLink>
              data={items as MergedCompetitorLink[]}
              columns={linkColumns}
              getRowId={linkKey}
              searchText={(l) => `${l.sourceDomain} ${l.sourceUrl ?? ""} ${l.anchor} ${l.targetUrl ?? ""} ${l.competitor}`}
              searchPlaceholder="Search the links read so far…"
              exportName={`ranklens-competitor-links-${competitor}`}
              density="twoLine"
              totalCount={exactTotal ?? undefined}
              filterBar={null}
              onRowClick={(l) => setOpen(linkKey(l))}
            />
          </TableFrame>
        ) : (
          <TableFrame rows={items.length} density="twoLine" loading={list.loading} empty={empty}>
            <DataTable<LinkSite>
              data={items as LinkSite[]}
              columns={siteColumns}
              getRowId={(s) => s.sourceDomain}
              searchText={(s) => `${s.sourceDomain} ${s.competitors.map((c) => c.competitor).join(" ")} ${s.anchors.map((a) => a.anchor).join(" ")} ${s.targets.map((t) => t.url).join(" ")}`}
              searchPlaceholder="Search the sites read so far…"
              exportName={`ranklens-competitor-sites-${competitor}`}
              density="twoLine"
              totalCount={exactTotal ?? undefined}
              filterBar={null}
              onRowClick={(s) => setOpen(s.sourceDomain)}
            />
          </TableFrame>
        )
      ) : list.loading ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : items.length === 0 && empty ? (
        <TableFrame rows={0} empty={empty}>
          {null}
        </TableFrame>
      ) : view === "links" ? (
        <PhoneCards
          rows={items as MergedCompetitorLink[]}
          getId={linkKey}
          title={(l) => (
            <>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="font-medium [overflow-wrap:anywhere]">{l.sourceDomain}</span>
                {spamChip(l.spam)}
              </div>
              <div className="text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{l.sourceUrl ? displayPage(l.sourceUrl) : "site only (a linking-sites report)"}</div>
            </>
          )}
          stats={(l) => [
            ...(competitor === ALL ? [{ label: "Competitor", value: <span className="block truncate" title={l.competitor}>{l.competitor}</span> }] : []),
            { label: "Anchor", value: <span className="block truncate" title={l.anchor}>{l.anchor ? `“${l.anchor}”` : "—"}</span> },
            { label: "Their page", value: <span className="block truncate" title={l.targetUrl ?? undefined}>{theirPage(l.targetUrl) ?? "Page not known"}</span> },
            { label: "Your page", value: <YourPageCell match={matchOf(matcher, l)} /> },
            { label: "Rating", value: <span className="tabular-nums">{ratingOf(l.dr, l.rank)}</span> },
            { label: "Last seen", value: <span className="tabular-nums">{l.lastSeen ? fmtDate(l.lastSeen) : "—"}{l.lost ? " · lost" : ""}</span> },
            { label: "Found by", value: <CompetitorToolChips tools={l.tools} /> },
            { label: "Spam", value: l.spam.is ? <span className="text-bad">{spamWords(l.spam)}</span> : "—" },
            { label: "Mark", value: spamButton(l.sourceDomain, l.spam) },
            { label: "Link Plan", value: planButton(l.sourceDomain, { theirUrl: l.targetUrl, anchor: l.anchor, competitor: l.competitor }) },
          ]}
          onOpen={(l) => setOpen(linkKey(l))}
          openLabel="See this link"
        />
      ) : (
        <PhoneCards
          rows={items as LinkSite[]}
          getId={(s) => s.sourceDomain}
          title={(s) => (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="font-medium [overflow-wrap:anywhere]">{s.sourceDomain}</span>
              {spamChip(s.spam)}
            </div>
          )}
          stats={(s) => {
            const best = matcher ? bestTarget(s, matcher) : null;
            return [
              { label: "Links to", value: <span className="block truncate" title={s.competitors.map((c) => c.competitor).join(", ")}>{s.competitors.map((c) => c.competitor).join(", ")}</span> },
              { label: "Rating", value: <span className="tabular-nums">{ratingOf(s.bestDr, s.rank)}</span> },
              { label: "Links", value: <span className="tabular-nums">{fmtInt(s.links)}</span> },
              { label: "Their page", value: <span className="block truncate" title={s.targets[0]?.url}>{s.targets[0] ? displayPage(s.targets[0].url) : "Page not known"}</span> },
              { label: "Your page", value: matcher && best?.url ? <YourPageCell match={matcher.match(best.url, s.anchors.map((a) => a.anchor))} /> : "—" },
              { label: "Last seen", value: <span className="tabular-nums">{s.lastSeen ? fmtDate(s.lastSeen) : "—"}{s.lost ? " · lost" : ""}</span> },
              { label: "Found by", value: <CompetitorToolChips tools={s.tools} /> },
              { label: "Spam", value: s.spam.is ? <span className="text-bad">{spamWords(s.spam)}</span> : "—" },
              { label: "Mark", value: spamButton(s.sourceDomain, s.spam) },
              { label: "Link Plan", value: siteActions(s) && planButton(s.sourceDomain, { theirUrl: best?.url ?? null, anchor: best?.anchor ?? null, competitor: s.competitors[0]?.competitor ?? competitor }) },
            ];
          }}
          onOpen={(s) => setOpen(s.sourceDomain)}
          openLabel="See every page"
        />
      )}

      {!list.loading && list.hasMore && !needAll && (
        <div className="flex justify-center">
          <Button type="button" variant="outline" onClick={list.loadMore} disabled={list.loadingMore}>
            {list.loadingMore && <Loader2 className="animate-spin" />}
            Show more ({fmtInt(Math.max(0, list.total - list.items.length))} left)
          </Button>
        </div>
      )}
      {wide && items.length > 0 && <p className="text-xs text-muted-foreground">Click a row to see the link, the page of yours it matches and who found it. Search and the table's Export work on the rows read so far; Export all reads every row.</p>}

      {openLink && <LinkSheet l={openLink} match={matchOf(matcher, openLink)} actions={linkActions(openLink)} onOpenCompetitor={(c) => { setOpen(null); onOpenCompetitor(c); }} onClose={() => setOpen(null)} />}
      {openSite && <SiteSheet s={openSite} matcher={matcher} actions={siteActions(openSite)} onOpenCompetitor={(c) => { setOpen(null); onOpenCompetitor(c); }} onClose={() => setOpen(null)} />}
    </div>
  );
}
