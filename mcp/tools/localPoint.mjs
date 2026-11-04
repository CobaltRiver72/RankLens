// Where rankings are checked from (docs/LOCAL-AND-AI-PLAN.md, phase L0).
//   set_home_point          WRITE (dry run first). Suggest the shop's pin for a client: from its own Google listing in the
//                           stored map checks, a listing found with one paid map check (confirm), or typed coordinates.
//                           A pin written here is only a SUGGESTION: it counts once the user confirms it in the app
//                           (Client → Location), so nothing is checked from a wrong spot.
//   set_check_location      WRITE. Where a client's own-city and "near me" Google checks are made from: the city name (the default), the
//                           shop's ZIP, or the shop pin. Maps, the Local Finder and the grid always use the pin.
//   set_keyword_check_from  WRITE. Where one keyword is checked from: the shop, a point, another city's center, or back to
//                           the default (the client's Check location: the city name unless set otherwise).
import { z } from "zod";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { toSerpLocation } from "../../src/lib/serp/location.ts";
import { CHECK_LOCATION_MODES, checkLocationMode, confirmedHome, distanceKm, homeZip, organicPlace, validPoint, zip5 } from "../../src/lib/serp/point.ts";
import { mapsCheckCost } from "../../src/lib/serp/depth.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { market } from "./competitors.mjs";
import { CONFIRM_TOKEN, QUOTE_FIRST_NOTE, confirmHeaders, quoteFirst, tokenFields } from "../paidConfirm.mjs";

async function freshProject(project) {
  const p = await resolveProject(project);
  const { tables } = await readTables(["project", "trackedKeyword"]);
  return { p: (tables.project || []).find((x) => x.id === p.id) ?? p, tables };
}

const names = (p) => [...new Set([p.business?.gmbName, p.business?.legalName, p.name].filter(Boolean))];
const qs = (p) => [`client=${encodeURIComponent(p.id)}`, ...(projectDomain(p) ? [`domain=${encodeURIComponent(projectDomain(p))}`] : []), ...names(p).map((n) => `name=${encodeURIComponent(n)}`)].join("&");

