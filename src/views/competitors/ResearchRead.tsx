// The paid read of a research feature, the same everywhere (docs/COMPETITOR-RESEARCH.md): pick the source, see which sites will be read and
// when each was last read, see the price BESIDE the button (looked up when the control appears, never on the click), then the second click.
// Nothing here spends until that second click (docs/DESIGN-SYSTEM.md §7.3); a read still going is followed until it finishes.

import * as React from "react";
import { fmtAgoDay } from "@/views/competitors/researchFormat";
import { researchPull, usePlan, type GapMethod, type PlanOptions, type PlanResponse, type PullResponse, type ResearchFeature, type ResearchSource } from "@/lib/research/api";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { monthWords } from "@/lib/charts/chartMath";
import { fmtMoney } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

export const SOURCE_LABEL: Record<ResearchSource, string> = { dataforseo: "DataForSEO", ahrefs: "Ahrefs" };

/** The words after the dot of the button: "up to $0.15" or "up to 4,200 units" (short: the button must fit a phone, with "Yes, " on the confirm). */
export function costWords(plan: PlanResponse | null): string | undefined {
  if (!plan) return undefined;
  const e = plan.estimate;
  if (e.dataforseoUsd != null) return `up to ${fmtMoney(e.dataforseoUsd)}`;
  if (e.ahrefsUnits != null) return `up to ${fmtInt(e.ahrefsUnits)} units`;
  return undefined;
}

/** What a finished read says, in one sentence. */
export function pullSummary(r: PullResponse): string {
  const ok = (r.reads ?? []).filter((x) => x.ok);
  const spent = r.spent?.dataforseoUsd != null && r.source === "dataforseo" ? fmtMoney(r.spent.dataforseoUsd) : r.spent?.ahrefsUnits != null ? `${fmtInt(r.spent.ahrefsUnits)} Ahrefs units` : "";
  if (!ok.length) return r.stopped ? `Nothing was read: ${r.stopped}` : "Nothing was read.";
  return `Read ${ok.length} site${ok.length === 1 ? "" : "s"}, ${fmtInt(ok.reduce((n, x) => n + (x.rows ?? 0), 0))} rows${spent ? ` · ${spent}` : ""}.${r.stopped ? ` Stopped early: ${r.stopped}` : ""}`;
}

/** "Oct 2026" from the plan's skip reasons ("already read in 2026-10 (…)"), else "this month". */
function skippedMonth(skipped: { reason?: string }[]): string {
  const m = /already read in (\d{4}-\d{2})/i.exec(skipped[0]?.reason ?? "");
  return m ? monthWords(m[1]) : "this month";
}

export function ResearchRead({
  clientId,
  feature,
  label,
  source,
  onSource,
  method,
  onMethod,
  rows,
  version = 0,
  onDone,
  hint,
  extra,
}: {
  clientId: string;
  feature: ResearchFeature;
  /** The button: "Read competitors' keywords". */
  label: string;
  source: ResearchSource;
  onSource: (s: ResearchSource) => void;
  /** Keyword gap only: DataForSEO's ranked_keywords or domain_intersection. */
  method?: GapMethod;
  onMethod?: (m: GapMethod) => void;
  rows?: number;
  /** Bumped after a read, so the price and the "last read" dates are looked up again. */
  version?: number;
  onDone: (r: PullResponse) => void;
  /** One plain line about what this read is. */
  hint?: React.ReactNode;
  extra?: React.ReactNode;
}) {
  const opts: PlanOptions = { client: clientId, feature, source, method: source === "dataforseo" ? method : undefined, rows };
  const { plan, error: planError, loading } = usePlan(opts, version);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ tone: "good" | "warning" | "bad"; text: string } | null>(null);
  const readable = plan?.targets.filter((t) => t.action === "read") ?? [];
  const skipped = plan?.targets.filter((t) => t.action === "skip") ?? [];
  const noKey = plan ? !plan.keyOnServer : false;
  const why = noKey ? `No ${SOURCE_LABEL[source]} key is saved on the server: add it in Imports → Keys and tokens → API connections.` : plan && !readable.length ? plan.note ?? "Nothing to read." : "";

  async function run() {
    setBusy(true);
    setResult(null);
    try {
      const r = await researchPull(opts);
      if (r.ok === false) setResult({ tone: "bad", text: r.message ?? (r.stopped ? `Nothing was read: ${r.stopped}` : "That read did not run.") });
      else {
        setResult({ tone: r.stopped ? "warning" : "good", text: pullSummary(r) });
        onDone(r);
      }
    } catch (e) {
      setResult({ tone: "bad", text: `That didn't work. ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Read from">
          <Select value={source} disabled={busy} onChange={(e) => onSource(e.target.value as ResearchSource)} aria-label="Where to read from">
            <option value="dataforseo">DataForSEO</option>
            <option value="ahrefs">Ahrefs</option>
          </Select>
        </Field>
        {method && onMethod && source === "dataforseo" && (
          <Field label="How">
            <Segmented<GapMethod>
              size="default"
              label="How DataForSEO finds the gap"
              value={method}
              onChange={onMethod}
              options={[
                { value: "ranked", label: "Their top keywords", title: "Every keyword they rank on page 1-2 for; your own positions come from Search Console and your checks" },
                { value: "intersection", label: "Only what you lack", title: "Keywords they rank for and you don't, or rank far below: two smaller reads" },
              ]}
            />
          </Field>
        )}
        {extra}
        <ConfirmCost
          label={label}
          cost={loading ? "working out the cost…" : readable.length ? costWords(plan) : undefined}
          disabled={loading || !plan || !!why}
          busy={busy}
          onConfirm={run}
          title={why || undefined}
        />
      </div>
      {planError && <Note tone="bad">Couldn't work out the price. {planError}</Note>}
      {plan && !planError && (
        <div className="space-y-1 text-xs text-muted-foreground">
          {readable.length > 0 && <p>{plan.estimate.label}.</p>}
          {hint && <p>{hint}</p>}
          {readable.length > 0 && feature !== "broken" && (
            <ul className="flex flex-wrap gap-x-4 gap-y-0.5" aria-label="Sites that will be read">
              {readable.map((t) => (
                <li key={t.domain} className="min-w-0 truncate" title={t.domain}>
                  {t.domain} · {t.lastRead ? `last read ${fmtAgoDay(t.lastRead.at)}` : "not read yet"}
                </li>
              ))}
            </ul>
          )}
          {skipped.length > 0 && (
            <p className="[overflow-wrap:anywhere]">
              Already read in {skippedMonth(skipped)}, so not bought again: {skipped.map((t) => t.domain).join(", ")}. A site's month is bought once.
            </p>
          )}
          {why && <p className="text-warning">{why}</p>}
        </div>
      )}
      {result && (
        <Note tone={result.tone}>{result.text}</Note>
      )}
    </div>
  );
}
