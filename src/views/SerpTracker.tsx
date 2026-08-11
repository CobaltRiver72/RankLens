// ---------------------------------------------------------------------------
// SERP Tracker — real keyword SERP checks via DataForSEO (see
// lib/serp/serpCheck.ts / companion/providers/dataforseo.mjs's serpCheck()).
//
// "Local" and "state-level" are two independent scopes the user can run for
// the SAME keyword list in one action: a free-text place (city/neighborhood/
// "near me" granularity) and a US state (Pennsylvania by default — see
// lib/serp/usStates.ts). Both hit the exact same DataForSEO call; only the
// location attached to each keyword differs. Google Organic Advanced embeds
// a local_pack item automatically whenever Google's real SERP shows one, so
// one call surfaces organic rank AND local-pack presence together.
//
// Project-scoped: unlike Link Marketplace, a SERP check is about one
// client's visibility for one client's keywords, so it lives in the regular
// per-project nav, and history rows are permanent (each run adds new rows,
// never overwrites a prior check — same rule as verificationResult).
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Search, ShieldCheck } from "lucide-react";
import { db } from "@/lib/db";
import type { SerpDevice } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { domainFor } from "@/lib/backlinks/companionSync";
import { estimateSerpRun, runSerpChecks, matchDomainInItems, type SerpEstimate } from "@/lib/serp/serpCheck";
import { US_STATES, DEFAULT_STATE_CODE } from "@/lib/serp/usStates";
import { FillView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { VerifySettings } from "@/views/backlinks/VerifySettings";
import { serpCheckColumns, type SerpCheckRow } from "@/views/serp/columns";
import { SerpDetailSheet } from "@/views/serp/SerpDetailSheet";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-card px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function parseKeywords(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\n,]+/)) {
    const kw = raw.trim();
    if (!kw || seen.has(kw.toLowerCase())) continue;
    seen.add(kw.toLowerCase());
    out.push(kw);
  }
  return out;
}

type RunPhase = "idle" | "confirm" | "running" | "done" | "error";

interface ScopeChoice {
  scope: "local" | "state";
  locationCode?: number;
  locationName: string;
}

