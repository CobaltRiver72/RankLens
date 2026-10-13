// AI Visibility → Settings: the switch (OFF until you turn it on, with the monthly cost shown live and a second click), the tier and
// platforms, samples and cadence, the prompt editor (suggested from the tracked keywords: you review, edit and save; nothing is sent
// unseen), the names that identify the client and its competitors, and "Run now" (its cost first, then a second click).

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, Plus, Star, Trash2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { aiPilotPreview, aiPilotRun, aiRunNow, aiRunPreview, aiSettings, aiSuggest, aiTick, type AiPilot, type AiSettings } from "@/lib/ai/client";
import { aiCost, monthlySpend, samplesOf, spendsMoreThanSaved, trackingForTier } from "@/lib/ai/cost";
import { promptId, promptProblem, withPromptIds } from "@/lib/ai/prompts";
import { KEYWORD_PLATFORMS, keywordCost, keywordPlatformsOf } from "@/lib/ai/keywords";
import { NOT_OFFERED, NOT_OFFERED_TEXT, PLATFORMS, TIER_LABEL, TIER_TEXT, type PlatformId, type Tier } from "@/lib/ai/platforms";
import { DEFAULT_TRACKING, MAX_PROMPTS, MAX_PROMPT_CHARS, MAX_STARRED, PROMPT_KIND_LABEL, type AiAliases, type AiPrompt, type AiTracking, type PromptKind } from "@/lib/ai/types";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { useAppState } from "@/store/appState";
import { cn } from "@/lib/utils";

