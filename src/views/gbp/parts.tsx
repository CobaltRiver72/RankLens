// Shared parts of the Business Profile extras on Local (src/views/gbp/*): the paid read with its price BESIDE the button, the monthly switch, the twelve
// little bars of a business's month by month, and the rivals line. Nothing here spends until the second click of a ConfirmCost (docs/DESIGN-SYSTEM.md §7.3).

import * as React from "react";
import { gbpxPlan, gbpxPull, gbpxSwitch, type PullResponse, type ReadFeature, type RivalOut, type SwitchState } from "@/lib/gbp/extrasClient";
import { usdWords, type ExtrasFeature } from "@/lib/gbp/extras";
import { useRead } from "@/views/keyword/useRead";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

/** "Oct" from "2026-10". */
export const monthShort = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
export const monthLong = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/** Twelve bars, one a month, as tall as its count against `max`; the month that is not over (or not read) is paler. */
export function MonthBars({ months, values, partial, max, label }: { months: readonly string[]; values: readonly number[]; partial?: readonly boolean[]; max: number; label: string }) {
  const top = Math.max(1, max);
  return (
    <div className="flex h-7 items-end gap-0.5" role="img" aria-label={`${label}: ${months.map((m, i) => `${monthShort(m)} ${values[i]}`).join(", ")}`}>
      {values.map((v, i) => (
        <span key={months[i]} title={`${monthLong(months[i])}: ${v}${partial?.[i] ? " (not a full month, or before the oldest review read)" : ""}`} className={`block w-1.5 rounded-sm ${partial?.[i] ? "bg-primary/35" : "bg-primary"}`} style={{ height: `${Math.max(v > 0 ? 12 : 4, Math.round((v / top) * 100))}%`, opacity: v > 0 ? 1 : 0.25 }} />
      ))}
    </div>
  );
}

/** "Rival One · in the top 3 on 3 of 3 main keywords" for each business the client is compared with. */
export function RivalsLine({ rivals, keywords, mainSet = true }: { rivals: readonly RivalOut[]; keywords: readonly string[]; mainSet?: boolean }) {
  if (!rivals.length) return null;
  return (
    <p className="text-xs text-muted-foreground">
      Compared with the businesses that hold the top of Google Maps on {mainSet ? "your main keywords" : "your keywords"}:{" "}
      {rivals.map((r, i) => (
        <span key={r.cid}>
          {i > 0 ? "; " : ""}
          <span className="font-medium text-foreground">{r.name}</span> (top 3 on {r.top3} of {r.of})
        </span>
      ))}
      {keywords.length ? `. Keywords: ${keywords.slice(0, 4).join(", ")}${keywords.length > 4 ? ` and ${keywords.length - 4} more` : ""}.` : "."}
    </p>
  );
}

const words = (n: number) => usdWords(n);

/**
 * The paid read of one feature, the same everywhere: who will be read and what it costs, the price beside the button (looked up when the control appears,
 * never on the click), then the second click. A business read lately is skipped and the price says so.
 */
export function ReadControl({ client, feature, label, hint, version = 0, onDone }: { client: string; feature: ReadFeature; label: string; hint?: React.ReactNode; version?: number; onDone: () => void }) {
  const plan = useRead(() => gbpxPlan(client, feature), `gbpx-plan|${client}|${feature}|${version}`);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ tone: "good" | "warning" | "bad"; text: string } | null>(null);
  const p = plan.data;
  const reading = p?.items.filter((i) => i.action === "read") ?? [];
  const skipped = p?.items.filter((i) => i.action === "skip") ?? [];
  const why = p && !p.keyOnServer ? "No DataForSEO key is saved on the server: add it in Imports → Keys and tokens → API connections." : (p?.blocked ?? (p && !reading.length ? "Everything was read in the last 25 days: nothing to buy yet." : ""));

  async function run() {
    setBusy(true);
    setResult(null);
    try {
      const r: PullResponse = await gbpxPull(client, feature);
      if (r.ok === false && !r.reads?.length) setResult({ tone: "bad", text: r.message ?? "That read did not run." });
      else {
        const ok = (r.reads ?? []).filter((x) => x.ok).length;
        setResult({ tone: r.stopped ? "warning" : "good", text: `Read ${ok} of ${(r.reads ?? []).length}${r.spentUsd != null ? ` · ${words(r.spentUsd)} (what DataForSEO charged)` : ""}.${r.stopped ? ` Stopped early: ${r.stopped}` : ""}` });
        onDone();
      }
    } catch (e) {
      setResult({ tone: "bad", text: `That didn't work. ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <ConfirmCost label={label} size="sm" cost={p ? `up to ${words(p.usd)}` : "working out the cost…"} disabled={!p || !!why} busy={busy} onConfirm={run} title={why || undefined} />
        {p && reading.length > 0 && (
          <span className="text-xs text-muted-foreground">
            Reads {reading.length} business{reading.length === 1 ? "" : "es"}
            {skipped.length ? `, skips ${skipped.length} read lately` : ""}.
          </span>
        )}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {why && !busy && <p className="text-xs text-muted-foreground">{why}</p>}
      {plan.error && <p className="text-xs text-bad">The price couldn&rsquo;t be looked up ({plan.error}).</p>}
      {result && <Note tone={result.tone}>{result.text}</Note>}
    </div>
  );
}

/** The monthly switch of the review race or the posts and photos: OFF until turned on, its monthly price shown first, off is immediate. */
export function MonthlySwitch({ client, feature, state, noun, onChange }: { client: string; feature: ExtrasFeature; state: SwitchState; noun: string; onChange: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);
  async function turn(on: boolean) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await gbpxSwitch(client, feature, on, on);
      setMsg({ tone: "good", text: on ? `On: once a month ${noun} are read, ${r.costWords ?? state.costWords}, within the daily limit.` : "Off: nothing is read on its own." });
      onChange();
    } catch (e) {
      setMsg({ tone: "bad", text: `That didn't work. ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Read these every month</span>
        <Chip variant={state.on ? "good" : "neutral"}>{state.on ? "On" : "Off"}</Chip>
      </div>
      <p className="text-xs text-muted-foreground">
        {state.on
          ? `On since ${state.since ? fmtDate(state.since) : "—"}: once a month ${noun} are read (${state.costWords}). ${state.lastOkAt ? `Last read ${fmtDate(state.lastOkAt)}.` : "The first read comes within the hour."}`
          : `Off. Nothing is read on its own. Switched on, it reads ${fmtInt(state.businesses)} business${state.businesses === 1 ? "" : "es"} once a month, ${state.costWords}${state.firstExtraUsd > 0 ? `, plus ${words(state.firstExtraUsd)} once for the first read's 12-month history` : ""}.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {state.on ? (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void turn(false)}>
            Switch off
          </Button>
        ) : (
          <ConfirmCost label="Switch on" size="sm" cost={state.costWords} disabled={busy} busy={busy} onConfirm={() => turn(true)} />
        )}
      </div>
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
    </div>
  );
}

/** A link that opens somewhere else (Google Maps, Google's form): ours, built from a cid or a fixed address. */
export function Out({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="font-medium text-primary underline-offset-2 hover:underline">
      {children}
    </a>
  );
}
