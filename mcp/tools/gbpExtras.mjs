// The Business Profile extras behind Local (server/gbpExtras*.mjs, docs/RANKLENS-BLUEPRINT.md → Local):
//   gbp_spam                 READ. Businesses in the client's Maps results that look fake: keyword-stuffed names, duplicate listings, virtual addresses,
//                            each with the evidence, the places it holds on the client's keywords and where the OWNER reports it. Claude never reports.
//   set_listing_not_spam     WRITE (free, owner's say-so, confirm: true). The "Not spam" mark: kept in a log, never deleted.
//   gbp_review_race          READ. The client against the top 3 on Maps: reviews a month over 12 months, rating trend, services and cities customers name,
//                            reply rate and time, the client's reviews waiting for a reply (and any draft).
//   save_review_reply_draft  WRITE (free). Keeps a drafted reply to one review for the owner to copy. Nothing is posted anywhere.
//   gbp_posts_photos         READ. Posts a month and photos added: the client against the top 3.
//   gbp_profile_checklist    READ. What the top 3 have on their Business Profile that the client's lacks, with the owner's ticks.
//   set_profile_checklist_item WRITE (free, owner's say-so, confirm: true). Tick a checklist line "done on Google" (kept, never deleted).
//   gbp_other_sites          READ. The reviews Google shows from other sites (Yelp, Facebook…), by site, for the client and the top 3.
//   gbp_extras_read          SPENDS. One paid read (review race, posts and photos, other sites). Without confirm: true it is only the price.
//   set_gbp_extras_switch    SPENDS monthly. The monthly switch of the review race or the posts and photos (OFF until the owner turns it on).
//                            Without confirm: true it is only the monthly price.
// Every paid call goes through the server's daily spend ceiling and the spend ledger; the reads reuse what GBP tracking and the Maps checks stored.
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { CONFIRM_TOKEN, QUOTE_FIRST_NOTE, confirmHeaders, quoteOf, tokenFields } from "../paidConfirm.mjs";

const enc = encodeURIComponent;
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);

/** One call to /api/gbpx; the body comes back with the status (the caller decides what a 4xx means). */
export async function gbpxCall(pathAndQuery, init) {
  const res = await authedFetch(`/api/gbpx/${pathAndQuery}`, init);
  const body = await res.json().catch(() => null);
  return { res, body };
}
/** A free read: any failure is an error with the server's own words. */
export async function gbpxRead(pathAndQuery) {
  const { res, body } = await gbpxCall(pathAndQuery);
  if (!res.ok || !body?.ok) throw new Error(`Business Profile extras: HTTP ${res.status}${body?.message ? ` — ${body.message}` : body?.code ? ` (${body.code})` : ""}`);
  return body;
}

const POLL_MS = () => Number(process.env.RANKLENS_GBPX_POLL_MS) || 5000;
const POLL_FOR_MS = () => Number(process.env.RANKLENS_GBPX_POLL_FOR_MS) || 8 * 60_000;
const FEATURE = z.enum(["reviews", "posts", "other-sites"]).describe('"reviews" = the review race (reviews of the client and the top 3), "posts" = posts and photos, "other-sites" = the reviews Google shows from other sites.');
const MONTHLY = z.enum(["reviews", "posts"]).describe('"reviews" = the review race, "posts" = posts and photos.');
const usd = (n) => (n == null ? null : `$${n < 0.01 ? n.toFixed(4) : n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`);

const planOut = (p) => ({
  feature: p.feature,
  label: p.label,
  businesses: p.items.map((i) => ({ name: i.name, cid: i.cid, action: i.action, ...(i.reason ? { reason: i.reason } : {}), reads: i.reads.map((r) => ({ kind: r.kind, ...(r.depth ? { depth: r.depth } : {}), costUsd: r.usd, ...(r.first ? { firstTimeThe12MonthHistory: true } : {}) })), costUsd: i.usd })),
  costUsd: p.usd,
  monthlyUsdOnceStarted: p.monthlyUsd,
  keyOnServer: p.keyOnServer,
  ...(p.blocked ? { blocked: p.blocked } : {}),
});