const money = (n: number) => (n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

export function AiSettingsTab({ project, onDirty }: { project: Project; onDirty?: (dirty: boolean) => void }) {
  const { registerNavGuard } = useAppState();
  const saved = React.useMemo(() => ({ tracking: { ...DEFAULT_TRACKING, ...(project.aiTracking ?? {}) } as AiTracking, prompts: project.aiPrompts ?? [], aliases: project.aiAliases ?? ({} as AiAliases) }), [project.aiTracking, project.aiPrompts, project.aiAliases]);
  const [tracking, setTracking] = React.useState<AiTracking>(saved.tracking);
  const [prompts, setPrompts] = React.useState<AiPrompt[]>(saved.prompts);
  const [aliases, setAliases] = React.useState<AiAliases>(saved.aliases);
  const [info, setInfo] = React.useState<AiSettings | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [suggest, setSuggest] = React.useState<{ prompts: AiPrompt[]; notes: string[]; picked: Set<string> } | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [runPreview, setRunPreview] = React.useState<{ runs: number; costUsd: number; estimate: boolean } | null>(null);
  const [pilot, setPilot] = React.useState<AiPilot | null>(null);
  const keywords = useLiveQuery(() => db.trackedKeyword.filter((k) => k.projectId === project.id && k.status === "active").toArray(), [project.id]);

  const refresh = React.useCallback(() => aiSettings(project.id).then(setInfo, (e) => setError(e instanceof Error ? e.message : String(e))), [project.id]);
  React.useEffect(() => {
    void refresh();
  }, [refresh, project.aiTracking?.on]);
  // Take the saved values when they change underneath (another tab, Claude through the MCP).
  const savedKey = JSON.stringify(saved);
  React.useEffect(() => {
    setTracking(saved.tracking);
    setPrompts(saved.prompts);
    setAliases(saved.aliases);
    setConfirming(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const measured = React.useMemo(() => Object.fromEntries(Object.entries(info?.measured ?? {}).map(([k, v]) => [k, v!.usd])), [info?.measured]);
  const cost = aiCost(tracking, prompts, measured);
  const savedCost = aiCost(saved.tracking, saved.prompts, measured);
  const dirty = JSON.stringify({ tracking, prompts, aliases }) !== savedKey.replace(/^$/, "");
  // The keyword runs (src/lib/ai/keywords.ts): priced with the platforms that will actually run (Claude and Perplexity wait for their price check).
  const kwOf = (t: AiTracking) => keywordCost({ ...t, keywords: true, keywordPlatforms: keywordPlatformsOf(t).filter((id) => !PLATFORMS.find((p) => p.id === id)?.needsPilot || !!measured[id]) }, keywords ?? [], measured);
  const kwCost = kwOf(tracking);
  const kwSaved = kwOf(saved.tracking);
  const kwSpendsMore = !!tracking.keywords && (!saved.tracking.keywords || kwCost.monthlyUsd > kwSaved.monthlyUsd + 0.004);
  const totalMonthly = monthlySpend(tracking, cost) + (tracking.keywords ? kwCost.monthlyUsd : 0);
  const spendsMore = spendsMoreThanSaved(tracking, saved.tracking, cost, savedCost) || kwSpendsMore;
  // Unsaved edits (prompts typed in, a tier picked) were dropped without a word on a client switch, a sidebar click, another tab
  // here, or closing the page. Each of those asks now, as the Client page does.
  React.useEffect(() => {
    onDirty?.(dirty);
    if (!dirty) return;
    const unregister = registerNavGuard(() => window.confirm("You have unsaved AI settings. Leave without saving?"));
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      unregister();
      onDirty?.(false);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [dirty, registerNavGuard, onDirty]);
  const competitors = React.useMemo(() => [...new Set([...(project.competitorDomains ?? []), ...(keywords ?? []).flatMap((k) => (k.competitors ?? []).map((c) => c.domain))])], [project.competitorDomains, keywords]);

  const set = (patch: Partial<AiTracking>) => (setTracking((t) => ({ ...t, ...patch })), setConfirming(false));
  const problems = prompts.map((p) => promptProblem(p)).filter(Boolean);

  async function save() {
    if (problems.length) return setError(String(problems[0]));
    const toSave = withPromptIds(prompts, saved.prompts);
    if (new Set(toSave.map((p) => p.id)).size < toSave.length) return setError("Two prompts ask the same question: change or remove one.");
    if (spendsMore && !confirming) return setConfirming(true);
    setError(null);
    try {
      const t: AiTracking = { ...tracking, ...(tracking.on && !saved.tracking.on ? { since: Date.now() } : {}) };
      await db.project.update(project.id, { aiTracking: t, aiPrompts: toSave, aiAliases: aliases, updatedAt: Date.now() });
      setConfirming(false);
      setNote("Saved.");
      setTimeout(() => void refresh(), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function doSuggest() {
    setBusy("suggest");
    setError(null);
    try {
      const r = await aiSuggest(project.id);
      const have = new Set(prompts.map((p) => p.id));
      const fresh = r.prompts.filter((p) => !have.has(p.id));
      setSuggest({ prompts: fresh, notes: r.notes, picked: new Set(fresh.map((p) => p.id)) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  async function previewRun() {
    setBusy("run");
    setError(null);
    try {
      setRunPreview(await aiRunPreview(project.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  async function runNow() {
    setBusy("run");
    setError(null);
    try {
      const r = await aiRunNow(project.id);
      setRunPreview(null);
      setNote(r.run.stopped ? `Stopped: ${r.run.stopped}` : `Queued and sent ${r.run.posted} runs (${money(r.run.costUsd)}). The answers arrive within minutes to an hour.`);
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  async function pilotLook() {
    setBusy("pilot");
    setError(null);
    try {
      setPilot(await aiPilotPreview(project.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  async function pilotGo() {
    setBusy("pilot");
    setError(null);
    try {
      const r = await aiPilotRun(project.id);
      setPilot(null);
      setNote(r.run?.stopped ? `Stopped: ${r.run.stopped}` : `Sent ${r.run?.posted ?? 0} of ${r.calls} price-check calls. The answers arrive within minutes to a few hours; once they are in, Claude and Perplexity show their real price here and can be ticked.`);
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  async function checkAnswers() {
    setBusy("tick");
    setError(null);
    try {
      const r = await aiTick(project.id);
      setNote(`Read ${r.run.ingested} finished answers; sent ${r.run.posted}${r.run.stopped ? `; stopped: ${r.run.stopped}` : ""}.`);
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const updatePrompt = (id: string, patch: Partial<AiPrompt>) => {
    setPrompts((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    setConfirming(false);
  };
  const starred = prompts.filter((p) => p.starred).length;

  return (
    <div className="h-full space-y-4 overflow-auto pb-6 scrollbar-thin">
      <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" className="h-4 w-4" checked={tracking.on} onChange={(e) => set({ on: e.target.checked })} aria-label="Track AI visibility for this client" />
          Track AI visibility for this client
        </label>
        <p className="text-xs text-muted-foreground">
          {tracking.on
            ? `On: ${cost.cycleRuns} runs each ${tracking.cadence === "weekly" ? "week" : "month"}${tracking.starredDaily ? " plus the starred prompts daily" : ""}.`
            : "Off: nothing is sent to any AI platform for this client, and nothing is spent."}{" "}
          About <strong className="text-foreground">{money(cost.monthlyUsd)}</strong> a month as set{cost.estimate ? " (an estimate: Claude and Perplexity are priced by the model provider)" : ""}; DataForSEO's standard prices, inside the server's daily limit.
        </p>
        {info && !info.dataforseoKey && <p className="text-xs text-amber-700">This server has no DataForSEO key yet (Imports → API connections): runs are queued but nothing can be sent.</p>}
        {info?.sandbox && <p className="text-xs text-amber-700">The DataForSEO sandbox is on for this server: answers are dummy data.</p>}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4 shadow-soft">
        <h3 className="text-sm font-semibold">Platforms</h3>
        <Segmented<Tier> value={tracking.tier} onChange={(tier) => (setTracking((t) => trackingForTier(tier, { ...t })), setConfirming(false))} options={(["core", "standard", "full", "custom"] as Tier[]).map((t) => ({ value: t, label: TIER_LABEL[t] }))} size="sm" label="Tier" />
        <p className="text-xs text-muted-foreground">{TIER_TEXT[tracking.tier]}.{tracking.tier === "core" ? " Recommended to start." : ""}</p>
        <ul className="space-y-1.5">
          {PLATFORMS.map((p) => {
            const on = tracking.platforms.includes(p.id);
            const pilot = p.needsPilot && !info?.measured[p.id];
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <label className="flex min-w-[11rem] flex-1 items-center gap-1.5">
                  <input type="checkbox" className="h-4 w-4" checked={on} disabled={pilot} onChange={(e) => set({ tier: "custom", platforms: e.target.checked ? [...tracking.platforms, p.id] : tracking.platforms.filter((x) => x !== p.id) })} aria-label={p.label} />
                  <span className="font-medium">{p.label}</span>
                </label>
                <span className="order-last basis-full pl-[22px] text-[11px] text-muted-foreground">
                  {p.what}
                  {p.caveat ? ` · ${p.caveat}` : ""}
                  {pilot ? " · needs a 10-call cost pilot first (ask Claude; it asks you before spending)" : ""}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {p.estimate && !info?.measured[p.id] ? "≈ " : ""}
                  {money(info?.measured[p.id]?.usd ?? p.usd)} a run
                </span>
                {on && (
                  <label className="flex shrink-0 items-center gap-1">
                    samples
                    <input type="number" min={1} max={5} value={samplesOf(tracking, p)} onChange={(e) => set({ tier: "custom", samples: { ...tracking.samples, [p.id as PlatformId]: Math.max(1, Math.min(5, Number(e.target.value) || 1)) } })} className="h-7 w-12 rounded-md border bg-background px-1" aria-label={`${p.label} samples`} />
                  </label>
                )}
              </li>
            );
          })}
          {NOT_OFFERED.map((n) => (
            <li key={n.id} className="flex flex-wrap gap-x-3 text-xs text-muted-foreground opacity-60">
              <span className="min-w-[11rem] pl-[22px] font-medium">{n.label}</span>
              <span>{NOT_OFFERED_TEXT}</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3 border-t pt-2 text-xs">
          <label className="flex items-center gap-1.5">
            Cycle
            <select value={tracking.cadence} onChange={(e) => set({ cadence: e.target.value as AiTracking["cadence"] })} className="h-8 rounded-md border bg-background px-2" aria-label="How often">
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" className="h-4 w-4" checked={tracking.starredDaily} onChange={(e) => set({ starredDaily: e.target.checked })} />
            Run starred prompts daily (1 sample, up to {MAX_STARRED})
          </label>
          <label className="flex items-center gap-1.5">
            Claude / Perplexity: the
            <input type="number" min={1} max={100} value={tracking.apiPromptLimit} onChange={(e) => set({ apiPromptLimit: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })} className="h-7 w-14 rounded-md border bg-background px-1" aria-label="How many prompts go to Claude and Perplexity" />
            most important prompts
          </label>
        </div>
        {cost.byPlatform.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            Each cycle: {cost.byPlatform.map((b) => `${PLATFORMS.find((p) => p.id === b.platform)?.label} ${b.runs} runs ${b.estimate ? "≈ " : ""}${money(b.usd)}`).join(" · ")}.
          </p>
        )}
      </section>

      <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
        <h3 className="text-sm font-semibold">Extras, each its own switch (off until you turn them on)</h3>
        <div className="space-y-1.5 text-xs">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={!!tracking.keywords} onChange={(e) => set({ keywords: e.target.checked })} aria-label="Ask each keyword of the AIs" />
            <span>
              <span className="font-medium">Ask each keyword of the AIs.</span> Each tracked keyword, exactly as typed ("ppf naples"), goes to AI Mode and the chat assistants chosen below, once a {tracking.cadence === "monthly" ? "month" : "week"}: {kwCost.cycleRuns} runs a cycle, about <strong className="text-foreground">{money(kwCost.monthlyUsd)}</strong> a month{kwCost.estimate ? " (an estimate)" : ""}. Google's AI Overview on each keyword is read from the Google checks and costs nothing. It does not need the tracking switch above.
            </span>
          </label>
          {tracking.keywords && (
            <ul className="space-y-1 pl-6">
              {PLATFORMS.filter((p) => KEYWORD_PLATFORMS.includes(p.id)).map((p) => {
                const needsPilot = p.needsPilot && !info?.measured[p.id];
                const on = keywordPlatformsOf(tracking).includes(p.id);
                return (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3">
                    <label className="flex min-w-[11rem] items-center gap-1.5">
                      <input type="checkbox" className="h-4 w-4" checked={on} disabled={needsPilot} onChange={(e) => set({ keywordPlatforms: e.target.checked ? [...keywordPlatformsOf(tracking), p.id] : keywordPlatformsOf(tracking).filter((x) => x !== p.id) })} aria-label={`${p.label} for keywords`} />
                      <span className="font-medium">{p.label}</span>
                    </label>
                    <span className="tabular-nums text-muted-foreground">
                      {p.estimate && !info?.measured[p.id] ? "≈ " : ""}
                      {money(info?.measured[p.id]?.usd ?? p.usd)} a run
                    </span>
                    {needsPilot && <span className="text-[11px] text-muted-foreground">needs the cost pilot first</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={!!tracking.mentions} onChange={(e) => set({ mentions: e.target.checked })} aria-label="Monthly discovery" />
          <span>
            <span className="font-medium">Monthly discovery (LLM Mentions).</span> Once a month, ask DataForSEO's database of Google AI Overview and ChatGPT answers (all of them, US / English, not only your prompts) which answers already name or cite this client's web address, and which sites the AIs cite for its topics. About {money(cost.mentionsUsd || 0.62)} a month. It does not need the tracking switch.
          </span>
        </label>
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={!!tracking.sentiment} onChange={(e) => set({ sentiment: e.target.checked })} aria-label="Sentiment" />
          <span>
            <span className="font-medium">Sentiment.</span> Read whether each sentence that names the client speaks well or badly of it, with one tiny model call per sentence (about $0.001 each; at most {money(aiCost({ ...tracking, sentiment: true, on: true }, prompts, measured).sentimentUsd)} a month by the number of runs). Works with tracking on. A reply that isn't positive, neutral or negative is marked "unclear", never guessed.
          </span>
        </label>
      </section>

      <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">Prompts ({prompts.length})</h3>
          <Button size="sm" variant="outline" onClick={() => void doSuggest()} disabled={busy === "suggest"}>
            {busy === "suggest" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Suggest from tracked keywords
          </Button>
          <Button size="sm" variant="outline" disabled={prompts.length >= MAX_PROMPTS} onClick={() => setPrompts((ps) => [...ps, { id: promptId(`new ${Date.now()}`), text: "", kind: "commercial", starred: false, active: true, createdAt: Date.now() }])}>
            <Plus className="mr-1 h-3 w-3" /> Add one
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Prompts are the questions asked of each AI (up to {MAX_PROMPT_CHARS} characters). Nothing is sent until you save and switch tracking on.</p>
        {suggest && (
          <div className="space-y-1.5 rounded-md border border-dashed p-3 text-xs">
            <p className="font-medium">Suggested ({suggest.prompts.length}): tick the ones to add, then save.</p>
            {suggest.notes.map((n) => (
              <p key={n} className="text-muted-foreground">
                {n}
              </p>
            ))}
            <ul className="space-y-1">
              {suggest.prompts.map((p) => (
                <li key={p.id}>
                  <label className="flex items-start gap-1.5">
                    <input type="checkbox" className="mt-0.5 h-4 w-4" checked={suggest.picked.has(p.id)} onChange={(e) => setSuggest((s) => (s ? { ...s, picked: new Set(e.target.checked ? [...s.picked, p.id] : [...s.picked].filter((x) => x !== p.id)) } : s))} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {p.text} <span className="text-muted-foreground">({PROMPT_KIND_LABEL[p.kind]})</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={!suggest.picked.size}
                onClick={() => {
                  setPrompts((ps) => [...ps, ...suggest.prompts.filter((p) => suggest.picked.has(p.id))].slice(0, MAX_PROMPTS));
                  setSuggest(null);
                  setConfirming(false);
                }}
              >
                Add the ticked ones
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSuggest(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
        <ul className="space-y-1.5">
          {prompts.map((p) => (
            <li key={p.id} className={cn("flex flex-wrap items-center gap-x-2 gap-y-1", !p.active && "opacity-60")}>
              <button type="button" aria-label={p.starred ? "Stop running daily" : "Run daily"} title={p.starred ? "Runs daily" : "Run daily (up to 5)"} onClick={() => (!p.starred && starred >= MAX_STARRED ? setError(`At most ${MAX_STARRED} starred prompts.`) : updatePrompt(p.id, { starred: !p.starred }))}>
                <Star className={cn("h-4 w-4", p.starred ? "fill-amber-400 text-amber-500" : "text-muted-foreground")} />
              </button>
              <input value={p.text} onChange={(e) => updatePrompt(p.id, { text: e.target.value })} maxLength={MAX_PROMPT_CHARS + 20} placeholder="A question to ask the AI" className="h-8 min-w-[14rem] flex-1 rounded-md border bg-background px-2 text-xs" aria-label="Prompt" />
              <select value={p.kind} onChange={(e) => updatePrompt(p.id, { kind: e.target.value as PromptKind })} className="h-8 rounded-md border bg-background px-1 text-xs" aria-label="Kind">
                {(Object.keys(PROMPT_KIND_LABEL) as PromptKind[]).map((k) => (
                  <option key={k} value={k}>
                    {PROMPT_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-xs">
                <input type="checkbox" className="h-4 w-4" checked={p.active} onChange={(e) => updatePrompt(p.id, { active: e.target.checked })} /> on
              </label>
              <button type="button" aria-label="Remove this prompt" onClick={() => (setPrompts((ps) => ps.filter((x) => x.id !== p.id)), setConfirming(false))}>
                <Trash2 className="h-4 w-4 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
        <h3 className="text-sm font-semibold">Names that count as the client, and as each competitor</h3>
        <p className="text-xs text-muted-foreground">The business's name, its web address and the chosen competitors are already known. Add other names an answer might use, separated by commas.</p>
        <label className="flex flex-col gap-1 text-xs font-medium">
          {project.name}
          <input value={(aliases.client ?? []).join(", ")} onChange={(e) => (setAliases((a) => ({ ...a, client: list(e.target.value) })), setConfirming(false))} placeholder="e.g. SFSC, So Fresh Detailing" className="h-8 rounded-md border bg-background px-2 font-normal" aria-label="Other names for the client" />
        </label>
        {competitors.map((d) => (
          <label key={d} className="flex flex-col gap-1 text-xs font-medium">
            {d}
            <input value={(aliases.competitors?.[d] ?? []).join(", ")} onChange={(e) => (setAliases((a) => ({ ...a, competitors: { ...(a.competitors ?? {}), [d]: list(e.target.value) } })), setConfirming(false))} placeholder="the business name as an AI would write it" className="h-8 rounded-md border bg-background px-2 font-normal" aria-label={`Names for ${d}`} />
          </label>
        ))}
        {!competitors.length && <p className="text-xs text-muted-foreground">No competitors chosen yet (SERP Tracker → a keyword → Competitors).</p>}
      </section>

      <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void save()} disabled={!dirty}>
            {confirming ? `Yes, spend about ${money(totalMonthly)} a month` : "Save settings"}
          </Button>
          {confirming && (
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          )}
          {dirty && !confirming && <span className="text-xs text-muted-foreground">Unsaved changes{spendsMore ? `: this would spend about ${money(totalMonthly)} a month` : ""}.</span>}
        </div>
        {problems.length > 0 && <p className="text-xs text-rose-600">{String(problems[0])}</p>}
        {error && <p className="text-xs text-rose-600">{error}</p>}
        {note && <p className="text-xs text-emerald-700 dark:text-emerald-300">{note}</p>}
      </section>

      {info && (
        <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
          <h3 className="text-sm font-semibold">Claude and Perplexity: price check</h3>
          <p className="text-xs text-muted-foreground">
            Their answers are made through the model providers' APIs and priced by tokens, so the price is measured, not guessed: ten real calls (five each, on this client's own prompts), then the real cost of each replaces the estimate. They are labelled "API answer": it may differ from what the app shows a person.
          </p>
          <p className="text-xs">
            Claude: {info.measured.claude ? <strong>{money(info.measured.claude.usd)} a run (measured on {info.measured.claude.runs})</strong> : "not measured yet"} · Perplexity: {info.measured.perplexity ? <strong>{money(info.measured.perplexity.usd)} a run (measured on {info.measured.perplexity.runs})</strong> : "not measured yet"}
          </p>
          {info.measured.claude && info.measured.perplexity ? null : !pilot ? (
            <Button size="sm" variant="outline" onClick={() => void pilotLook()} disabled={busy === "pilot" || !prompts.length} title={prompts.length ? "" : "Save a prompt first"}>
              Check the price…
            </Button>
          ) : pilot.blocked ? (
            <p className="text-xs text-amber-700">{pilot.blocked}</p>
          ) : (
            <div className="space-y-1 rounded-md border bg-background p-2 text-xs">
              <p className="font-medium">
                This sends {pilot.calls} real calls ({pilot.platforms.join(" and ")}), about {money(pilot.estimateUsd)} by the estimate, through the server's daily AI limit.
              </p>
              <div className="flex gap-1.5">
                <Button size="sm" onClick={() => void pilotGo()} disabled={busy === "pilot"}>
                  {busy === "pilot" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Yes, run the price check
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setPilot(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {info && (
        <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
          <h3 className="text-sm font-semibold">Runs</h3>
          <p className="text-xs text-muted-foreground">
            {info.status.counts.done} answers stored, {info.status.counts.queued + info.status.counts.posted} waiting, {info.status.counts.error} failed. Spent in the last 30 days: {money(info.spentThisMonth.usd)} on {info.spentThisMonth.n} runs.
            {info.status.lastError ? ` Last problem: ${info.status.lastError.error}` : ""}
            {info.scheduler.lastError ? ` The scheduler: ${info.scheduler.lastError.message}` : ""}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {!runPreview ? (
              <Button size="sm" variant="outline" onClick={() => void previewRun()} disabled={!saved.tracking.on || busy === "run"} title={saved.tracking.on ? "" : "Save with tracking on first"}>
                Run now…
              </Button>
            ) : (
              <>
                <Button size="sm" onClick={() => void runNow()} disabled={busy === "run"}>
                  {busy === "run" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                  Yes, send {runPreview.runs} runs ({runPreview.estimate ? "about " : ""}
                  {money(runPreview.costUsd)})
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRunPreview(null)}>
                  Cancel
                </Button>
              </>
            )}
            <Button size="sm" variant="outline" onClick={() => void checkAnswers()} disabled={busy === "tick" || !saved.tracking.on}>
              Check for answers now
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
