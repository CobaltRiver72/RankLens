// Costs → DataForSEO spend (docs/PROMPT-SPEND-LEDGER.md): what DataForSEO really CHARGED, call by call, against what RankLens expected from the list
// price, and the account balance before and after each run. Any number that is over what it should be is red, with a one-line reason; clicking a client,
// a feature, who asked, or a red number lists the calls behind it.

import * as React from "react";
import { Download, Loader2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { Toolbar } from "@/components/ui/toolbar";
import { fmtDate } from "@/lib/ui/format";
import { cn, fmtInt } from "@/lib/utils";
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
  type SpendClientLine,
  type SpendFeatureLine,
  type SpendMonth,
  type SpendMonthRow,
  type SpendRunRow,
  type SpendSummary,
  type SpendUnexplained,
} from "@/lib/spend/client";
import { SPEND_SOURCES, STATUS_LABEL, UNEXPLAINED_NOTE, featureName, monthLongText, rowOver, sourceText } from "@/lib/spend/ledger";
import type { CostClient } from "@/lib/costs/client";
import { CostTable, Loading, TwoLines, monthLong, type CostCol } from "./ui";

/** A number that is over what it should be. */
const BAD = "font-medium text-bad";
/**
 * Dollars, to the cent when it is real money and to a hundredth of a cent when it is a call. (fmtMoney rounds a call's charge to the cent, which would hide
 * the very difference this screen exists to show, so this one keeps its own precision.)
 */
