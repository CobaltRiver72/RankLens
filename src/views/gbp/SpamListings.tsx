// Local → Spam listings: businesses in the client's Google Maps results that look fake: a keyword-stuffed name, a duplicate listing, an address that looks
// virtual. FREE: built from the Maps checks, map grid scans and area businesses RankLens already holds (and each suspect website's page title). Every
// finding is EVIDENCE for the owner, with the places the listing holds on his keywords and where HE reports it; RankLens and Claude never report anything.
// A listing marked "Not spam" stays here, marked, and is never deleted.

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ColumnDef } from "@tanstack/react-table";
import { ShieldAlert } from "lucide-react";
import type { Project } from "@/lib/db";
import { gbpxMarkNotSpam, gbpxSpam, type SpamFindingOut, type SpamResponse } from "@/lib/gbp/extrasClient";
import { useRead } from "@/views/keyword/useRead";
import { Out } from "@/views/gbp/parts";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { EmptyState } from "@/components/EmptyState";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

type Filter = "open" | "likely" | "possible" | "marked";
const KIND: Record<string, string> = { "stuffed-name": "Stuffed name", duplicate: "Duplicate", "virtual-address": "Virtual address" };

const kindsOf = (f: SpamFindingOut) => [...new Set(f.flags.map((x) => x.kind))];

function NameCell({ f }: { f: SpamFindingOut }) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-medium" title={f.name}>
          {f.name}
        </span>
        {f.notSpam && <Chip variant="neutral">Not spam</Chip>}
      </div>
      <div className="truncate text-xs text-muted-foreground" title={f.address ?? undefined}>
        {f.address ?? f.domain ?? "No address in the data"}
      </div>
    </div>
  );
}

const SignChips = ({ f }: { f: SpamFindingOut }) => (
  <div className="flex flex-wrap gap-1">
    {kindsOf(f).map((k) => (
      <Chip key={k} variant="tag">
        {KIND[k] ?? k}
      </Chip>
    ))}
  </div>
);

const LevelChip = ({ f }: { f: SpamFindingOut }) => <Chip variant={f.level === "likely" ? "bad" : "warning"}>{f.level === "likely" ? "Likely" : "Possible"}</Chip>;

const columns: ColumnDef<SpamFindingOut, unknown>[] = [
  { id: "listing", header: "Listing", size: COL_W.primary, accessorFn: (f) => f.name, cell: ({ row }) => <NameCell f={row.original} />, meta: { label: "Listing" } satisfies ColumnMetaRL },
  { id: "level", header: "How sure", size: COL_W.status, accessorFn: (f) => (f.level === "likely" ? 0 : 1), cell: ({ row }) => <LevelChip f={row.original} />, meta: { label: "How sure", exportValue: (f: SpamFindingOut) => f.level } satisfies ColumnMetaRL },
  { id: "signs", header: "What looks wrong", size: COL_W.text, enableSorting: false, accessorFn: (f) => kindsOf(f).join(), cell: ({ row }) => <SignChips f={row.original} />, meta: { label: "What looks wrong", exportValue: (f: SpamFindingOut) => kindsOf(f).map((k) => KIND[k] ?? k).join(", ") } satisfies ColumnMetaRL },
  {
    id: "holds",
    header: "Where it ranks for you",
    size: COL_W.text,
    accessorFn: (f) => Math.min(99, ...f.positions.map((p) => p.rank)),
    cell: ({ row }) => (
      <span className="block truncate" title={row.original.positionsText}>
        {row.original.positionsText}
      </span>
    ),
    meta: { label: "Where it ranks for you", exportValue: (f: SpamFindingOut) => f.positionsText } satisfies ColumnMetaRL,
  },
];

