// Local → Vs the top 3 → Profile gap: what the top 3 on Google Maps have on their Business Profile that yours lacks, as a checklist you work through and tick.
// Categories, services, attributes, photos, opening hours, the description's length, products. Each line names who has it and the day it was read. A tick is
// yours ("done on Google"): kept per client, never deleted; the next profile read confirms it. RankLens never changes a profile.

import * as React from "react";
import { ClipboardCheck } from "lucide-react";
import type { Project } from "@/lib/db";
import type { CheckGroup, CheckItem } from "@/lib/gbp/checklist";
import { gbpxChecklist, gbpxTick, type ChecklistResponse } from "@/lib/gbp/extrasClient";
import { useRead } from "@/views/keyword/useRead";
import { Out, ReadControl } from "@/views/gbp/parts";
import { EmptyState } from "@/components/EmptyState";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

type Filter = "open" | "all";
const GROUPS: CheckGroup[] = ["Categories", "Services", "Attributes", "Photos", "Opening hours", "Description", "Products"];

function Line({ item, busy, onTick }: { item: CheckItem; busy: boolean; onTick: (key: string, on: boolean) => void }) {
  const have = item.status === "have";
  return (
    <li className="flex items-start gap-3 px-4 py-3 text-sm">
      <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={have || item.ticked} disabled={busy || have} onChange={(e) => onTick(item.key, e.target.checked)} aria-label={have ? `${item.label}: you have it` : `${item.label}: mark done on Google`} />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium [overflow-wrap:anywhere]">{item.label}</span>
          {have && <Chip variant="good">You have it</Chip>}
          {!have && item.status === "unknown" && <Chip variant="neutral">Check on Google</Chip>}
          {!have && item.status === "lacks" && item.majority && !item.ticked && <Chip variant="warning">Most of the top 3 have it</Chip>}
          {item.ticked && !have && <Chip variant="info">{item.notSeenYet ? `Ticked ${item.tickedAt ? fmtDate(item.tickedAt) : ""}: not seen yet` : "Ticked"}</Chip>}
        </p>
        <p className="text-muted-foreground [overflow-wrap:anywhere]">{item.detail}</p>
        {item.evidence.length > 0 && !have && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{item.evidence.join(" · ")}</p>}
      </div>
    </li>
  );
}

export function ProfileChecklist({ project }: { project: Project }) {
  const [version, setVersion] = React.useState(0);
  const read = useRead<ChecklistResponse>(() => gbpxChecklist(project.id), `gbpx-checklist|${project.id}|${version}`);
  const [filter, setFilter] = React.useState<Filter>("open");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const d = read.data;
  async function tick(key: string, on: boolean) {
    setBusy(true);
    setErr("");
    try {
      await gbpxTick(project.id, key, on);
      setVersion((v) => v + 1);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const shown = (d?.items ?? []).filter((i) => filter === "all" || i.state === "open");
  return (
    <Section title="Profile gap" description="What the top 3 have on their Google Business Profile that yours lacks. Change your profile on Google, then tick the line; RankLens never changes a profile.">
      {read.error && <Note tone="bad">The checklist couldn&rsquo;t be read ({read.error}). Reload to try again.</Note>}
      {!d ? (
        !read.error && (
          <TableFrame rows={0} loading>
            {null}
          </TableFrame>
        )
      ) : !d.hasMaps || !d.youKnown ? (
        <EmptyState icon={ClipboardCheck} title="Nothing to compare yet" description={d.notes[0] ?? "Switch on Google Maps rank in SERP Tracker → Tracking setup (it shows the cost first): the top 3 come from those checks."} />
      ) : (
        <>
          <StatGrid cols={3}>
            <StatCard label="Still open" value={fmtInt(d.summary.open)} tone={d.summary.open > 0 ? "warning" : "good"} meta="lines to fix or check on Google" />
            <StatCard label="Done" value={fmtInt(d.summary.done)} meta="you have it, or you ticked it" />
            <StatCard label="The top 3" value={fmtInt(d.rivals.length)} meta={d.rivals.map((r) => r.name).join(" · ") || undefined} />
          </StatGrid>
          {d.notes.map((n) => (
            <Note key={n} tone="info">
              {n}
            </Note>
          ))}
          <Segmented<Filter> size="default" label="Which lines" value={filter} onChange={setFilter} options={[{ value: "open", label: `Open ${d.summary.open}` }, { value: "all", label: `All ${d.summary.total}` }]} />
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">{filter === "open" ? "Every line is done." : "Nothing to list."}</p>
          ) : (
            GROUPS.map((g) => {
              const items = shown.filter((i) => i.group === g);
              return items.length ? (
                <div key={g} className="space-y-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {g} · {items.length}
                  </h3>
                  <ul className="divide-y rounded-xl border bg-card shadow-soft">
                    {items.map((i) => (
                      <Line key={i.key} item={i} busy={busy} onTick={(k, on) => void tick(k, on)} />
                    ))}
                  </ul>
                </div>
              ) : null;
            })
          )}
          {err && <Note tone="bad">That didn&rsquo;t save. {err}</Note>}
          {d.rivalLinks.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Look at their profiles on Google:{" "}
              {d.rivalLinks.map((r, i) => (
                <span key={r.cid}>
                  {i > 0 ? " · " : ""}
                  <Out href={r.listing}>{r.name}</Out>
                </span>
              ))}
              .
            </p>
          )}
          <div className="border-t pt-3">
            <ReadControl client={project.id} feature="posts" label="Read their profiles" version={version} onDone={() => setVersion((v) => v + 1)} hint="Services, attributes and descriptions come from each business's profile (the same read as Posts and photos). Products are not in the data: look on Google." />
          </div>
        </>
      )}
    </Section>
  );
}