export function registerLocalPointTools(server) {
  server.registerTool(
    "set_home_point",
    {
      title: "Suggest the shop's pin (where rankings are checked from)",
      description:
        "Suggest a client's shop pin: the exact point Google rankings are checked from, instead of the middle of the city. Without arguments it shows the pin (and whether the user confirmed it) and the client's own Google listing if a stored map check already holds it (free). Give `listing` (a cid from that list) or `lat` and `lng` to write a suggestion. If no stored map check holds the listing, `find: true` looks for it with ONE map check on the live queue (about $0.002; without confirm: true it only shows the cost and a confirmToken, which confirm: true must pass back or the check is not made). A pin written here is only a suggestion: checks keep using the city until the USER confirms it in RankLens (Client → Location). Never confirm it for them.",
      inputSchema: {
        project: PROJECT,
        listing: z.string().optional().describe("The cid of the client's own listing, from the candidates this tool shows."),
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
        find: z.boolean().optional().describe("Look for the listing with one paid map check (live queue)."),
        confirm: z.boolean().optional().describe("Must be true to write the suggestion or to spend on `find`."),
        confirmToken: CONFIRM_TOKEN,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, listing, lat, lng, find, confirm, confirmToken, dryRun }) => {
      const { p } = await freshProject(project);
      const cur = p.homePoint ?? null;
      let candidates = (await market(`listings?${qs(p)}`).catch(() => ({ listings: [] }))).listings ?? [];
      const city = p.business?.addressLocality && p.business?.addressRegion ? `${p.business.addressLocality}, ${p.business.addressRegion}` : null;
      const loc = city ? toSerpLocation(city) : null;
      let found = null;
      if (find) {
        if (!loc) throw new Error(`${p.name} has no address city and state yet (Client → business facts): the search needs them.`);
        const query = `${names(p)[0]} ${p.business?.addressLocality}`;
        const base = `find-listing?${qs(p)}&query=${encodeURIComponent(query)}&location=${encodeURIComponent(loc.locationName)}`;
        // The server prices the check itself and signs the price into a confirmToken (the dry run carries it); the paid call must send it back.
        const est = !confirm || dryRun || !confirmToken ? await market(base, { method: "POST" }) : null;
        if (est && (!confirm || dryRun || quoteFirst({ confirm, confirmToken }, est))) {
          return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `One Google Maps check for “${query}” in ${loc.locationName} would cost about $${est.costUsd}. Pass find: true, confirm: true and the confirmToken to run it.${confirm && !dryRun ? ` ${QUOTE_FIRST_NOTE}` : ""}`, costUsd: est.costUsd, ...tokenFields(est) });
        }
        found = await market(`${base}&confirm=1`, { method: "POST", headers: confirmHeaders(confirmToken) });
        candidates = found.listings ?? [];
      }
      const state = {
        project: projectRef(p),
        homePoint: cur ? { ...cur, confirmed: !!cur.confirmedAt } : null,
        usedForChecks: !!confirmedHome(p),
        candidates: candidates.map((c) => ({ cid: c.cid, title: c.title, address: c.address, lat: c.lat, lng: c.lng, matchedBy: c.matchedBy, seenInChecks: c.seenIn })),
        ...(found ? { searched: { costUsd: found.costUsd, businessesRead: found.businesses } } : {}),
      };
      let next = null;
      if (listing) {
        const hit = candidates.find((c) => String(c.cid) === String(listing) || String(c.placeId) === String(listing));
        if (!hit) throw new Error(`No candidate listing "${listing}". Candidates: ${candidates.map((c) => c.cid).join(", ") || "none (try find: true)"}.`);
        next = { lat: hit.lat, lng: hit.lng, cid: hit.cid ?? undefined, placeId: hit.placeId ?? undefined, title: hit.title, address: hit.address ?? undefined, source: "gbp" };
      } else if (lat != null || lng != null) {
        const pt = validPoint(lat, lng);
        if (!pt) throw new Error("lat and lng must both be given and be a real place on Earth.");
        next = { ...pt, source: "manual" };
      }
      if (!next) {
        return json({ ...state, note: confirmedHome(p) ? "The pin is confirmed: checks run from it." : cur ? "A pin is suggested but not confirmed yet: checks still use the city. The user confirms it in RankLens (Client → Location)." : candidates.length ? "No pin yet. Pick one of the candidates with `listing`." : "No pin yet and no stored map check holds the client's listing. Use `find: true` (about $0.002) or give lat and lng." });
      }
      const same = cur && Math.abs(cur.lat - next.lat) < 1e-6 && Math.abs(cur.lng - next.lng) < 1e-6;
      const row = { ...next, ...(same && cur.confirmedAt ? { confirmedAt: cur.confirmedAt } : {}) };
      const moved = cur && !same ? `${distanceKm(cur, next).toFixed(2)} km from the old pin` : null;
      if (dryRun || !confirm) {
        return json({ ...state, dryRun: true, wrote: false, summary: `Would suggest the pin at ${next.lat}, ${next.lng}${next.title ? ` (${next.title})` : ""}${moved ? `, ${moved}` : ""}. ${same && cur.confirmedAt ? "It is the pin the user already confirmed." : "The user then confirms it in RankLens (Client → Location); until then checks use the city."} Pass confirm: true to write it.` });
      }
      const out = await writeTables(["project"], (t) => {
        const c = (t.project || []).find((x) => x.id === p.id);
        if (!c) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...c, homePoint: row, updatedAt: clock().now } }] };
      });
      return json({ ...state, ...writeReport(same && cur.confirmedAt ? "The pin is unchanged and still confirmed." : "Pin suggested. The user confirms it in RankLens (Client → Location); until then checks use the city.", out), homePoint: { ...row, confirmed: !!row.confirmedAt } });
    }),
  );

  server.registerTool(
    "set_keyword_check_from",
    {
      title: "Where one keyword is checked from",
      description:
        "Set where a tracked keyword's Google checks are run from: `home` (the confirmed shop pin), `point` (lat and lng), `city` (another city's center: give `city`, e.g. \"Estero, FL\", looked up on OpenStreetMap, or lat and lng), or `default` (back to the client's Check location: the city name unless set_check_location chose the shop's ZIP or the pin). It spends nothing, but the next check runs from the new place, so the change log notes a new starting point and reads no moves across it. dryRun first.",
      inputSchema: {
        project: PROJECT,
        keyword: z.string(),
        from: z.enum(["home", "point", "city", "default"]),
        city: z.string().optional().describe('For from: "city": a place name to look up, e.g. "Estero, FL".'),
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
        label: z.string().max(60).optional().describe('What the app shows: "Estero center".'),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, keyword, from, city, lat, lng, label, dryRun }) => {
      const { p, tables } = await freshProject(project);
      const k = (tables.trackedKeyword || []).find((x) => x.projectId === p.id && x.status === "active" && rosterKey(x.query) === rosterKey(keyword));
      if (!k) throw new Error(`"${keyword}" is not an active tracked keyword for ${p.name}.`);
      let checkFrom = null;
      if (from === "home") {
        if (!confirmedHome(p)) throw new Error(`${p.name}'s shop pin is not confirmed yet: the user confirms it in RankLens (Client → Location) first.`);
        checkFrom = { kind: "home", label: label || "Shop pin" };
      } else if (from === "point" || from === "city") {
        let pt = validPoint(lat, lng);
        let name = label;
        if (!pt && from === "city") {
          if (!city) throw new Error('For from: "city", give a place name (city) or lat and lng.');
          const r = await market(`geocode?q=${encodeURIComponent(city)}`);
          const hit = r.results?.[0];
          if (!hit) throw new Error(`No place found for "${city}". Give lat and lng instead.`);
          pt = { lat: hit.lat, lng: hit.lng };
          name ||= `${String(city).split(",")[0].trim()} center`;
        }
        if (!pt) throw new Error("Give lat and lng (or, for a city, its name).");
        checkFrom = { kind: from, lat: pt.lat, lng: pt.lng, label: name || (from === "city" ? "City center" : "Custom point") };
      }
      const after = organicPlace(p, { ...k, ...(checkFrom ? { checkFrom } : { checkFrom: undefined }) });
      const before = organicPlace(p, k);
      const plan = { keyword: k.query, before: before.label, after: after.label, checkFrom: checkFrom ?? "default" };
      if (dryRun) return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `${k.query}: checked from ${plan.after} (now ${plan.before}). The change log starts a new baseline for this keyword.`, plan });
      const out = await writeTables(["trackedKeyword"], (t) => {
        const cur = (t.trackedKeyword || []).find((x) => x.projectId === p.id && rosterKey(x.query) === rosterKey(keyword));
        if (!cur) throw new Error(`"${keyword}" is not tracked for ${p.name}.`);
        const { checkFrom: _old, ...rest } = cur;
        return { ops: [{ op: "put", table: "trackedKeyword", row: { ...rest, ...(checkFrom ? { checkFrom } : {}), updatedAt: clock().now, updatedBy: CLAUDE } }] };
      });
      return json({ project: projectRef(p), ...writeReport(`“${k.query}” is checked from ${plan.after}.`, out), plan });
    }),
  );

  server.registerTool(
    "set_check_location",
    {
      title: "Where a client's own-city and “near me” Google checks are made from",
      description:
        "Read or set a client's Check location, per type of keyword: `mode` for its own-city keywords (default `city`) and `nearMe` for its “near me” keywords (default `pin`: a city-name check of a near-me keyword came back statewide in organic, so those stay on the pin until docs/RANK-ACCURACY.md's comparison test says otherwise). Each is `city` (Google is asked about the city by name), `zip` (the shop's ZIP code, as a DataForSEO location; give `zip` or it uses the business postal code) or `pin` (the confirmed shop pin; with none confirmed the city name is used). Every other city is asked by its name, and the Google Maps check, the Local Finder and the map grid always use the pin. A keyword's own set_keyword_check_from wins. Without `mode` or `nearMe` it only reads the setting and says where the client's keywords are checked from. It spends nothing, but the next check runs from the new place, so the change log notes a new starting point and reads no moves across it; checks already stored are never changed. Change a client only when the owner says so. dryRun first.",
      inputSchema: {
        project: PROJECT,
        mode: z.enum(CHECK_LOCATION_MODES).optional().describe('The own-city keywords: "city" (default), "zip" or "pin". Leave out to keep it.'),
        nearMe: z.enum(CHECK_LOCATION_MODES).optional().describe('The “near me” keywords: "pin" (default), "city" or "zip". Leave out to keep it.'),
        zip: z.string().max(12).optional().describe("For zip: five digits. Default: the client's business postal code."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, mode, nearMe, zip, dryRun }) => {
      const { p, tables } = await freshProject(project);
      const roster = (tables.trackedKeyword || []).filter((x) => x.projectId === p.id && x.status === "active");
      const sample = (pp) => {
        const by = {};
        for (const k of roster) {
          const pl = organicPlace(pp, k);
          by[pl.label] = (by[pl.label] ?? 0) + 1;
        }
        return by;
      };
      const cur = { mode: checkLocationMode(p), nearMe: checkLocationMode(p, "nearMe") };
      const words = (m, z) => (m === "city" ? "the city name" : m === "zip" ? `ZIP ${z}` : "the shop pin");
      const state = { project: projectRef(p), checkLocation: { ...cur, isDefault: !p.checkLocation, ...(p.checkLocation?.zip ? { zip: p.checkLocation.zip } : {}), shopZip: homeZip(p)?.zip ?? null, pinConfirmed: !!confirmedHome(p) }, keywordsCheckedFrom: sample(p) };
      if (!mode && !nearMe) return json({ ...state, summary: `${p.name}: its own-city keywords are checked from ${words(cur.mode, homeZip(p)?.zip)}, its “near me” keywords from ${words(cur.nearMe, homeZip(p)?.zip)}${p.checkLocation ? "" : " (the defaults)"}. Pass mode and/or nearMe to change it.` });
      if (zip && !zip5(zip)) throw new Error(`"${zip}" is not a ZIP code (five digits).`);
      const to = { mode: mode ?? cur.mode, nearMe: nearMe ?? cur.nearMe };
      const usesZip = to.mode === "zip" || to.nearMe === "zip";
      const next = { mode: to.mode, nearMe: to.nearMe, ...(usesZip && zip ? { zip: zip5(zip) } : usesZip && p.checkLocation?.zip ? { zip: p.checkLocation.zip } : {}), setAt: clock().now, by: CLAUDE };
      const after = { ...p, checkLocation: next };
      if (usesZip && !homeZip(after)) throw new Error(`${p.name} has no ZIP code to check from: pass zip, or fill in the postal code and state in Client → business facts.`);
      const plan = { from: cur, to, ...(usesZip ? { zip: homeZip(after).zip } : {}), keywordsAfter: sample(after) };
      const warn = (to.mode === "pin" || to.nearMe === "pin") && !confirmedHome(p) ? " The shop pin is not confirmed yet, so keywords set to the pin stay on the city name until the user confirms it (Client → Location)." : "";
      const same = cur.mode === to.mode && cur.nearMe === to.nearMe && (!usesZip || homeZip(after)?.zip === homeZip(p)?.zip);
      const say = `own-city keywords from ${words(to.mode, plan.zip)}, “near me” keywords from ${words(to.nearMe, plan.zip)}`;
      if (dryRun || same) return json({ ...state, dryRun: true, wrote: false, summary: same && !dryRun ? `Already ${say}: nothing to change.` : `Would check ${say}. The change log starts a new baseline for the keywords that move.${warn}`, plan });
      const out = await writeTables(["project"], (t) => {
        const row = (t.project || []).find((x) => x.id === p.id);
        if (!row) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...row, checkLocation: next, updatedAt: clock().now } }] };
      });
      return json({ project: projectRef(p), ...writeReport(`${p.name}: ${say}.${warn}`, out), plan });
    }),
  );
}