const usd = (n: number | null | undefined): string => (n == null ? "—" : Math.abs(n) >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(4)}`);
const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const when = (ms: number) => `${fmtDate(ms)}, ${clock(ms)}`;
const hourLabel = (key: string) => {
  const d = new Date(`${key}:00:00Z`);
  return `${fmtDate(d)}, ${d.toLocaleTimeString(undefined, { hour: "numeric" })} (${key.slice(11)}:00 UTC)`;
};
const plural = (n: number, one: string, many: string) => `${fmtInt(n)} ${n === 1 ? one : many}`;

/** The amount as a link: clicking it lists the calls behind it. A row's own click (open the client) is not triggered. */
function AmountLink({ children, red, onClick }: { children: React.ReactNode; red?: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="link"
      className={cn("h-auto p-0 tabular-nums", red ? BAD : "font-normal")}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
    </Button>
  );
}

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

  if (error && !summary) return <Note tone="bad">Couldn't read the DataForSEO spend: {error}. Reload to try again.</Note>;
  if (!summary) return <Loading />;

  const flagsOf = (m: SpendMonthRow) => ({
    over: m.flags.filter((f) => f.kind === "over-expected" || f.kind === "over-plan" || f.kind === "drop-over-charged"),
    unexplained: m.flags.filter((f) => f.kind === "unexplained"),
  });
  const monthCols: CostCol<SpendMonthRow>[] = [
    {
      id: "month",
      header: "Month",
      width: "primary",
      cell: (m) => {
        const f = flagsOf(m);
        const red = f.over.length + f.unexplained.length;
        return (
          <TwoLines
            top={`${monthLong(m.month)}${m.month === thisMonth ? " (so far)" : ""}`}
            bottom={m.beforeLedger ? "Expected only (before the ledger)" : red > 0 ? `${plural(red, "red flag", "red flags")}` : m.partial ? "The ledger began this month" : undefined}
            bottomTone={!m.beforeLedger && red > 0 ? "bad" : "muted"}
          />
        );
      },
      value: (m) => m.month,
    },
    { id: "calls", header: "Calls", width: "number", right: true, cell: (m) => (m.beforeLedger ? "—" : fmtInt(m.calls)), value: (m) => (m.beforeLedger ? null : m.calls) },
    {
      id: "expected",
      header: "Expected",
      width: "number",
      right: true,
      cell: (m) => (m.beforeLedger ? (m.expectedOnly ? usd(m.expectedOnly) : "—") : usd(m.expected)),
      value: (m) => (m.beforeLedger ? (m.expectedOnly ?? null) : m.expected),
    },
    {
      id: "charged",
      header: "Charged",
      width: "number",
      right: true,
      cell: (m) =>
        m.beforeLedger ? (
          "—"
        ) : (
          <span className={m.flaggedCalls ? BAD : undefined} title={m.flaggedCalls ? `${plural(m.flaggedCalls, "call", "calls")} charged over expected` : undefined}>
            {usd(m.charged)}
          </span>
        ),
      value: (m) => (m.beforeLedger ? null : m.charged),
      csv: (m) => (m.beforeLedger ? "" : m.charged),
    },
    {
      id: "drop",
      header: "Balance fell",
      width: "number",
      right: true,
      cell: (m) => (m.beforeLedger ? "—" : <span className={m.flags.some((f) => f.kind === "drop-over-charged") ? BAD : undefined}>{usd(m.drop)}</span>),
      value: (m) => (m.beforeLedger ? null : m.drop),
    },
    {
      id: "unexplained",
      header: "Unexplained",
      hint: UNEXPLAINED_NOTE,
      width: "number",
      right: true,
      cell: (m) => (m.beforeLedger ? "—" : <span className={flagsOf(m).unexplained.length ? BAD : undefined}>{usd(m.unexplained)}</span>),
      value: (m) => (m.beforeLedger ? null : m.unexplained),
    },
    { id: "topups", header: "Topped up", width: "number", right: true, cell: (m) => (m.beforeLedger ? "—" : m.topUps ? usd(m.topUps) : "—"), value: (m) => (m.beforeLedger ? null : m.topUps) },
  ];
  const monthFlags = row && !row.beforeLedger ? [...flagsOf(row).over, ...flagsOf(row).unexplained] : [];

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        What DataForSEO really <span className="font-medium text-foreground">charged</span> (its own figure on every answer), against what RankLens <span className="font-medium text-foreground">expected</span> from the list price, and what the account balance did.
        {summary.ledger.startedOn ? ` The ledger began on ${summary.ledger.startedOn}; earlier months only have the counted figure.` : ""}
      </p>

      <StatGrid cols={4}>
        <StatCard label="Account balance now" value={summary.balance?.ok && summary.balance.usd != null ? usd(summary.balance.usd) : "not read"} meta={summary.balance?.at ? `read ${new Date(summary.balance.at).toLocaleTimeString()}` : "DataForSEO key missing?"} />
        <StatCard label={`Charged in ${monthLong(month)}`} value={row && !row.beforeLedger ? usd(row.charged) : "—"} meta={row && !row.beforeLedger ? plural(row.calls, "call", "calls") : "before the ledger"} />
        <StatCard label="Expected (list price)" value={row && !row.beforeLedger ? usd(row.expected) : row?.expectedOnly != null ? usd(row.expectedOnly) : "—"} meta={row?.beforeLedger ? "counted, not charged" : undefined} />
        <StatCard label="Red flags" value={row && !row.beforeLedger ? String(row.flags.length) : "—"} meta={row && row.flags.length ? "see below" : "none"} tone={row && !row.beforeLedger && row.flags.length ? "bad" : "neutral"} />
      </StatGrid>

      <Section title="Month by month" description="Charged is DataForSEO's own figure. A red number is over what it should be, and the flags under the table say why. Click a month to look at it.">
        <CostTable
          rows={summary.months}
          cols={monthCols}
          getId={(m) => m.month}
          searchText={(m) => monthLong(m.month)}
          density="twoLine"
          exportName="ranklens-dataforseo-months"
          empty={{ icon: Wallet, title: "No month on record yet" }}
          onRowClick={(m) => setMonth(m.month)}
          highlightId={month}
          openLabel="Look at this month"
        />
        {row?.partial && !row.beforeLedger && <Note tone="info">The ledger began during {monthLong(month)}: only calls made since are here.</Note>}
        {monthFlags.map((f, i) => (
          <Note
            key={i}
            tone="bad"
            actions={
              f.client && (f.kind === "over-expected" || f.kind === "over-plan") ? (
                <Button variant="outline" size="sm" onClick={() => showCalls({ client: f.client, ...(f.kind === "over-expected" ? { flaggedOnly: true } : {}) })}>
                  Show the calls
                </Button>
              ) : undefined
            }
          >
            {f.text}
          </Note>
        ))}
        <Note tone="info">
          <span className="font-medium">Unexplained:</span> {UNEXPLAINED_NOTE}
        </Note>
      </Section>

      {detail && !row?.beforeLedger && <MonthDetail d={detail} onShow={showCalls} />}
      {row?.beforeLedger && <Note tone="info">{monthLongText(month)} began before the ledger: only the counted "expected" figure exists, so there is nothing to compare it with.</Note>}

      <div ref={callsRef} className="scroll-mt-4">
        <Calls clients={clients} month={month} filter={filter} setFilter={setFilter} refreshKey={refreshKey} />
      </div>
      {!row?.beforeLedger && <Runs month={month} refreshKey={refreshKey} onShow={(runId) => showCalls({ run: runId })} />}
      {!row?.beforeLedger && <Unexplained month={month} refreshKey={refreshKey} />}
      <LinkmapSwitch />
    </div>
  );
}

type SourceLine = SpendMonth["sources"][number];

function MonthDetail({ d, onShow }: { d: SpendMonth; onShow: (f: SpendCallFilter) => void }) {
  // A client's row opens a drawer with the features behind its charges (a row never expands in place).
  const [open, setOpen] = React.useState<SpendClientLine | null>(null);
  const show = (f: SpendCallFilter) => {
    setOpen(null);
    onShow(f);
  };
  const featureCols = (client?: string): CostCol<SpendFeatureLine>[] => [
    {
      id: "feature",
      header: "Feature",
      width: client ? "text" : "primary",
      cell: (f) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate" title={f.name}>
            {f.name}
          </span>
          {f.flagged > 0 && <Chip variant="bad">{f.flagged} over</Chip>}
        </span>
      ),
      value: (f) => f.name,
    },
    { id: "expected", header: "Expected", width: "number", right: true, cell: (f) => usd(f.expected), value: (f) => f.expected },
    {
      id: "charged",
      header: "Charged",
      width: "number",
      right: true,
      cell: (f) => (
        <AmountLink red={f.flagged > 0} onClick={() => show(client ? { client, feature: f.feature } : { feature: f.feature })}>
          {usd(f.charged)}
        </AmountLink>
      ),
      value: (f) => f.charged,
      csv: (f) => f.charged,
    },
    { id: "calls", header: "Calls", width: "narrow", right: true, cell: (f) => fmtInt(f.calls), value: (f) => f.calls },
  ];
  const clientCols: CostCol<SpendClientLine>[] = [
    {
      id: "client",
      header: "Client",
      width: "primary",
      cell: (c) => {
        const notes = [c.flagged > 0 ? `${plural(c.flagged, "call", "calls")} charged over expected (${usd(c.overExpected)} more)` : "", c.plan?.overPlan ? `over its plan by ${usd(c.plan.extra)}` : ""].filter(Boolean);
        return <TwoLines top={c.name} bottom={notes.join(" · ")} bottomTone="bad" title={notes.join(" · ") || c.name} />;
      },
      value: (c) => c.name,
    },
    { id: "plan", header: "Plan a month", hint: "What its Tracking setup switches should cost a month", width: "number", right: true, cell: (c) => (c.plan ? usd(c.plan.usd) : "—"), value: (c) => c.plan?.usd ?? null },
    {
      id: "onplan",
      header: "On plan lines",
      hint: "Charged on the lines the plan covers (Google checks, 3-pack, More businesses rank, map grid, volumes, screenshots)",
      width: "number",
      right: true,
      cell: (c) => (c.plan ? <span className={c.plan.overPlan ? BAD : undefined}>{usd(c.plan.chargedOnPlanLines)}</span> : "—"),
      value: (c) => c.plan?.chargedOnPlanLines ?? null,
    },
    { id: "expected", header: "Expected", width: "number", right: true, cell: (c) => usd(c.expected), value: (c) => c.expected },
    {
      id: "charged",
      header: "Charged",
      width: "number",
      right: true,
      cell: (c) => (
        <AmountLink red={c.flagged > 0} onClick={() => onShow({ client: c.client })}>
          {usd(c.charged)}
        </AmountLink>
      ),
      value: (c) => c.charged,
      csv: (c) => c.charged,
    },
    { id: "calls", header: "Calls", width: "narrow", right: true, cell: (c) => fmtInt(c.calls), value: (c) => c.calls },
  ];
  const sourceCols: CostCol<SourceLine>[] = [
    { id: "source", header: "Source", width: "primary", cell: (s) => sourceText(s.source, s.sourceDetail), value: (s) => sourceText(s.source, s.sourceDetail) },
    {
      id: "charged",
      header: "Charged",
      width: "number",
      right: true,
      cell: (s) => (
        <AmountLink red={s.flagged > 0} onClick={() => onShow({ source: s.source, ...(s.sourceDetail ? { sourceDetail: s.sourceDetail } : {}) })}>
          {usd(s.charged)}
        </AmountLink>
      ),
      value: (s) => s.charged,
      csv: (s) => s.charged,
    },
    { id: "calls", header: "Calls", width: "narrow", right: true, cell: (s) => fmtInt(s.calls), value: (s) => s.calls },
  ];
  return (
    <>
      <Section title={`By client, ${monthLong(d.month)}`} description="Expected against charged, and the client's plan (what its switches should cost a month: the Tracking setup total) beside it. Click a client to see its features, or an amount to see the calls.">
        <CostTable
          rows={d.clients}
          cols={clientCols}
          getId={(c) => c.client}
          searchText={(c) => c.name}
          density="twoLine"
          exportName="ranklens-dataforseo-by-client"
          empty={{ icon: Wallet, title: "No DataForSEO call has been recorded in this month yet" }}
          onRowClick={(c) => setOpen(c)}
          openLabel="See its features"
        />
      </Section>

      <Section title="By feature">
        <CostTable
          rows={d.features}
          cols={featureCols()}
          getId={(f) => f.feature}
          searchText={(f) => f.name}
          exportName="ranklens-dataforseo-by-feature"
          empty={{ icon: Wallet, title: "No call recorded yet" }}
        />
      </Section>

      <Section title="Who asked" description="Schedule, a person in the app, Claude (with the tool's name), or LinkMap.">
        <CostTable
          rows={d.sources}
          cols={sourceCols}
          getId={(s) => `${s.source}|${s.sourceDetail ?? ""}`}
          searchText={(s) => sourceText(s.source, s.sourceDetail)}
          exportName="ranklens-dataforseo-by-source"
          empty={{ icon: Wallet, title: "Nothing yet" }}
        />
      </Section>

      <Sheet open={open != null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent width="max-w-2xl">
          {open && (
            <>
              <div className="border-b p-4 pr-12">
                <DialogTitle className="truncate">{open.name}</DialogTitle>
                <DialogDescription className="mt-1">The features behind its charges in {monthLong(d.month)}. Click an amount to see the calls.</DialogDescription>
              </div>
              <div className="min-h-0 flex-1 overflow-auto p-4 scrollbar-thin">
                <CostTable
                  rows={open.features}
                  cols={featureCols(open.client)}
                  getId={(f) => f.feature}
                  searchText={(f) => f.name}
                  exportName="ranklens-dataforseo-client-features"
                  empty={{ icon: Wallet, title: "No call recorded for this client" }}
                />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

const FEATURES = Object.keys({ "google-check": 1, "map-pack": 1, "local-finder": 1, "map-grid": 1, "ai-questions": 1, "ai-keyword": 1, "ai-overview": 1, "ai-mentions": 1, "ai-sentiment": 1, volumes: 1, screenshots: 1, "gbp-read": 1, "backlinks-pull": 1, "shops-nearby": 1, "index-check": 1, other: 1 });

function Calls({ clients, month, filter, setFilter, refreshKey }: { clients: CostClient[]; month: string; filter: SpendCallFilter; setFilter: (f: SpendCallFilter) => void; refreshKey: number }) {
  const f = React.useMemo(() => ({ ...filter, month }), [month, filter]);
  const [rows, setRows] = React.useState<SpendCall[]>([]);
  const [total, setTotal] = React.useState(0);
  const [sums, setSums] = React.useState({ charged: 0, expected: 0 });
  const [busy, setBusy] = React.useState(true);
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
  const clientOf = (r: SpendCall) => (r.client === "agency" ? "Agency" : (named.get(r.client) ?? r.clientName));
  const cols: CostCol<SpendCall>[] = [
    {
      id: "what",
      header: "What",
      width: "primary",
      cell: (r) => (
        <TwoLines
          top={`${featureName(r.feature)}${r.action ? ` · ${r.action}` : ""}`}
          bottom={`${r.what}${r.depth ? ` · ${r.depth} results` : ""}${r.queue === "live" ? " · live" : ""}`}
          title={`${r.endpoint}${r.taskId ? ` · task ${r.taskId}` : ""}${r.runId ? ` · run ${r.runId}` : ""}`}
        />
      ),
      value: (r) => featureName(r.feature),
      csv: (r) => `${featureName(r.feature)} ${r.what}`,
    },
    { id: "client", header: "Client", width: "status", cell: (r) => <span title={clientOf(r)}>{clientOf(r)}</span>, value: (r) => clientOf(r) },
    { id: "time", header: "Time", width: "status", cell: (r) => <TwoLines top={fmtDate(r.at)} bottom={clock(r.at)} />, value: (r) => r.at, csv: (r) => when(r.at) },
    { id: "who", header: "Who asked", width: "status", cell: (r) => <span title={sourceText(r.source, r.sourceDetail)}>{sourceText(r.source, r.sourceDetail)}</span>, value: (r) => sourceText(r.source, r.sourceDetail) },
    {
      id: "expected",
      header: "Expected",
      width: "number",
      right: true,
      cell: (r) => (
        <>
          {r.expected == null ? "—" : usd(r.expected)}
          {r.estimate ? <span title="An estimate: the model's tokens pass through, so it is never judged"> ~</span> : null}
        </>
      ),
      value: (r) => r.expected,
    },
    {
      id: "charged",
      header: "Charged",
      width: "number",
      right: true,
      cell: (r) => {
        const red = rowOver(r);
        return (
          <span className={red ? BAD : undefined} title={red ? `Over expected by ${usd(r.charged - (r.expected ?? 0))}` : undefined}>
            {usd(r.charged)}
          </span>
        );
      },
      value: (r) => r.charged,
    },
    { id: "status", header: "Status", width: "status", cell: (r) => <span className={r.status.startsWith("failed") ? "text-warning" : "text-muted-foreground"}>{STATUS_LABEL[r.status]}</span>, value: (r) => STATUS_LABEL[r.status] },
  ];
  return (
    <Section title={`The calls, ${monthLong(month)}`} description="Every paid call, newest first. Red: charged over what the list price says it should cost.">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Client">
          <Select className="w-full" value={filter.client ?? ""} onChange={(e) => set({ client: e.target.value || undefined })}>
            <option value="">All</option>
            <option value="agency">Agency (no client)</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Feature">
          <Select className="w-full" value={filter.feature ?? ""} onChange={(e) => set({ feature: e.target.value || undefined })}>
            <option value="">All</option>
            {FEATURES.map((x) => (
              <option key={x} value={x}>
                {featureName(x)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Who asked">
          <Select className="w-full" value={filter.source ?? ""} onChange={(e) => set({ source: e.target.value || undefined, sourceDetail: undefined })}>
            <option value="">Anyone</option>
            {SPEND_SOURCES.map((s) => (
              <option key={s} value={s}>
                {sourceText(s)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status">
          <Select className="w-full" value={filter.status ?? ""} onChange={(e) => set({ status: e.target.value || undefined })}>
            <option value="">All</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Toolbar
        left={
          <>
            <Field label="Keyword or task id" className="w-full sm:w-64">
              <Input value={filter.q ?? ""} onChange={(e) => set({ q: e.target.value || undefined })} placeholder="Search every call" />
            </Field>
            <CheckRow checked={!!filter.flaggedOnly} onChange={(v) => set({ flaggedOnly: v || undefined })} label="Only red ones" />
          </>
        }
        right={
          <>
            {filter.run && (
              <Button variant="outline" onClick={() => set({ run: undefined })}>
                One run only ✕
              </Button>
            )}
            <Button variant="outline" asChild>
              <a href={spendCallsCsvUrl(f)} download>
                <Download /> CSV
              </a>
            </Button>
          </>
        }
      />
      {error && <Note tone="bad">Couldn't read the calls: {error}. Try again.</Note>}
      <p className="text-xs text-muted-foreground">
        {plural(total, "call", "calls")} · expected {usd(sums.expected)} · charged {usd(sums.charged)}
        {busy && <Loader2 className="ml-2 inline h-3 w-3 animate-spin" aria-label="Loading" />}
      </p>
      <CostTable
        rows={rows}
        cols={cols}
        getId={(r) => r.id}
        searchText={(r) => `${featureName(r.feature)} ${r.action ?? ""} ${r.what} ${clientOf(r)} ${sourceText(r.source, r.sourceDetail)} ${r.taskId ?? ""}`}
        density="twoLine"
        exportName="ranklens-dataforseo-calls"
        loading={busy && rows.length === 0}
        empty={{ icon: Wallet, title: "No calls match" }}
      />
      {rows.length < total && (
        <Button variant="outline" onClick={() => void more()} disabled={busy}>
          Show more ({fmtInt(total - rows.length)} left)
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
  const dropOf = (r: SpendRunRow) => (r.balanceBefore != null && r.balanceAfter != null ? Math.max(0, r.balanceBefore - r.balanceAfter) : null);
  const cols: CostCol<SpendRunRow>[] = [
    {
      id: "run",
      header: "Run",
      width: "primary",
      cell: (r) => {
        const red = r.flags.overExpected || r.flags.dropOverCharged;
        return (
          <div className="min-w-0">
            <Button type="button" variant="link" className="h-auto max-w-full justify-start p-0 font-medium text-foreground" onClick={() => onShow(r.id)}>
              <span className="truncate">{r.label}</span>
            </Button>
            <div className={cn("truncate text-xs", red ? "text-bad" : "text-muted-foreground")} title={red ? r.flags.reasons.join(". ") : undefined}>
              {red ? r.flags.reasons.join(". ") : `${plural(r.calls, "call", "calls")}${r.endedAt ? "" : " · still running"}`}
            </div>
          </div>
        );
      },
      value: (r) => r.label,
    },
    {
      id: "who",
      header: "Who asked",
      width: "text",
      cell: (r) => <TwoLines top={sourceText(r.source, r.sourceDetail)} bottom={`${when(r.startedAt)} · ${r.clientName}${r.endedAt ? "" : " · still running"}`} title={`${r.clientName}, ${plural(r.calls, "call", "calls")}`} />,
      value: (r) => sourceText(r.source, r.sourceDetail),
    },
    { id: "before", header: "Balance before", width: "number", right: true, cell: (r) => usd(r.balanceBefore), value: (r) => r.balanceBefore },
    { id: "after", header: "Balance after", width: "number", right: true, cell: (r) => usd(r.balanceAfter), value: (r) => r.balanceAfter },
    {
      id: "fell",
      header: "Fell",
      width: "number",
      right: true,
      cell: (r) => {
        const drop = dropOf(r);
        return (
          <div>
            <div className={r.flags.dropOverCharged ? BAD : undefined}>{drop == null ? "—" : usd(drop)}</div>
            {r.shared && (
              <div className="text-xs text-muted-foreground" title="Another run's calls landed while this one was open">
                shared
              </div>
            )}
          </div>
        );
      },
      value: (r) => dropOf(r),
    },
    { id: "expected", header: "Expected", width: "number", right: true, cell: (r) => usd(r.expected), value: (r) => r.expected },
    { id: "charged", header: "Charged", width: "number", right: true, cell: (r) => <span className={r.flags.overExpected ? BAD : undefined}>{usd(r.charged)}</span>, value: (r) => r.charged },
  ];
  return (
    <Section title={`The runs, ${monthLong(month)}`} description="A run is one scheduler pass, one button, one Claude tool or one AI pass. The balance is read just before its first paid call and just after, and the fall is set against what its calls charged. A shared run overlapped another run's calls, so its fall is not judged.">
      <Toolbar
        left={
          <Segmented
            label="Which runs"
            size="default"
            options={[
              { value: "all", label: "All" },
              { value: "red", label: "Red only" },
            ]}
            value={only}
            onChange={setOnly}
          />
        }
      />
      <CostTable
        rows={runs ?? []}
        cols={cols}
        getId={(r) => r.id}
        searchText={(r) => `${r.label} ${r.clientName} ${sourceText(r.source, r.sourceDetail)}`}
        density="twoLine"
        exportName="ranklens-dataforseo-runs"
        loading={!runs}
        empty={{ icon: Wallet, title: only === "red" ? "No run has a red flag" : "No run yet this month" }}
      />
    </Section>
  );
}

type HourRow = SpendUnexplained["hours"][number];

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
  const cols: CostCol<HourRow>[] = [
    { id: "hour", header: "Hour", width: "primary", cell: (h) => hourLabel(h.key), value: (h) => h.key },
    { id: "spent", header: "Left the account", width: "number", right: true, cell: (h) => usd(h.spent), value: (h) => h.spent },
    { id: "charged", header: "RankLens charged", width: "number", right: true, cell: (h) => usd(h.charged), value: (h) => h.charged },
    { id: "unexplained", header: "Unexplained", width: "number", right: true, cell: (h) => <span className={BAD}>{usd(h.unexplained)}</span>, value: (h) => h.unexplained },
  ];
  return (
    <Section title={`Unexplained, ${monthLong(month)}, by the hour`} description="What left the account without a recorded call to explain it.">
      {u.hours.length === 0 ? (
        <Note tone="good">Nothing: every dollar that left the account is on a recorded call{u.readings < 2 ? " (so far there are too few balance readings to say)" : ""}.</Note>
      ) : (
        <CostTable rows={u.hours} cols={cols} getId={(h) => h.key} searchText={(h) => hourLabel(h.key)} exportName="ranklens-dataforseo-unexplained" empty={{ icon: Wallet, title: "Nothing unexplained" }} />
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
    <Section
      title="LinkMap's own DataForSEO calls"
      description="If LinkMap uses the same DataForSEO login, its calls show up as unexplained. When LinkMap reports each paid call (a proposal, not yet agreed), they are shown as its own and taken off. Keep this off until LinkMap agrees."
    >
      <CheckRow checked={on} disabled={busy} onChange={() => void flip()} label="Accept LinkMap's spend reports" help={on ? "On" : "Off"} />
      {error && <Note tone="bad">Couldn't change it: {error}. Try again.</Note>}
    </Section>
  );
}
