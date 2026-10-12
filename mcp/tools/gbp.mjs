// Google Business Profile (GBP) intelligence (docs/LOCAL-AND-AI-PLAN.md, phase L1): the Competitors → Business profiles tab.
//   gbp_compare        READ. The client's profile next to its main competitors', and a plain "what to fix" list with evidence.
//   gbp_reviews        READ. A business's stored reviews with the owner's replies, review velocity and reply rate.
//   gbp_changes        READ. Dated changes to the profiles (a category added, hours, rating drop, new post, a review burst).
//   set_gbp_tracking   WRITE. The per-client "GBP tracking" switch (OFF by default): daily profile snapshots, weekly reviews and posts.
//                      Switching on SPENDS: without confirm: true it only shows the monthly cost.
// The free half of the comparison comes from the map checks already stored; the paid half exists only once tracking is on.
import { z } from "zod";
import { normalizeTracking } from "../../src/lib/gbp/tracking.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { market } from "./competitors.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const q = (p) => encodeURIComponent(p.id);

/** A comparison row as Claude reads it: only what the data has. */
const rowOut = (r) => ({
  name: r.name,
  cid: r.cid,
  you: r.isYou,
  domain: r.domain,
  primaryCategory: r.primaryCategory ?? null,
  otherCategories: r.categories,
  rating: r.rating ?? null,
  reviews: r.reviews ?? null,
  photos: r.photos ?? null,
  claimed: r.claimed ?? null,
  hoursPerWeek: r.hoursPerWeek ?? null,
  mapKeywords: r.mapKeywords,
  bestMapPosition: r.bestMaps,
  source: r.source === "profile" ? `daily profile snapshot (${r.asOf})` : `map check (${iso(r.checkedAt)?.slice(0, 10)})`,
  ...(r.reviews30 != null ? { reviewsLast30Days: r.reviews30, reviewsLast90Days: r.reviews90, replyRate: r.replyRate, medianReplyHours: r.medianReplyHours, unansweredReviews: r.unanswered } : {}),
  ...(r.posts30 != null ? { postsLast30Days: r.posts30, lastPostAt: iso(r.lastPostAt) } : {}),
  ...(r.topics?.length ? { reviewTopics: r.topics.slice(0, 8) } : {}),
});

