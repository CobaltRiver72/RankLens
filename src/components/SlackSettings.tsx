// ---------------------------------------------------------------------------
// Settings → Slack bot: whether the RankLens bot is ready (the three keys live in Keys and tokens), the address to give Slack, the AI model it
// answers with, and the Team list (a Slack member id ↔ a name ↔ a role ↔ what they do). Unknown Slack people count as team. A person is added or
// updated here, never removed. Server: server/slackApi.mjs.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2, MessageSquare, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { fmtAgo } from "@/lib/ui/format";
import { ICON } from "@/lib/ui/sizes";

interface Member {
  slackId: string;
  name: string;
  role: "owner" | "team";
  /** What they work on, free text ("link building, citations"). Empty: nothing noted. */
  does: string;
  timeZone: string;
}
interface Draft {
  slackId: string;
  name: string;
  role: "owner" | "team";
  does: string;
  timeZone: string;
}
const EMPTY_DRAFT: Draft = { slackId: "", name: "", role: "team", does: "", timeZone: "" };
interface Status {
  configured: { slackToken: boolean; signingSecret: boolean; openai: boolean };
  ready: boolean;
  model: string;
  sendDraftPdfs: boolean;
  automation: Record<string, boolean | string>;
  defaultModel: string;
  models: { id: string; inPerMillion: number; outPerMillion: number; notice?: string }[];
  requestUrl: string;
  lastEventAt: number | null;
  lastReplyAt: number | null;
  lastError: string | null;
  aiSpend?: { since: string | null; today: { usd: number; calls: number }; thisMonth: { usd: number; calls: number }; lastMonth: { usd: number; calls: number }; allTime: { usd: number; calls: number } };
  eventsHandled: number;
  team: Member[];
  requests: Record<string, number>;
}

