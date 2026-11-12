// ---------------------------------------------------------------------------
// Settings → Slack bot: whether the RankLens bot is ready (the three keys live in Keys and tokens), the address to give Slack, the AI model it
// answers with, and the Team list (a Slack member id ↔ a name ↔ a role). Unknown Slack people count as team. Server: server/slackApi.mjs.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2, MessageSquare, Trash2 } from "lucide-react";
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
}
interface Status {
  configured: { slackToken: boolean; signingSecret: boolean; openai: boolean };
  ready: boolean;
  model: string;
  sendDraftPdfs: boolean;
  defaultModel: string;
  models: { id: string; inPerMillion: number; outPerMillion: number }[];
  requestUrl: string;
  lastEventAt: number | null;
  lastReplyAt: number | null;
  lastError: string | null;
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
  const [draft, setDraft] = React.useState<{ slackId: string; name: string; role: "owner" | "team" }>({ slackId: "", name: "", role: "team" });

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
      setMsg({ tone: "bad", text: `Not saved. ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(null);
    }
  }

  const chip = (ok: boolean, label: string) => <Chip variant={ok ? "good" : "warning"}>{ok ? label : `${label}: missing`}</Chip>;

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
            {st.lastError && <Note tone="warning">The last problem: {st.lastError}</Note>}
            <Field label="Request URL (give this to Slack: Event Subscriptions)">
              <Input readOnly value={st.requestUrl} onFocus={(e) => e.currentTarget.select()} />
            </Field>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="AI model" help="Cheap and good at tools by default. Each answer counts against Daily limits → Slack bot (OpenAI answers).">
                <Input list="slack-models" value={model} onChange={(e) => setModel(e.target.value)} className="w-56" placeholder={st.defaultModel} />
              </Field>
              <datalist id="slack-models">
                {st.models.map((m) => (
                  <option key={m.id} value={m.id}>{`$${m.inPerMillion} in / $${m.outPerMillion} out per million tokens`}</option>
                ))}
              </datalist>
              <Button disabled={!!busy || model === st.model} onClick={() => void run("model", async () => void (await call("/api/slack/settings", "PUT", { model })), "Model saved.")}>
                {busy === "model" && <Loader2 className="animate-spin" />}Save model
              </Button>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={st.sendDraftPdfs}
                disabled={!!busy}
                onChange={(e) => void run("drafts", async () => void (await call("/api/slack/settings", "PUT", { sendDraftPdfs: e.target.checked })), e.target.checked ? "Draft report PDFs will be sent to the team." : "Draft report PDFs are held back until you approve the report.")}
              />
              <span>
                Send draft report PDFs to the team
                <span className="block text-xs text-muted-foreground">
                  On: when the team asks for a report that is not approved yet, the bot sends the PDF marked DRAFT, with a warning not to pass it to the client. Off: it says the report is waiting for your approval and logs a request for you.
                </span>
              </span>
            </label>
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

      <Card className="space-y-3 p-4" aria-label="Team">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Team</h3>
          <p className="text-xs text-muted-foreground">
            Who is who in Slack: the Slack member id (Slack → their profile → ⋮ → Copy member ID), the name requests show, and a role. Anyone not listed is treated as team, under the name Slack shows. Requests are for the owner by default.
          </p>
        </div>
        {st && st.team.length > 0 && (
          <ul className="divide-y text-sm">
            {st.team.map((m) => (
              <li key={m.slackId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <span className="font-medium">{m.name}</span> <Chip variant={m.role === "owner" ? "info" : "neutral"}>{m.role}</Chip>{" "}
                  <span className="text-xs text-muted-foreground">{m.slackId}</span>
                </div>
                <Button size="sm" variant="ghost" aria-label={`Remove ${m.name}`} disabled={!!busy} onClick={() => void run(`rm-${m.slackId}`, async () => void (await call(`/api/slack/team?slackId=${encodeURIComponent(m.slackId)}`, "DELETE")), "Removed.")}>
                  <Trash2 />
                  Remove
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
              setDraft({ slackId: "", name: "", role: "team" });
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
