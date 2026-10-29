// The Competitors tab: organic competitors and map competitors, separately, and the ones in both.
// A Recommended section sits on top (Recommended.tsx: per service, the businesses that keep showing up across its keywords, with the reasons).
// Built from the latest stored check of each keyword (lib/market/competitorsView.ts). Reads only.
// "Choose" adds a competitor to the client's list and to the keywords it ranks on.
// One table, grouped by where the competitor ranks (both Google lists, Google only, Google Maps only, named by AI only); inside each group
// the biggest threat sorts first. A service filter narrows it; a row opens a drawer with its positions per keyword and its chips by service
// (docs/MARKET-PLAN-2.md §1: red where it beats the client).

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ColumnDef } from "@tanstack/react-table";
import { Star, Swords } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { latestChecks, latestMapsChecks, type MarketCheck } from "@/lib/market/client";
import { buildCompetitorView, type CompetitorRow, type KeywordPos } from "@/lib/market/competitorsView";
import { footprintFor } from "@/lib/market/competitorMap";
import { useCompetitorMap } from "@/lib/market/useCompetitorMap";
import type { CompetitorFootprint } from "@/lib/market/types";
import { CompetitorChips } from "@/views/market/Chips";
import { RecommendedCompetitors } from "@/views/competitors/Recommended";
import { serviceLabel } from "@/views/market/format";
import { projectDomain } from "@/lib/projectDomain";
import { withCompetitors, withoutCompetitor } from "@/lib/rank/competitors";
import { NOTE_MAX, stoppedCompetitors, withCompetitorNote } from "@/lib/rank/competitorNotes";
import { Input } from "@/components/ui/input";
import { mapsMonthlyCost } from "@/lib/rank/mapsSchedule";
import { rosterKey } from "@/lib/rank/types";
import { useAppState } from "@/store/appState";
import { competitorsPlace } from "@/views/backlinks/competitors/place";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtMoney } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

const MAIN = "Main competitors";
const GOOGLE_ONLY = "Google only";
const MAPS_ONLY = "Google Maps only";
const AI_ONLY = "Named by AI only";

/** One competitor, whichever list it came from. */
interface Line {
  key: string;
  name: string;
  domain: string | null;
  group: string;
  /** Null for a competitor only AI names (it has no stored SERP check). */
  row: CompetitorRow | null;
  fp: CompetitorFootprint | null;
  bestOrganic: number | null;
  bestMaps: number | null;
  keywords: KeywordPos[];
}

const rank = (n: number | null) => (n == null ? "—" : `#${n}`);

/** The line under a name: its website (or that it has none), and how it was matched. */
function subline(l: Line): string {
  const r = l.row;
  const site = l.domain && l.domain !== l.name ? l.domain : l.domain ? "" : "No website";
  return [site, r?.directory ? "directory" : "", r?.matchedBy === "name" ? "matched by name" : ""].filter(Boolean).join(" · ");
}

function NameCell({ l }: { l: Line }) {
  const sub = subline(l);
  return (
    <div className="min-w-0">
      <div className="truncate font-medium" title={l.name}>
        {l.name}
      </div>
      {sub && (
        <div className="truncate text-xs text-muted-foreground" title={l.row?.matchedBy === "name" ? "Its map listing has no website; matched to this domain by name" : sub}>
          {sub}
        </div>
      )}
    </div>
  );
}

function ChooseButton({ l, chosen, busy, onChoose, stop = false }: { l: Line; chosen: boolean; busy: boolean; onChoose: (r: CompetitorRow) => void; stop?: boolean }) {
  if (!l.row || !l.domain) return <span className="text-muted-foreground" title="A competitor is a website; this business has none listed">—</span>;
  const row = l.row;
  return (
    <Button
      size="xs"
      variant={chosen ? "ghost" : "outline"}
      disabled={chosen || busy}
      onClick={(e) => {
        if (stop) e.stopPropagation();
        onChoose(row);
      }}
      aria-label={`Choose ${l.domain} as a competitor`}
    >
      {chosen ? "Chosen" : "Choose"}
    </Button>
  );
}

