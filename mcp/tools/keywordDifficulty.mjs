// Keyword difficulty (2026-10-21): how hard it is to reach Google's top 10 for a keyword, 0–100 (easy / medium / hard), from DataForSEO Labs
// (bulk_keyword_difficulty, the default) or Ahrefs (keywords-explorer overview). The numbers are stored per client and keyword with the day they
// were read, and reused for 30 days.
//   keyword_difficulty   READ what is stored. With pull: true it is a DRY RUN (what would be read and what it costs) unless confirm: true, which SPENDS.
// Rules and prices: src/lib/difficulty/difficulty.ts; the paid read and the spend ceiling: server/keywordDifficulty.mjs (via /api/market/difficulty*).
import { z } from "zod";
import { DIFFICULTY_SOURCES, REUSE_DAYS, difficultyWord, keyOf } from "../../src/lib/difficulty/difficulty.ts";
import { readTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { market } from "./competitors.mjs";
import { CONFIRM_TOKEN, QUOTE_FIRST_NOTE, confirmHeaders, quoteFirst, tokenFields } from "../paidConfirm.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const q = (p) => encodeURIComponent(p.id);

export function registerKeywordDifficultyTools(server) {
  server.registerTool(
    "keyword_difficulty",
    {
      title: "Keyword difficulty (0–100)",
      description:
        "Keyword difficulty, 0–100 (0–29 easy, 30–59 medium, 60–100 hard): how hard it is to reach Google's top 10 for the keyword. READS what RankLens has stored per keyword: the newest number, its word, the source (DataForSEO Labs or Ahrefs) and the day it was read, and bySource with each source's own number when both have read it (they are kept side by side, never one replacing the other). A stored number is reused for 30 days. Pass `keywords` to read some; by default it reads the client's Game Plan keywords and tracked keywords. With `pull: true` it is a DRY RUN: it says how many keywords are due (none stored, older than 30 days, another source, or all with `force`), the price (DataForSEO: $0.012 a request of up to 1,000 keywords + $0.00012 a keyword; Ahrefs: about 11 API units a keyword, at least 50 a request) and what would be reused, and writes nothing. It reads and SPENDS only with `pull: true` AND `confirm: true`, through the server's daily spend ceiling and the spend ledger; say the price to the user first. The dry run carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is read. The owner picks the source (`source`, default dataforseo). Nothing runs on a schedule. The same numbers are the Difficulty column on Search Console keywords and the Game Plan.",
      inputSchema: {
        project: PROJECT,
        keywords: z.array(z.string()).max(5000).optional().describe("The keywords to read or price. Default: the client's Game Plan keywords and active tracked keywords."),
        source: z.enum(DIFFICULTY_SOURCES).optional().describe("Where a pull reads from: dataforseo (default, DataForSEO Labs bulk_keyword_difficulty) or ahrefs (keywords-explorer/overview)."),
        pull: z.boolean().optional().describe("Read new numbers. A dry run (the plan and the price) unless confirm is true."),
        force: z.boolean().optional().describe("With pull: read again even the numbers read in the last 30 days."),
        confirm: z.boolean().optional().describe("Must be true, with pull, to spend."),
        confirmToken: CONFIRM_TOKEN,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, keywords, source, pull, force, confirm, confirmToken, dryRun }) => {
      const p = await resolveProject(project);
      let asked = keywords?.map((k) => String(k)) ?? null;
      if (!asked) {
        const { tables } = await readTables(["gamePlanItem", "trackedKeyword"]);
        asked = [
          ...(tables.gamePlanItem || []).filter((g) => g.projectId === p.id && g.kind === "keyword" && !g.archivedAt).map((g) => g.value),
          ...(tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active").map((k) => k.query),
        ];
      }
      const wanted = [...new Set(asked.map(keyOf).filter(Boolean))];
      let pulled = null;
      if (pull) {
        if (!wanted.length) throw new Error("There are no keywords to read: pass keywords, or add keywords to the Game Plan or track some.");
        const base = `difficulty/pull?client=${q(p)}${source ? `&source=${source}` : ""}${force ? "&force=1" : ""}`;
        const body = JSON.stringify({ keywords: wanted });
        const init = { method: "POST", headers: { "content-type": "application/json" }, body };
        // The server prices the pull itself and signs the price into a confirmToken (the dry run carries it); the paid call must send it back.
        const plan = !confirm || dryRun || !confirmToken ? await market(base, init) : null;
        if (plan && (!confirm || dryRun || quoteFirst({ confirm, confirmToken }, plan))) {
          return json({
            project: projectRef(p),
            dryRun: true,
            wrote: false,
            summary: `${plan.due} of ${plan.asked} keyword(s) to read from ${plan.source}: ${plan.estimate.label}. ${plan.reused} already read in the last ${REUSE_DAYS} days. This spends money: pass confirm: true and the confirmToken to read them (say the price to the user first).${confirm && !dryRun ? ` ${QUOTE_FIRST_NOTE}` : ""}`,
            plan: { source: plan.source, asked: plan.asked, due: plan.due, reused: plan.reused, estimate: plan.estimate, sourcesWithKeys: plan.available },
            ...tokenFields(plan),
          });
        }
        pulled = await market(`${base}&confirm=1`, { ...init, headers: { ...init.headers, ...confirmHeaders(confirmToken) } });
      }
      const r = await market(`difficulty?client=${q(p)}`);
      // A keyword read by both sources has two rows: the newest is the headline number, and bySource keeps each (they measure differently).
      const have = new Map();
      const perSource = new Map();
      for (const x of r.rows) {
        const k = keyOf(x.keyword);
        const prev = have.get(k);
        if (!prev || (x.readAt ?? 0) > (prev.readAt ?? 0)) have.set(k, x);
        perSource.set(k, { ...(perSource.get(k) ?? {}), [x.source]: { difficulty: x.difficulty, word: x.word ?? difficultyWord(x.difficulty), readAt: iso(x.readAt) } });
      }
      const rows = wanted.map((k) => have.get(k) ?? { keyword: k, difficulty: null, word: null, source: null, readAt: null, notRead: true });
      rows.sort((a, b) => (b.difficulty ?? -1) - (a.difficulty ?? -1) || a.keyword.localeCompare(b.keyword));
      return json({
        project: projectRef(p),
        reuseDays: r.reuseDays,
        sourcesWithKeys: r.available,
        ...(pulled
          ? { pulled: { source: pulled.source, read: pulled.read ?? 0, withNumber: pulled.withNumber ?? 0, reused: pulled.reused, requests: pulled.requests ?? 0, spent: pulled.spent, ...(pulled.stopped ? { stopped: pulled.stopped, left: pulled.left } : {}), ...(pulled.note ? { note: pulled.note } : {}) } }
          : {}),
        count: rows.length,
        read: rows.filter((x) => x.difficulty != null).length,
        notRead: rows.filter((x) => x.notRead).length,
        keywords: rows.map((x) => ({ keyword: x.keyword, difficulty: x.difficulty, word: x.word ?? difficultyWord(x.difficulty), source: x.source, readAt: iso(x.readAt), ...(perSource.get(keyOf(x.keyword)) ? { bySource: perSource.get(keyOf(x.keyword)) } : {}), ...(x.notRead ? { notRead: true } : {}) })),
        ...(rows.some((x) => x.notRead) ? { next: "Some keywords have no number yet: keyword_difficulty with pull: true shows the price (a dry run); confirm: true reads them." } : {}),
      });
    }),
  );
}