function FindingSheet({ f, client, onClose, onChanged }: { f: SpamFindingOut | null; client: string; onClose: () => void; onChanged: () => void }) {
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  React.useEffect(() => {
    setNote("");
    setErr("");
  }, [f?.key]);
  async function mark(notSpam: boolean) {
    if (!f?.cid) return;
    setBusy(true);
    setErr("");
    try {
      await gbpxMarkNotSpam(client, f.cid, notSpam, f.name, note.trim() || undefined);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={!!f} onOpenChange={(v) => !v && onClose()}>
      <SheetContent width="max-w-lg">
        {f && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="border-b p-4 pr-12">
              <DialogPrimitive.Title className="truncate text-base font-semibold">{f.name}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-0.5 truncate text-xs text-muted-foreground">{[f.category, f.address].filter(Boolean).join(" · ") || "A listing in your Google Maps results"}</DialogPrimitive.Description>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <LevelChip f={f} />
                <SignChips f={f} />
                {f.notSpam && <Chip variant="neutral">Not spam · {fmtDate(f.notSpam.at)}</Chip>}
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 text-sm scrollbar-thin">
              <Section title="Why it looks wrong">
                <ul className="space-y-3">
                  {f.flags.map((x, i) => (
                    <li key={`${x.sign}|${i}`} className="space-y-1">
                      <p className="flex flex-wrap items-center gap-1.5 font-medium">
                        {x.text} <Chip variant={x.level === "likely" ? "bad" : "warning"}>{x.level === "likely" ? "Likely" : "Possible"}</Chip>
                      </p>
                      <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
                        {x.evidence.map((e, j) => (
                          <li key={j} className="[overflow-wrap:anywhere]">
                            {e}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </Section>
              <Section title="Where it ranks for you">
                <p>{f.positionsText}.</p>
                {f.grid.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
                    {f.grid.map((g) => (
                      <li key={g.keyword}>
                        Map grid &ldquo;{g.keyword}&rdquo;: top 3 at {g.top3} of {g.points} points.
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section title="The listing">
                <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1">
                  <dt className="text-muted-foreground">Phone</dt>
                  <dd>{f.phone ?? "—"}</dd>
                  <dt className="text-muted-foreground">Website</dt>
                  <dd className="[overflow-wrap:anywhere]">{f.domain ?? "none listed"}</dd>
                  {f.siteTitle && (
                    <>
                      <dt className="text-muted-foreground">Page title</dt>
                      <dd className="[overflow-wrap:anywhere]">{f.siteTitle}</dd>
                    </>
                  )}
                  <dt className="text-muted-foreground">Photos</dt>
                  <dd>{f.photos != null ? fmtInt(f.photos) : "—"}</dd>
                  <dt className="text-muted-foreground">Seen in</dt>
                  <dd>{f.seenIn.map((s) => (s === "maps" ? "Maps checks" : s === "grid" ? "Map grid" : "Shops nearby")).join(", ")}</dd>
                </dl>
              </Section>
              <Section title="If you decide to report it">
                <p className="text-muted-foreground">{f.links.how}</p>
                <ul className="space-y-1">
                  {f.links.listing && (
                    <li>
                      <Out href={f.links.listing}>Open the listing on Google Maps</Out>
                    </li>
                  )}
                  <li>
                    <Out href={f.links.form}>Google&rsquo;s Business Redressal Complaint Form</Out>
                  </li>
                </ul>
              </Section>
              {f.cid && (
                <Section title="Your call">
                  <div className="space-y-2">
                    {f.notSpam ? (
                      <p className="text-muted-foreground">You marked this &ldquo;Not spam&rdquo;{f.notSpam.note ? `: ${f.notSpam.note}` : ""}. It stays in this list, marked; the mark is kept in a log.</p>
                    ) : (
                      <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why it's fine (optional)" aria-label="Why this listing is fine" maxLength={300} />
                    )}
                    <Button variant={f.notSpam ? "outline" : "default"} size="sm" disabled={busy} onClick={() => void mark(!f.notSpam)}>
                      {f.notSpam ? "Take the Not spam mark off" : "Not spam"}
                    </Button>
                    {err && <Note tone="bad">That didn&rsquo;t save. {err}</Note>}
                  </div>
                </Section>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

export function SpamListings({ project }: { project: Project }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const read = useRead<SpamResponse>(() => gbpxSpam(project.id), `gbpx-spam|${project.id}`);
  const [filter, setFilter] = React.useState<Filter>("open");
  const [picked, setPicked] = React.useState<string | null>(null);
  const d = read.data;
  const rows = React.useMemo(() => {
    const all = d?.findings ?? [];
    return all.filter((f) => (filter === "marked" ? !!f.notSpam : !f.notSpam && (filter === "open" || f.level === filter)));
  }, [d, filter]);
  const sel = d?.findings.find((f) => f.key === picked) ?? null;

  return (
    <Section title="Spam listings" description="Businesses in your Google Maps results that look fake. This is evidence for you: RankLens and Claude never report anything. Reporting is yours, on Google.">
      {read.error && <Note tone="bad">The listings couldn&rsquo;t be checked ({read.error}). Reload to try again.</Note>}
      {!d ? (
        !read.error && (
          <TableFrame rows={0} loading>
            {null}
          </TableFrame>
        )
      ) : !d.hasMaps ? (
        <EmptyState icon={ShieldAlert} title="No Google Maps checks yet" description="Switch on Google Maps rank in SERP Tracker → Tracking setup (it shows the cost first). The listings come from those checks." />
      ) : (
        <>
          <StatGrid cols={4}>
            <StatCard label="Likely fake" value={fmtInt(d.counts.likely)} tone={d.counts.likely > 0 ? "bad" : "neutral"} meta="two or more clear signs" />
            <StatCard label="Possible" value={fmtInt(d.counts.possible)} tone={d.counts.possible > 0 ? "warning" : "neutral"} meta="one sign, worth a look" />
            <StatCard label="Marked Not spam" value={fmtInt(d.counts.markedNotSpam)} meta="kept, never deleted" />
            <StatCard label="Listings checked" value={fmtInt(d.checked)} meta={`Maps checks ${fmtInt(d.sources.maps)} · map grid ${fmtInt(d.sources.grid)} · shops nearby ${fmtInt(d.sources.area)}`} />
          </StatGrid>
          {d.titlesPending > 0 && <Note tone="info">{d.titlesPending} websites&rsquo; page titles are still being fetched (free) to settle some names: reload in a minute.</Note>}
          {d.findings.length === 0 ? (
            <EmptyState icon={ShieldAlert} title="Nothing looks wrong" description={`${fmtInt(d.checked)} listings in your Maps results were checked for stuffed names, duplicates and virtual addresses.`} />
          ) : (
            <>
              <Segmented<Filter>
                size="default"
                label="Which listings"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "open", label: `Open ${d.counts.likely + d.counts.possible}` },
                  { value: "likely", label: `Likely ${d.counts.likely}` },
                  { value: "possible", label: `Possible ${d.counts.possible}` },
                  { value: "marked", label: `Not spam ${d.counts.markedNotSpam}` },
                ]}
              />
              {wide ? (
                <TableFrame rows={rows.length} density="twoLine" empty={{ icon: ShieldAlert, title: "No listings here", description: "Pick another filter." }}>
                  <DataTable<SpamFindingOut> data={rows} columns={columns} getRowId={(f) => f.key} searchText={(f) => `${f.name} ${f.address ?? ""} ${f.domain ?? ""}`} searchPlaceholder="Search listings…" exportName="ranklens-spam-listings" density="twoLine" totalCount={d.findings.length} onRowClick={(f) => setPicked(f.key)} />
                </TableFrame>
              ) : (
                <PhoneCards<SpamFindingOut>
                  rows={rows}
                  getId={(f) => f.key}
                  title={(f) => <NameCell f={f} />}
                  stats={(f) => [
                    { label: "How sure", value: <LevelChip f={f} /> },
                    { label: "What looks wrong", value: <SignChips f={f} /> },
                    { label: "Where it ranks for you", value: f.positionsText },
                  ]}
                  onOpen={(f) => setPicked(f.key)}
                  empty="No listings here."
                />
              )}
              <p className="text-xs text-muted-foreground">Click a row for the evidence and where to report it. A name is compared with the business&rsquo;s own website; &ldquo;few photos&rdquo; only supports another sign, because RankLens can&rsquo;t see whether a photo shows the outside.</p>
            </>
          )}
        </>
      )}
      <FindingSheet f={sel} client={project.id} onClose={() => setPicked(null)} onChanged={read.reload} />
    </Section>
  );
}
