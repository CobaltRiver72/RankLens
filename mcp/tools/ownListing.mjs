// The client's own Google listing against what RankLens has saved (the Client page's "Fill from your Google listing").
//   listing_vs_saved    READ. The hours and primary category Google shows for the client (read by the daily Google Maps checks: free)
//                       next to the saved ones, day by day, with every difference flagged.
//   fill_from_listing   WRITE (dryRun first). Copies the listing's hours and/or primary category into the client's record. Saved hours
//                       that DIFFER are never replaced silently: refused unless replaceDifferent: true, which is for after the user has
//                       seen the comparison and said Google's is right. The app does the same (a warning and a side-by-side first).
import { z } from "zod";
import { categoriesSeen, compareHours, ownListingOf } from "../../src/lib/client/ownListing.ts";
import { CLAUDE, clock, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, EVIDENCE, PROJECT, forgetProjects, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { mapIdentity, market } from "./competitors.mjs";
import { cleanFacts, mergeFacts } from "./clients.mjs";

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

async function readListing(p) {
  const checks = (await market(`latest?client=${encodeURIComponent(p.id)}&items=40&kind=maps`).catch(() => ({ checks: [] }))).checks ?? [];
  const id = mapIdentity(p);
  const own = ownListingOf(checks, { domain: id.domain ?? "", names: id.names, cid: id.cid });
  return { own, suggestions: categoriesSeen(checks).slice(0, 20), checks: checks.length };
}

function compare(p, own) {
  const b = p.business ?? {};
  const hours = own?.hours ? compareHours(b.hours, own.hours) : null;
  const saved = b.gbpPrimaryCategory ?? null;
  const category = own?.category
    ? { saved, google: own.category, same: (saved ?? "").toLowerCase() === own.category.toLowerCase(), empty: !saved }
    : null;
  return { hours, category };
}

export function registerOwnListingTools(server) {
  server.registerTool(
    "listing_vs_saved",
    {
      title: "Client's Google listing vs RankLens",
      description:
        "Read-only, free. The opening hours and primary category Google shows on the client's own listing (found in the newest Google Maps checks by its confirmed listing id, website or profile name) next to what the client's record saves: hours day by day ('09:00–17:00', 'Closed', '—' for nothing), which days differ, and whether the category differs. Also the additional categories saved and the categories nearby businesses use (suggestions). When something differs, show the user both and ask which is right before fill_from_listing: Google's listing can be wrong too. Empty when the client has no Google Maps checks (set_maps_schedule) or its listing is in none of them.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const { own, suggestions, checks } = await readListing(p);
      if (!own)
        return json({
          project: projectRef(p),
          listing: null,
          note: checks ? "The client's own listing is not in its newest Google Maps checks (confirm its pin, or check its Business Profile name)." : "No Google Maps checks yet: switch them on with set_maps_schedule (the user agrees the cost).",
        });
      const c = compare(p, own);
      const b = p.business ?? {};
      return json({
        project: projectRef(p),
        listing: { title: own.title, category: own.category, categoryShown: own.categoryShown ? `${own.categoryShown.times} of ${own.categoryShown.of} checks` : null, categoryNote: "Google shows the category that fits the search; this is the one it shows most often. The others it showed are in additionalCategories.", additionalCategories: own.additionalCategories, readOn: day(own.checkedAt), source: "the client's own row in a Google Maps check" },
        hours: c.hours ? { nothingSaved: c.hours.empty, differs: c.hours.differs, differentDays: c.hours.differentDays, days: c.hours.days } : { note: "Google shows no hours for this listing." },
        primaryCategory: c.category,
        additionalCategoriesSaved: b.gbpAdditionalCategories ?? [],
        additionalCategoriesOnGoogleNotSaved: own.additionalCategories.filter((x) => !(b.gbpAdditionalCategories ?? []).some((y) => y.toLowerCase() === x.toLowerCase())),
        categoriesNearby: suggestions,
        ...(c.hours?.differs || (c.category && !c.category.same && !c.category.empty)
          ? { warning: "RankLens and Google's listing disagree. Show the user both and ask which is right: fix the Google listing, or fill_from_listing with replaceDifferent: true." }
          : {}),
      });
    }),
  );

  server.registerTool(
    "fill_from_listing",
    {
      title: "Fill hours / category from the Google listing",
      description:
        "Write (dryRun: true first, show the user, run it only on their yes). Copies what the client's own Google listing shows (read free from the newest Google Maps checks) into its record: `hours` (the whole week) and/or `primaryCategory`. Nothing saved yet: filled. Already the same: nothing to do. Saved and DIFFERENT: refused, with the day-by-day comparison, unless replaceDifferent: true, which is only for after the user has seen that comparison and said Google's is right. The result shows before → after.",
      inputSchema: {
        project: PROJECT,
        fields: z.array(z.enum(["hours", "primaryCategory"])).min(1).optional().describe('What to fill (default both): "hours", "primaryCategory".'),
        replaceDifferent: z.boolean().optional().describe("Replace saved values that differ from Google's. Only after the user saw listing_vs_saved and chose Google's."),
        dryRun: DRY_RUN,
        evidence: EVIDENCE,
      },
    },
    guarded(async ({ project, fields = ["hours", "primaryCategory"], replaceDifferent = false, dryRun, evidence }) => {
      const p = await resolveProject(project);
      const { own } = await readListing(p);
      if (!own) throw new Error("The client's own listing is not in its newest Google Maps checks, so there is nothing to fill from. Nothing was written.");
      const c = compare(p, own);
      const patch = {};
      const skipped = [];
      if (fields.includes("hours")) {
        if (!c.hours) skipped.push("hours: Google shows no hours for this listing");
        else if (!c.hours.empty && !c.hours.differs) skipped.push("hours: already the same as Google's");
        else if (c.hours.differs && !replaceDifferent)
          throw new Error(
            `The saved hours differ from Google's on ${c.hours.differentDays.join(", ")} (${c.hours.days.filter((d) => !d.same).map((d) => `${d.day}: RankLens ${d.saved}, Google ${d.google}`).join("; ")}). Show the user both and ask which is right; pass replaceDifferent: true only if they choose Google's. Nothing was written.`,
          );
        else patch.hours = own.hours;
      }
      if (fields.includes("primaryCategory")) {
        if (!c.category) skipped.push("primaryCategory: Google shows no category for this listing");
        else if (c.category.same) skipped.push("primaryCategory: already the same as Google's");
        else if (!c.category.empty && !replaceDifferent)
          throw new Error(`The saved primary category is "${c.category.saved}", Google shows "${c.category.google}". Ask the user which is right; pass replaceDifferent: true only if they choose Google's. Nothing was written.`);
        else patch.gbpPrimaryCategory = own.category;
      }
      if (!Object.keys(patch).length) return json({ project: projectRef(p), ...writeReport("Nothing to change: the record already matches Google's listing.", { dryRun: !!dryRun }), skipped });
      const clean = cleanFacts("business", patch);
      const ck = clock();
      let changes = [];
      const out = await writeTables(
        ["project"],
        (t) => {
          const cur = (t.project || []).find((x) => x.id === p.id);
          if (!cur) throw new Error("The client is gone.");
          if (cur.trashedAt) throw new Error(`${cur.name} is in the trash. Restore it in the app first.`);
          changes = Object.entries(clean).map(([k, v]) => ({ field: `business.${k}`, before: cur.business?.[k] ?? null, after: v }));
          return { ops: [{ op: "put", table: "project", row: { ...cur, business: mergeFacts(cur.business, clean), updatedAt: ck.now, updatedBy: CLAUDE } }] };
        },
        { dryRun },
      );
      forgetProjects();
      const what = changes.map((x) => x.field).join(", ");
      return json({
        project: projectRef(p),
        ...writeReport(dryRun ? `Would fill ${what} from Google's listing (read ${day(own.checkedAt)}).` : `Filled ${what} from Google's listing (read ${day(own.checkedAt)}).`, { ...out, changes }),
        ...(skipped.length ? { skipped } : {}),
        ...(evidence ? { evidence } : {}),
      });
    }),
  );
}
