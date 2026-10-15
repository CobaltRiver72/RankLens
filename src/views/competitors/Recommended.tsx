// Recommended competitors (docs/PROMPT-COMP-RECOMMEND.md): per service, the businesses that KEEP showing up across the service's keywords in Google, the 3-pack, Google Maps, the
// Map grid and AI, scored and cut at a natural break, each with its reasons in words. Read-only and free: nothing is chosen until the owner clicks Choose (a site or a Google
// listing) or "Choose all recommended" (two clicks, and it lists who will be added first). The scoring is src/lib/market/recommend.ts; the list comes from the server's
// GET /api/market/recommend. A service chip at the top picks the service; "All services" reads every keyword.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { ColumnDef } from "@tanstack/react-table";
import { Swords } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { REC_PLACES, REC_PLACE_LABEL, chosenNote, type Recommendation } from "@/lib/market/recommend";
import { useRecommend } from "@/lib/market/useRecommend";
import { serviceLabel } from "@/views/market/format";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { TableFrame } from "@/components/ui/table-frame";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { chooseTargets, type ChoiceTarget } from "./recommendedChoose";

const ALL = "__all";
const G_REC = "Recommended";
const G_ALSO = "Also seen";
const G_CHOSEN = "Chosen, not recurring";

interface Line {
  key: string;
  rec: Recommendation;
  group: string;
}

/** What is already chosen in this browser's vault (so a click shows at once, before the server's next read). */
interface Chosen {
  domains: Set<string>;
  cids: Set<string>;
}

const siteChosen = (r: Recommendation, c: Chosen) => r.domains.some((d) => c.domains.has(d));
const listingChosen = (r: Recommendation, c: Chosen) => !!r.cid && c.cids.has(r.cid);
/** The thing Choose acts on first: the site when it has one, else its Google listing. */
const isChosen = (r: Recommendation, c: Chosen) => (r.domain ? siteChosen(r, c) : listingChosen(r, c));

const targetsOf = (r: Recommendation, c: Chosen): ChoiceTarget[] => {
  const out: ChoiceTarget[] = [];
  if (r.domain && !siteChosen(r, c)) out.push({ name: r.name, kind: "site", domain: r.domain, cid: r.cid, keywords: r.keywords });
  if (r.cid && !listingChosen(r, c)) out.push({ name: r.name, kind: "listing", domain: r.domain, cid: r.cid, keywords: r.keywords });
  return out;
};

