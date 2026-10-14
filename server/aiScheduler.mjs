// ---------------------------------------------------------------------------
// The AI visibility runs, on the server (docs/LOCAL-AND-AI-PLAN.md, Phase AI). Every tick (5 minutes):
//   1. READ the tasks already posted (free GET task_get): a finished one is parsed, matched against the client's identity and its
//      competitors', and stored with its answer.
//   2. PLAN: for each client whose "AI tracking" switch is ON, what is due (src/lib/ai/schedule.ts: a weekly or monthly cycle of every
//      prompt × platform × sample, plus the daily runs of starred prompts), queued as runs.
//   3. POST the queued runs, per platform in batches of 100, each batch reserved through the spend guard FIRST (the DataForSEO total
//      and the AI ceiling). Over a ceiling: it stops, says so, and the rest waits.
//
// Nothing spends for a client that is off; nothing is posted without a DataForSEO key; Claude and Perplexity are not planned at all
// until a cost pilot has measured their price. A restart loses nothing: runs and task ids are stored.
// RANKLENS_AI=0 turns the timer off.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { toSerpLocation } from "../src/lib/serp/location.ts";
import { confirmedHome } from "../src/lib/serp/point.ts";
import { ANALYSIS_VERSION, analyzeAnswer, clientIdentity, competitorIdentity } from "../src/lib/ai/identity.ts";
import { moneySpent, parseAiResult } from "../src/lib/ai/parse.ts";
import { PLATFORMS, platformOf } from "../src/lib/ai/platforms.ts";
import { aiCost, platformsFor, samplesOf } from "../src/lib/ai/cost.ts";
import { planRuns } from "../src/lib/ai/schedule.ts";
import { KEYWORD_KIND, keywordCost, keywordPlan, keywordPlatformsOf, keywordPrompts, keywordsOn } from "../src/lib/ai/keywords.ts";
import { DEFAULT_TRACKING } from "../src/lib/ai/types.ts";
import { MENTIONS_PLAN, MENTIONS_REQUEST_USD, MENTIONS_ROW_USD, SENTIMENT_USD } from "../src/lib/ai/cost.ts";
import { classifySentiment, postTasks, readTask, searchMentions, topMentionedDomains } from "./aiProviders.mjs";
import { runScope, withDfsContext } from "./dfsClient.mjs";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const BATCH = 100;
/** A posted task not ready after this long failed (DataForSEO's standard queue answers within 45 minutes, up to 72 hours for LLM Responses). */
const GIVE_UP_MS = 6 * 3_600_000;
const GIVE_UP_LLM_MS = 74 * 3_600_000;
const POLL_PER_TICK = 300;
const PILOT_PLATFORMS = ["claude", "perplexity"];
const PILOT_CALLS = 5;