async function call(path: string, method = "GET", body?: unknown) {
  const res = await fetch(path, { method, cache: "no-store", headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `HTTP ${res.status}`);
  return out;
}

/** One step of what the bot did for an answer (server/slackStore.mjs slack_trace_step). */
interface TraceTool {
  name: string | null;
  args: string | null;
  outcome: string | null;
  detail: string | null;
  ms: number | null;
}
interface TraceRow {
  id: number;
  at: number;
  asker: { id: string | null; name: string | null; isOwner: boolean };
  question: string;
  model: string | null;
  tools: TraceTool[];
  answer: { text: string | null; outcome: string | null } | null;
}

/** Settings → Slack bot → "What the bot did": the last 100 answers with the tools each one called. Read-only: a trace is never edited or deleted. */
function TraceCard() {
  const [rows, setRows] = React.useState<TraceRow[] | null>(null);
  const [total, setTotal] = React.useState(0);
  const [err, setErr] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const out = await call("/api/slack/trace?limit=100");
      setRows(out.traces as TraceRow[]);
      setTotal(Number(out.total) || 0);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);
  React.useEffect(() => void load(), [load]);
  const tone = (outcome: string | null): "good" | "warning" | "bad" | "neutral" =>
    !outcome ? "neutral" : /^(error|blocked)/.test(outcome) || /claim-blocked|timeout|error/.test(outcome) ? "bad" : /^not done|capped|refused|max-steps/.test(outcome) ? "warning" : /^done|^ok|answered|trace|greeting/.test(outcome) ? "good" : "neutral";
  return (
    <Card className="space-y-3 p-4" aria-label="What the bot did">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">What the bot did</h3>
          <p className="text-xs text-muted-foreground">
            The last 100 answers, with every tool the bot called for each and how it ended. Read-only: nothing here can be edited or deleted. {total > 0 ? `${total} answers in the last 90 days.` : ""}
          </p>
        </div>
        <Button size="sm" variant="outline" disabled={loading} onClick={() => void load()}>
          {loading && <Loader2 className="animate-spin" />}Refresh
        </Button>
      </div>
      {err && <Note tone="bad">Couldn't read the trace. {err}</Note>}
      {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">Nothing yet: the log starts with the next message the bot handles.</p>}
      {rows && rows.length > 0 && (
        <ul className="divide-y text-sm">
          {rows.map((t) => (
            <li key={t.id} className="space-y-1 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t.asker.name ?? "Someone"}</span>
                {t.asker.isOwner && <Chip variant="info">owner</Chip>}
                <span className="text-xs text-muted-foreground">{fmtAgo(t.at)}{t.model ? ` · ${t.model}` : ""}</span>
              </div>
              <p className="break-words">“{t.question}”</p>
              <div className="flex flex-wrap items-center gap-1.5">
                {t.tools.length === 0 && <span className="text-xs text-muted-foreground">no tools called</span>}
                {t.tools.map((c, i) => (
                  <Chip key={`${t.id}-${i}`} variant={tone(c.outcome)} title={[c.args, c.detail].filter(Boolean).join(" — ") || undefined}>
                    {c.name}{c.outcome && c.outcome !== "ok" ? ` · ${c.outcome}` : ""}{c.ms != null ? ` · ${c.ms} ms` : ""}
                  </Chip>
                ))}
              </div>
              {t.tools.some((c) => c.detail || c.args) && (
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">Tool details</summary>
                  <ul className="mt-1 space-y-0.5">
                    {t.tools.map((c, i) => (
                      <li key={`${t.id}-d${i}`} className="break-words">
                        <span className="font-medium text-foreground">{c.name}</span>
                        {c.args ? ` (${c.args})` : ""}: {c.outcome ?? "ok"}{c.detail ? ` — ${c.detail}` : ""}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <p className="break-words text-xs text-muted-foreground">
                {t.answer ? <><Chip variant={tone(t.answer.outcome)}>{t.answer.outcome ?? "answered"}</Chip> {t.answer.text ? `“${t.answer.text}”` : ""}</> : "No answer recorded."}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const STEPS = [
  "In Slack, go to api.slack.com/apps → Create New App → From an app manifest, pick your workspace, and paste docs/SLACK-APP-MANIFEST.yml (the file is in the RankLens project).",
  "Install the app to the workspace (Install App). Copy the Bot User OAuth Token (xoxb-…).",
  "Basic Information → App Credentials → copy the Signing Secret.",
  "In RankLens: Settings → Keys and tokens → Slack: paste both. Then Settings → Keys and tokens → OpenAI: paste the API key.",
  "Back in Slack, Event Subscriptions: the address below should show Verified (press Retry if you saved the keys after pasting it).",
  "Invite the bot to a channel (/invite @RankLens) and tag it, or send it a direct message.",
];

export function SlackSettings() {
  const [st, setSt] = React.useState<Status | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [model, setModel] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [draft, setDraft] = React.useState<Draft>(EMPTY_DRAFT);

  const load = React.useCallback(async () => {
    try {
      const s: Status = await call("/api/slack/status");
      setSt(s);
      setModel((m) => m || s.model);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);
  React.useEffect(() => void load(), [load]);

  async function run(key: string, fn: () => Promise<void>, ok: string) {
    setBusy(key);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: "good", text: ok });
      await load();
    } catch (e) {
      setMsg({ tone: "bad", text: `${key === "test-model" ? "Test failed" : "Not saved"}. ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(null);
    }
  }

  const chip = (ok: boolean, label: string) => <Chip variant={ok ? "good" : "warning"}>{ok ? label : `${label}: missing`}</Chip>;
  const selectedModel = st?.models.find((m) => m.id === model.trim());

  return (
    <div className="space-y-6">
      <Card className="space-y-4 p-4" aria-label="Slack bot">
        <div className="flex items-start gap-2">
          <MessageSquare className={`mt-0.5 ${ICON.card} shrink-0 text-muted-foreground`} aria-hidden />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">Slack bot</h3>
            <p className="text-xs text-muted-foreground">
              The team tags @RankLens to ask about clients, keywords, rankings, map grids, reports and costs. It only reads (it can attach a client's monthly report as a PDF). When someone asks for something to be done, it logs a request for you (Requests) and tells them its number.
            </p>
          </div>
        </div>
        {err && <Note tone="bad">Couldn't read the Slack setup. {err}</Note>}
        {st && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {chip(st.configured.slackToken, "Bot token")}
              {chip(st.configured.signingSecret, "Signing secret")}
              {chip(st.configured.openai, "OpenAI key")}
              {st.ready ? <Chip variant="good">Ready</Chip> : <Chip variant="neutral">Not ready yet</Chip>}
              <span className="text-xs text-muted-foreground">
                {st.lastEventAt ? `Last message from Slack ${fmtAgo(st.lastEventAt)}` : "No message from Slack yet"}
                {st.lastReplyAt ? ` · last reply ${fmtAgo(st.lastReplyAt)}` : ""}
              </span>
            </div>
            {st.aiSpend && (
              <p className="text-sm">
                <span className="font-medium">ChatGPT cost of the bot's answers:</span> today ${st.aiSpend.today.usd.toFixed(2)} · this month ${st.aiSpend.thisMonth.usd.toFixed(2)} ({st.aiSpend.thisMonth.calls} AI calls) · last month ${st.aiSpend.lastMonth.usd.toFixed(2)}
                <span className="block text-xs text-muted-foreground">
                  {st.aiSpend.since ? `Counted from ${st.aiSpend.since}.` : "Counted from 12 Nov 2026."} Earlier days are on platform.openai.com → Usage. Not the DataForSEO ChatGPT checks.
                </span>
                <a className="text-xs text-primary underline" href="/?screen=costs&tab=ai">Open AI costs: models, token usage and call history</a>
              </p>
            )}
            {st.lastError && <Note tone="warning">The last problem: {st.lastError}</Note>}
            <Field label="Request URL (give this to Slack: Event Subscriptions)">
              <Input readOnly value={st.requestUrl} onFocus={(e) => e.currentTarget.select()} />
            </Field>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="AI model" help="GPT-4.1 is the default: it reads several tools before it answers and writes a fuller, checked answer. Each answer counts against Daily limits → Slack bot (OpenAI answers).">
                <Select disabled={!!busy} value={selectedModel ? model.trim() : "__custom"} onChange={(e) => setModel(e.target.value === "__custom" ? "" : e.target.value)} className="w-64">
                  {st.models.map((m) => <option key={m.id} value={m.id}>{m.id}{m.id === st.defaultModel ? " (recommended)" : ""}</option>)}
                  <option value="__custom">Custom model…</option>
                </Select>
              </Field>
              {!selectedModel && <Field label="Custom model ID"><Input disabled={!!busy} value={model} onChange={(e) => setModel(e.target.value)} placeholder="Enter a model ID" className="w-64" /></Field>}
              <Button disabled={!!busy || !model.trim() || model.trim() === st.model} onClick={() => void run("model", async () => { const saved = await call("/api/slack/settings", "PUT", { model: model.trim() }); setModel(saved.model); }, "Model saved. New Slack answers will use this model.")}>
                {busy === "model" && <Loader2 className="animate-spin" />}Save model
              </Button>
              <Button variant="outline" disabled={!!busy || !model.trim()} onClick={() => void run("test-model", async () => {
                await call("/api/slack/models/test", "POST", { model: model.trim() });
              }, `${model.trim()} passed the tool connection test. Usage is recorded in AI costs.`)}>
                {busy === "test-model" && <Loader2 className="animate-spin" />}Test selected model
              </Button>
            </div>
            {selectedModel && (
              <p className="text-xs text-muted-foreground">
                ${selectedModel.inPerMillion.toFixed(2)} input / ${selectedModel.outPerMillion.toFixed(2)} output per million tokens.
                {" "}Example: ${(selectedModel.inPerMillion * 10 + selectedModel.outPerMillion).toFixed(2)} for 1,000 AI calls, each with 10,000 input and 1,000 output tokens, before caching discounts. One Slack answer may use several calls.
              </p>
            )}
            {selectedModel?.notice && <Note tone="warning">{selectedModel.notice}</Note>}
            <p className="text-xs text-muted-foreground">Testing makes two small AI calls within your daily allowance. It does not send a Slack message or change your saved model.</p>
            <p className="text-sm text-muted-foreground">Only approved report PDFs are shared in Slack. Draft requests show the readiness items that need review.</p>

            {st.automation && <div className="space-y-3">
              <h4 className="text-sm font-medium">Digests and alerts</h4>
              {Object.entries({teamDigest:"Team morning DM (9 AM local time)",ownerDigest:"Kalraj morning queue (9 AM Pacific)",carlosDigest:"Carlos weekly DM (Monday, 9 AM Pacific)",alertWins:"Search wins",alertDrops:"Ranking and map drops",alertGbp:"GBP changes",alertTracking:"Failed tracking",alertSpend:"Spend near the daily limit"}).map(([key,label])=>(
                <label key={key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={st.automation[key] === true} disabled={!!busy} onChange={e=>void run(key,async()=>void(await call("/api/slack/settings","PUT",{[key]:e.target.checked})),"Saved.")} />{label}</label>
              ))}
              <Field label="Alerts channel" help="Invite @RankLens to this channel first.">
                <Input defaultValue={String(st.automation.alertsChannel)} key={String(st.automation.alertsChannel)} onBlur={e=>{if(e.target.value!==st.automation.alertsChannel)void run("channel",async()=>void(await call("/api/slack/settings","PUT",{alertsChannel:e.target.value})),"Saved.");}} />
              </Field>
            </div>}

            <div>
              <h4 className="text-sm font-medium">Setup, step by step</h4>
              <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                {STEPS.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
          </>
        )}
        {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      </Card>

      <TraceCard />

      <Card className="space-y-3 p-4" aria-label="Team">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Team</h3>
          <p className="text-xs text-muted-foreground">
            Who is who in Slack: the Slack member id (Slack → their profile → ⋮ → Copy member ID), the name requests show, a role, and what they do. The bot reads "Does" when someone asks "what should Naveed work on today": it suggests open tasks that fit, most overdue first. It only suggests; changes still go to you as requests. Anyone not listed is treated as team, under the name Slack shows. Requests are for the owner by default. To change a person, use Edit or fill the row below with the same Slack member id.
          </p>
        </div>
        {st && st.team.length > 0 && (
          <ul className="divide-y text-sm">
            {st.team.map((m) => (
              <li key={m.slackId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <span className="font-medium">{m.name}</span> <Chip variant={m.role === "owner" ? "info" : "neutral"}>{m.role}</Chip>{" "}
                  <span className="text-xs text-muted-foreground">{m.slackId}</span>
                  <div className="text-xs text-muted-foreground">{m.does ? `Does: ${m.does}` : "Does: not set yet"} · {m.timeZone || (/^(ali|naveed)\b/i.test(m.name) ? "Asia/Karachi" : "America/Los_Angeles")}</div>
                </div>
                <Button size="sm" variant="ghost" aria-label={`Edit ${m.name}`} disabled={!!busy} onClick={() => setDraft({ slackId: m.slackId, name: m.name, role: m.role, does: m.does, timeZone: m.timeZone })}>
                  <Pencil />
                  Edit
                </Button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void run("team", async () => {
              await call("/api/slack/team", "PUT", draft);
              setDraft(EMPTY_DRAFT);
            }, "Saved.");
          }}
        >
          <Field label="Slack member id">
            <Input value={draft.slackId} onChange={(e) => setDraft({ ...draft, slackId: e.target.value.trim() })} placeholder="U01ABCDEF" />
          </Field>
          <Field label="Name">
            <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Carlos" />
          </Field>
          <Field label="Role">
            <Select value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as "owner" | "team" })}>
              <option value="team">Team</option>
              <option value="owner">Owner</option>
            </Select>
          </Field>
          <Field label="Does (what they work on)" help="Optional. For example: link building, citations, GBP posts.">
            <Input value={draft.does} maxLength={300} onChange={(e) => setDraft({ ...draft, does: e.target.value })} placeholder="link building, citations, GBP posts" />
          </Field>
          <Field label="Time zone" help="Leave blank for the default: Karachi for Ali and Naveed, Pacific for others.">
            <Input value={draft.timeZone} onChange={e=>setDraft({...draft,timeZone:e.target.value})} placeholder="Asia/Karachi" />
          </Field>
          <div>
            <Button type="submit" disabled={!!busy || !draft.slackId || !draft.name.trim()}>
              {busy === "team" && <Loader2 className="animate-spin" />}Add or update
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