function makeColumns(chosen: Set<string>, busy: boolean, onChoose: (r: CompetitorRow) => void): ColumnDef<Line, unknown>[] {
  return [
    {
      id: "name",
      header: "Business",
      size: COL_W.primary,
      accessorFn: (l) => l.name,
      cell: ({ row }) => <NameCell l={row.original} />,
      meta: { label: "Business" } satisfies ColumnMetaRL,
    },
    {
      id: "organic",
      header: "Google best",
      size: COL_W.number,
      accessorFn: (l) => l.bestOrganic ?? 999,
      cell: ({ row }) => rank(row.original.bestOrganic),
      meta: { label: "Best place on Google", align: "right", exportValue: (l: Line) => l.bestOrganic ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "maps",
      header: "Maps best",
      size: COL_W.number,
      accessorFn: (l) => l.bestMaps ?? 999,
      cell: ({ row }) => rank(row.original.bestMaps),
      meta: { label: "Best place on Google Maps", align: "right", exportValue: (l: Line) => l.bestMaps ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "keywords",
      header: "Keywords",
      size: COL_W.number,
      accessorFn: (l) => l.keywords.length,
      cell: ({ row }) => (row.original.keywords.length ? fmtInt(row.original.keywords.length) : "—"),
      meta: { label: "Keywords it ranks on", align: "right" } satisfies ColumnMetaRL,
    },
    {
      id: "ahead",
      header: "Ahead of you",
      size: COL_W.number,
      accessorFn: (l) => l.fp?.threat ?? 0,
      cell: ({ row }) => {
        const t = row.original.fp?.threat ?? 0;
        return t > 0 ? (
          <span className="text-bad" title={`Ranks above you in ${t} search${t === 1 ? "" : "es"} (a service in a place)`}>
            {fmtInt(t)}
          </span>
        ) : (
          "—"
        );
      },
      meta: { label: "Searches where it ranks above you", align: "right" } satisfies ColumnMetaRL,
    },
    {
      id: "choose",
      header: "",
      size: COL_W.status,
      enableSorting: false,
      cell: ({ row }) => <ChooseButton l={row.original} chosen={!!row.original.domain && chosen.has(row.original.domain)} busy={busy} onChoose={onChoose} stop />,
      meta: { label: "Choose", exportSkip: true } satisfies ColumnMetaRL,
    },
  ];
}

const OWN_MAPS: ColumnDef<KeywordPos, unknown> = {
  id: "maps",
  header: "Google Maps",
  size: COL_W.number,
  accessorFn: (k) => k.maps ?? 999,
  cell: ({ row }) => rank(row.original.maps),
  meta: { label: "Google Maps", align: "right", exportValue: (k: KeywordPos) => k.maps ?? undefined } satisfies ColumnMetaRL,
};

const OWN_COLUMNS = (showMaps: boolean): ColumnDef<KeywordPos, unknown>[] => [
  {
    id: "keyword",
    header: "Keyword",
    size: COL_W.primary,
    accessorFn: (k) => k.keyword,
    cell: ({ row }) => (
      <span className="block truncate" title={row.original.keyword}>
        {row.original.keyword}
      </span>
    ),
    meta: { label: "Keyword" } satisfies ColumnMetaRL,
  },
  {
    id: "organic",
    header: "Google",
    size: COL_W.number,
    accessorFn: (k) => k.organic ?? 999,
    cell: ({ row }) => rank(row.original.organic),
    meta: { label: "Google", align: "right", exportValue: (k: KeywordPos) => k.organic ?? undefined } satisfies ColumnMetaRL,
  },
  ...(showMaps ? [OWN_MAPS] : []),
];

/** The drawer for one competitor: where it ranks keyword by keyword, and in which services it is ahead. */
function CompetitorSheet({ line, chosen, busy, onChoose, onBacklinks, service, onClose }: { line: Line | null; chosen: boolean; busy: boolean; onChoose: (r: CompetitorRow) => void; onBacklinks: (domain: string) => void; service: string | null; onClose: () => void }) {
  const r = line?.row ?? null;
  return (
    <Sheet open={!!line} onOpenChange={(v) => !v && onClose()}>
      <SheetContent width="max-w-lg">
        {line && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="border-b p-4 pr-12">
              <DialogPrimitive.Title className="truncate text-base font-semibold">{line.name}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-0.5 truncate text-xs text-muted-foreground">{[line.group, subline(line)].filter(Boolean).join(" · ")}</DialogPrimitive.Description>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <ChooseButton l={line} chosen={chosen} busy={busy} onChoose={onChoose} />
                {line.domain && (
                  <Button type="button" variant="outline" size="sm" onClick={() => onBacklinks(line.domain!)} title={`Opens Backlinks → Competitors → Links, set to ${line.domain}`}>
                    See their backlinks
                  </Button>
                )}
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 text-sm scrollbar-thin">
              {r && (r.rating != null || r.category || r.address) && (
                <Section title="The business">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                    {r.rating != null && (
                      <span className="inline-flex items-center gap-1">
                        <Star className="h-3.5 w-3.5" aria-hidden /> {Math.round(r.rating * 10) / 10}
                        {r.votes != null ? ` (${fmtInt(r.votes)} reviews)` : ""}
                      </span>
                    )}
                    {r.category && <span>{r.category}</span>}
                    {r.address && <span className="[overflow-wrap:anywhere]">{r.address}</span>}
                  </div>
                </Section>
              )}
              {line.fp && line.fp.services.length > 0 && (
                <Section title="By service">
                  <CompetitorChips tags={line.fp.tags} service={service} />
                  {line.fp.threat > 0 && <p className="text-xs text-bad">Ahead of you for {line.fp.threat} search{line.fp.threat === 1 ? "" : "es"} (a service in a place).</p>}
                </Section>
              )}
              {line.keywords.length > 0 && (
                <Section title="Places per keyword">
                  <ul className="space-y-1 text-sm">
                    {line.keywords.map((k) => (
                      <li key={k.keyword} className="flex min-w-0 flex-wrap justify-between gap-x-3">
                        <span className="min-w-0 [overflow-wrap:anywhere]">{k.keyword}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">{[k.organic != null ? `Google #${k.organic}` : null, k.maps != null ? `Google Maps #${k.maps}` : null].filter(Boolean).join(" · ")}</span>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/**
 * The client's chosen competitors, every one, whether or not it shows in the stored checks (one chosen from a live Google search, or
 * one that dropped out of the top 10, was on the list and on no screen: 2026-10-29). Each carries its note (why kept, by you or Claude).
 * "Stop watching" asks why, then takes it off the client's list and every keyword's; its checks, backlinks and history stay. The stopped
 * ones are listed below with their reason and "Watch again".
 */
function ChosenCompetitors({ project, keywords, seen, onOpen }: { project: Project; keywords: { id: string; query: string; competitors?: { domain: string; chosenBy: "user" | "claude"; since: number }[] }[] | undefined; seen: Set<string>; onOpen: (domain: string) => void }) {
  // What is open on a row: the reason box for stopping it, or the note box.
  const [editing, setEditing] = React.useState<{ domain: string; kind: "stop" | "note" } | null>(null);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const list = project.competitorDomains ?? [];
  const notes = project.competitorNotes ?? {};
  const stopped = stoppedCompetitors(notes, list);
  const onKeywords = (d: string) => (keywords ?? []).filter((k) => (k.competitors ?? []).some((c) => c.domain === d)).length;
  const open = (domain: string, kind: "stop" | "note") => {
    setEditing({ domain, kind });
    setText(kind === "note" ? notes[domain]?.note ?? "" : "");
    setErr(null);
  };
  async function save(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      setEditing(null);
      setText("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const stop = (domain: string) =>
    save(() =>
      db.transaction("rw", db.trackedKeyword, db.project, async () => {
        const fresh = await db.project.get(project.id);
        const kws = await db.trackedKeyword.where("projectId").equals(project.id).toArray();
        const r = withoutCompetitor(fresh?.competitorDomains, kws, domain);
        const now = Date.now();
        for (const { keyword, competitors } of r.keywords) await db.trackedKeyword.update(keyword.id, { competitors, updatedAt: now });
        await db.project.update(project.id, { competitorDomains: r.clientList, competitorNotes: withCompetitorNote(fresh?.competitorNotes, domain, "stopped", text, "you", now), updatedAt: now });
      }),
    );
  const note = (domain: string, status: "watching" | "stopped") =>
    save(async () => {
      const fresh = await db.project.get(project.id);
      await db.project.update(project.id, { competitorNotes: withCompetitorNote(fresh?.competitorNotes, domain, status, text, "you", Date.now()), updatedAt: Date.now() });
    });
  const watchAgain = (domain: string) =>
    save(async () => {
      const fresh = await db.project.get(project.id);
      const known = fresh?.competitorDomains ?? [];
      const now = Date.now();
      await db.project.update(project.id, {
        competitorDomains: known.includes(domain) ? known : [...known, domain],
        competitorNotes: withCompetitorNote(fresh?.competitorNotes, domain, "watching", text || "Watching again", "you", now),
        updatedAt: now,
      });
    });
  const noteLine = (d: string) => {
    const n = notes[d];
    return n?.note ? (
      <div className="mt-0.5 text-xs [overflow-wrap:anywhere]">
        “{n.note}” <span className="text-muted-foreground">· {n.by === "claude" ? "Claude" : "you"}, {new Date(n.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
      </div>
    ) : null;
  };
  const box = (domain: string, kind: "stop" | "note", onSave: () => void, saveLabel: string) =>
    editing?.domain === domain && editing.kind === kind ? (
      <div className="mt-2 flex w-full flex-wrap items-center gap-2">
        <Input
          autoFocus
          value={text}
          maxLength={NOTE_MAX}
          onChange={(e) => setText(e.target.value)}
          placeholder={kind === "stop" ? "Why? e.g. San Jose shop, not in our area" : "Why keep it? e.g. #2 on the map for every tint keyword"}
          className="min-w-0 flex-1"
          aria-label={kind === "stop" ? `Why stop watching ${domain}` : `Note on ${domain}`}
        />
        <Button size="xs" variant="outline" disabled={busy || (kind === "stop" && text.trim().length < 3)} onClick={onSave}>
          {saveLabel}
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setEditing(null)}>
          Cancel
        </Button>
      </div>
    ) : null;
  return (
    <Section title={`Your chosen competitors · ${list.length}`} description="Every competitor on this client's list, whoever chose it (you or Claude), with the note on why. The ones not in the latest Google checks are listed here too.">
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">None chosen yet. Press Choose on a competitor below.</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm">
          {list.map((d) => (
            <li key={d} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <button type="button" className="truncate font-medium hover:underline" onClick={() => onOpen(d)} title={`Open ${d}`}>
                  {d}
                </button>
                <div className="text-xs text-muted-foreground">
                  On {onKeywords(d)} keyword{onKeywords(d) === 1 ? "" : "s"}
                  {seen.has(d) ? "" : " · not in the latest Google checks"}
                </div>
                {noteLine(d)}
              </div>
              {!editing || editing.domain !== d ? (
                <div className="flex items-center gap-1">
                  <Button size="xs" variant="ghost" onClick={() => open(d, "note")}>
                    {notes[d]?.note ? "Edit note" : "Add note"}
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => open(d, "stop")} title="Takes it off this client's list and every keyword's. Its checks, backlinks and history are kept.">
                    Stop watching
                  </Button>
                </div>
              ) : null}
              {box(d, "note", () => void note(d, "watching"), "Save note")}
              {box(d, "stop", () => void stop(d), "Stop watching")}
            </li>
          ))}
        </ul>
      )}
      {stopped.length > 0 && (
        <details className="rounded-md border text-sm">
          <summary className="cursor-pointer px-3 py-2 font-medium">Stopped watching · {stopped.length}</summary>
          <ul className="divide-y border-t">
            {stopped.map((s) => (
              <li key={s.domain} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{s.domain}</div>
                  {noteLine(s.domain)}
                </div>
                {!editing || editing.domain !== s.domain ? (
                  <div className="flex items-center gap-1">
                    <Button size="xs" variant="ghost" onClick={() => open(s.domain, "note")}>
                      Edit note
                    </Button>
                    <Button size="xs" variant="ghost" disabled={busy} onClick={() => void watchAgain(s.domain)} title="Back on this client's list (choose it on keywords again from the table below)">
                      Watch again
                    </Button>
                  </div>
                ) : null}
                {box(s.domain, "note", () => void note(s.domain, "stopped"), "Save note")}
              </li>
            ))}
          </ul>
        </details>
      )}
      {editing?.kind === "stop" && <p className="text-xs text-muted-foreground">{editing.domain} comes off the list and off every keyword. Its checks, backlinks and history are kept; Watch again brings it back.</p>}
      {err && <Note tone="bad">That didn't save. {err}</Note>}
    </Section>
  );
}

export function CompetitorList({ project }: { project: Project }) {
  const { setView, setScreenTab } = useAppState();
  const wide = useMediaQuery(TABLE_MEDIA);
  const [checks, setChecks] = React.useState<{ organic: MarketCheck[]; maps: MarketCheck[] } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [chooseError, setChooseError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const keywords = useLiveQuery(() => db.trackedKeyword.filter((k) => k.projectId === project.id && k.status === "active").toArray(), [project.id]);
  const own = projectDomain(project);
  const { map } = useCompetitorMap(project.id);
  const [service, setService] = React.useState<string | null>(null);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [cardSearch, setCardSearch] = React.useState("");
  React.useEffect(() => setService(null), [project.id]);

  React.useEffect(() => {
    let live = true;
    setChecks(null);
    Promise.all([latestChecks(project.id), latestMapsChecks(project.id)]).then(
      ([organic, maps]) => live && setChecks({ organic, maps }),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id]);

  const view = React.useMemo(() => (checks ? buildCompetitorView({ organic: checks.organic, maps: checks.maps, ownDomain: own, ownNames: [project.name] }) : null), [checks, own, project.name]);
  const chosen = React.useMemo(() => new Set(project.competitorDomains ?? []), [project.competitorDomains]);

  // One list, in the order of the groups; inside a group the biggest threat first (the entities' own order is kept for equal threats),
  // and a service filter keeps the ones that compete in it.
  const lines = React.useMemo<Line[]>(() => {
    if (!view) return [];
    const fpOf = (r: CompetitorRow) => footprintFor(map, { domain: r.domain, cid: r.cid, name: r.name });
    const pack = (rows: CompetitorRow[], group: string): Line[] => {
      const all = rows.map((r) => ({ r, fp: fpOf(r) }));
      const keep = service ? all.filter((x) => x.fp?.services.some((s) => s.service === service)) : all;
      const ordered = map ? keep.map((x, n) => ({ x, n })).sort((a, b) => (b.x.fp?.threat ?? 0) - (a.x.fp?.threat ?? 0) || a.n - b.n).map((o) => o.x) : keep;
      return ordered.map(({ r, fp }) => ({ key: r.key, name: r.name, domain: r.domain, group, row: r, fp, bestOrganic: r.bestOrganic, bestMaps: r.bestMaps, keywords: r.keywords }));
    };
    const out = [...pack(view.both, MAIN), ...pack(view.organicOnly, GOOGLE_ONLY), ...pack(view.mapsOnly, MAPS_ONLY)];
    if (map) {
      const seen = new Set([...view.both, ...view.organicOnly, ...view.mapsOnly].map((r) => fpOf(r)?.entityId).filter(Boolean));
      for (const c of map.competitors) {
        if (seen.has(c.entityId) || !c.tags.some((t) => t.group === "ai")) continue;
        if (service && !c.services.some((s) => s.service === service)) continue;
        out.push({ key: `ai:${c.entityId}`, name: c.name, domain: c.domains[0] ?? null, group: AI_ONLY, row: null, fp: c, bestOrganic: null, bestMaps: null, keywords: [] });
      }
    }
    return out;
  }, [view, map, service]);

  async function choose(row: CompetitorRow) {
    if (!row.domain || !keywords) return;
    setBusy(true);
    setChooseError(null);
    try {
      const now = Date.now();
      const rowKeys = new Set(row.keywords.map((k) => k.keyword));
      await db.transaction("rw", db.trackedKeyword, db.project, async () => {
        for (const k of keywords.filter((x) => rowKeys.has(rosterKey(x.query)))) {
          const have = (k.competitors ?? []).map((c) => c.domain);
          if (have.includes(row.domain!) || have.length >= 10) continue;
          await db.trackedKeyword.update(k.id, { competitors: withCompetitors(k.competitors, [...have, row.domain!], "user", now, own), updatedAt: now });
        }
        const known = project.competitorDomains ?? [];
        if (!known.includes(row.domain!)) await db.project.update(project.id, { competitorDomains: [...known, row.domain!], updatedAt: now });
      });
    } catch (e) {
      setChooseError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const columns = React.useMemo(() => makeColumns(chosen, busy, (r) => void choose(r)), [chosen, busy, keywords]); // eslint-disable-line react-hooks/exhaustive-deps
  const ownColumns = React.useMemo(() => OWN_COLUMNS(!!view?.hasMaps), [view?.hasMaps]);

  if (error && !view) return <Note tone="bad">The stored checks couldn't be read. Reload to try again. ({error})</Note>;
  if (!view) return <TableFrame rows={0} loading>{null}</TableFrame>;
  if (!view.hasOrganic && !view.hasMaps) {
    return (
      <EmptyState
        icon={Swords}
        title="No SERP checks yet"
        description="Competitors are read from the stored SERP checks. Switch the checks on in Tracking setup, or run a SERP check."
        action={
          <Button variant="outline" onClick={() => setView("ranktracker") && setScreenTab("setup")}>
            Open Tracking setup
          </Button>
        }
      />
    );
  }
  const mapCost = mapsMonthlyCost({ rankSchedule: project.rankSchedule, mapsSchedule: { on: true } }, keywords ?? []);
  const services = map ? map.services.filter((g) => g.competitors.length > 0) : [];
  const q = cardSearch.trim().toLowerCase();
  const cardLines = q ? lines.filter((l) => `${l.name} ${l.domain ?? ""}`.toLowerCase().includes(q)) : lines;
  const groups = new Set(lines.map((l) => l.group)).size;
  const picker = lines.find((l) => l.key === picked) ?? null;

  const filter =
    services.length > 0 ? (
      <Toolbar
        left={
          <Field label="Service">
            <Select value={service ?? ""} onChange={(e) => setService(e.target.value || null)}>
              <option value="">All services</option>
              {services.map((g) => (
                <option key={g.service} value={g.service}>
                  {serviceLabel(g.service)} ({g.competitors.length})
                </option>
              ))}
            </Select>
          </Field>
        }
      />
    ) : null;

  return (
    <div className="space-y-6">
      {error && <Note tone="bad">The stored checks couldn't be read. Reload to try again. ({error})</Note>}
      {chooseError && <Note tone="bad">Couldn't add that competitor. Try again. ({chooseError})</Note>}
      <ChosenCompetitors project={project} keywords={keywords} seen={new Set(lines.map((l) => l.domain).filter((d): d is string => !!d))} onOpen={(d) => { const l = lines.find((x) => x.domain === d); if (l) setPicked(l.key); else setView("backlinks", { tab: competitorsPlace("links", d) }); }} />
      <RecommendedCompetitors project={project} />
      {!view.hasMaps && (
        <Note tone="warning">
          Google Maps isn't tracked for this client. Switch it on in SERP Tracker → Tracking setup ("Google Maps rank"): {fmtMoney(mapCost.perCheck)} a check, about {fmtMoney(mapCost.usd)} over 30 days. Until then only Google's results are listed here.
        </Note>
      )}

      <Section title="Who ranks against you" description="Main competitors rank in Google's top 10 and the Google Maps top 10: the ones to track and beat. Click one to see where it ranks, keyword by keyword.">
        {filter}
        {wide ? (
          <TableFrame rows={lines.length} density="twoLine" groups={groups} empty={{ icon: Swords, title: service ? `Nobody competes in ${serviceLabel(service)}` : "No competitors found", description: service ? "Pick another service." : undefined }}>
            <DataTable<Line>
              data={lines}
              columns={columns}
              getRowId={(l) => l.key}
              searchText={(l) => `${l.name} ${l.domain ?? ""} ${l.row?.category ?? ""}`}
              searchPlaceholder="Search competitors…"
              exportName="ranklens-competitors"
              density="twoLine"
              groupBy={{ key: (l) => l.group, heading: (name, rs) => `${name} · ${rs.length}` }}
              onRowClick={(l) => setPicked(l.key)}
            />
          </TableFrame>
        ) : (
          <div className="space-y-2">
            <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search competitors…" className="sm:max-w-none" />
            <PhoneCards
              rows={cardLines}
              getId={(l) => l.key}
              groupOf={(l) => l.group}
              title={(l) => <NameCell l={l} />}
              stats={(l) => [
                { label: "Google best", value: rank(l.bestOrganic) },
                { label: "Maps best", value: rank(l.bestMaps) },
                { label: "Keywords", value: l.keywords.length ? fmtInt(l.keywords.length) : "—" },
                { label: "Ahead of you", value: l.fp && l.fp.threat > 0 ? <span className="text-bad">{fmtInt(l.fp.threat)}</span> : "—" },
              ]}
              onOpen={(l) => setPicked(l.key)}
              empty={q ? `No competitor matches “${cardSearch}”.` : "No competitors found."}
            />
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Google best and Maps best are the best place it holds on any keyword; “—” means not in the top 10. Click a row to open it.
        </p>
      </Section>

      <Section title="Your positions" description="Where you rank on every checked keyword (top 10). “—” means not in the top 10.">
        {wide ? (
          <TableFrame rows={view.own.length} density="compact" empty={{ icon: Swords, title: "No keywords checked yet" }}>
            <DataTable<KeywordPos> data={view.own} columns={ownColumns} getRowId={(k) => k.keyword} searchText={(k) => k.keyword} searchPlaceholder="Search keywords…" exportName="ranklens-own-positions" density="compact" />
          </TableFrame>
        ) : (
          <PhoneCards
            rows={view.own}
            getId={(k) => k.keyword}
            title={(k) => <span className="block truncate font-medium">{k.keyword}</span>}
            stats={(k) => [
              { label: "Google", value: rank(k.organic) },
              { label: "Google Maps", value: view.hasMaps ? rank(k.maps) : null },
            ]}
          />
        )}
      </Section>

      <CompetitorSheet line={picker} chosen={!!picker?.domain && chosen.has(picker.domain)} busy={busy} onChoose={(r) => void choose(r)} onBacklinks={(domain) => { setPicked(null); setView("backlinks", { tab: competitorsPlace("links", domain) }); }} service={service} onClose={() => setPicked(null)} />
    </div>
  );
}
