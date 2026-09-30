// Google's ranking updates, fleet-wide (src/lib/placement/googleUpdates.ts):
// the built-in list read from Google's Search Status Dashboard, plus any added
// later. Never guessed — adding one needs Google's own page as the source.
import { z } from "zod";
import { allGoogleUpdates, googleUpdatesInRange, GOOGLE_UPDATE_SOURCE_RE } from "../../src/lib/placement/googleUpdates.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DAY, DRY_RUN, guarded, json, writeReport } from "../toolkit.mjs";

/** Every update (built-in + table), newest first; optionally only those overlapping [start, end]. */
export async function googleUpdates({ start, end } = {}) {
  const { tables } = await readTables(["googleUpdate"]);
  const all = allGoogleUpdates(tables.googleUpdate || []);
  return start || end ? googleUpdatesInRange(all, start ?? "0000-01-01", end ?? "9999-12-31") : all;
}

export function registerGoogleUpdateTools(server) {
  server.registerTool(
    "list_google_updates",
    {
      title: "Google updates",
      description:
        "Google's ranking updates (core, spam, Discover…) with their rollout start and end, each with its Google Search Status Dashboard page. Fleet-wide. With start/end, only those whose rollout overlaps the window — what to list beside a before/after as 'what else happened'.",
      inputSchema: { start: DAY.optional(), end: DAY.optional() },
    },
    guarded(async ({ start, end }) => {
      const updates = await googleUpdates({ start, end });
      return json({ window: start || end ? { start: start ?? null, end: end ?? null } : null, total: updates.length, updates });
    }),
  );

  server.registerTool(
    "add_google_update",
    {
      title: "Add a Google update",
      description:
        "Record a Google ranking update announced after RankLens's built-in list, or correct one (same name: a later end date). The source must be Google's own page (status.search.google.com or developers.google.com/search) — never a third-party report, never a guess. Use dryRun first.",
      inputSchema: {
        name: z.string().min(3).max(120).describe('As Google names it, e.g. "October 2026 core update".'),
        date: DAY.describe("Rollout start, as Google reported it."),
        endDate: DAY.optional().describe("Rollout complete, when Google has said so."),
        sourceUrl: z.string().url(),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ name, date, endDate, sourceUrl, dryRun }) => {
      if (!GOOGLE_UPDATE_SOURCE_RE.test(sourceUrl)) throw new Error("The source must be Google's own page: https://status.search.google.com/… or https://developers.google.com/search/…");
      if (endDate && endDate < date) throw new Error("endDate is before date.");
      const id = `gu-${date}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`.slice(0, 120);
      const out = await writeTables(
        ["googleUpdate"],
        (t) => {
          const cur = (t.googleUpdate || []).find((x) => x.name?.trim().toLowerCase() === name.trim().toLowerCase());
          const { now } = clock();
          const row = { ...(cur ?? { id, createdAt: now, createdBy: CLAUDE }), name, date, ...(endDate ? { endDate } : {}), sourceUrl, updatedAt: now, updatedBy: CLAUDE, evidence: sourceUrl };
          return { ops: [{ op: "put", table: "googleUpdate", row }] };
        },
        { dryRun },
      );
      return json(writeReport(`${dryRun ? "Would record" : "Recorded"} ${name} (${date}${endDate ? ` → ${endDate}` : ", still rolling out"}).`, out));
    }),
  );
}
