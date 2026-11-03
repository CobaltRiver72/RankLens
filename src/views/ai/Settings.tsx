// AI Visibility → Settings: the switch (OFF until you turn it on, with the monthly cost shown live and a second click), the AIs and how often,
// the question editor (suggested from the tracked keywords: you review, edit and save; nothing is sent unseen), the names that identify the
// client and its competitors, then the two paid actions: the price check for Claude and Perplexity and "Run now" (each with its cost on the
// button, then a second click).
//
// One form with one Save, in a bar at the foot of the form that sticks to the bottom of the screen while you edit; it says "Unsaved changes"
// on the left. Saving something that spends more shows the monthly total, before → after, on the button.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, Plus, Star, Trash2, Wand2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { aiPilotPreview, aiPilotRun, aiRunNow, aiRunPreview, aiSettings, aiSuggest, aiTick, runTrouble, type AiPilot, type AiSettings } from "@/lib/ai/client";
import { aiCost, monthlySpend, samplesOf, spendsMoreThanSaved, trackingForTier } from "@/lib/ai/cost";
import { buildAiPrompts, draftAsPrompts, promptInputsOf, type PromptDraft } from "@/lib/ai/builder";
import { promptId, promptProblem, withPromptIds } from "@/lib/ai/prompts";
import { KEYWORD_PLATFORMS, keywordCost, keywordPlatformsOf } from "@/lib/ai/keywords";
import { NOT_OFFERED, NOT_OFFERED_TEXT, PLATFORMS, TIER_LABEL, TIER_TEXT, type PlatformId, type Tier } from "@/lib/ai/platforms";
import { DEFAULT_TRACKING, MAX_PROMPTS, MAX_PROMPT_CHARS, MAX_STARRED, PROMPT_KIND_LABEL, type AiAliases, type AiPrompt, type AiTracking, type PromptKind } from "@/lib/ai/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { fmtDateTime, fmtMoney } from "@/lib/ui/format";
import { useAppState } from "@/store/appState";
import { cn } from "@/lib/utils";

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** The platform grid: the AI, what a run costs, and how many times each question is asked of it. */
const PLATFORM_GRID = "sm:grid-cols-[minmax(0,1fr)_9rem_6rem]";
/** The question grid: the star, the question, its kind, on/off, remove. */
const QUESTION_GRID = "sm:grid-cols-[auto_minmax(0,1fr)_11rem_auto_auto]";

type RunPrice = { state: "loading" } | { state: "error" } | { state: "ready"; runs: number; costUsd: number; estimate: boolean };
type PilotPrice = { state: "loading" } | { state: "error" } | { state: "ready"; pilot: AiPilot };
type ActionNote = { where: "suggest" | "draft" | "pilot" | "run"; tone: "good" | "warning" | "bad"; text: string };

