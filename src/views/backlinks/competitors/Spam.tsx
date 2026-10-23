// ---------------------------------------------------------------------------
// Backlinks → Competitors → Spam (docs/BACKLINKS-PLAN.md §2.B): the competitors' spam linking sites, why each one is spam, how many
// competitors each one hits, and Not spam. The same picker as Links (All competitors, or one). A filtered VIEW, never a deletion: a wrong call
// is fixed with Not spam, the one global mark every client and competitor shares.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Loader2, ShieldAlert } from "lucide-react";
import { TOOL_PLAIN } from "@/lib/backlinks/copy";
import { SPAM_REASON_LABEL, type CompetitorSpamReason } from "@/lib/spam/engine";
import type { LinkSite } from "@/lib/market/backlinks";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt } from "@/lib/utils";
import { spamWords } from "./LinkSheets";
import { useLinkList } from "./useLinkList";
import { ALL, CompetitorPicker, CompetitorToolChips, said, toggleSpam, type Said, type Scope } from "./shared";

const reasonLabel = (r: string) => SPAM_REASON_LABEL[r as CompetitorSpamReason] ?? r;

export function SpamTab({ projectId, competitor, onCompetitor, competitors, scope, onSpamChanged }: { projectId: string; competitor: string; onCompetitor: (c: string) => void; competitors: string[]; scope: Scope | null; onSpamChanged: () => void }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [reload, setReload] = React.useState(0);
  const [working, setWorking] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<Said | null>(null);
  const alive = React.useRef(true);
  React.useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const query = React.useMemo(() => ({ competitor, spamOnly: true, sort: "links" as const, dir: "desc" as const }), [competitor]);
  const list = useLinkList(projectId, "sites", query, { pageSize: 100, reload });

  async function notSpam(s: LinkSite) {
    setWorking(s.sourceDomain);
    setProblem(null);
    try {
      await toggleSpam(s.sourceDomain, s.spam);
      setReload((n) => n + 1);
      onSpamChanged();
    } catch (e) {
      if (alive.current) setProblem(said(`Couldn't take the spam mark off ${s.sourceDomain}. Try again.`, e));
    } finally {
      if (alive.current) setWorking(null);
    }
  }
  const action = (s: LinkSite) => (
    <Button type="button" variant="ghost" size="xs" disabled={working === s.sourceDomain} onClick={() => void notSpam(s)} title="Takes it off the spam list for every client and competitor">
      {working === s.sourceDomain && <Loader2 className="animate-spin" />}
      Not spam
    </Button>
  );

  const columns = React.useMemo<ColumnDef<LinkSite, unknown>[]>(
    () => [
      {
        id: "site",
        header: "Linking site",
        accessorFn: (s) => s.sourceDomain,
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="truncate font-medium" title={row.original.sourceDomain}>
              {row.original.sourceDomain}
            </div>
            <div className="truncate text-[11px] text-muted-foreground" title={row.original.anchors.map((a) => a.anchor).join(" · ")}>
              {row.original.anchors.slice(0, 2).map((a) => `“${a.anchor}”`).join(" · ") || "no anchors"}
            </div>
          </div>
        ),
        meta: { label: "Linking site", sticky: true } satisfies ColumnMetaRL,
      },
      {
        id: "why",
        header: "Why it is spam",
        accessorFn: (s) => spamWords(s.spam),
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="block truncate text-bad" title={spamWords(row.original.spam)}>
            {spamWords(row.original.spam)}
          </span>
        ),
        meta: { label: "Why it is spam", exportValue: (s: LinkSite) => spamWords(s.spam) } satisfies ColumnMetaRL,
      },
      {
        id: "competitors",
        header: "Links to",
        accessorFn: (s) => s.competitorsLinked,
        size: COL_W.status,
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
        meta: { label: "Competitors it links to", exportAlways: true, exportValue: (s: LinkSite) => s.competitors.map((c) => c.competitor).join(", ") } satisfies ColumnMetaRL,
      },
      { id: "links", header: "Links", accessorFn: (s) => s.links, size: COL_W.narrow, enableSorting: false, cell: ({ getValue }) => <span className="tabular-nums">{fmtInt(getValue() as number)}</span>, meta: { label: "Links", align: "right" } satisfies ColumnMetaRL },
      {
        id: "dr",
        header: "Rating",
        accessorFn: (s) => s.bestDr ?? s.rank ?? -1,
        size: COL_W.narrow,
        enableSorting: false,
        cell: ({ row }) => <span className="tabular-nums">{row.original.bestDr ?? (row.original.rank ? `rank ${Math.round(row.original.rank)}` : "—")}</span>,
        meta: { label: "Domain rating", align: "right", exportValue: (s: LinkSite) => s.bestDr ?? "" } satisfies ColumnMetaRL,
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
        id: "actions",
        header: "",
        size: COL_W.number,
        enableSorting: false,
        cell: ({ row }) => <div className="flex justify-end">{action(row.original)}</div>,
        meta: { align: "right" } satisfies ColumnMetaRL,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [working],
  );

  const perCompetitor = Object.entries(scope?.spamSitesByCompetitor ?? {}).sort((a, b) => b[1] - a[1]);
  const byReason = Object.entries(scope?.spamSitesByReason ?? {}).sort((a, b) => b[1] - a[1]);
  const empty = { icon: ShieldAlert, title: competitor === ALL ? "No spam among your competitors' links" : `No spam among ${competitor}'s links`, description: "A site that looks like spam shows here with the reason, so you can see what is left out of the totals and take it back." };

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Linking sites left out of the competitors' totals and the link gap, and why. Not spam puts a site back for every client and competitor.</p>
      {problem && (
        <Note tone="bad">
          <span title={problem.detail}>{problem.text}</span>
        </Note>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <CompetitorPicker value={competitor} onChange={onCompetitor} competitors={competitors} hint={(c) => (scope?.spamSitesByCompetitor[c] ? `${fmtInt(scope.spamSitesByCompetitor[c])} spam` : undefined)} />
      </div>
      {(perCompetitor.length > 0 || byReason.length > 0) && (
        <div className="space-y-2">
          {perCompetitor.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Spam sites per competitor">
              <span className="text-xs text-muted-foreground">Spam sites per competitor:</span>
              {perCompetitor.map(([c, n]) => (
                <button key={c} type="button" onClick={() => onCompetitor(c)} className="rounded-full" title={`${fmtInt(n)} spam linking sites for ${c}. Opens its spam.`}>
                  <Chip variant={competitor === c ? "info" : "neutral"}>
                    {c} · {fmtInt(n)}
                  </Chip>
                </button>
              ))}
            </div>
          )}
          {byReason.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Why (all competitors):</span>
              {byReason.map(([r, n]) => (
                <Chip key={r} variant="neutral">
                  {reasonLabel(r)} · {fmtInt(n)}
                </Chip>
              ))}
            </div>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {list.loading ? "Reading…" : list.error ? "" : `${fmtInt(list.total)} spam linking site${list.total === 1 ? "" : "s"}.`}
      </p>
      {list.error ? (
        <TableFrame rows={0} error={`Competitors' links couldn't be read. Reload to try again. (${list.error})`}>
          {null}
        </TableFrame>
      ) : wide ? (
        <TableFrame rows={list.items.length} density="twoLine" loading={list.loading} empty={empty}>
          <DataTable<LinkSite>
            data={list.items}
            columns={columns}
            getRowId={(s) => s.sourceDomain}
            searchText={(s) => `${s.sourceDomain} ${spamWords(s.spam)} ${s.competitors.map((c) => c.competitor).join(" ")} ${s.anchors.map((a) => a.anchor).join(" ")}`}
            searchPlaceholder="Search the spam sites read so far…"
            exportName={`ranklens-competitor-spam-${competitor}`}
            density="twoLine"
            totalCount={list.total}
            filterBar={null}
          />
        </TableFrame>
      ) : list.loading ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : list.items.length === 0 ? (
        <TableFrame rows={0} empty={empty}>
          {null}
        </TableFrame>
      ) : (
        <PhoneCards
          rows={list.items}
          getId={(s) => s.sourceDomain}
          title={(s) => <span className="font-medium [overflow-wrap:anywhere]">{s.sourceDomain}</span>}
          stats={(s) => [
            { label: "Why it is spam", value: <span className="text-bad">{spamWords(s.spam)}</span> },
            { label: "Links to", value: <span className="block truncate" title={s.competitors.map((c) => c.competitor).join(", ")}>{s.competitors.map((c) => c.competitor).join(", ")}</span> },
            { label: "Links", value: <span className="tabular-nums">{fmtInt(s.links)}</span> },
            { label: "Rating", value: <span className="tabular-nums">{s.bestDr ?? (s.rank ? `rank ${Math.round(s.rank)}` : "—")}</span> },
            { label: "Found by", value: <CompetitorToolChips tools={s.tools} /> },
            { label: "Mark", value: action(s) },
          ]}
        />
      )}
      {!list.loading && list.hasMore && (
        <div className="flex justify-center">
          <Button type="button" variant="outline" onClick={list.loadMore} disabled={list.loadingMore}>
            {list.loadingMore && <Loader2 className="animate-spin" />}
            Show more ({fmtInt(Math.max(0, list.total - list.items.length))} left)
          </Button>
        </div>
      )}
    </div>
  );
}