export function registerGbpExtrasTools(server) {
  server.registerTool(
    "gbp_spam",
    {
      title: "Fake and spam listings in the client's Maps results",
      description:
        'Read-only and free. Businesses in the client\'s Google Maps results (the stored Maps checks, map grid scans and the area businesses) that look fake: (1) a keyword-stuffed name: a service, city or sales word in the name that is not the brand, compared with the business\'s website domain and page title and with the city of its address; (2) a duplicate listing: the same phone, website or address on two listings (a chain\'s branches are told apart); (3) an address that looks virtual: a mailbox or PMB, a virtual-office or co-working address, one suite used by three unrelated businesses, an apartment or a residential street for a category that needs a shop. A listing with few photos only supports another sign (RankLens cannot see whether a photo shows the outside). Each finding has a level (likely / possible), the evidence in plain sentences, the places it holds on the client\'s keywords, its Google Maps link and Google\'s Business Redressal form. This is EVIDENCE for the owner: NEVER report, flag or contact Google about a listing yourself; give the owner the finding and the links and let them decide. A listing the owner marked "Not spam" stays in the list, marked (set_listing_not_spam).',
      inputSchema: { project: PROJECT, includeMarked: z.boolean().optional().describe('Also list the listings the owner marked "Not spam" (default true: they are shown, marked).'), limit: z.number().int().min(1).max(100).optional() },
    },
    guarded(async ({ project, includeMarked, limit }) => {
      const p = await resolveProject(project);
      const r = await gbpxRead(`spam?client=${enc(p.id)}`);
      const list = r.findings.filter((f) => includeMarked !== false || !f.notSpam).slice(0, limit ?? 40);
      return json({
        project: projectRef(p),
        label: "evidence-not-a-decision",
        checked: r.checked,
        sources: r.sources,
        counts: r.counts,
        ...(r.hasMaps ? {} : { note: "No Google Maps checks are stored for this client yet (set_maps_schedule), so there are no Maps results to look through." }),
        ...(r.titlesPending ? { note2: `${r.titlesPending} website titles are still to be fetched (free): read again in a minute for a fuller comparison.` } : {}),
        findings: list.map((f) => ({
          name: f.name,
          cid: f.cid,
          level: f.level,
          signs: f.flags.map((x) => ({ kind: x.kind, level: x.level, what: x.text, evidence: x.evidence, ...(x.partners?.length ? { alsoOn: x.partners.map((q) => q.name) } : {}) })),
          address: f.address,
          phone: f.phone,
          website: f.domain,
          category: f.category,
          photos: f.photos,
          holdsOnYourKeywords: f.positionsText,
          positions: f.positions,
          ...(f.grid.length ? { mapGrid: f.grid.map((g) => `top 3 at ${g.top3} of ${g.points} points for "${g.keyword}"`) } : {}),
          seenIn: f.seenIn,
          googleMapsListing: f.links.listing,
          reportForm: f.links.form,
          howToReport: f.links.how,
          notSpam: f.notSpam ? { markedOn: day(f.notSpam.at), note: f.notSpam.note } : null,
        })),
      });
    }),
  );

  server.registerTool(
    "set_listing_not_spam",
    {
      title: 'Mark a listing "Not spam" (or take the mark off)',
      description:
        'The owner\'s decision that a listing gbp_spam showed is fine. Use only on the owner\'s say-so, with confirm: true (without it, or with dryRun, nothing is written). Free. The mark is kept in a log and never deleted: taking it off adds a new row. The listing stays in gbp_spam, marked, and leaves its counts.',
      inputSchema: { project: PROJECT, cid: z.string().describe("The listing's Google cid (gbp_spam lists it)."), notSpam: z.boolean().describe('true = mark "Not spam"; false = take the mark off.'), name: z.string().optional(), note: z.string().max(500).optional().describe("Why (the owner's words)."), confirm: z.boolean().optional(), dryRun: DRY_RUN },
    },
    guarded(async ({ project, cid, notSpam, name, note, confirm, dryRun }) => {
      const p = await resolveProject(project);
      const state = notSpam ? "not_spam" : "cleared";
      if (!confirm || dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `Would ${notSpam ? 'mark' : "take the mark off"} listing ${cid}${name ? ` (${name})` : ""} ${notSpam ? "as Not spam" : "(no longer Not spam)"}. Pass confirm: true on the owner's say-so.` });
      const { res, body } = await gbpxCall(`spam/mark?client=${enc(p.id)}&cid=${enc(cid)}&state=${state}${name ? `&name=${enc(name)}` : ""}${note ? `&note=${enc(note)}` : ""}`, { method: "POST" });
      if (!res.ok || !body?.ok) throw new Error(body?.message || `Mark: HTTP ${res.status}`);
      return json({ project: projectRef(p), dryRun: false, wrote: true, cid, state, summary: notSpam ? `Marked ${cid} as Not spam (kept in a log, never deleted).` : `Took the Not spam mark off ${cid} (the log keeps both).` });
    }),
  );

  const rowOut = (r) => ({
    name: r.name,
    cid: r.cid,
    reviewsStored: r.stored,
    reviewsOnGoogle: r.total,
    rating: r.rating,
    readOn: r.readOn,
    storedSince: day(r.coverage.from),
    reachesBack12Months: r.coverage.reachesStart,
    reviewsLast12Months: r.last12,
    perMonth: r.perMonth,
    byMonth: r.months.map((m) => ({ month: m.month, reviews: m.count, avgRating: m.avgRating, ...(m.partial ? { partial: true } : {}) })),
    ratingTrend: { last3FullMonths: r.trend.recent, threeBefore: r.trend.before, change: r.trend.delta },
    replyRate: r.reply.rate,
    medianHoursToReply: r.reply.medianHours,
    unanswered: r.reply.unanswered,
    servicesNamedInReviews: r.services.filter((s) => s.reviews > 0).map((s) => ({ service: s.name, reviews: s.reviews })),
    citiesNamedInReviews: r.cities.filter((s) => s.reviews > 0).map((s) => ({ city: s.name, reviews: s.reviews })),
  });

  server.registerTool(
    "gbp_review_race",
    {
      title: "Review race: the client against the top 3 on Maps",
      description:
        "Read-only and free (it reads what is stored). The client against the 3 businesses that hold the top of its Google Maps results on its main keywords (named, with how many main keywords each is in the top 3 of): new reviews a month over 12 months, the rating trend (the last 3 full months against the 3 before), the services and cities customers name in their reviews matched against the client's services and target cities (and which ones rivals' customers name that the client's never do), the reply rate and median time to reply, and the client's reviews waiting for a reply with any draft kept. The stored reviews only reach back as far as they were read: `reachesBack12Months` false means earlier months are undercounted, not zero. Nothing stored for a business means the review race has not been read: gbp_extras_read feature \"reviews\" (shows its price first) or the monthly switch set_gbp_extras_switch buys it. To answer a review, write a reply in the owner's voice and keep it with save_review_reply_draft; the owner copies it. Never post or send a reply.",
      inputSchema: { project: PROJECT, cids: z.array(z.string()).max(10).optional().describe("Compare with these businesses instead of the automatic top 3 (their Google cids).") },
    },
    guarded(async ({ project, cids }) => {
      const p = await resolveProject(project);
      const r = await gbpxRead(`race?client=${enc(p.id)}${cids?.length ? `&cids=${enc(cids.join(","))}` : ""}`);
      return json({
        project: projectRef(p),
        ...(r.hasMaps ? {} : { note: "No Google Maps checks are stored for this client yet (set_maps_schedule), so there is nobody to compare it with." }),
        mainKeywordsUsed: r.mainKeywords,
        ...(r.mainKeywordsSet ? {} : { note2: "No keyword is marked a main (money) keyword, so every keyword with a Maps check was used." }),
        rivals: r.rivals.map((x) => ({ name: x.name, cid: x.cid, inTheTop3On: `${x.top3} of ${x.of} keywords`, inTheTop10On: `${x.top10} of ${x.of}`, averagePlace: x.avgRank })),
        headlines: r.lines,
        you: r.you ? rowOut(r.you) : null,
        rivalRows: r.rivalRows.map(rowOut),
        namedByRivalsCustomersNotYours: r.gaps.map((g) => ({ kind: g.kind, name: g.name, rivals: g.rivals })),
        servicesChecked: r.servicesChecked,
        citiesChecked: r.citiesChecked,
        ...(r.notRead.length ? { notReadYet: r.notRead.map((x) => x.name) } : {}),
        waitingForAReply: r.unanswered.map((u) => ({ reviewId: u.reviewId, rating: u.rating, date: day(u.at), reviewer: u.reviewer, text: u.text, draft: u.draft ? { state: u.draft.state, text: u.draft.text, by: u.draft.by } : null })),
        monthlySwitch: { on: r.switch.on, costWords: r.switch.costWords, lastReadOn: day(r.switch.lastOkAt) },
        nextReadWouldCost: usd(r.plan.usd),
        spentThisMonthOnTheseReads: usd(r.spentThisMonthUsd),
      });
    }),
  );

  server.registerTool(
    "save_review_reply_draft",
    {
      title: "Keep a drafted reply to a review",
      description:
        "Keeps the text of a reply YOU drafted to one of the client's reviews (gbp_review_race lists those waiting, with the owner's \"Draft a reply\" requests marked draft state \"wanted\"), for the owner to copy onto Google. Write it in the owner's voice: short, specific to what the customer said, thank by name when given, no promises of discounts, no invented facts, no keyword stuffing. NOTHING is posted or sent anywhere: this only stores the text. dryRun shows what would be stored. Free.",
      inputSchema: { project: PROJECT, reviewId: z.string().describe("The review's id (gbp_review_race → waitingForAReply)."), text: z.string().min(5).max(4000).describe("The reply, ready to paste."), cid: z.string().optional().describe("The client's own listing cid (default: found for you)."), dryRun: DRY_RUN },
    },
    guarded(async ({ project, reviewId, text, cid, dryRun }) => {
      const p = await resolveProject(project);
      if (dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, posted: false, summary: `Would keep a ${text.length}-character draft for review ${reviewId}. Nothing is posted.` });
      let own = cid;
      if (!own) {
        const race = await gbpxRead(`race?client=${enc(p.id)}`);
        own = race.you?.cid;
        if (!own) throw new Error("The client's own listing isn't in the stored Maps checks yet, so pass cid.");
      }
      const { res, body } = await gbpxCall(`draft?client=${enc(p.id)}&cid=${enc(own)}&review=${enc(reviewId)}&state=drafted`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, by: "claude" }) });
      if (!res.ok || !body?.ok) throw new Error(body?.message || `Draft: HTTP ${res.status}`);
      return json({ project: projectRef(p), dryRun: false, wrote: true, posted: false, summary: "Draft kept for the owner to copy. Nothing was posted." });
    }),
  );

  server.registerTool(
    "gbp_posts_photos",
    {
      title: "Competitors' Google posts and photos",
      description:
        'Read-only and free (it reads what is stored). Posts a month over 12 months and photos added, the client against the 3 businesses that hold the top of its Maps results on its main keywords, with plain headlines ("Rival posted 12 times in October, you 0"). Photos "added" is the change between two readings of the profile\'s photo count (daily snapshots from GBP tracking, this feature\'s monthly read, the Maps checks): with one reading it is only a count, and a span shorter than 30 days is said so. A business whose posts were never read is NOT "0 posts". Nothing stored means it has not been read: gbp_extras_read feature "posts" (price first) or set_gbp_extras_switch buys it.',
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const r = await gbpxRead(`posts?client=${enc(p.id)}`);
      const row = (x) => ({ name: x.name, cid: x.cid, postsRead: x.postsRead, postsReadOn: x.postsReadOn, postsStored: x.stored, postsThisMonth: x.thisMonth, postsLastMonth: x.lastMonth, postsLast30Days: x.last30, newestPost: iso(x.newestAt), postsByMonth: x.months.map((m) => ({ month: m.month, posts: m.count, ...(m.partial ? { partial: true } : {}) })), photosNow: x.photos.now, photosAddedOverDays: x.photos.added == null ? null : { added: x.photos.added, days: x.photos.days, ...(x.photos.partial ? { shorterThan30DaysOfReadings: true } : {}) }, photoReadings: x.photos.readings });
      return json({ project: projectRef(p), ...(r.hasMaps ? {} : { note: "No Google Maps checks are stored for this client yet (set_maps_schedule)." }), mainKeywordsUsed: r.mainKeywords, rivals: r.rivals, headlines: r.lines, you: r.you ? row(r.you) : null, rivalRows: r.rivalRows.map(row), monthlySwitch: { on: r.switch.on, costWords: r.switch.costWords, lastReadOn: day(r.switch.lastOkAt) }, nextReadWouldCost: usd(r.plan.usd), spentThisMonthOnTheseReads: usd(r.spentThisMonthUsd) });
    }),
  );

  server.registerTool(
    "gbp_profile_checklist",
    {
      title: "Profile gap against the top 3: the checklist",
      description:
        "Read-only and free (it reads what is stored). What the 3 businesses holding the top of the client's Maps results on its main keywords have on their Google Business Profile that the client's lacks, as a checklist: main and extra categories, services, attributes, photo count, opening hours filled in, description length, products. Each line has the evidence (who has it, read on which day), what the data says of the client (have / lacks / unknown) and the owner's tick (the owner ticks a line \"done on Google\"; kept per client). Products are NOT in DataForSEO's profile read: that line is always \"look on Google\". Services, attributes and descriptions need profiles that were read (GBP tracking, or gbp_extras_read feature \"posts\"); a line that can't be known is `unknown`, never \"lacks\". RankLens and Claude never change a profile. Use this to tell the owner what to change, in their words.",
      inputSchema: { project: PROJECT, openOnly: z.boolean().optional().describe("Only the lines still open (default: all).") },
    },
    guarded(async ({ project, openOnly }) => {
      const p = await resolveProject(project);
      const r = await gbpxRead(`checklist?client=${enc(p.id)}`);
      return json({
        project: projectRef(p),
        ...(r.hasMaps ? {} : { note: "No Google Maps checks are stored for this client yet (set_maps_schedule)." }),
        mainKeywordsUsed: r.mainKeywords,
        top3: r.rivals.map((x) => ({ name: x.name, profileReadOn: x.readOn })),
        ...(r.notRead.length ? { profilesNeverRead: r.notRead.map((x) => x.name) } : {}),
        summary: r.summary,
        notes: r.notes,
        lines: r.items.filter((i) => !openOnly || i.state === "open").map((i) => ({ key: i.key, group: i.group, line: i.label, detail: i.detail, evidence: i.evidence, count: i.count, ofRivals: i.of, clientHas: i.status === "have" ? true : i.status === "lacks" ? false : null, ownerTicked: i.ticked, state: i.state, ...(i.notSeenYet ? { tickedButNotSeenYet: true } : {}) })),
        rivalListings: r.rivalLinks,
        readTheProfilesCosts: usd(r.plan.usd),
      });
    }),
  );

  server.registerTool(
    "set_profile_checklist_item",
    {
      title: "Tick (or untick) a profile checklist line",
      description:
        'The owner\'s tick: "done on Google". Use only on the owner\'s say-so, with confirm: true (without it, or with dryRun, nothing is written). Free. Kept in a log per client and never deleted: unticking adds a new row. The next profile read confirms it; until then the line shows "ticked, not seen yet".',
      inputSchema: { project: PROJECT, key: z.string().describe("The line's key (gbp_profile_checklist → lines[].key)."), done: z.boolean(), confirm: z.boolean().optional(), dryRun: DRY_RUN },
    },
    guarded(async ({ project, key, done, confirm, dryRun }) => {
      const p = await resolveProject(project);
      if (!confirm || dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `Would ${done ? "tick" : "untick"} "${key}". Pass confirm: true on the owner's say-so.` });
      const { res, body } = await gbpxCall(`checklist/tick?client=${enc(p.id)}&key=${enc(key)}&ticked=${done ? 1 : 0}`, { method: "POST" });
      if (!res.ok || !body?.ok) throw new Error(body?.message || `Tick: HTTP ${res.status}`);
      return json({ project: projectRef(p), dryRun: false, wrote: true, key, ticked: done });
    }),
  );

  server.registerTool(
    "gbp_other_sites",
    {
      title: "Reviews from other sites on the Google profile",
      description:
        'Read-only and free (it reads what is stored). The reviews Google shows on a business\'s profile that were written on other sites (Yelp, Facebook, Tripadvisor, Trustpilot…), counted by site with the average rating and the newest date, for the client and the 3 businesses holding the top of its Maps results; Google\'s own reviews are counted apart. It comes from DataForSEO extended_reviews: one paid read, about $0.003 a business (gbp_extras_read feature "other-sites" shows the price first). Nothing stored means it has not been read.',
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const r = await gbpxRead(`othersites?client=${enc(p.id)}`);
      return json({
        project: projectRef(p),
        ...(r.hasMaps ? {} : { note: "No Google Maps checks are stored for this client yet (set_maps_schedule)." }),
        sites: r.sites,
        headlines: r.lines,
        businesses: r.rows.map((x) => ({ name: x.name, cid: x.cid, you: x.isYou, readOn: day(x.readAt), reviewsFromOtherSites: x.other, googleReviewsThatCameWithThem: x.google, bySite: x.sites.map((s) => ({ site: s.site, reviews: s.count, avgRating: s.avgRating, newest: day(s.newestAt) })) })),
        readWouldCost: usd(r.plan.usd),
      });
    }),
  );

  server.registerTool(
    "gbp_extras_read",
    {
      title: "Buy a Business Profile read (price first)",
      description:
        'SPENDS DataForSEO money, only on the owner\'s yes. Without confirm: true it is only the PRICE: nothing is called, stored or reserved; say the cost to the owner first. feature "reviews": the reviews of the client and the top 3 (the 12-month history once per business, about $0.02 each, then 60 a month); "posts": each one\'s profile (photo count, services, attributes, description) and posts; "other-sites": the reviews Google shows from other sites. A business read in the last 25 days (by GBP tracking or anything) is skipped, so nothing is bought twice. Every read goes through the daily spend ceiling and the spend ledger; at the ceiling it stops and keeps what it has. Standard queue: it can take several minutes; a read still going is followed for a while, then say so (do not start it twice). The price comes with a confirmToken (the server signs it into the quote); confirm: true must pass it back, or nothing is bought.',
      inputSchema: { project: PROJECT, feature: FEATURE, confirm: z.boolean().optional().describe("Must be true, on the owner's yes, to spend. Without it this is only the price."), confirmToken: CONFIRM_TOKEN, cids: z.array(z.string()).max(10).optional().describe("Read these businesses instead of the automatic top 3.") },
    },
    guarded(async ({ project, feature, confirm, confirmToken, cids }) => {
      const p = await resolveProject(project);
      const qs = `client=${enc(p.id)}&feature=${feature}${cids?.length ? `&cids=${enc(cids.join(","))}` : ""}`;
      // The price (and, from the MCP, the server's quote) comes from the dry run: also fetched when confirm: true came without the token.
      if (!confirm || !confirmToken) {
        const { res, body } = await gbpxCall(`pull?${qs}`, { method: "POST" });
        if (!res.ok || !body?.ok) throw new Error(`Business Profile extras: HTTP ${res.status}${body?.message ? ` — ${body.message}` : ""}`);
        if (!confirm || quoteOf(body)) return json({ project: projectRef(p), dryRun: true, wrote: false, summary: body.blocked ? `Can't read yet: ${body.blocked}` : `Would read ${body.reading} of ${body.businesses} business(es): ${usd(body.usd)}${body.monthlyUsd ? ` (${usd(body.monthlyUsd)} a month once started)` : ""}. Say the cost to the owner and pass confirm: true and the confirmToken on their yes.${confirm ? ` ${QUOTE_FIRST_NOTE}` : ""}`, plan: planOut(body), ...tokenFields(body) });
      }
      const first = await gbpxCall(`pull?${qs}&confirm=1`, { method: "POST", headers: confirmHeaders(confirmToken) });
      let { res, body } = first;
      if (res.status === 202 && body?.started) {
        const until = Date.now() + POLL_FOR_MS();
        let job = body.job;
        while (job && !job.done && Date.now() < until) {
          await new Promise((r) => setTimeout(r, POLL_MS()));
          job = (await gbpxRead(`job?client=${enc(p.id)}&feature=${feature}`)).job;
        }
        if (!job?.done) return json({ project: projectRef(p), dryRun: false, summary: "The read is still running on the server (DataForSEO's standard queue takes minutes). Read the stored data again in a few minutes; do not start it twice.", still: job ?? null });
        if (job.error) throw new Error(job.error);
        body = job.result;
        res = { ok: body?.ok !== false, status: 200 };
      }
      if (!body) throw new Error(`Business Profile extras: HTTP ${res.status}`);
      if (res.status === 409) throw new Error(body.message || "A read of this for this client is already running.");
      if (body.ok === false && !body.reads?.length) throw new Error(body.message || body.stopped || `Business Profile extras: HTTP ${res.status}`);
      const done = (body.reads ?? []).filter((r) => r.ok);
      return json({ project: projectRef(p), dryRun: false, wrote: done.length > 0, summary: `Read ${done.length} of ${(body.reads ?? []).length} read(s), spent ${usd(body.spentUsd ?? 0)} (what DataForSEO charged).${body.stopped ? ` Stopped early: ${body.stopped}` : ""}`, reads: (body.reads ?? []).map((r) => ({ name: r.name, kind: r.kind, ok: r.ok, ...(r.error ? { error: r.error } : { stored: r.stored, costUsd: r.usd }) })), ...(body.stopped ? { stopped: body.stopped } : {}) });
    }),
  );

  server.registerTool(
    "set_gbp_extras_switch",
    {
      title: "Switch the review race or the posts and photos monthly read on or off",
      description:
        'The per-client monthly switch (OFF for every client until the owner turns it on) of the review race ("reviews") or of the posts and photos ("posts"): once a month the server reads the client and the 3 businesses holding the top of its Maps results (reviews: the 12-month history once per business, then 60 a month, about $0.004 a business; posts and photos: the profile and 30 posts, about $0.005 a business). A business read lately by GBP tracking is skipped. SPENDS: without confirm: true (or with dryRun) it only shows the monthly price and writes nothing; say it to the owner and switch on only on their yes. Off is immediate. Each pass goes through the daily spend ceiling. The monthly price comes with a confirmToken (the server signs it into the quote); switching on needs confirm: true and that token.',
      inputSchema: { project: PROJECT, feature: MONTHLY, on: z.boolean(), confirm: z.boolean().optional().describe("Must be true, on the owner's yes, to switch on."), confirmToken: CONFIRM_TOKEN, dryRun: DRY_RUN },
    },
    guarded(async ({ project, feature, on, confirm, confirmToken, dryRun }) => {
      const p = await resolveProject(project);
      const wantGo = on && confirm && !dryRun;
      // confirm: true without the token: the server's quote first (a dry run); nothing is switched on.
      const go = wantGo && confirmToken ? "&confirm=1" : "";
      let { res, body } = await gbpxCall(`switch?client=${enc(p.id)}&feature=${feature}&on=${on ? 1 : 0}${go}`, { method: "POST", ...(go ? { headers: confirmHeaders(confirmToken) } : {}) });
      // Nothing was quoted (a price of nothing): there is no token to wait for, and the confirmed call goes on.
      if (wantGo && !confirmToken && body?.dryRun && !quoteOf(body)) ({ res, body } = await gbpxCall(`switch?client=${enc(p.id)}&feature=${feature}&on=1&confirm=1`, { method: "POST" }));
      if (wantGo && !confirmToken && body?.dryRun && quoteOf(body)) return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `The ${body.label} read would cover ${body.businesses} businesses ${body.costWords}. ${QUOTE_FIRST_NOTE}`, monthlyUsd: body.monthlyUsd, firstExtraUsd: body.firstExtraUsd, nextReadUsd: body.nextReadUsd, ...tokenFields(body) });
      if (!body || (res.status >= 500 && !body.ok)) throw new Error(`Switch: HTTP ${res.status}${body?.message ? ` — ${body.message}` : ""}`);
      if (body.ok === false) return json({ project: projectRef(p), wrote: false, code: body.code, summary: body.message ?? "Not switched on." });
      if (body.dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, summary: body.blocked ? `Can't switch on yet: ${body.blocked}` : `The ${body.label} read would cover ${body.businesses} businesses ${body.costWords}${body.firstExtraUsd ? `, plus ${usd(body.firstExtraUsd)} once for the first read's 12-month history` : ""}. Say it to the owner; switch on only with confirm: true and the confirmToken on their yes.`, monthlyUsd: body.monthlyUsd, firstExtraUsd: body.firstExtraUsd, nextReadUsd: body.nextReadUsd, ...tokenFields(body) });
      return json({ project: projectRef(p), dryRun: false, wrote: true, summary: on ? `${body.label ?? feature} monthly read on: ${body.costWords}.` : `${feature === "reviews" ? "Review race" : "Posts and photos"} monthly read off.`, switch: body.switch });
    }),
  );
}