const runId = () => `air_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null> },
 *   store: ReturnType<import("./aiStore.mjs").openAiStore> extends Promise<infer R> ? any : any,
 *   spend: { reserve(c: { dataforseoUsd?: number, aiUsd?: number }): Promise<{ ok: boolean, reason?: string }> },
 *   competitorNames?: (projectId: string) => Map<string, string>,
 *   env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, now?: () => number, log?: Console,
 * }} o
 */
export function createAiScheduler({ vault, store, spend, competitorNames = () => new Map(), env = process.env, fetchImpl = globalThis.fetch, now = Date.now, log = console }) {
  let running = null;
  let sentimentPausedUntil = 0;
  let pilotBusy = false;
  let timer = null;
  const state = { lastTickAt: null, lastTick: null, lastError: null };

  /** The platforms a client may actually use: switched on, and (for Claude / Perplexity) priced by a pilot. */
  function usable(tracking) {
    const measured = store.measuredPrices();
    return { ...tracking, platforms: tracking.platforms.filter((id) => !platformOf(id)?.needsPilot || measured[id]) };
  }
  /** A client's tracking for its keyword runs: the platforms it chose, minus Claude and Perplexity until a pilot has priced them. */
  function usableKeywords(tracking) {
    const measured = store.measuredPrices();
    return { ...tracking, keywordPlatforms: keywordPlatformsOf(tracking).filter((id) => !platformOf(id)?.needsPilot || measured[id]) };
  }
  /** The tracked keywords of a client, as the plan wants them. */
  const keywordsOf = (tables, projectId) => (tables.trackedKeyword || []).filter((k) => k && k.projectId === projectId && k.status === "active" && String(k.query ?? "").trim());
  const measuredUsd = () => Object.fromEntries(Object.entries(store.measuredPrices()).map(([k, v]) => [k, v.usd]));

  /** What a client's answers are read against and where its prompts are asked from. */
  function contextFor(project, tables) {
    const kws = (tables.trackedKeyword || []).filter((k) => k.projectId === project.id && k.status === "active");
    const names = competitorNames(project.id);
    const domains = new Set([...(project.competitorDomains ?? []), ...kws.flatMap((k) => (k.competitors ?? []).map((c) => c.domain))]);
    const aliases = project.aiAliases ?? {};
    const withLoc = kws.find((k) => k.location);
    const loc = withLoc ? toSerpLocation(withLoc.location) : null;
    // Only a pin the user confirmed is a place to ask from (an unconfirmed guess would put every answer in the wrong spot).
    const hp = confirmedHome(project);
    return {
      client: clientIdentity({ name: project.name, domain: projectDomain(project), aliases: aliases.client }),
      competitors: [...domains].map((d) => competitorIdentity({ domain: d, names: names.get(d) ? [names.get(d)] : [], aliases: aliases.competitors?.[d] })),
      request: { languageCode: "en", locationName: loc?.locationName ?? null, city: withLoc?.location ?? null, point: hp ? { lat: hp.lat, lng: hp.lng } : null },
    };
  }

  async function readPosted(contexts, run) {
    const posted = store.posted(POLL_PER_TICK);
    for (const r of posted) {
      const t = now();
      const limit = platformOf(r.platform)?.source === "api" ? GIVE_UP_LLM_MS : GIVE_UP_MS;
      let out;
      try {
        out = await readTask(r.platform, r.taskId, { env, fetchImpl });
      } catch (e) {
        if (e?.code === "no-key") return;
        if (t - (r.postedAt ?? t) > limit) store.markError(r.id, `no answer after ${Math.round(limit / 3_600_000)} h: ${String(e?.message || e)}`);
        continue;
      }
      if (out.state === "pending") {
        if (t - (r.postedAt ?? t) > limit) {
          store.markError(r.id, `no answer after ${Math.round(limit / 3_600_000)} h`);
          run.errors++;
        }
        continue;
      }
      if (out.state === "error") {
        store.markError(r.id, out.message);
        run.errors++;
        continue;
      }
      const ctx = contexts.get(r.client) ?? (await context(r.client));
      if (!ctx) {
        store.markError(r.id, "the client is no longer tracked");
        continue;
      }
      const parsed = parseAiResult(r.platform, out.result);
      const spent = moneySpent(out.result);
      // The ceiling counted the estimate reserved at posting; a provider's real charge above it is added to the day's count, so the
      // ceiling sees what was really spent.
      const real = spent ?? out.costUsd ?? null;
      const reserved = measuredUsd()[r.platform] ?? platformOf(r.platform)?.usd ?? 0;
      if (real != null && real > reserved) {
        const extra = +(real - reserved).toFixed(6);
        await spend.record?.({ dataforseoUsd: extra, aiUsd: extra });
      }
      // An empty or unreadable reply is not an answer that leaves the client out: analysed, it counted as "not mentioned" and added to
      // the "of N", so a provider changing its format would have read as visibility falling to zero. Kept as "no answer" instead.
      if (!out.result || (!String(parsed.text ?? "").trim() && !(parsed.sources?.length) && !(parsed.entities?.length))) {
        store.markNoAnswer(r.id, out.result ? "no answer: the reply had nothing the parser could read" : "no answer: the platform returned no result", { costUsd: spent ?? out.costUsd ?? null });
        run.noAnswer = (run.noAnswer ?? 0) + 1;
        continue;
      }
      const analysis = analyzeAnswer(parsed, ctx.client, ctx.competitors);
      store.complete(r.id, { analysis, parsed, costUsd: spent ?? out.costUsd ?? r.costUsd, costMeasured: spent != null, checkUrl: parsed.checkUrl ?? null, model: parsed.model ?? null }, now());
      run.ingested++;
    }
  }

  /**
   * When the matching rules change (ANALYSIS_VERSION), read the stored answers again with the new rules, once: the answers are kept (the
   * newest cycles' text), only who they name, in what rank and whose pages they cite is redone. Free: nothing is asked of any provider.
   * Older answers whose text was trimmed keep their numbers. The business list an answer gave is kept in its stored order.
   */
  function rereadStored(contexts, run) {
    if (Number(store.meta("analysisVersion") ?? 1) >= ANALYSIS_VERSION) return;
    let n = 0;
    for (const a of store.answersToReread()) {
      const ctx = contexts.get(a.client);
      if (!ctx) continue;
      // Each listed business keeps whose it was (by its website) when first read, so re-reading never loses a match it had.
      const ownDomain = ctx.client.domains[0];
      const entities = (a.named || []).map((x) => ({ name: x.name, kind: "local", ...(x.who === "client" ? (ownDomain ? { domain: ownDomain } : {}) : x.who ? { domain: x.who } : {}) }));
      const parsed = { text: a.markdown, entities, sources: a.sources, searchResults: a.searchResults, fanOut: a.fanOut };
      store.updateAnalysis(a.id, analyzeAnswer(parsed, ctx.client, ctx.competitors));
      n++;
    }
    store.setMeta("analysisVersion", ANALYSIS_VERSION);
    run.reread = n;
    if (n) log.info?.(`[ai] re-read ${n} stored answers with matching rules v${ANALYSIS_VERSION}`);
  }

  let ctxCache = new Map();
  async function context(clientId) {
    if (ctxCache.has(clientId)) return ctxCache.get(clientId);
    const snap = await vault.read(["project", "trackedKeyword"]);
    const p = snap?.tables.project?.find((x) => x?.id === clientId && !x.trashedAt && !x.deletedAt);
    const c = p ? contextFor(p, snap.tables) : null;
    ctxCache.set(clientId, c);
    return c;
  }

  /** Queue what is due for each client switched on (or for one client, `force`d). */
  async function plan(snap, run, { clientId = null, force = false, promptIds = null, platforms = null, keywordsOnly = false } = {}) {
    const at = now();
    for (const p of (snap.tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && (!clientId || x.id === clientId))) {
      const t0 = p.aiTracking;
      // The keyword runs (src/lib/ai/keywords.ts): their own switch and cycle. A "run now" of chosen prompts or platforms leaves them alone.
      if ((keywordsOnly || (!promptIds && !platforms)) && keywordsOn(t0)) {
        const kws = keywordsOf(snap.tables, p.id);
        const kp = keywordPlan({ tracking: usableKeywords({ ...DEFAULT_TRACKING, ...t0 }), keywords: kws, existing: store.existing(p.id, at - 45 * DAY), now: at, force: keywordsOnly });
        const byKw = new Map(keywordPrompts(kws).map((x) => [x.id, x]));
        const kruns = kp.specs.filter((sp) => byKw.has(sp.promptId)).map((sp) => ({ id: runId(), client: p.id, promptId: sp.promptId, promptText: byKw.get(sp.promptId).text, promptKind: KEYWORD_KIND, platform: sp.platform, sample: sp.sample, kind: sp.kind, cycleAt: sp.cycleAt }));
        run.queued += store.addRuns(kruns, at);
        run.keywordRuns = (run.keywordRuns ?? 0) + kruns.length;
      }
      if (keywordsOnly || !t0?.on) continue;
      const tracking = usable({ ...DEFAULT_TRACKING, ...t0 });
      const prompts = (p.aiPrompts ?? []).filter((x) => !promptIds || promptIds.includes(x.id));
      const existing = store.existing(p.id, at - 45 * DAY);
      const pl = planRuns({ tracking, prompts, existing, now: at, force });
      const specs = pl.specs.filter((s) => !platforms || platforms.includes(s.platform));
      const byId = new Map(prompts.map((x) => [x.id, x]));
      const runs = specs.map((s) => ({ id: runId(), client: p.id, promptId: s.promptId, promptText: byId.get(s.promptId).text, promptKind: byId.get(s.promptId).kind, platform: s.platform, sample: s.sample, kind: s.kind, cycleAt: s.cycleAt }));
      // A subset asked for now was priced in full (the dry run shows every prompt × platform × sample of it). The cycle's empty slots are filled
      // above; a slot that is already filled this cycle gets a fresh extra run (kind "manual", never part of a cycle's numbers), so the person who
      // confirmed the cost gets the runs, not zero. A slot whose run is still on its way is not bought twice.
      if ((promptIds || platforms) && !force) {
        const have = new Set(specs.filter((s) => s.kind === "cycle").map((s) => `${s.promptId}|${s.platform}|${s.sample}`));
        const onItsWay = new Set(existing.filter((e) => e.kind === "cycle" && e.cycleAt === pl.cycleAt && (e.status === "queued" || e.status === "posted")).map((e) => `${e.promptId}|${e.platform}|${e.sample}`));
        for (const pr of prompts.filter((x) => x.active)) {
          for (const plat of platformsFor(pr, tracking, p.aiPrompts ?? prompts)) {
            if (platforms && !platforms.includes(plat.id)) continue;
            for (let n = 1; n <= samplesOf(tracking, plat); n++) {
              const k = `${pr.id}|${plat.id}|${n}`;
              if (have.has(k) || onItsWay.has(k)) continue;
              runs.push({ id: runId(), client: p.id, promptId: pr.id, promptText: pr.text, promptKind: pr.kind, platform: plat.id, sample: n, kind: "manual", cycleAt: at });
            }
          }
        }
      }
      // A subset asked for now keeps the kind the plan gave it ("cycle" fills that cycle's slot): stored as "manual" it left the slot empty,
      // and the next tick bought the same runs again.
      run.queued += store.addRuns(runs, at);
    }
  }

  /** Why a queued run must NOT be posted now, or null. A price-check run (kind "pilot") is one confirmed action: it needs no tracking switch. */
  function unwanted(r, project, at) {
    if (!project || project.trashedAt || project.deletedAt) return "not sent: the client is gone";
    if (r.kind === "pilot") return null;
    if (r.promptKind === KEYWORD_KIND) {
      if (!keywordsOn(project.aiTracking)) return "not sent: keyword AI tracking was switched off";
    } else if (!project.aiTracking?.on) return "not sent: AI tracking was switched off";
    const age = at - r.cycleAt;
    const limit = r.kind === "cycle" ? (project.aiTracking.cadence === "monthly" ? 31 * DAY : 8 * DAY) : 2 * DAY;
    if (age > limit) return "not sent: it belonged to an earlier cycle";
    return null;
  }

  /** POST queued runs: per platform, batches of 100, each reserved through the spend guard first. */
  async function post(run, snap) {
    // Re-check every queued run against the client NOW: a run left queued (the ceiling stopped a tick, there was no key) is bought later,
    // so it must still be wanted: the client not trashed, its switch still on, and the run of the cycle in progress, not an old one.
    const projects = new Map((snap?.tables.project ?? []).map((p) => [p.id, p]));
    const at = now();
    const queued = store.queued(1000).filter((r) => {
      const why = unwanted(r, projects.get(r.client), at);
      if (why) store.markError(r.id, why, at);
      return !why;
    });
    if (!queued.length) return;
    const prices = measuredUsd();
    for (const pl of PLATFORMS) {
      const mine = queued.filter((r) => r.platform === pl.id);
      for (let i = 0; i < mine.length; i += BATCH) {
        const batch = mine.slice(i, i + BATCH);
        const usd = +(batch.length * (prices[pl.id] ?? pl.usd)).toFixed(6);
        const verdict = await spend.reserve({ dataforseoUsd: usd, aiUsd: usd });
        if (!verdict.ok) {
          run.stopped = verdict.reason;
          return;
        }
        run.costUsd = +(run.costUsd + usd).toFixed(6);
        const contexts = new Map();
        for (const r of batch) if (!contexts.has(r.client)) contexts.set(r.client, await context(r.client));
        let res;
        try {
          // Each task says whose it is (a batch can hold several clients) and which AI feature it is.
          const tasks = batch.map((r) => ({ client: r.client, what: r.promptText, feature: r.promptKind === KEYWORD_KIND ? "ai-keyword" : pl.id === "ai_overview" ? "ai-overview" : "ai-questions" }));
          res = await withDfsContext({ tasks }, () => postTasks(pl.id, batch, (r) => contexts.get(r.client)?.request ?? { languageCode: "en" }, { env, fetchImpl }));
        } catch (e) {
          if (e?.code === "no-key") {
            run.stopped = "no DataForSEO key on this server";
            return;
          }
          run.error = String(e?.message || e);
          for (const r of batch) store.markError(r.id, run.error);
          continue;
        }
        res.forEach((x, n) => {
          const r = batch[n];
          if (x.error) {
            store.markError(r.id, x.error);
            run.errors++;
          } else {
            store.markPosted(r.id, x, now());
            run.posted++;
          }
        });
      }
    }
  }

  // --- LLM Mentions: once a month, what the AI databases already say about the client ---------------------------------------------

  /** The pull's plan for a client: its domain on each platform, then the domains cited for up to three of its topics. */
  function mentionsPlan(project, tables) {
    const domain = projectDomain(project);
    const kws = (tables.trackedKeyword || []).filter((k) => k.projectId === project.id && k.status === "active");
    const rank = (k) => (k.tier === "money" ? 0 : 1);
    const topics = [...new Map([...kws].sort((a, b) => rank(a) - rank(b)).map((k) => [String(k.query).trim().toLowerCase(), k.query])).values()].slice(0, MENTIONS_PLAN.topics);
    const requests = domain ? MENTIONS_PLAN.platforms.length + topics.length : 0;
    const rows = domain ? MENTIONS_PLAN.platforms.length * MENTIONS_PLAN.domainRows + topics.length * MENTIONS_PLAN.topicRows : 0;
    return { domain, topics, requests, maxUsd: +(requests * MENTIONS_REQUEST_USD + rows * MENTIONS_ROW_USD).toFixed(4) };
  }

  async function pullMentions(project, tables, run) {
    const plan = mentionsPlan(project, tables);
    if (!plan.domain) return { skipped: "this client has no web address to look up" };
    const verdict = await spend.reserve({ dataforseoUsd: plan.maxUsd, aiUsd: plan.maxUsd });
    if (!verdict.ok) return { stopped: verdict.reason };
    const at = now();
    let usd = 0;
    let n = 0;
    let failed = null;
    const done = (r) => (usd += r.costUsd ?? 0);
    try {
      for (const platform of MENTIONS_PLAN.platforms) {
        const r = await withDfsContext({ client: project.id, feature: "ai-mentions" }, () => searchMentions({ domain: plan.domain, platform, limit: MENTIONS_PLAN.domainRows }, { env, fetchImpl }));
        done(r);
        store.addMention({ client: project.id, pulledAt: at, platform, kind: "domain", target: plan.domain, total: r.total, items: r.rows, costUsd: r.costUsd });
        n++;
      }
      for (const topic of plan.topics) {
        const r = await withDfsContext({ client: project.id, feature: "ai-mentions" }, () => topMentionedDomains({ keyword: topic, platform: "google", limit: MENTIONS_PLAN.topicRows }, { env, fetchImpl }));
        done(r);
        store.addMention({ client: project.id, pulledAt: at, platform: "google", kind: "topic", target: topic, total: r.rows.length, items: r.rows, costUsd: r.costUsd });
        n++;
      }
    } catch (e) {
      if (e?.code === "no-key") return { stopped: "no DataForSEO key on this server" };
      failed = String(e?.message || e);
      run.error = failed;
    }
    // A request was sent: remember how it went. A pull that failed is not re-sent on the next tick: the automatic pass waits a day, and stops
    // after two in a row (until a pull works; "run now" is the person's call and always goes ahead).
    store.addAttempt({ client: project.id, kind: "mentions", at, ok: !failed, error: failed });
    run.costUsd = +(run.costUsd + (usd || plan.maxUsd)).toFixed(6);
    return { pulled: n, costUsd: +usd.toFixed(4), ...(failed ? { failed } : {}) };
  }

  /** The monthly discovery for every client whose switch is on and whose last pull is over 30 days old (or never). */
  async function discover(snap, run, { clientId = null } = {}) {
    for (const p of (snap.tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && (!clientId || x.id === clientId))) {
      if (!p.aiTracking?.mentions) continue;
      const last = store.lastMentionPull(p.id);
      if (last != null && now() - last < 30 * DAY) continue;
      const att = store.attemptState(p.id, "mentions");
      if (att.failsInRow >= 2) continue; // stopped: two pulls in a row failed; it is only tried again when someone runs it
      if (att.failsInRow === 1 && att.lastAt != null && now() - att.lastAt < DAY) continue; // a day after a failure
      const r = await pullMentions(p, snap.tables, run);
      if (r.stopped) {
        run.stopped = r.stopped;
        return;
      }
      if (r.pulled) run.mentions = (run.mentions ?? 0) + r.pulled;
    }
  }

  // --- sentiment: one tiny classifier call per sentence that names the client (a client switch, OFF by default) ------------------------

  async function sentimentPass(snap, run) {
    const on = new Map((snap.tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && x.aiTracking?.on && x.aiTracking?.sentiment).map((p) => [p.id, p]));
    if (!on.size) return;
    if (sentimentPausedUntil > now()) return; // a reading just failed: leave the classifier alone for an hour
    const todo = store.needSentiment(120, now() - 45 * DAY, now() - DAY).filter((r) => on.has(r.client)).slice(0, 40);
    if (!todo.length) return;
    const verdict = await spend.reserve({ dataforseoUsd: +(todo.length * SENTIMENT_USD * 2).toFixed(6), aiUsd: +(todo.length * SENTIMENT_USD * 2).toFixed(6) });
    if (!verdict.ok) {
      run.stopped = verdict.reason;
      return;
    }
    let i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const r = todo[i++];
        try {
          const out = await withDfsContext({ client: r.client, feature: "ai-sentiment" }, () => classifySentiment({ sentence: r.snippet, business: on.get(r.client).name }, { env, fetchImpl }));
          // A reply that is none of the three words is stored as "unclear" (never guessed, and not asked again every tick).
          store.setSentiment(r.runId, out.sentiment ?? "unclear");
          run.sentiments = (run.sentiments ?? 0) + 1;
          run.costUsd = +(run.costUsd + (out.costUsd ?? SENTIMENT_USD)).toFixed(6);
        } catch (e) {
          if (e?.code === "no-key") return;
          run.error = String(e?.message || e);
          // Counted against this answer (two failures and it is stored as "unclear"; one failure and it waits a day), and the whole pass rests for an hour.
          store.sentimentFailed(r.runId, now());
          sentimentPausedUntil = now() + HOUR;
          return;
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  // "Run now" requests that are waiting for (or running behind) the tick in progress, by what they ask for. A second identical click joins the
  // first instead of queueing another: both used to wait on the same tick, both then started their own run at once, and every run not yet
  // marked posted was bought twice.
  const forced = new Map();

  async function tick(opts = {}) {
    if (!Object.keys(opts).length) return running ?? execute(opts);
    const key = JSON.stringify(opts);
    const joined = forced.get(key);
    if (joined) return joined;
    const mine = (async () => {
      while (running) await running.catch(() => {}); // a "run now" waits for the tick in progress, then runs
      return execute(opts);
    })().finally(() => forced.delete(key));
    forced.set(key, mine);
    return mine;
  }

  function execute(opts) {
    // One run for the spend ledger (server/spendLedger.mjs): the balance before and after this pass, and every call it makes written down.
    running = runScope({ action: opts.keywordsOnly ? "AI keyword pass" : "AI pass", label: opts.clientId ? "AI run for one client" : "AI visibility pass", client: opts.clientId || undefined, source: "schedule" }, async () => {
      ctxCache = new Map();
      const run = { at: now(), ingested: 0, queued: 0, posted: 0, errors: 0, costUsd: 0 };
      try {
        const snap = await vault.read(["project", "trackedKeyword"]);
        if (snap) {
          const contexts = new Map();
          for (const p of snap.tables.project || []) if (p && !p.trashedAt && !p.deletedAt) contexts.set(p.id, contextFor(p, snap.tables));
          ctxCache = contexts;
          rereadStored(contexts, run);
          await readPosted(contexts, run);
          if (!opts.noPlan) await plan(snap, run, opts);
          await post(run, snap);
          await sentimentPass(snap, run);
          if (!opts.noPlan) await discover(snap, run, opts);
          store.trimMarkdown(); // 13 months; a client's first round for good
        } else run.note = "no vault yet";
      } catch (e) {
        run.error = String(e?.message || e);
        log.warn?.(`[ai] ${run.error}`);
      }
      state.lastTickAt = run.at;
      state.lastTick = run;
      state.lastError = run.error || run.stopped ? { at: run.at, message: run.error || run.stopped } : null;
      return run;
    }).finally(() => {
      running = null;
    });
    return running;
  }

  return {
    tick,
    /** What a client's tracking costs as set, per cycle and a month, and what the next tick would queue (spends nothing). */
    async preview(clientId) {
      const snap = await vault.read(["project"]);
      const p = snap?.tables.project?.find((x) => x?.id === clientId);
      if (!p) return null;
      const t = { ...DEFAULT_TRACKING, ...(p.aiTracking ?? {}) };
      const prompts = p.aiPrompts ?? [];
      const cost = aiCost(usable(t), prompts, measuredUsd());
      const due = planRuns({ tracking: usable({ ...t, on: true }), prompts, existing: store.existing(p.id, now() - 45 * DAY), now: now() });
      return { cost, due: due.specs.length, newCycle: due.newCycle, spentThisMonth: store.spent(p.id, now() - 30 * DAY) };
    },
    /**
     * What a client's KEYWORD runs cost as set (per cycle and a month, by platform) and what the next tick would queue. `kwOn` says the
     * switch; the cost is the price of switching it on, shown before it is. Spends nothing.
     */
    async keywordsPreview(clientId) {
      const snap = await vault.read(["project", "trackedKeyword"]);
      const p = snap?.tables.project?.find((x) => x?.id === clientId && !x.trashedAt && !x.deletedAt);
      if (!p) return null;
      const kws = keywordsOf(snap.tables, p.id);
      const t = { ...DEFAULT_TRACKING, ...(p.aiTracking ?? {}) };
      const cost = keywordCost(usableKeywords(t), kws, measuredUsd());
      const full = keywordCost(t, kws, measuredUsd());
      const due = keywordPlan({ tracking: usableKeywords({ ...t, keywords: true }), keywords: kws, existing: store.existing(p.id, now() - 45 * DAY), now: now() });
      return { on: keywordsOn(p.aiTracking), keywords: keywordPrompts(kws).length, platforms: keywordPlatformsOf(t), cost, needsPilot: full.needsPilot, due: due.specs.length, newCycle: due.newCycle };
    },
    /** Ask every keyword of one client now, a new cycle (the caller showed the cost and asked first). Needs the client's keyword switch ON. */
    async keywordsNow({ clientId }) {
      return tick({ clientId, keywordsOnly: true });
    },
    /** Run a client's prompts now: all of them (a new cycle) or a subset (manual runs). The caller shows the cost and asks first. */
    async runNow({ clientId, promptIds = null, platforms = null }) {
      return tick({ clientId, force: !promptIds && !platforms, promptIds, platforms });
    },
    /**
     * The cost pilot for Claude and Perplexity (their price is the provider's token cost, so it is MEASURED, not guessed): ten real calls
     * (five prompts each, the client's own first prompts), after which the real `money_spent` of each replaces the estimate and the two
     * platforms can be switched on. Without `confirm` it only says what it would do and the most it could cost. It does not need the
     * tracking switch (it is one explicit, confirmed action), is never planned by the schedule, and its runs are kept as kind "pilot" (posted though tracking is off; never part of a cycle).
     */
    async pilot({ clientId, confirm = false }) {
      const snap = await vault.read(["project"]);
      const p = snap?.tables.project?.find((x) => x?.id === clientId && !x.trashedAt && !x.deletedAt);
      if (!p) return null;
      const prices = store.measuredPrices();
      const platforms = PILOT_PLATFORMS.filter((id) => !prices[id]);
      const prompts = (p.aiPrompts ?? []).filter((x) => x.active !== false);
      const estimateUsd = +platforms.reduce((n, id) => n + PILOT_CALLS * (platformOf(id)?.usd ?? 0), 0).toFixed(4);
      const info = { platforms, calls: platforms.length * PILOT_CALLS, estimateUsd, alreadyMeasured: PILOT_PLATFORMS.filter((id) => prices[id]), prompts: prompts.length };
      if (!platforms.length) return { ...info, dryRun: !confirm, done: true };
      if (!prompts.length) return { ...info, dryRun: !confirm, blocked: "Save at least one prompt for this client first: the pilot asks the client's own prompts." };
      if (!confirm) return { ...info, dryRun: true };
      // One price check at a time: its answers are still on their way (or this very call is still running), and confirming again would buy ~$0.19 twice.
      if (pilotBusy || store.pilotPending()) return { ...info, dryRun: false, blocked: "A price check is already running: wait for its answers (a few minutes), then look at the prices again." };
      pilotBusy = true;
      try {
      const at = now();
      const runs = [];
      for (const platform of platforms) {
        for (let i = 0; i < PILOT_CALLS; i++) {
          const pr = prompts[i % prompts.length];
          runs.push({ id: runId(), client: p.id, promptId: pr.id, promptText: pr.text, promptKind: pr.kind, platform, sample: Math.floor(i / prompts.length) + 1, kind: "pilot", cycleAt: at });
        }
      }
      store.addRuns(runs, at);
      const run = await tick({ noPlan: true });
      return { ...info, dryRun: false, run };
      } finally {
        pilotBusy = false;
      }
    },
    /** What the monthly discovery would do and the most it could cost (spends nothing). */
    async mentionsPreview(clientId) {
      const snap = await vault.read(["project", "trackedKeyword"]);
      const p = snap?.tables.project?.find((x) => x?.id === clientId && !x.trashedAt && !x.deletedAt);
      if (!p) return null;
      const plan = mentionsPlan(p, snap.tables);
      return { requests: plan.requests, maxUsd: plan.maxUsd, domain: plan.domain, topics: plan.topics, lastPulledAt: store.lastMentionPull(p.id), on: !!p.aiTracking?.mentions };
    },
    /** Run the discovery for one client now, whatever its last pull (the caller showed the cost and asked first). Needs the client's discovery switch ON. */
    async mentionsNow(clientId) {
      const snap = await vault.read(["project", "trackedKeyword"]);
      const p = snap?.tables.project?.find((x) => x?.id === clientId && !x.trashedAt && !x.deletedAt);
      if (!p) return null;
      const run = { at: now(), costUsd: 0 };
      const r = await pullMentions(p, snap.tables, run);
      return { ...r, ...(run.error ? { error: run.error } : {}) };
    },
    status() {
      return { on: !!timer, ...state };
    },
    start({ firstAfterMs = 2 * MINUTE, everyMs = 5 * MINUTE } = {}) {
      const go = () => void tick().catch((e) => log.warn?.(`[ai] ${e?.message || e}`));
      setTimeout(go, firstAfterMs).unref?.();
      timer = setInterval(go, everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