export function registerGbpTools(server) {
  server.registerTool(
    "gbp_compare",
    {
      title: "Business profile comparison",
      description:
        "Read-only. The client's Google Business Profile next to its main competitors' (the businesses in BOTH the organic and the map top 10, then the map pack's top few; at most 10): primary and extra categories, rating, reviews, photos, claimed, weekly opening hours, and where the client trails most competitors. Then \"what to fix\": plain items, each with its evidence (\"4 of 5 competitors list 'Paint protection film service' as a category; you don't\"). The numbers come from the stored map checks (free, dated). With GBP tracking on (set_gbp_tracking), daily profile snapshots, review pace and reply rate, unanswered reviews and posting pace are added; without it the paid items are simply absent, never guessed. Needs the client's map pack checks (set_maps_schedule).",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const g = await market(`gbp/compare?client=${q(p)}`);
      return json({
        project: projectRef(p),
        checkedAt: iso(g.table.checkedAt),
        ...(g.hasMaps ? {} : { note: "No map pack checks are stored for this client yet: switch them on with set_maps_schedule (about $0.0006 a check). The comparison is built from them." }),
        tracking: { on: g.tracking.on, businessesRead: g.trackedBusinesses.length, costOver30Days: g.cost },
        youTrailMostCompetitorsOn: Object.keys(g.table.trails),
        you: g.table.you ? rowOut(g.table.you) : null,
        competitors: g.table.competitors.map(rowOut),
        whatToFix: g.fixes,
      });
    }),
  );

  server.registerTool(
    "gbp_reviews",
    {
      title: "A business's reviews",
      description:
        "Read-only. The stored reviews of one business (default: the client's own), newest first, each with its rating, text, date and the owner's reply if any, plus the numbers: reviews in the last 30 and 90 days, reply rate, median hours to reply, unanswered count. `unansweredOnly: true` lists the reviews to reply to. Reviews exist only once GBP tracking (set_gbp_tracking) has read them: the first read is the newest 20 (or 200 with the one-off backfill), then weekly, so older reviews are not in the numbers (the result says how far back they go).",
      inputSchema: { project: PROJECT, cid: z.string().optional().describe("The business's Google cid (gbp_compare lists them). Default: the client's own listing."), unansweredOnly: z.boolean().optional(), limit: z.number().int().min(1).max(200).optional() },
    },
    guarded(async ({ project, cid, unansweredOnly, limit }) => {
      const p = await resolveProject(project);
      let id = cid;
      if (!id) {
        const g = await market(`gbp/compare?client=${q(p)}`);
        id = g.table.you?.cid;
        if (!id) throw new Error("The client's own listing isn't in the stored map checks yet, so there is no cid: pass cid (see gbp_compare) or run map checks first.");
      }
      const r = await market(`gbp/reviews?client=${q(p)}&cid=${encodeURIComponent(id)}${unansweredOnly ? "&unansweredOnly=1" : ""}&limit=${limit ?? 30}`);
      const s = r.stats;
      return json({
        project: projectRef(p),
        cid: id,
        stored: s.stored,
        ...(s.stored === 0 ? { note: "No reviews are stored for this business: GBP tracking is off, or has not read it yet (set_gbp_tracking)." } : { coverage: `reviews from ${iso(s.oldestAt)?.slice(0, 10)} to ${iso(s.newestAt)?.slice(0, 10)}` }),
        last30Days: s.last30,
        last90Days: s.last90,
        replyRate: s.replyRate,
        medianHoursToReply: s.medianReplyHours,
        unanswered: s.unanswered,
        byMonth: s.byMonth,
        reviews: r.reviews.map((x) => ({ at: iso(x.at), rating: x.rating, text: x.text, reviewer: x.reviewer, reply: x.ownerAnswer, repliedAt: iso(x.ownerAt) })),
      });
    }),
  );

  server.registerTool(
    "gbp_changes",
    {
      title: "Business profile changes",
      description:
        "Read-only. Dated changes found by GBP tracking in the client's and its competitors' profiles: a category added or removed, a changed name or hours, a photo jump, a rating drop, a burst of reviews, a new post. The same events appear in the Competitors → What changed log (serp_changes) beside the rank moves. Empty until tracking has read the same business on two different days.",
      inputSchema: { project: PROJECT, from: z.string().optional().describe("yyyy-mm-dd; default 90 days ago."), to: z.string().optional().describe("yyyy-mm-dd; default now.") },
    },
    guarded(async ({ project, from, to }) => {
      const p = await resolveProject(project);
      const f = from ? Date.parse(from) : Date.now() - 90 * 86_400_000;
      const t = to ? Date.parse(`${to}T23:59:59Z`) : Date.now();
      if (!Number.isFinite(f) || !Number.isFinite(t)) throw new Error("from and to must be dates (yyyy-mm-dd).");
      const log = await market(`changes?client=${q(p)}&from=${f}&to=${t}`);
      const items = log.days.flatMap((d) => d.events).filter((e) => String(e.kind).startsWith("gbp_"));
      return json({ project: projectRef(p), from: iso(f)?.slice(0, 10), to: iso(t)?.slice(0, 10), count: items.length, changes: items.map((e) => ({ day: e.day, business: e.who ?? null, kind: e.kind, severity: e.severity, summary: e.summary })) });
    }),
  );

  server.registerTool(
    "set_gbp_tracking",
    {
      title: "Switch a client's GBP tracking on or off",
      description:
        "The per-client \"GBP tracking\" switch (OFF for every client until the user turns it on). On: every day the server reads a profile snapshot of the client and its main competitors (DataForSEO Business Data, about $0.0015 each), weekly their newest reviews with the owner's replies (about $0.0015) and posts (about $0.002), inside the daily spend ceiling; changes become dated events. Switching on SPENDS: without confirm: true it returns only who would be read and the monthly cost (about $0.40 for six businesses). `backfill` also reads the last 200 reviews of each business once (about $0.09 for six). Off needs no confirm. Agree it with the user first.",
      inputSchema: {
        project: PROJECT,
        on: z.boolean(),
        reviews: z.boolean().optional().describe("Read reviews weekly (default true)."),
        posts: z.boolean().optional().describe("Read posts weekly (default true)."),
        backfill: z.boolean().optional().describe("Also read each business's last 200 reviews once (default false)."),
        confirm: z.boolean().optional().describe("Must be true to switch on."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, on, reviews, posts, backfill, confirm, dryRun }) => {
      const p0 = await resolveProject(project);
      const { tables } = await readTables(["project"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const cfg = normalizeTracking({ on, reviews, posts, backfill, since: p.gbpTracking?.since });
      const plan = await market(`gbp/plan?client=${q(p)}&reviews=${cfg.reviews ? 1 : 0}&posts=${cfg.posts ? 1 : 0}&backfill=${cfg.backfill ? 1 : 0}`);
      const cost = plan.cost;
      if (on && (!confirm || dryRun || !plan.hasMaps)) {
        return json({
          project: projectRef(p),
          dryRun: true,
          wrote: false,
          summary: !plan.hasMaps
            ? `${p.name} has no map pack checks stored yet, so there is no one to read: switch them on first (set_maps_schedule).`
            : `GBP tracking would read ${plan.businesses.length} business(es): about $${cost.usd} a month (profiles $${cost.profilesUsd}, reviews $${cost.reviewsUsd}, posts $${cost.postsUsd})${cfg.backfill ? `, plus $${cost.backfillUsd} once for the last 200 reviews of each` : ""}. This spends money: pass confirm: true to switch it on.`,
          businesses: plan.businesses.map((b) => ({ name: b.name, cid: b.cid, you: b.isYou })),
          costOver30Days: cost,
        });
      }
      const out = await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        if (!cur) throw new Error(`${p.name} was not found.`);
        const next = on ? { ...cfg, since: cur.gbpTracking?.on ? cur.gbpTracking.since ?? clock().now : clock().now } : { ...normalizeTracking(cur.gbpTracking), on: false };
        return { ops: [{ op: "put", table: "project", row: { ...cur, gbpTracking: next, updatedAt: clock().now, updatedBy: CLAUDE } }] };
      }, { dryRun });
      return json({ project: projectRef(p), ...writeReport(on ? `GBP tracking on: ${plan.businesses.length} business(es), about $${cost.usd} a month.` : "GBP tracking off.", out), costOver30Days: cost });
    }),
  );
}