function ScoreCell({ rec }: { rec: Recommendation }) {
  return (
    <div className="flex flex-col items-end gap-1" title={`Score ${rec.score} of 100`}>
      <span className="tabular-nums">{rec.score}</span>
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, Math.min(100, rec.score))}%` }} />
      </span>
    </div>
  );
}

/** "Google 7/9 · 3-pack 5/9 …": where it shows, with counts. Only the places it was seen in. */
function PlaceChips({ rec }: { rec: Recommendation }) {
  const shown = REC_PLACES.filter((p) => (rec.places[p]?.seen ?? 0) > 0);
  if (!shown.length) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex min-w-0 flex-wrap gap-1">
      {shown.map((p) => {
        const c = rec.places[p]!;
        return (
          <Chip key={p} variant="neutral" title={p === "grid" && c.imported ? "From an imported BrightLocal scan" : `${REC_PLACE_LABEL[p]}: ${c.seen} of ${c.of}`}>
            {REC_PLACE_LABEL[p]} {c.seen}/{c.of}
          </Chip>
        );
      })}
    </div>
  );
}

function NameCell({ line, chosen }: { line: Line; chosen: Chosen }) {
  const r = line.rec;
  const mine = isChosen(r, chosen);
  const note = chosenNote({ chosen: mine || r.chosen, seldom: r.seldom, gone: r.gone });
  const where = r.domain ? r.domain : "Google listing only";
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate font-medium" title={r.name}>
          {r.name}
        </span>
        {r.national && (
          <Chip variant="tag" title="A national brand or franchise with a local page. You may still want to track it.">
            National brand
          </Chip>
        )}
        {r.gone ? <Chip variant="warning">Not in any check now</Chip> : r.seldom ? <Chip variant="warning">Seldom seen now</Chip> : mine ? <Chip variant="neutral">Chosen</Chip> : null}
      </div>
      <div className="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]" title={[where, r.reasons, note].filter(Boolean).join(" · ")}>
        {where} · {r.reasons}
      </div>
    </div>
  );
}

function ChooseCell({ rec, chosen, busy, onChoose, stack = true }: { rec: Recommendation; chosen: Chosen; busy: boolean; onChoose: (t: ChoiceTarget[]) => void; stack?: boolean }) {
  const site = !!rec.domain;
  const listing = !!rec.cid;
  if (!site && !listing) return <span className="text-muted-foreground" title="A competitor is a website or a Google listing; this business has neither in the stored checks">—</span>;
  const both = site && listing;
  const one = (kind: "site" | "listing") => {
    const done = kind === "site" ? siteChosen(rec, chosen) : listingChosen(rec, chosen);
    const t = targetsOf(rec, chosen).filter((x) => x.kind === kind);
    const label = both ? (kind === "site" ? "Choose site" : "Choose listing") : "Choose";
    return (
      <Button
        key={kind}
        size="xs"
        variant={done ? "ghost" : "outline"}
        disabled={done || busy}
        onClick={() => onChoose(t)}
        aria-label={`${label}: ${rec.name}${kind === "site" ? ` (${rec.domain})` : " (Google listing)"}`}
        title={kind === "site" ? "Adds its website to your competitors and to the keywords it shows on" : "Adds its Google listing to the keywords it shows on (what Business Profile tracking reads)"}
      >
        {done ? "Chosen" : label}
      </Button>
    );
  };
  return <div className={stack ? "flex flex-col items-start gap-1" : "flex flex-wrap items-center gap-2"}>{[site ? one("site") : null, listing ? one("listing") : null]}</div>;
}

function makeColumns(chosen: Chosen, busy: boolean, onChoose: (t: ChoiceTarget[]) => void): ColumnDef<Line, unknown>[] {
  return [
    {
      id: "name",
      header: "Business",
      size: COL_W.primary,
      accessorFn: (l) => l.rec.name,
      cell: ({ row }) => <NameCell line={row.original} chosen={chosen} />,
      meta: { label: "Business", exportValue: (l: Line) => `${l.rec.name} — ${l.rec.reasons}` } satisfies ColumnMetaRL,
    },
    {
      id: "score",
      header: "Score",
      size: COL_W.number,
      accessorFn: (l) => l.rec.score,
      cell: ({ row }) => <ScoreCell rec={row.original.rec} />,
      meta: { label: "Score (0–100)", align: "right", exportValue: (l: Line) => l.rec.score } satisfies ColumnMetaRL,
    },
    {
      id: "places",
      header: "Where it shows",
      size: COL_W.text,
      enableSorting: false,
      cell: ({ row }) => <PlaceChips rec={row.original.rec} />,
      meta: {
        label: "Where it shows",
        exportValue: (l: Line) =>
          REC_PLACES.filter((p) => (l.rec.places[p]?.seen ?? 0) > 0)
            .map((p) => `${REC_PLACE_LABEL[p]} ${l.rec.places[p]!.seen}/${l.rec.places[p]!.of}`)
            .join(" · "),
      } satisfies ColumnMetaRL,
    },
    {
      id: "choose",
      header: "",
      size: COL_W.status,
      enableSorting: false,
      cell: ({ row }) => <ChooseCell rec={row.original.rec} chosen={chosen} busy={busy} onChoose={onChoose} />,
      meta: { label: "Choose", exportSkip: true } satisfies ColumnMetaRL,
    },
  ];
}

export function RecommendedCompetitors({ project }: { project: Project }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const { data, loading, error } = useRecommend(project.id);
  const keywords = useLiveQuery(() => db.trackedKeyword.filter((k) => k.projectId === project.id && k.status === "active").toArray(), [project.id]);
  const [service, setService] = React.useState<string | null | undefined>(undefined);
  const [busy, setBusy] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [result, setResult] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);
  React.useEffect(() => {
    setService(undefined);
    setConfirming(false);
    setResult(null);
  }, [project.id]);

  const chosen = React.useMemo<Chosen>(
    () => ({
      domains: new Set([...(project.competitorDomains ?? []), ...(keywords ?? []).flatMap((k) => (k.competitors ?? []).map((c) => c.domain))]),
      cids: new Set((keywords ?? []).flatMap((k) => (k.mapCompetitors ?? []).map((c) => c.cid))),
    }),
    [project.competitorDomains, keywords],
  );

  const all = data?.services ?? [];
  const real = all.filter((s) => s.service != null);
  // The service open by default: the first of the client's own services that has keywords; "All services" when there is none.
  const picked = service === undefined ? (real[0]?.service ?? null) : service;
  const cur = all.find((s) => (picked == null ? s.service == null : s.service === picked)) ?? null;

  const lines = React.useMemo<Line[]>(() => {
    if (!cur) return [];
    const mk = (rows: Recommendation[], group: string): Line[] => rows.map((rec) => ({ key: `${group}|${rec.entityId}`, rec, group }));
    return [...mk(cur.recommended, G_REC), ...mk(cur.alsoSeen, G_ALSO), ...mk(cur.chosenNotRecurring, G_CHOSEN)];
  }, [cur]);

  /** Who "Choose all recommended" would add: the recommended ones not chosen yet, national brands left to be chosen one by one. */
  const toAdd = React.useMemo(() => (cur?.recommended ?? []).filter((r) => !r.national && !isChosen(r, chosen) && (r.domain || r.cid)), [cur, chosen]);
  const nationals = (cur?.recommended ?? []).filter((r) => r.national && !isChosen(r, chosen));

  async function choose(targets: ChoiceTarget[]) {
    if (!targets.length) return;
    setBusy(true);
    setResult(null);
    try {
      const r = await chooseTargets(project, targets);
      setResult(r.problems.length ? { tone: "bad", text: `Couldn't add everything: ${r.problems.join("; ")}` } : { tone: "good", text: r.added ? `Added to ${r.added} keyword${r.added === 1 ? "" : "s"}.` : "Already on every keyword it shows on." });
    } catch (e) {
      setResult({ tone: "bad", text: `Couldn't add that competitor. Try again. (${e instanceof Error ? e.message : String(e)})` });
    } finally {
      setBusy(false);
    }
  }

  async function chooseAll() {
    setConfirming(false);
    await choose(toAdd.flatMap((r) => targetsOf(r, chosen).slice(0, 1)));
  }

  const columns = React.useMemo(() => makeColumns(chosen, busy, (t) => void choose(t)), [chosen, busy, project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !data) return <Note tone="bad">The recommendations couldn't be read. Reload to try again. ({error})</Note>;
  if (loading && !data) return <TableFrame rows={0} loading>{null}</TableFrame>;
  if (!data || !cur) {
    return <EmptyState icon={Swords} title="Nothing to recommend yet" description="Recommendations are read from the service's stored SERP checks, Google Maps checks, Map grid scans and AI answers. Switch the checks on in SERP Tracker → Tracking setup." />;
  }

  const serviceOptions = [{ value: ALL, label: "All services" }, ...real.map((s) => ({ value: s.service as string, label: serviceLabel(s.service as string) }))];
  const switcher =
    serviceOptions.length > 5 ? (
      <Field label="Service">
        <Select value={picked ?? ALL} onChange={(e) => setService(e.target.value === ALL ? null : e.target.value)}>
          {serviceOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </Field>
    ) : (
      <Segmented<string> label="Service" size="default" options={serviceOptions} value={picked ?? ALL} onChange={(v) => setService(v === ALL ? null : v)} />
    );
  const groups = new Set(lines.map((l) => l.group)).size;
  const what = cur.service ? `${serviceLabel(cur.service)} keywords` : "tracked keywords";

  return (
    <Section
      title="Recommended competitors"
      description="The businesses that keep showing up across a service's keywords, in Google, the 3-pack, Google Maps, the Map grid and AI. You choose; nothing is added until you do."
      actions={
        <>
          {toAdd.length === 0 && cur.recommended.length > 0 && <span className="text-xs text-muted-foreground">Every recommended business is already chosen{nationals.length ? " (national brands are chosen one by one)" : ""}.</span>}
          <Button variant="outline" disabled={busy || toAdd.length === 0 || confirming} onClick={() => setConfirming(true)}>
            Choose all recommended{toAdd.length ? ` (${toAdd.length})` : ""}
          </Button>
        </>
      }
    >
      {switcher}
      {confirming && (
        <Note
          tone="info"
          actions={
            <>
              <Button size="sm" onClick={() => void chooseAll()} disabled={busy}>
                Yes, add {toAdd.length}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </>
          }
        >
          This adds {toAdd.length} to the competitors you track, on the keywords each shows on: {toAdd.map((r) => r.name).join(", ")}.
          {nationals.length > 0 && ` Left out (national brands, choose them one by one): ${nationals.map((r) => r.name).join(", ")}.`}
        </Note>
      )}
      {result && <Note tone={result.tone}>{result.text}</Note>}
      {cur.recommended.length === 0 && cur.alsoSeen.length === 0 && cur.chosenNotRecurring.length === 0 ? (
        <EmptyState icon={Swords} title={`Nobody recurs across ${what} yet`} description="More SERP checks, a Google Maps check or a Map grid scan will show who keeps appearing." />
      ) : wide ? (
        <TableFrame rows={lines.length} density="twoLine" groups={groups}>
          <DataTable<Line>
            data={lines}
            columns={columns}
            getRowId={(l) => l.key}
            searchText={(l) => `${l.rec.name} ${l.rec.domain ?? ""} ${l.rec.reasons}`}
            searchPlaceholder="Search competitors…"
            exportName="ranklens-recommended-competitors"
            density="twoLine"
            groupBy={{ key: (l) => l.group, heading: (name, rs) => `${name} · ${rs.length}` }}
          />
        </TableFrame>
      ) : (
        <PhoneCards
          rows={lines}
          getId={(l) => l.key}
          groupOf={(l) => l.group}
          title={(l) => <NameCell line={l} chosen={chosen} />}
          stats={(l) => [
            { label: "Score", value: <span className="tabular-nums">{l.rec.score}</span> },
            { label: "Where it shows", value: <PlaceChips rec={l.rec} /> },
            { label: "Choose", value: <ChooseCell rec={l.rec} chosen={chosen} busy={busy} onChoose={(t) => void choose(t)} stack={false} /> },
          ]}
          empty="No competitors to show."
        />
      )}
      <p className="text-xs text-muted-foreground">
        Score is 0–100: how often a business appears across the {what} (the main ★ one counts triple, money keywords double), in each place, plus a little for ranking above you and for staying put. A place that isn't measured is left out, not counted as zero.
        {cur.notes.length > 0 ? ` ${cur.notes.join(" ")}` : ""}
      </p>
    </Section>
  );
}