function RunPanel({ projectId, onRan }: { projectId: string; onRan: () => void }) {
  const [keywordsText, setKeywordsText] = React.useState("");
  const [runLocal, setRunLocal] = React.useState(true);
  const [localName, setLocalName] = React.useState("");
  const [runState, setRunState] = React.useState(true);
  const [stateCode, setStateCode] = React.useState(DEFAULT_STATE_CODE);
  const [device, setDevice] = React.useState<SerpDevice>("desktop");

  const [phase, setPhase] = React.useState<RunPhase>("idle");
  const [estimate, setEstimate] = React.useState<{ keywords: string[]; scopes: ScopeChoice[]; cost: SerpEstimate } | null>(null);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [result, setResult] = React.useState<{ checked: number; errors: number; firstError?: string } | null>(null);
  const [error, setError] = React.useState("");
  const [settingsOpen, setSettingsOpen] = React.useState(false);

  function buildScopes(): ScopeChoice[] | string {
    const scopes: ScopeChoice[] = [];
    if (runLocal) {
      if (!localName.trim()) return 'Enter a local place name (e.g. "Philadelphia,Pennsylvania,United States").';
      scopes.push({ scope: "local", locationName: localName.trim() });
    }
    if (runState) {
      const state = US_STATES.find((s) => s.code === stateCode);
      if (!state) return "Pick a state.";
      scopes.push({ scope: "state", locationCode: state.code, locationName: state.locationName });
    }
    if (scopes.length === 0) return "Choose Local, State, or both.";
    return scopes;
  }

  function onEstimate() {
    setError("");
    setResult(null);
    const keywords = parseKeywords(keywordsText);
    if (keywords.length === 0) {
      setError("Enter at least one keyword.");
      return;
    }
    const scopes = buildScopes();
    if (typeof scopes === "string") {
      setError(scopes);
      return;
    }
    const count = keywords.length * scopes.length;
    setEstimate({ keywords, scopes, cost: estimateSerpRun(count) });
    setPhase("confirm");
  }

  async function onRun() {
    if (!estimate) return;
    setPhase("running");
    setPct(0);
    setMsg("");
    setError("");
    try {
      let checked = 0;
      let errors = 0;
      let firstError: string | undefined;
      for (let i = 0; i < estimate.scopes.length; i++) {
        const s = estimate.scopes[i];
        const res = await runSerpChecks(
          {
            projectId,
            keywords: estimate.keywords,
            locationScope: s.scope,
            locationCode: s.locationCode,
            locationName: s.locationName,
            device,
          },
          (p, m) => {
            setPct(Math.round(((i + p / 100) / estimate.scopes.length) * 100));
            setMsg(`${s.scope === "local" ? "Local" : "State"}: ${m}`);
          },
        );
        checked += res.checked;
        errors += res.errors;
        firstError ??= res.firstError;
      }
      setResult({ checked, errors, firstError });
      setPhase("done");
      onRan();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  function reset() {
    setPhase("idle");
    setEstimate(null);
    setError("");
    setResult(null);
  }

  const busy = phase === "running";

  return (
    <div className="space-y-3 rounded-xl border bg-card p-4 shadow-soft">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold leading-tight">Run a check</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            One keyword list, checked at up to two location granularities — a specific place, and/or a whole US
            state. Powered by DataForSEO's Google Organic Advanced endpoint (local_pack is included automatically).
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
          <ShieldCheck className="h-4 w-4" /> DataForSEO settings
        </Button>
      </div>

      <textarea
        value={keywordsText}
        onChange={(e) => setKeywordsText(e.target.value)}
        placeholder={"window tinting philadelphia\nauto glass repair near me"}
        rows={3}
        disabled={busy}
        className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={runLocal}
              onChange={(e) => setRunLocal(e.target.checked)}
              disabled={busy}
              className="h-4 w-4 rounded border-input"
            />
            Local
          </label>
          <p className="mt-1 text-xs text-muted-foreground">A specific place — city, neighborhood, or "near me" granularity.</p>
          <Input
            value={localName}
            onChange={(e) => setLocalName(e.target.value)}
            placeholder="Philadelphia,Pennsylvania,United States"
            disabled={busy || !runLocal}
            className="mt-2"
          />
        </div>

        <div className="rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={runState}
              onChange={(e) => setRunState(e.target.checked)}
              disabled={busy}
              className="h-4 w-4 rounded border-input"
            />
            State-level
          </label>
          <p className="mt-1 text-xs text-muted-foreground">
            Statewide organic snapshot — local_pack, if Google shows one, reflects one representative point in the
            state, not true statewide coverage (see the tooltip on the Local pack column).
          </p>
          <select
            value={stateCode}
            onChange={(e) => setStateCode(Number(e.target.value))}
            disabled={busy || !runState}
            className={selectClass + " mt-2"}
          >
            {US_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <span className="text-xs font-medium text-muted-foreground">Device</span>
        <div className="inline-flex rounded-md border p-0.5">
          {(["desktop", "mobile"] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDevice(d)}
              disabled={busy}
              className={
                "rounded px-3 py-1 text-xs font-medium capitalize transition-colors " +
                (device === d ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")
              }
            >
              {d}
            </button>
          ))}
        </div>
      </div>

      {phase === "idle" && (
        <Button onClick={onEstimate} disabled={!keywordsText.trim()}>
          <Search className="h-4 w-4" /> Estimate & run
        </Button>
      )}

      {phase === "confirm" && estimate && (
        <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2">
          <span className="min-w-0 text-xs text-muted-foreground">
            {estimate.keywords.length} keyword{estimate.keywords.length === 1 ? "" : "s"} × {estimate.scopes.length}{" "}
            location{estimate.scopes.length === 1 ? "" : "s"} = {estimate.cost.count} check
            {estimate.cost.count === 1 ? "" : "s"} · est. ${estimate.cost.estUsd.toFixed(4)}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" onClick={reset}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void onRun()}>
              <Search className="h-4 w-4" /> Run check
            </Button>
          </div>
        </div>
      )}

      {phase === "running" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{msg || "Checking…"}</span>
            <span>{pct}%</span>
          </div>
          <Progress value={pct} />
        </div>
      )}

      {phase === "done" && result && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-emerald-700">
            Checked {result.checked} SERP{result.checked === 1 ? "" : "s"}
            {result.errors ? ` · ${result.errors} error${result.errors === 1 ? "" : "s"}${result.firstError ? `: ${result.firstError}` : ""}` : "."}
          </span>
          <Button variant="ghost" size="sm" onClick={reset}>
            Done
          </Button>
        </div>
      )}

      {(phase === "error" || error) && (
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 text-xs text-amber-700">{error}</span>
          <Button variant="ghost" size="sm" onClick={reset}>
            Dismiss
          </Button>
        </div>
      )}

      <VerifySettings open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

export function SerpTracker() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [selected, setSelected] = React.useState<SerpCheckRow | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");

  const checks = useLiveQuery(
    () => (projectId ? db.serpCheck.where("projectId").equals(projectId).reverse().sortBy("checkedAt") : []),
    [projectId],
  );

  const projectDomain = project ? domainFor(project) : undefined;

  const rows: SerpCheckRow[] = React.useMemo(
    () => (checks ?? []).map((c) => ({ ...c, domainMatch: matchDomainInItems(c.items, projectDomain) })),
    [checks, projectDomain],
  );

  // Resolve the sidebar's row LIVE, not from a stale click-time snapshot.
  const selectedLive = React.useMemo(
    () => (selected ? rows.find((r) => r.id === selected.id) ?? null : null),
    [rows, selected],
  );

  if (!projectId) {
    return (
      <FillView>
        <PageHeader title="SERP Tracker" />
        <EmptyState
          icon={Search}
          title="Select or create a project first"
          description="SERP checks belong to one client's keywords and domain — pick a project from the sidebar."
        />
      </FillView>
    );
  }

  return (
    <FillView>
      <PageHeader
        title="SERP Tracker"
        subtitle="Real keyword SERP snapshots — organic rank and local-pack presence, local or statewide — via DataForSEO."
      />

      <RunPanel projectId={projectId} onRan={() => {}} />

      <div className="min-h-0 flex-1">
        <DataTable<SerpCheckRow>
          data={rows}
          columns={serpCheckColumns}
          getRowId={(r) => r.id}
          searchText={(r) => `${r.keyword} ${r.locationName}`}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search checks by keyword or location…"
          exportName="ranklens-serp-tracker"
          totalCount={rows.length}
          onRowClick={(r) => {
            setSelected(r);
            setSheetOpen(true);
          }}
        />
      </div>

      <SerpDetailSheet open={sheetOpen} onOpenChange={setSheetOpen} check={selectedLive} projectDomain={projectDomain} />
    </FillView>
  );
}
