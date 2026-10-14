// Costs → DataForSEO spend (docs/PROMPT-SPEND-LEDGER.md): what DataForSEO really CHARGED, call by call, against what RankLens expected from the list
// price, and the account balance before and after each run. Any number that is over what it should be is red, with a one-line reason; clicking a client,
// a feature, who asked, or a red number lists the calls behind it.

import * as React from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import {
  spendCalls,
  spendCallsCsvUrl,
  spendMonth,
  spendRuns,
  spendSummary,
  spendSwitch,
  spendSwitchSet,
  spendUnexplained,
  type SpendCall,
  type SpendCallFilter,
  type SpendMonth,
  type SpendRunRow,
  type SpendSummary,
  type SpendUnexplained,
} from "@/lib/spend/client";
import { SPEND_SOURCES, STATUS_LABEL, UNEXPLAINED_NOTE, featureName, monthLongText, rowOver, sourceText } from "@/lib/spend/ledger";
import type { CostClient } from "@/lib/costs/client";
import { Section, Stat, TableBox, labelClass, monthLong, selectClass, td, tdn, th, thn } from "./ui";

const RED = "font-medium text-rose-600 dark:text-rose-400";
/** Dollars, to the cent when it is real money and to a hundredth of a cent when it is a call. */
const usd = (n: number | null | undefined): string => (n == null ? "–" : Math.abs(n) >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(4)}`);
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const hourLabel = (key: string) => `${new Date(`${key}:00:00Z`).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric" })} (${key.slice(11)}:00 UTC)`;

export function Spend({ clients, refreshKey }: { clients: CostClient[]; refreshKey: number }) {
  const thisMonth = React.useMemo(() => new Date().toISOString().slice(0, 7), []);
  const [summary, setSummary] = React.useState<SpendSummary | null>(null);
  const [month, setMonth] = React.useState(thisMonth);
  const [detail, setDetail] = React.useState<SpendMonth | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState<SpendCallFilter>({});
  const callsRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    let live = true;
    spendSummary(12)
      .then((s) => live && (setSummary(s), setError(null)))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [refreshKey]);
  React.useEffect(() => {
    let live = true;
    setDetail(null);
    spendMonth(month)
      .then((d) => live && setDetail(d))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [month, refreshKey]);

  // Showing the calls behind a number: set the filter and bring the list into view.
  const showCalls = (f: SpendCallFilter) => {
    setFilter({ month, ...f });
    window.setTimeout(() => callsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const row = summary?.months.find((m) => m.month === month);

  if (error && !summary) return <p className="text-sm text-rose-600">{error}</p>;
  if (!summary) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />;

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        What DataForSEO really <strong>charged</strong> (its own figure on every answer), against what RankLens <strong>expected</strong> from the list price, and what the account balance did.
        {summary.ledger.startedOn ? ` The ledger began on ${summary.ledger.startedOn}; earlier months only have the counted figure.` : ""}
      </p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Account balance now" value={summary.balance?.ok && summary.balance.usd != null ? usd(summary.balance.usd) : "not read"} sub={summary.balance?.at ? `read ${new Date(summary.balance.at).toLocaleTimeString()}` : "DataForSEO key missing?"} />
        <Stat label={`Charged in ${monthLong(month)}`} value={row && !row.beforeLedger ? usd(row.charged) : "–"} sub={row && !row.beforeLedger ? `${row.calls.toLocaleString("en-US")} calls` : "before the ledger"} />
        <Stat label="Expected (list price)" value={row && !row.beforeLedger ? usd(row.expected) : row?.expectedOnly != null ? usd(row.expectedOnly) : "–"} sub={row?.beforeLedger ? "counted, not charged" : undefined} />
        <Stat label="Red flags" value={row && !row.beforeLedger ? String(row.flags.length) : "–"} sub={row && row.flags.length ? "see below" : "none"} />
      </div>

      <Section title="Month by month" hint="Charged is DataForSEO's own figure. A red number is over what it should be, and the line under it says why. Click a month to look at it.">
        <TableBox>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Month</th>
                <th className={thn}>Calls</th>
                <th className={thn}>Expected</th>
                <th className={thn}>Charged</th>
                <th className={thn}>Balance fell</th>
                <th className={thn} title={UNEXPLAINED_NOTE}>Unexplained</th>
                <th className={thn}>Topped up</th>
              </tr>
            </thead>
            <tbody>
              {summary.months.map((m) => {
                const sel = m.month === month;
                const overFlags = m.flags.filter((f) => f.kind === "over-expected" || f.kind === "over-plan" || f.kind === "drop-over-charged");
                const unexFlags = m.flags.filter((f) => f.kind === "unexplained");
                return (
                  <React.Fragment key={m.month}>
                    <tr className={cn("cursor-pointer border-t hover:bg-muted/40", sel && "bg-muted/50")} onClick={() => setMonth(m.month)}>
                      <td className={cn(td, "whitespace-nowrap font-medium")}>{monthLong(m.month)}{m.month === thisMonth ? " (so far)" : ""}</td>
                      {m.beforeLedger ? (
                        <>
                          <td className={tdn}>–</td>
                          <td className={tdn}>{m.expectedOnly ? usd(m.expectedOnly) : "–"}</td>
                          <td className={cn(tdn, "text-muted-foreground")} colSpan={4}>expected only (before the ledger)</td>
                        </>
                      ) : (
                        <>
                          <td className={tdn}>{m.calls.toLocaleString("en-US")}</td>
                          <td className={tdn}>{usd(m.expected)}</td>
                          <td className={cn(tdn, m.flaggedCalls ? RED : "")} title={m.flaggedCalls ? `${m.flaggedCalls} call(s) charged over expected` : undefined}>{usd(m.charged)}</td>
                          <td className={cn(tdn, m.flags.some((f) => f.kind === "drop-over-charged") ? RED : "")}>{usd(m.drop)}</td>
                          <td className={cn(tdn, unexFlags.length ? RED : "")}>{usd(m.unexplained)}</td>
                          <td className={tdn}>{m.topUps ? usd(m.topUps) : "–"}</td>
                        </>
                      )}
                    </tr>
                    {!m.beforeLedger && (overFlags.length > 0 || unexFlags.length > 0 || m.partial) && (
                      <tr className={cn(sel && "bg-muted/50")}>
                        <td colSpan={7} className="px-3 pb-2 pt-0 text-xs">
                          {m.partial && <div className="text-muted-foreground">The ledger began during this month: only calls made since are here.</div>}
                          {[...overFlags, ...unexFlags].map((f, i) => (
                            <div key={i} className={RED}>
                              {f.text}
                              {f.client && (f.kind === "over-expected" || f.kind === "over-plan") && (
                                <>
                                  {" "}
                                  <button type="button" className="underline" onClick={(e) => { e.stopPropagation(); setMonth(m.month); setFilter({ month: m.month, client: f.client, ...(f.kind === "over-expected" ? { flaggedOnly: true } : {}) }); window.setTimeout(() => callsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }}>
                                    show the calls
                                  </button>
                                </>
                              )}
                            </div>
                          ))}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </TableBox>
        <p className="text-xs text-muted-foreground">Unexplained: {UNEXPLAINED_NOTE}</p>
      </Section>

      {detail && !(row?.beforeLedger) && <MonthDetail d={detail} onShow={showCalls} />}
      {row?.beforeLedger && <p className="text-sm text-muted-foreground">{monthLongText(month)} began before the ledger: only the counted "expected" figure exists, so there is nothing to compare it with.</p>}

      <div ref={callsRef} className="scroll-mt-4">
        <Calls clients={clients} month={month} filter={filter} setFilter={setFilter} refreshKey={refreshKey} />
      </div>
      {!row?.beforeLedger && <Runs month={month} refreshKey={refreshKey} onShow={(runId) => showCalls({ run: runId })} />}
      {!row?.beforeLedger && <Unexplained month={month} refreshKey={refreshKey} />}
      <LinkmapSwitch />
    </div>
  );
}

function MonthDetail({ d, onShow }: { d: SpendMonth; onShow: (f: SpendCallFilter) => void }) {
  const [open, setOpen] = React.useState<Set<string>>(new Set());
  const toggle = (c: string) => setOpen((s) => (s.has(c) ? new Set([...s].filter((x) => x !== c)) : new Set([...s, c])));
  return (
    <>
      <Section title={`By client, ${monthLong(d.month)}`} hint="Expected against charged, and the client's plan (what its switches should cost a month: the Tracking setup total) beside it. Click a client's name to see its features; click a number to see the calls.">
        <TableBox>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Client</th>
                <th className={thn} title="What its Tracking setup switches should cost a month">Plan a month</th>
                <th className={thn} title="Charged on the lines the plan covers (Google checks, map pack, Local Finder, map grid, volumes, screenshots)">Charged on plan lines</th>
                <th className={thn}>Expected</th>
                <th className={thn}>Charged</th>
                <th className={thn}>Calls</th>
              </tr>
            </thead>
            <tbody>
              {d.clients.map((c) => (
                <React.Fragment key={c.client}>
                  <tr className="border-t">
                    <td className={td}>
                      <button type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={() => toggle(c.client)} aria-expanded={open.has(c.client)}>
                        {c.name}
                      </button>
                      {c.flagged > 0 && <div className={cn("text-xs", RED)}>{c.flagged} call{c.flagged === 1 ? "" : "s"} charged over expected ({usd(c.overExpected)} more)</div>}
                      {c.plan?.overPlan && <div className={cn("text-xs", RED)}>over its plan by {usd(c.plan.extra)}</div>}
                    </td>
                    <td className={tdn}>{c.plan ? usd(c.plan.usd) : "–"}</td>
                    <td className={cn(tdn, c.plan?.overPlan ? RED : "")}>{c.plan ? usd(c.plan.chargedOnPlanLines) : "–"}</td>
                    <td className={tdn}>{usd(c.expected)}</td>
                    <td className={cn(tdn, c.flagged ? RED : "")}>
                      <button type="button" className="underline-offset-2 hover:underline" onClick={() => onShow({ client: c.client })}>{usd(c.charged)}</button>
                    </td>
                    <td className={tdn}>{c.calls.toLocaleString("en-US")}</td>
                  </tr>
                  {open.has(c.client) &&
                    c.features.map((f) => (
                      <tr key={f.feature} className="bg-muted/30">
                        <td className={cn(td, "pl-8 text-muted-foreground")}>{f.name}</td>
                        <td className={tdn} />
                        <td className={tdn} />
                        <td className={tdn}>{usd(f.expected)}</td>
                        <td className={cn(tdn, f.flagged ? RED : "")}>
                          <button type="button" className="underline-offset-2 hover:underline" onClick={() => onShow({ client: c.client, feature: f.feature })}>{usd(f.charged)}</button>
                        </td>
                        <td className={tdn}>{f.calls.toLocaleString("en-US")}</td>
                      </tr>
                    ))}
                </React.Fragment>
              ))}
              {d.clients.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-sm text-muted-foreground">No DataForSEO call has been recorded in this month yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </TableBox>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="By feature">
          <TableBox>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Feature</th>
                  <th className={thn}>Expected</th>
                  <th className={thn}>Charged</th>
                  <th className={thn}>Calls</th>
                </tr>
              </thead>
              <tbody>
                {d.features.map((f) => (
                  <tr key={f.feature} className="border-t">
                    <td className={td}>{f.name}{f.flagged > 0 && <span className={cn("ml-2 text-xs", RED)}>{f.flagged} over</span>}</td>
                    <td className={tdn}>{usd(f.expected)}</td>
                    <td className={cn(tdn, f.flagged ? RED : "")}>
                      <button type="button" className="underline-offset-2 hover:underline" onClick={() => onShow({ feature: f.feature })}>{usd(f.charged)}</button>
                    </td>
                    <td className={tdn}>{f.calls.toLocaleString("en-US")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        </Section>
        <Section title="Who asked" hint="Schedule, a person in the app, Claude (with the tool's name), or LinkMap.">
          <TableBox>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Source</th>
                  <th className={thn}>Charged</th>
                  <th className={thn}>Calls</th>
                </tr>
              </thead>
              <tbody>
                {d.sources.map((s) => (
                  <tr key={`${s.source}|${s.sourceDetail ?? ""}`} className="border-t">
                    <td className={td}>{sourceText(s.source, s.sourceDetail)}</td>
                    <td className={tdn}>
                      <button type="button" className="underline-offset-2 hover:underline" onClick={() => onShow({ source: s.source, ...(s.sourceDetail ? { sourceDetail: s.sourceDetail } : {}) })}>{usd(s.charged)}</button>
                    </td>
                    <td className={tdn}>{s.calls.toLocaleString("en-US")}</td>
                  </tr>
                ))}
                {d.sources.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-3 py-4 text-sm text-muted-foreground">Nothing yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableBox>
        </Section>
      </div>
    </>
  );
}

function Calls({ clients, month, filter, setFilter, refreshKey }: { clients: CostClient[]; month: string; filter: SpendCallFilter; setFilter: (f: SpendCallFilter) => void; refreshKey: number }) {
  const f = React.useMemo(() => ({ ...filter, month }), [month, filter]);
  const [rows, setRows] = React.useState<SpendCall[]>([]);
  const [total, setTotal] = React.useState(0);
  const [sums, setSums] = React.useState({ charged: 0, expected: 0 });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const key = JSON.stringify(f);
  React.useEffect(() => {
    let live = true;
    setBusy(true);
    spendCalls(f, 0, 100)
      .then((r) => {
        if (!live) return;
        setRows(r.rows);
        setTotal(r.total);
        setSums({ charged: r.charged, expected: r.expected });
        setError(null);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refreshKey]);
  const more = async () => {
    setBusy(true);
    try {
      const r = await spendCalls(f, rows.length, 100);
      setRows((x) => [...x, ...r.rows]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const set = (patch: Partial<SpendCallFilter>) => setFilter({ ...filter, ...patch });
  const named = new Map(clients.map((c) => [c.id, c.name]));
  const features = Object.keys({ "google-check": 1, "map-pack": 1, "local-finder": 1, "map-grid": 1, "ai-questions": 1, "ai-keyword": 1, "ai-overview": 1, "ai-mentions": 1, "ai-sentiment": 1, volumes: 1, screenshots: 1, "gbp-read": 1, "backlinks-pull": 1, "shops-nearby": 1, "index-check": 1, other: 1 });
  return (
    <Section title={`The calls, ${monthLong(month)}`} hint="Every paid call, newest first. Red: charged over what the list price says it should cost.">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className={labelClass}>Client</span>
          <select className={selectClass} value={filter.client ?? ""} onChange={(e) => set({ client: e.target.value || undefined })}>
            <option value="">All</option>
            <option value="agency">Agency (no client)</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className={labelClass}>Feature</span>
          <select className={selectClass} value={filter.feature ?? ""} onChange={(e) => set({ feature: e.target.value || undefined })}>
            <option value="">All</option>
            {features.map((x) => (
              <option key={x} value={x}>{featureName(x)}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className={labelClass}>Who asked</span>
          <select className={selectClass} value={filter.source ?? ""} onChange={(e) => set({ source: e.target.value || undefined, sourceDetail: undefined })}>
            <option value="">Anyone</option>
            {SPEND_SOURCES.map((s) => (
              <option key={s} value={s}>{sourceText(s)}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className={labelClass}>Status</span>
          <select className={selectClass} value={filter.status ?? ""} onChange={(e) => set({ status: e.target.value || undefined })}>
            <option value="">All</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className={labelClass}>Keyword or task id</span>
          <input className={cn(selectClass, "w-48")} value={filter.q ?? ""} onChange={(e) => set({ q: e.target.value || undefined })} placeholder="search" />
        </label>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={!!filter.flaggedOnly} onChange={(e) => set({ flaggedOnly: e.target.checked || undefined })} />
          Only red ones
        </label>
        {filter.run && (
          <Button variant="outline" size="sm" onClick={() => set({ run: undefined })}>
            One run only ✕
          </Button>
        )}
        <Button variant="outline" size="sm" asChild>
          <a href={spendCallsCsvUrl(f)} download>
            <Download /> CSV
          </a>
        </Button>
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <p className="text-xs text-muted-foreground">
        {total.toLocaleString("en-US")} call{total === 1 ? "" : "s"} · expected {usd(sums.expected)} · charged {usd(sums.charged)}
        {busy && <Loader2 className="ml-2 inline h-3 w-3 animate-spin" aria-label="Loading" />}
      </p>
      <TableBox>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Time</th>
              <th className={th}>Client</th>
              <th className={th}>What</th>
              <th className={th}>Who asked</th>
              <th className={thn}>Expected</th>
              <th className={thn}>Charged</th>
              <th className={th}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const red = rowOver(r);
              return (
                <tr key={r.id} className="border-t">
                  <td className={cn(td, "whitespace-nowrap")}>{when(r.at)}</td>
                  <td className={td}>{r.client === "agency" ? "Agency" : (named.get(r.client) ?? r.clientName)}</td>
                  <td className={td} title={`${r.endpoint}${r.taskId ? ` · task ${r.taskId}` : ""}${r.runId ? ` · run ${r.runId}` : ""}`}>
                    <div>{featureName(r.feature)}{r.action ? <span className="text-muted-foreground"> · {r.action}</span> : null}</div>
                    <div className="max-w-xs truncate text-xs text-muted-foreground">{r.what}{r.depth ? ` · ${r.depth} results` : ""}{r.queue === "live" ? " · live" : ""}</div>
                  </td>
                  <td className={cn(td, "text-xs")}>{sourceText(r.source, r.sourceDetail)}</td>
                  <td className={tdn}>{r.expected == null ? "–" : usd(r.expected)}{r.estimate ? <span title="An estimate: the model's tokens pass through, so it is never judged"> ~</span> : null}</td>
                  <td className={cn(tdn, red ? RED : "")} title={red ? `Over expected by ${usd(r.charged - (r.expected ?? 0))}` : undefined}>{usd(r.charged)}</td>
                  <td className={cn(td, "whitespace-nowrap text-xs", r.status.startsWith("failed") ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>{STATUS_LABEL[r.status]}</td>
                </tr>
              );
            })}
            {rows.length === 0 && !busy && (
              <tr>
                <td colSpan={7} className="px-3 py-4 text-sm text-muted-foreground">No calls match.</td>
              </tr>
            )}
          </tbody>
        </table>
      </TableBox>
      {rows.length < total && (
        <Button variant="outline" size="sm" onClick={() => void more()} disabled={busy}>
          Show more ({(total - rows.length).toLocaleString("en-US")} left)
        </Button>
      )}
    </Section>
  );
}

function Runs({ month, refreshKey, onShow }: { month: string; refreshKey: number; onShow: (runId: string) => void }) {
  const [runs, setRuns] = React.useState<SpendRunRow[] | null>(null);
  const [only, setOnly] = React.useState<"all" | "red">("all");
  React.useEffect(() => {
    let live = true;
    setRuns(null);
    spendRuns(month, { flaggedOnly: only === "red" })
      .then((r) => live && setRuns(r.runs))
      .catch(() => live && setRuns([]));
    return () => {
      live = false;
    };
  }, [month, only, refreshKey]);
  return (
    <Section title={`The runs, ${monthLong(month)}`} hint="A run is one scheduler pass, one button, one Claude tool or one AI pass. The balance is read just before its first paid call and just after it, and the fall is set against what its calls charged. A shared run overlapped another run's calls, so its fall is not judged.">
      <Segmented
        label="Which runs"
        options={[
          { value: "all", label: "All" },
          { value: "red", label: "Red only" },
        ]}
        value={only}
        onChange={setOnly}
      />
      {!runs ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
      ) : (
        <TableBox>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Run</th>
                <th className={th}>Who asked</th>
                <th className={thn}>Balance before</th>
                <th className={thn}>Balance after</th>
                <th className={thn}>Fell</th>
                <th className={thn}>Expected</th>
                <th className={thn}>Charged</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const drop = r.balanceBefore != null && r.balanceAfter != null ? Math.max(0, r.balanceBefore - r.balanceAfter) : null;
                const red = r.flags.overExpected || r.flags.dropOverCharged;
                return (
                  <React.Fragment key={r.id}>
                    <tr className="border-t">
                      <td className={td}>
                        <button type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={() => onShow(r.id)}>{r.label}</button>
                        <div className="text-xs text-muted-foreground">{when(r.startedAt)} · {r.clientName}{r.endedAt ? "" : " · still running"} · {r.calls} call{r.calls === 1 ? "" : "s"}</div>
                      </td>
                      <td className={cn(td, "text-xs")}>{sourceText(r.source, r.sourceDetail)}</td>
                      <td className={tdn}>{usd(r.balanceBefore)}</td>
                      <td className={tdn}>{usd(r.balanceAfter)}</td>
                      <td className={cn(tdn, r.flags.dropOverCharged ? RED : "")}>
                        {drop == null ? "–" : usd(drop)}
                        {r.shared && <div className="text-xs font-normal text-muted-foreground" title="Another run's calls landed while this one was open">shared</div>}
                      </td>
                      <td className={tdn}>{usd(r.expected)}</td>
                      <td className={cn(tdn, r.flags.overExpected ? RED : "")}>{usd(r.charged)}</td>
                    </tr>
                    {red && (
                      <tr>
                        <td colSpan={7} className={cn("px-3 pb-2 pt-0 text-xs", RED)}>{r.flags.reasons.join(". ")}</td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {runs.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-4 text-sm text-muted-foreground">{only === "red" ? "No run has a red flag." : "No run yet this month."}</td>
                </tr>
              )}
            </tbody>
          </table>
        </TableBox>
      )}
    </Section>
  );
}

function Unexplained({ month, refreshKey }: { month: string; refreshKey: number }) {
  const [u, setU] = React.useState<SpendUnexplained | null>(null);
  React.useEffect(() => {
    let live = true;
    spendUnexplained(month)
      .then((r) => live && setU(r))
      .catch(() => live && setU(null));
    return () => {
      live = false;
    };
  }, [month, refreshKey]);
  if (!u) return null;
  return (
    <Section title={`Unexplained, ${monthLong(month)}, by the hour`} hint={UNEXPLAINED_NOTE}>
      {u.hours.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing: every dollar that left the account is on a recorded call{u.readings < 2 ? " (so far there are too few balance readings to say)" : ""}.</p>
      ) : (
        <TableBox>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Hour</th>
                <th className={thn}>Left the account</th>
                <th className={thn}>RankLens charged</th>
                <th className={thn}>Unexplained</th>
              </tr>
            </thead>
            <tbody>
              {u.hours.map((h) => (
                <tr key={h.key} className="border-t">
                  <td className={td}>{hourLabel(h.key)}</td>
                  <td className={tdn}>{usd(h.spent)}</td>
                  <td className={tdn}>{usd(h.charged)}</td>
                  <td className={cn(tdn, RED)}>{usd(h.unexplained)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
      {u.topUps.length > 0 && <p className="text-xs text-muted-foreground">Top-ups noted: {u.topUps.map((t) => `${usd(t.amount)} by ${when(t.at)}`).join(", ")}. A rise in the balance is never counted as negative spend.</p>}
    </Section>
  );
}

function LinkmapSwitch() {
  const [on, setOn] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    spendSwitch()
      .then((s) => live && setOn(s.linkmapReport))
      .catch(() => live && setOn(null));
    return () => {
      live = false;
    };
  }, []);
  if (on == null) return null;
  const flip = async () => {
    setBusy(true);
    setError(null);
    try {
      setOn((await spendSwitchSet(!on)).linkmapReport);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="LinkMap's own DataForSEO calls" hint="If LinkMap uses the same DataForSEO login, its calls only show up as Unexplained. Contract §17 'Spend report' (POST /api/v1/spend) lets LinkMap report each paid call so it is shown as 'LinkMap's own call' and subtracted from Unexplained. Proposed, not yet agreed: keep this OFF until the LinkMap side agrees.">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={on} disabled={busy} onChange={() => void flip()} />
        Accept LinkMap's spend reports <span className="text-muted-foreground">({on ? "ON" : "OFF"})</span>
      </label>
      {error && <p className="text-sm text-rose-600">{error}</p>}
    </Section>
  );
}