export function AiSettingsTab({ project, onDirty }: { project: Project; onDirty?: (dirty: boolean) => void }) {
  const { registerNavGuard } = useAppState();
  const saved = React.useMemo(() => ({ tracking: { ...DEFAULT_TRACKING, ...(project.aiTracking ?? {}) } as AiTracking, prompts: project.aiPrompts ?? [], aliases: project.aiAliases ?? ({} as AiAliases) }), [project.aiTracking, project.aiPrompts, project.aiAliases]);
  const [tracking, setTracking] = React.useState<AiTracking>(saved.tracking);
  const [prompts, setPrompts] = React.useState<AiPrompt[]>(saved.prompts);
  const [aliases, setAliases] = React.useState<AiAliases>(saved.aliases);
  const [info, setInfo] = React.useState<AiSettings | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [saveNote, setSaveNote] = React.useState<string | null>(null);
  const [actionNote, setActionNote] = React.useState<ActionNote | null>(null);
  const [suggest, setSuggest] = React.useState<{ prompts: AiPrompt[]; notes: string[]; picked: Set<string> } | null>(null);
  const [draft, setDraft] = React.useState<PromptDraft | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [runPrice, setRunPrice] = React.useState<RunPrice>({ state: "loading" });
  const [pilotPrice, setPilotPrice] = React.useState<PilotPrice>({ state: "loading" });
  const [priceTick, setPriceTick] = React.useState(0);
  const refreshTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const keywords = useLiveQuery(() => db.trackedKeyword.filter((k) => k.projectId === project.id && k.status === "active").toArray(), [project.id]);

  const refresh = React.useCallback(() => aiSettings(project.id).then(setInfo, () => setActionNote({ where: "run", tone: "bad", text: "Couldn't read the AI settings. Try again in a minute." })), [project.id]);
  React.useEffect(() => {
    void refresh();
  }, [refresh, project.aiTracking?.on]);
  // The delayed re-read after a save must not fire once the tab has been left.
  React.useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    },
    [],
  );
  // Take the saved values when they change underneath (another tab, Claude through the MCP).
  const savedKey = JSON.stringify(saved);
  React.useEffect(() => {
    setTracking(saved.tracking);
    setPrompts(saved.prompts);
    setAliases(saved.aliases);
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
  const savedMonthly = monthlySpend(saved.tracking, savedCost) + (saved.tracking.keywords ? kwSaved.monthlyUsd : 0);
  const spendsMore = spendsMoreThanSaved(tracking, saved.tracking, cost, savedCost) || kwSpendsMore;
  // Unsaved edits (questions typed in, a tier picked) were dropped without a word on a client switch, a sidebar click, another tab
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
  // A result clears on the next edit.
  React.useEffect(() => {
    if (dirty) setSaveNote(null);
  }, [dirty]);
  const competitors = React.useMemo(() => [...new Set([...(project.competitorDomains ?? []), ...(keywords ?? []).flatMap((k) => (k.competitors ?? []).map((c) => c.domain))])], [project.competitorDomains, keywords]);

  // The prices of the two paid actions are looked up when their buttons appear (free previews: nothing is sent), never on the click.
  const trackingOn = saved.tracking.on;
  React.useEffect(() => {
    if (!trackingOn) return;
    let live = true;
    setRunPrice({ state: "loading" });
    aiRunPreview(project.id).then(
      (p) => live && setRunPrice({ state: "ready", runs: p.runs, costUsd: p.costUsd, estimate: p.estimate }),
      () => live && setRunPrice({ state: "error" }),
    );
    return () => {
      live = false;
    };
  }, [trackingOn, project.id, priceTick, savedKey]);
  const bothMeasured = !!(info?.measured.claude && info?.measured.perplexity);
  const canPilot = !!info && !bothMeasured && saved.prompts.length > 0;
  React.useEffect(() => {
    if (!canPilot) return;
    let live = true;
    setPilotPrice({ state: "loading" });
    aiPilotPreview(project.id).then(
      (pilot) => live && setPilotPrice({ state: "ready", pilot }),
      () => live && setPilotPrice({ state: "error" }),
    );
    return () => {
      live = false;
    };
  }, [canPilot, project.id, priceTick, savedKey]);

  const set = (patch: Partial<AiTracking>) => setTracking((t) => ({ ...t, ...patch }));
  const problems = prompts.map((p) => promptProblem(p)).filter(Boolean);

  async function save() {
    if (problems.length) return setSaveError(String(problems[0]));
    const toSave = withPromptIds(prompts, saved.prompts);
    if (new Set(toSave.map((p) => p.id)).size < toSave.length) return setSaveError("Two questions are the same: change or remove one.");
    setSaveError(null);
    setSaving(true);
    try {
      const t: AiTracking = { ...tracking, ...(tracking.on && !saved.tracking.on ? { since: Date.now() } : {}) };
      await db.project.update(project.id, { aiTracking: t, aiPrompts: toSave, aiAliases: aliases, updatedAt: Date.now() });
      setSaveNote("Saved.");
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => void refresh(), 2500);
    } catch {
      setSaveError("Couldn't save the settings. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function doSuggest() {
    setBusy("suggest");
    setActionNote(null);
    try {
      const r = await aiSuggest(project.id);
      const have = new Set(prompts.map((p) => p.id));
      const fresh = r.prompts.filter((p) => !have.has(p.id));
      setSuggest({ prompts: fresh, notes: r.notes, picked: new Set(fresh.map((p) => p.id)) });
    } catch {
      setActionNote({ where: "suggest", tone: "bad", text: "Couldn't suggest questions. Try again in a minute." });
    } finally {
      setBusy(null);
    }
  }
  /** Kalraj's 16-prompt pattern, drafted from this client's Core services, cities, brands and competitors. Nothing changes until "Use these", and nothing is saved until Save. */
  async function doDraft() {
    setBusy("draft");
    setActionNote(null);
    try {
      const [services, brands, kws] = await Promise.all([db.servicePage.where("projectId").equals(project.id).toArray(), db.brand.toArray(), db.trackedKeyword.where("projectId").equals(project.id).toArray()]);
      const d = buildAiPrompts(promptInputsOf({ project, services, brandNames: new Map(brands.map((b) => [b.id, b.name])), keywords: kws }));
      if (!d.prompts.length) setActionNote({ where: "draft", tone: "warning", text: d.notes.join(" ") || "Nothing could be drafted: add the client's services first." });
      else setDraft(d);
    } catch {
      setActionNote({ where: "draft", tone: "bad", text: "Couldn't draft the questions. Try again in a minute." });
    } finally {
      setBusy(null);
    }
  }
  /** "Use these": the draft becomes the list below (a question that is already there keeps its platforms and keyword) and its aliases are added. Not saved yet. */
  function useDraft(d: PromptDraft) {
    const fresh = draftAsPrompts(d, Date.now());
    setPrompts(fresh.map((n) => ({ ...(prompts.find((o) => o.id === n.id) ?? {}), ...n, createdAt: prompts.find((o) => o.id === n.id)?.createdAt ?? n.createdAt })));
    setAliases(d.aliases);
    setDraft(null);
  }
  async function runNow() {
    setBusy("run");
    setActionNote(null);
    try {
      const r = await aiRunNow(project.id);
      const trouble = runTrouble(r.run);
      setActionNote(trouble ? { where: "run", ...trouble } : { where: "run", tone: "good", text: `Queued and sent ${r.run.posted} answers (${fmtMoney(r.run.costUsd)}). They arrive within minutes to an hour.` });
      setPriceTick((n) => n + 1);
      void refresh();
    } catch {
      setActionNote({ where: "run", tone: "bad", text: "Couldn't send the answers. Try again in a minute." });
    } finally {
      setBusy(null);
    }
  }
  async function pilotGo() {
    setBusy("pilot");
    setActionNote(null);
    try {
      const r = await aiPilotRun(project.id);
      const trouble = runTrouble(r.run);
      setActionNote(
        trouble
          ? { where: "pilot", ...trouble }
          : { where: "pilot", tone: "good", text: `Sent ${r.run?.posted ?? 0} of ${r.calls} price-check calls. The answers arrive within minutes to a few hours; once they are in, Claude and Perplexity show their real price here and can be ticked.` },
      );
      setPriceTick((n) => n + 1);
      void refresh();
    } catch {
      setActionNote({ where: "pilot", tone: "bad", text: "Couldn't run the price check. Try again in a minute." });
    } finally {
      setBusy(null);
    }
  }
  async function checkAnswers() {
    setBusy("tick");
    setActionNote(null);
    try {
      const r = await aiTick(project.id);
      const trouble = runTrouble(r.run);
      setActionNote({ where: "run", tone: trouble?.tone ?? "good", text: `Read ${r.run.ingested ?? 0} finished answers; sent ${r.run.posted}${trouble ? `. ${trouble.text}` : ""}.` });
      void refresh();
    } catch {
      setActionNote({ where: "run", tone: "bad", text: "Couldn't check for answers. Try again in a minute." });
    } finally {
      setBusy(null);
    }
  }

  const updatePrompt = (id: string, patch: Partial<AiPrompt>) => setPrompts((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const starred = prompts.filter((p) => p.starred).length;
  const noteOf = (where: ActionNote["where"]) => (actionNote && actionNote.where === where ? <Note tone={actionNote.tone}>{actionNote.text}</Note> : null);
  const waiting = info ? info.status.counts.queued + info.status.counts.posted : 0;
  const queued = info ? info.status.counts.queued : 0;

  return (
    <>
      {!info && noteOf("run")}
      <div className="space-y-4">
        <Card className="space-y-3 p-4">
          <CheckRow
            checked={tracking.on}
            onChange={(on) => set({ on })}
            label={<span className="text-sm font-semibold">Track AI visibility for this client</span>}
            help={
              <>
                {tracking.on
                  ? `On: ${cost.cycleRuns} answers each ${tracking.cadence === "weekly" ? "week" : "month"}${tracking.starredDaily ? " plus the starred questions daily" : ""}.`
                  : "Off: nothing is sent to any AI for this client, and nothing is spent."}{" "}
                About <strong className="text-foreground">{fmtMoney(cost.monthlyUsd)}</strong> a month as set{cost.estimate ? " (an estimate: Claude and Perplexity are priced by the model provider)" : ""}; DataForSEO's standard prices, inside the server's daily limit.
              </>
            }
          />
          {info && !info.dataforseoKey && <Note tone="warning">This server has no DataForSEO key yet (Imports → Keys and tokens → API connections): answers are queued but nothing can be sent.</Note>}
          {info?.sandbox && <Note tone="warning">The DataForSEO sandbox is on for this server: answers are dummy data.</Note>}
        </Card>

        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Which AIs to ask</h3>
          <Segmented<Tier> value={tracking.tier} onChange={(tier) => setTracking((t) => trackingForTier(tier, { ...t }))} options={(["core", "standard", "full", "custom"] as Tier[]).map((t) => ({ value: t, label: TIER_LABEL[t] }))} size="sm" label="Plan" />
          <p className="text-xs text-muted-foreground">
            {TIER_TEXT[tracking.tier]}.{tracking.tier === "core" ? " Recommended to start." : ""}
          </p>
          <div className={cn("hidden gap-x-4 border-b pb-1 text-xs text-muted-foreground sm:grid", PLATFORM_GRID)}>
            <span>AI</span>
            <span>Price</span>
            <span>Times asked</span>
          </div>
          <ul className="space-y-3">
            {PLATFORMS.map((p) => {
              const on = tracking.platforms.includes(p.id);
              const needsPilot = p.needsPilot && !info?.measured[p.id];
              return (
                <li key={p.id} className={cn("grid items-start gap-x-4 gap-y-1", PLATFORM_GRID)}>
                  <CheckRow
                    checked={on}
                    disabled={needsPilot}
                    onChange={(checked) => set({ tier: "custom", platforms: checked ? [...tracking.platforms, p.id] : tracking.platforms.filter((x) => x !== p.id) })}
                    label={<span className="font-medium">{p.label}</span>}
                    help={`${p.what}${p.caveat ? ` · ${p.caveat}` : ""}${needsPilot ? " · needs a price check first (below)" : ""}`}
                  />
                  <span className="text-xs tabular-nums text-muted-foreground sm:pt-0.5">
                    {p.estimate && !info?.measured[p.id] ? "≈ " : ""}
                    {fmtMoney(info?.measured[p.id]?.usd ?? p.usd)} a run
                  </span>
                  {on ? (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground sm:block">
                      <span className="sm:hidden">Times asked</span>
                      <Input
                        type="number"
                        min={1}
                        max={5}
                        value={samplesOf(tracking, p)}
                        onChange={(e) => set({ tier: "custom", samples: { ...tracking.samples, [p.id as PlatformId]: Math.max(1, Math.min(5, Number(e.target.value) || 1)) } })}
                        className="w-20"
                        aria-label={`${p.label}: how many times each question is asked`}
                      />
                    </label>
                  ) : (
                    <span />
                  )}
                </li>
              );
            })}
            {NOT_OFFERED.map((n) => (
              <li key={n.id} className="text-xs text-muted-foreground">
                <span className="font-medium">{n.label}</span> · {NOT_OFFERED_TEXT}
              </li>
            ))}
          </ul>
          <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
            <Field label="How often">
              <Segmented<AiTracking["cadence"]>
                value={tracking.cadence}
                onChange={(cadence) => set({ cadence })}
                options={[
                  { value: "weekly", label: "Weekly" },
                  { value: "monthly", label: "Monthly" },
                ]}
                label="How often"
              />
            </Field>
            <Field label="Questions sent to Claude and Perplexity" help="The most important ones, up to 100.">
              <Input type="number" min={1} max={100} value={tracking.apiPromptLimit} onChange={(e) => set({ apiPromptLimit: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })} />
            </Field>
            <CheckRow checked={tracking.starredDaily} onChange={(starredDaily) => set({ starredDaily })} label={`Run starred questions daily (asked once, up to ${MAX_STARRED})`} className="sm:col-span-2" />
          </div>
          {cost.byPlatform.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Each check: {cost.byPlatform.map((b) => `${PLATFORMS.find((p) => p.id === b.platform)?.label} ${b.runs} answers ${b.estimate ? "≈ " : ""}${fmtMoney(b.usd)}`).join(" · ")}.
            </p>
          )}
        </Card>

        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Extras (all off until you switch them on)</h3>
          <CheckRow
            checked={!!tracking.keywords}
            onChange={(keywords) => set({ keywords })}
            label={<span className="font-medium">Ask each keyword of the AIs</span>}
            help={
              <>
                Each tracked keyword, exactly as typed ("ppf naples"), goes to AI Mode and the chat assistants chosen below, once a {tracking.cadence === "monthly" ? "month" : "week"}: {kwCost.cycleRuns} answers a check, about <strong className="text-foreground">{fmtMoney(kwCost.monthlyUsd)}</strong> a month
                {kwCost.estimate ? " (an estimate)" : ""}. Google's AI Overview on each keyword is read from the SERP checks and costs nothing. It does not need the tracking switch above.
              </>
            }
          />
          {tracking.keywords && (
            <ul className="space-y-2 pl-6">
              {PLATFORMS.filter((p) => KEYWORD_PLATFORMS.includes(p.id)).map((p) => {
                const needsPilot = p.needsPilot && !info?.measured[p.id];
                const on = keywordPlatformsOf(tracking).includes(p.id);
                return (
                  <li key={p.id}>
                    <CheckRow
                      checked={on}
                      disabled={needsPilot}
                      onChange={(checked) => set({ keywordPlatforms: checked ? [...keywordPlatformsOf(tracking), p.id] : keywordPlatformsOf(tracking).filter((x) => x !== p.id) })}
                      label={
                        <span>
                          <span className="font-medium">{p.label}</span>{" "}
                          <span className="tabular-nums text-muted-foreground">
                            · {p.estimate && !info?.measured[p.id] ? "≈ " : ""}
                            {fmtMoney(info?.measured[p.id]?.usd ?? p.usd)} a run
                          </span>
                        </span>
                      }
                      help={needsPilot ? "Needs the price check first (below)" : undefined}
                    />
                  </li>
                );
              })}
            </ul>
          )}
          <div className="border-t pt-3">
            <CheckRow
              checked={!!tracking.mentions}
              onChange={(mentions) => set({ mentions })}
              label={<span className="font-medium">Look in the AI databases, monthly</span>}
              help={`Once a month, ask DataForSEO's database of Google AI Overview and ChatGPT answers (all of them, US / English, not only your questions) which answers already name or cite this client's web address, and which sites the AIs cite for its topics. About ${fmtMoney(cost.mentionsUsd || 0.62)} a month. It does not need the tracking switch.`}
            />
          </div>
          <div className="border-t pt-3">
            <CheckRow
              checked={!!tracking.sentiment}
              onChange={(sentiment) => set({ sentiment })}
              label={<span className="font-medium">Read the tone</span>}
              help={`Read whether each sentence that names the client speaks well or badly of it, with one tiny AI call per sentence (about $0.001 each; at most ${fmtMoney(aiCost({ ...tracking, sentiment: true, on: true }, prompts, measured).sentimentUsd)} a month by the number of answers). Works with tracking on. A reply that isn't positive, neutral or negative is marked "unclear", never guessed.`}
            />
          </div>
        </Card>

        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Questions ({prompts.length})</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void doDraft()} disabled={busy === "draft"}>
                {busy === "draft" ? <Loader2 className="animate-spin" aria-hidden /> : <Wand2 aria-hidden />}Draft the 16
              </Button>
              <Button size="sm" variant="outline" onClick={() => void doSuggest()} disabled={busy === "suggest"}>
                {busy === "suggest" && <Loader2 className="animate-spin" aria-hidden />}Suggest from tracked keywords
              </Button>
              <Button size="sm" variant="outline" disabled={prompts.length >= MAX_PROMPTS} onClick={() => setPrompts((ps) => [...ps, { id: promptId(`new ${Date.now()}`), text: "", kind: "commercial", starred: false, active: true, createdAt: Date.now() }])}>
                <Plus aria-hidden /> Add one
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Questions are what is asked of each AI (up to {MAX_PROMPT_CHARS} characters). Nothing is sent until you save and switch tracking on.</p>
          {noteOf("suggest")}
          {noteOf("draft")}
          {draft && (
            <div className="space-y-2 border-t pt-3 text-sm">
              <p className="font-medium">
                Draft: {draft.prompts.length} questions ({draft.mix.commercial} best / who to hire, {draft.mix.question} cost, {draft.mix["near-me"]} near me, {draft.mix.compare} compare, {draft.mix.brand} brand), {draft.starred} starred.
              </p>
              <p className="text-xs text-muted-foreground">
                Made from {draft.focus.services.join(", ") || "no services"}{draft.focus.homeCity ? ` in ${draft.focus.homeCity}` : ""}
                {draft.focus.cities.length ? `, ${draft.focus.cities.join(", ")}` : ""}. “Use these” replaces the {prompts.length} question(s) below with this list; nothing is saved until you press Save.
              </p>
              {draft.notes.map((n) => (
                <p key={n} className="text-xs text-muted-foreground">
                  {n}
                </p>
              ))}
              <ul className="space-y-1.5">
                {draft.prompts.map((p) => (
                  <li key={p.text} className="flex min-w-0 items-start gap-2">
                    <Star className={cn("mt-0.5 h-4 w-4 shrink-0", p.starred ? "fill-main text-main" : "text-transparent")} aria-label={p.starred ? "Runs daily" : undefined} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {p.text} <span className="text-muted-foreground">({PROMPT_KIND_LABEL[p.kind]})</span>
                    </span>
                  </li>
                ))}
              </ul>
              {(draft.aliasesAdded.client.length > 0 || Object.keys(draft.aliasesAdded.competitors).length > 0) && (
                <p className="text-xs text-muted-foreground">
                  Names it adds: {[...draft.aliasesAdded.client, ...Object.entries(draft.aliasesAdded.competitors).map(([d, n]) => `${n.join(", ")} (${d})`)].join("; ")}.
                </p>
              )}
              <div className="flex gap-2">
                <Button size="sm" onClick={() => useDraft(draft)}>
                  Use these
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {suggest && (
            <div className="space-y-2 border-t pt-3 text-sm">
              <p className="font-medium">Suggested ({suggest.prompts.length}): tick the ones to add, then save.</p>
              {suggest.notes.map((n) => (
                <p key={n} className="text-xs text-muted-foreground">
                  {n}
                </p>
              ))}
              <ul className="space-y-2">
                {suggest.prompts.map((p) => (
                  <li key={p.id}>
                    <CheckRow
                      checked={suggest.picked.has(p.id)}
                      onChange={(checked) => setSuggest((s) => (s ? { ...s, picked: new Set(checked ? [...s.picked, p.id] : [...s.picked].filter((x) => x !== p.id)) } : s))}
                      label={
                        <span className="[overflow-wrap:anywhere]">
                          {p.text} <span className="text-muted-foreground">({PROMPT_KIND_LABEL[p.kind]})</span>
                        </span>
                      }
                    />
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
          {prompts.length > 0 && (
            <div className={cn("hidden gap-x-2 border-b pb-1 text-xs text-muted-foreground sm:grid", QUESTION_GRID)}>
              <span className="w-9" />
              <span>Question</span>
              <span>Kind</span>
              <span>On</span>
              <span className="w-9" />
            </div>
          )}
          <ul className="space-y-2">
            {prompts.map((p) => (
              <li key={p.id} className={cn("grid items-center gap-x-2 gap-y-2", QUESTION_GRID, !p.active && "opacity-60")}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={p.starred ? "Stop running daily" : "Run daily"}
                  title={p.starred ? "Runs daily" : `Run daily (up to ${MAX_STARRED})`}
                  onClick={() => (!p.starred && starred >= MAX_STARRED ? setActionNote({ where: "suggest", tone: "warning", text: `At most ${MAX_STARRED} starred questions.` }) : updatePrompt(p.id, { starred: !p.starred }))}
                >
                  <Star className={cn(p.starred ? "fill-main text-main" : "text-muted-foreground")} />
                </Button>
                <Input value={p.text} onChange={(e) => updatePrompt(p.id, { text: e.target.value })} maxLength={MAX_PROMPT_CHARS + 20} placeholder="A question to ask the AI" aria-label="Question" />
                <Select value={p.kind} onChange={(e) => updatePrompt(p.id, { kind: e.target.value as PromptKind })} aria-label="Kind" className="w-full">
                  {(Object.keys(PROMPT_KIND_LABEL) as PromptKind[]).map((k) => (
                    <option key={k} value={k}>
                      {PROMPT_KIND_LABEL[k]}
                    </option>
                  ))}
                </Select>
                <CheckRow checked={p.active} onChange={(active) => updatePrompt(p.id, { active })} label="On" />
                <Button type="button" variant="ghost" size="icon" aria-label="Remove this question" title="Remove this question" onClick={() => setPrompts((ps) => ps.filter((x) => x.id !== p.id))}>
                  <Trash2 className="text-muted-foreground" />
                </Button>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Other names for the client and each competitor</h3>
          <p className="text-xs text-muted-foreground">The business's name, its web address and the chosen competitors are already known. Add other names an answer might use, separated by commas.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={project.name}>
              <Input value={(aliases.client ?? []).join(", ")} onChange={(e) => setAliases((a) => ({ ...a, client: list(e.target.value) }))} placeholder="e.g. SFSC, So Fresh Detailing" aria-label="Other names for the client" />
            </Field>
            {competitors.map((d) => (
              <Field key={d} label={d}>
                <Input value={(aliases.competitors?.[d] ?? []).join(", ")} onChange={(e) => setAliases((a) => ({ ...a, competitors: { ...(a.competitors ?? {}), [d]: list(e.target.value) } }))} placeholder="the business name as an AI would write it" aria-label={`Other names for ${d}`} />
              </Field>
            ))}
          </div>
          {!competitors.length && <p className="text-xs text-muted-foreground">No competitors chosen yet (SERP Tracker → a keyword → Competitors).</p>}
        </Card>

        {/* The Save bar: the foot of the form, stuck to the bottom of the screen while the form is on screen. */}
        {/* -bottom-4 / sm:-bottom-6: the scroll area's own padding, so the bar sits on the bottom edge with nothing showing under it. */}
        <div className="sticky -bottom-4 z-10 -mx-4 flex sm:-bottom-6 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t bg-card p-3 px-4 sm:-mx-6 sm:px-6">
          <div className="min-w-0 flex-1 text-sm">
            {problems.length > 0 ? (
              <Note tone="bad">{String(problems[0])}</Note>
            ) : saveError ? (
              <Note tone="bad">{saveError}</Note>
            ) : saveNote && !dirty ? (
              <Note tone="good">{saveNote}</Note>
            ) : dirty ? (
              <span className="text-muted-foreground">Unsaved changes{spendsMore ? `: this would spend about ${fmtMoney(totalMonthly)} a month` : ""}.</span>
            ) : null}
          </div>
          {spendsMore ? (
            <ConfirmCost label="Save settings" cost={`about ${fmtMoney(totalMonthly)} a month, now ${fmtMoney(savedMonthly)}`} busy={saving} disabled={!dirty || problems.length > 0} onConfirm={save} />
          ) : (
            <Button onClick={() => void save()} disabled={!dirty || saving || problems.length > 0}>
              {saving && <Loader2 className="animate-spin" aria-hidden />}Save settings
            </Button>
          )}
        </div>
      </div>

      {info && !bothMeasured && (
        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Claude and Perplexity: price check</h3>
          <p className="text-xs text-muted-foreground">
            Their answers are made through the model providers' APIs and priced by tokens, so the price is measured, not guessed: ten real calls (five each, on this client's own questions), then the real cost of each replaces the estimate. They are labelled "API answer": it may differ from what the app shows a person.
          </p>
          <p className="text-xs">
            Claude: {info.measured.claude ? <strong>{fmtMoney(info.measured.claude.usd)} a run (measured on {info.measured.claude.runs})</strong> : "not measured yet"} · Perplexity: {info.measured.perplexity ? <strong>{fmtMoney(info.measured.perplexity.usd)} a run (measured on {info.measured.perplexity.runs})</strong> : "not measured yet"}
          </p>
          {saved.prompts.length === 0 ? (
            <p className="text-xs text-muted-foreground">Save a question first.</p>
          ) : pilotPrice.state === "ready" && pilotPrice.pilot.blocked ? (
            <Note tone="warning">{pilotPrice.pilot.blocked}</Note>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <ConfirmCost
                label="Check the price"
                size="sm"
                variant="outline"
                busy={busy === "pilot"}
                disabled={pilotPrice.state !== "ready"}
                cost={pilotPrice.state === "ready" ? `${pilotPrice.pilot.calls} calls, about ${fmtMoney(pilotPrice.pilot.estimateUsd)}` : pilotPrice.state === "error" ? "cost not available" : "working out the cost…"}
                onConfirm={pilotGo}
              />
              {pilotPrice.state === "ready" && <span className="text-xs text-muted-foreground">Sends {pilotPrice.pilot.calls} real calls ({pilotPrice.pilot.platforms.join(" and ")}), through the server's daily AI limit.</span>}
            </div>
          )}
          {noteOf("pilot")}
        </Card>
      )}
      {info && bothMeasured && (
        <Card className="space-y-2 p-4">
          <h3 className="text-sm font-semibold">Claude and Perplexity: price check</h3>
          <p className="text-xs">
            Claude: <strong>{fmtMoney(info.measured.claude!.usd)} a run (measured on {info.measured.claude!.runs})</strong> · Perplexity: <strong>{fmtMoney(info.measured.perplexity!.usd)} a run (measured on {info.measured.perplexity!.runs})</strong>
          </p>
          {noteOf("pilot")}
        </Card>
      )}

      {info && (
        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Answers</h3>
          <p className="text-xs text-muted-foreground">
            {info.status.counts.done} answers stored, {waiting} waiting, {info.status.counts.error} failed.
            {info.status.counts.noAnswer ? ` ${info.status.counts.noAnswer} answer${info.status.counts.noAnswer === 1 ? "" : "s"} came back unreadable (paid, but nothing could be read from them).` : ""} Spent in the last 30 days: {fmtMoney(info.spentThisMonth.usd)} on {info.spentThisMonth.n} answers.
            {info.status.lastError ? ` Last problem: ${info.status.lastError.error}` : ""}
            {info.scheduler.lastError ? ` The scheduler: ${info.scheduler.lastError.message}` : ""}
          </p>
          {(info.status.failing ?? []).map((f) => (
            <Note key={f.platform} tone="warning">
              {f.runs} {f.label} answer{f.runs === 1 ? "" : "s"} could not be sent ({f.error ?? "the request failed"}). They stay queued{f.retryAt ? `; tried again ${fmtDateTime(f.retryAt)}` : ""} (tried {f.tries} time{f.tries === 1 ? "" : "s"} so far).
            </Note>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            {saved.tracking.on ? (
              <ConfirmCost
                label="Run now"
                size="sm"
                variant="outline"
                busy={busy === "run"}
                disabled={runPrice.state !== "ready"}
                cost={runPrice.state === "ready" ? `${runPrice.runs} answers, ${runPrice.estimate ? "about " : ""}${fmtMoney(runPrice.costUsd)}` : runPrice.state === "error" ? "cost not available" : "working out the cost…"}
                onConfirm={runNow}
              />
            ) : (
              <Button size="sm" variant="outline" disabled>
                Run now
              </Button>
            )}
            {!saved.tracking.on ? (
              <>
                <Button size="sm" variant="outline" disabled>
                  Check for answers now
                </Button>
                <span className="text-xs text-muted-foreground">Save with tracking on first.</span>
              </>
            ) : queued > 0 ? (
              <ConfirmCost label="Check for answers now" size="sm" variant="outline" busy={busy === "tick"} onConfirm={checkAnswers} cost={`reads what has finished and sends the ${queued} waiting`} />
            ) : (
              <>
                <Button size="sm" variant="outline" disabled={busy === "tick"} onClick={() => void checkAnswers()}>
                  {busy === "tick" && <Loader2 className="animate-spin" aria-hidden />}Check for answers now
                </Button>
                <span className="text-xs text-muted-foreground">Free: it reads what has finished; nothing is waiting to send.</span>
              </>
            )}
          </div>
          {noteOf("run")}
        </Card>
      )}
    </>
  );
}
