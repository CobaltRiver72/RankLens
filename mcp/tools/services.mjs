// Services, profiles and intake (docs/MCP-PARITY-PLAN.md §10): the client record the Services and Profiles tabs hold.
//   list_services          READ.  A client's services with their page, keywords, brands, tiers and prices, notes, whether the name is confirmed.
//   upsert_service         WRITE (dryRun first). Add a service, or change one: rename, map a page, brands, target keywords, tiers/prices, notes.
//   seed_profiles          WRITE (dryRun first). Add the standard profile rows that are missing (create-only: nothing existing is touched).
//   upsert_profile         WRITE (dryRun first). Add one platform's profile row, or change its status, URL, links-back and sameAs flags, checked date.
//   update_intake_answer   WRITE (dryRun first). Tick an intake answer as applied and/or add a note. The answer itself is never touched.
//   carry_intake_answer    WRITE (dryRun first). Carry what a client said into the business, owner or a service, and stamp where it went.
// No delete anywhere: the app's Services screen has no archive state, only delete, and that stays in the app.
import { z } from "zod";
import { canonicalUrlKey } from "../../src/lib/backlinks/urlKey.ts";
import { normalizeDomain, projectDomain } from "../../src/lib/projectDomain.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, EVIDENCE, PROJECT, forgetProjects, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { BUSINESS, OWNER, cleanFacts, mergeFacts } from "./clients.mjs";
import { gazetteerFor } from "../placesSource.mjs";
import { otherCityKeywords } from "../../src/lib/local/keywordPlace.ts";
import { LOCAL_MODIFIER_WORDS } from "../../src/lib/local/modifiers.ts";

/**
 * Keywords filed on a service that name a city other than the shop's own: a service page is also the home city's page, so those
 * belong on that city's location page (2026-10-16). Read from the client's cities and the US Census gazetteer; never blocks a write.
 */
export async function otherCityOnService(p, services, keywords) {
  if (!keywords?.length) return [];
  const state = (p.business?.addressRegion || "").toUpperCase();
  const gazetteer = await gazetteerFor(state).catch(() => new Map());
  const places = p.localPlaces?.length ? p.localPlaces : (p.cities || []).map((name) => ({ name, region: state }));
  const words = new Set([...(p.serviceTerms || []), ...services.flatMap((s) => [s.name, ...(s.synonyms || [])])].flatMap((w) => String(w).toLowerCase().split(/\s+/)).filter(Boolean));
  return otherCityKeywords(keywords, p.business?.addressLocality, {
    curated: places.filter((c) => c.name).map((c) => ({ name: c.name, region: (c.region || state || "").toUpperCase() || undefined })),
    gazetteer,
    clientState: state || undefined,
    serviceSynonymWords: words,
    modifierWords: LOCAL_MODIFIER_WORDS,
  });
}

const AGENCY = /shop[^\p{L}\p{N}]{0,3}positioner/iu;
const noRules = (path, v) => {
  if (typeof v === "string") {
    if (AGENCY.test(v) || /disavow/i.test(v)) throw new Error(`${path}: that text breaks a RankLens rule (the agency name and disavow never go in a client's record). Nothing was written.`);
  } else if (Array.isArray(v)) v.forEach((x, i) => noRules(`${path}[${i}]`, x));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) noRules(`${path}.${k}`, x);
};
const cleanList = (path, a) => {
  noRules(path, a);
  const seen = new Set();
  return a.map((x) => x.trim()).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
};
const slug = (s) => s.toLowerCase().trim().replace(/\s+/g, "-");
const platformKey = (s) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const iso = (ms) => (typeof ms === "number" ? new Date(ms).toISOString() : null);

// --- services ------------------------------------------------------------------------------

const TIER = z.object({ name: z.string().min(1).max(120), price: z.string().max(60).optional(), warranty: z.string().max(120).optional().describe('Free text: "5 years", "lifetime".'), notes: z.string().max(500).optional() });

function hostOk(p, url) {
  const own = projectDomain(p);
  const h = normalizeDomain(url);
  if (own && h && h !== own && !h.endsWith(`.${own}`)) throw new Error(`${url} is not on ${p.name}'s site (${own}). A service page is a page of the client's own site.`);
}

const serviceOut = (s, kindByKey) => ({
  id: s.id,
  name: s.name,
  nameConfirmed: s.nameConfirmed !== false,
  page: s.url ?? null,
  pageKind: s.urlKey ? kindByKey.get(s.urlKey) ?? null : null,
  keywords: s.keywords ?? [],
  brands: s.brands ?? [],
  tiers: s.tiers ?? [],
  synonyms: s.synonyms ?? [],
  turnaround: s.turnaround ?? null,
  notes: s.notes ?? null,
  core: !!s.core,
  mainKeyword: s.mainKeyword ?? null,
  updatedAt: iso(s.updatedAt),
});

// --- profiles ------------------------------------------------------------------------------

/** The standard inventory (src/lib/client/profiles.ts PROFILE_SEED). A test compares this list with that file. */
export const PROFILE_SEED = [
  ["Google Business Profile", "business"],
  ["Google Business Profile (CID)", "business"],
  ["Google Knowledge Panel", "business"],
  ["Facebook Page", "business"],
  ["Instagram", "business"],
  ["YouTube", "business"],
  ["TikTok", "business"],
  ["X (Twitter)", "business"],
  ["LinkedIn Company Page", "business"],
  ["Pinterest", "business"],
  ["Blogger", "business"],
  ["Mastodon", "business"],
  ["TrustPilot", "business"],
  ["Facebook", "owner"],
  ["Instagram", "owner"],
  ["LinkedIn", "owner"],
  ["X (Twitter)", "owner"],
  ["TikTok", "owner"],
  ["Website", "ops"],
  ["GMB Access Checklist", "ops"],
  ["GSC Access Checklist", "ops"],
  ["Slack Contact", "ops"],
  ["Setup Kit Page", "ops"],
  ["Setup Kit (Sent to Client)", "ops"],
];
const OWNERS = ["business", "owner", "ops"];
const profileId = (projectId, platform, belongsTo) => `${projectId}|${platformKey(platform)}|${belongsTo}`;

// --- intake carry targets --------------------------------------------------------------------

/** "business.foundingDate" / "owner.bio" / "service:<id>.turnaround" → what it writes. */
function parseTarget(to) {
  let m = /^(business|owner)\.([A-Za-z]+)$/.exec(to);
  if (m) {
    const schema = (m[1] === "business" ? BUSINESS : OWNER).shape;
    if (!(m[2] in schema)) throw new Error(`${to} is not a ${m[1]} field the MCP can write. (The owner's gender and date of birth are app-only.)`);
    return { kind: m[1], field: m[2] };
  }
  m = /^service:(.+)\.(turnaround|notes)$/.exec(to);
  if (m) return { kind: "service", serviceId: m[1], field: m[2] };
  throw new Error('"to" is business.<field>, owner.<field> or service:<serviceId>.turnaround / .notes.');
}

export function registerServicesTools(server) {
  server.registerTool(
    "list_services",
    {
      title: "A client's services",
      description:
        "Read-only. Every service on the client's Services screen: id, name (and whether the name is confirmed: an unconfirmed one was proposed from a page's address and is never published), the page that sells it and that page's kind, target keywords, brands, tiers with prices and warranties, the Local grid's synonyms, turnaround and notes, whether it is a core service and its main keyword. Source: the servicePage rows in the hosted vault.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["servicePage", "sitePage"]);
      const kindByKey = new Map((tables.sitePage || []).filter((x) => x.projectId === p.id).map((x) => [x.urlKey, x.kind ?? null]));
      const rows = (tables.servicePage || []).filter((s) => s.projectId === p.id).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));
      return json({ source: "servicePage rows in the hosted vault", project: projectRef(p), total: rows.length, services: rows.map((s) => serviceOut(s, kindByKey)) });
    }),
  );

  server.registerTool(
    "upsert_service",
    {
      title: "Add or change a service",
      description:
        "Write (dryRun: true first). With serviceId it changes that service; without, it adds one by name (or finds the one that already has that name and changes it). Only the fields passed change; the lists (keywords, brands, tiers, synonyms) REPLACE the whole list, so read list_services first. KEYWORDS ON A SERVICE: the service page is also the shop's HOME-CITY page, so its keywords are the service plain ('ceramic coating'), near me, and the service + the home city or its ZIP ('ceramic coating alpharetta', 'ceramic coating 30004'). A keyword naming ANOTHER city ('ceramic coating buford', '… suwanee ga', '… atlanta') does NOT go here: it belongs on that city's location page (add_tracked_keyword with track: false and targetPage: the location page; if the site has none, say so). The answer's otherCity list flags any such keyword passed here. Filing keywords never starts tracking. name on an existing service renames it (the id stays). A name typed here counts as confirmed, as in the app; pass nameConfirmed: false to leave it unconfirmed. page must be a page of the client's own site. Tiers, prices and warranties are the client's words: never invent them. No delete here: removing a service is done in the app.",
      inputSchema: {
        project: PROJECT,
        serviceId: z.string().optional().describe("The service to change (from list_services)."),
        name: z.string().min(1).max(120).optional().describe("The service's name. Required to add one."),
        nameConfirmed: z.boolean().optional(),
        page: z.string().max(500).nullable().optional().describe("The page that sells it (full URL). null clears."),
        keywords: z.array(z.string().min(1).max(160)).max(60).optional(),
        brands: z.array(z.string().min(1).max(80)).max(40).optional(),
        tiers: z.array(TIER).max(20).optional(),
        synonyms: z.array(z.string().min(1).max(80)).max(30).optional(),
        turnaround: z.string().max(120).nullable().optional().describe('How long the job takes ("1 to 2 days"). Recorded, never published.'),
        notes: z.string().max(2000).nullable().optional(),
        core: z.boolean().optional().describe("A core service: one the client most wants to win (LinkMap and Market read it). The owner picks these: set it when they say so."),
        mainKeyword: z.string().max(160).nullable().optional().describe("The service's main keyword: one of the client's tracked keywords (exactly as list_tracked_keywords has it). null clears."),
        dryRun: DRY_RUN,
        evidence: EVIDENCE,
      },
    },
    guarded(async ({ project, serviceId, name, nameConfirmed, page, keywords, brands, tiers, synonyms, turnaround, notes, core, mainKeyword, dryRun, evidence }) => {
      const p = await resolveProject(project);
      const c = clock();
      const patch = { page, keywords, brands, tiers, synonyms, turnaround, notes };
      noRules("service", { name, ...patch });
      if (!serviceId && !name) throw new Error("Pass name to add a service, or serviceId to change one.");
      if (page) hostOk(p, page);
      if (page && !canonicalUrlKey(page)) throw new Error(`"${page}" is not a page address.`);
      // Another city's keyword filed on a service page: flagged (a service page is the home city's).
      const elsewhere = keywords?.length
        ? await otherCityOnService(p, ((await readTables(["servicePage"])).tables.servicePage || []).filter((s) => s.projectId === p.id), keywords).catch(() => [])
        : [];
      let changes = [];
      let after;
      const out = await writeTables(
        ["project", "servicePage", "trackedKeyword"],
        (t) => {
          const proj = (t.project || []).find((x) => x.id === p.id);
          if (!proj || proj.trashedAt) throw new Error(`${p.name} is gone or in the trash.`);
          const mine = (t.servicePage || []).filter((s) => s.projectId === p.id);
          let cur = serviceId ? mine.find((s) => s.id === serviceId) : mine.find((s) => s.name.trim().toLowerCase() === (name ?? "").trim().toLowerCase());
          if (serviceId && !cur) throw new Error(`No service ${serviceId} on ${p.name}. Services: ${mine.map((s) => `${s.name} (${s.id})`).join(", ") || "none"}.`);
          const isNew = !cur;
          let id = cur?.id;
          if (isNew) {
            const base = `${p.id}|${slug(name)}`;
            id = base;
            for (let n = 2; mine.some((s) => s.id === id) || (t.servicePage || []).some((s) => s.id === id); n++) id = `${base}--${n}`;
            cur = { id, projectId: p.id, name: name.trim(), createdAt: c.now, updatedAt: c.now };
          }
          const next = { ...cur };
          const log = [];
          const set = (field, value) => {
            const before = cur[field] ?? null;
            if (value === undefined || value === null || (Array.isArray(value) && !value.length)) delete next[field];
            else next[field] = value;
            if (JSON.stringify(before) !== JSON.stringify(next[field] ?? null)) log.push({ field, before, after: next[field] ?? null });
          };
          if (isNew) log.push({ field: "service", before: null, after: name.trim() });
          if (name !== undefined && !isNew && serviceId) {
            const clash = mine.find((s) => s.id !== cur.id && s.name.trim().toLowerCase() === name.trim().toLowerCase());
            if (clash) throw new Error(`A service named "${clash.name}" already exists (${clash.id}).`);
            set("name", name.trim());
          }
          if (name !== undefined && (isNew || serviceId)) {
            const was = cur.nameConfirmed !== false;
            const now = nameConfirmed !== false;
            if (isNew || !was || nameConfirmed !== undefined) {
              if (was !== now) log.push({ field: "nameConfirmed", before: was, after: now });
              if (now) delete next.nameConfirmed;
              else next.nameConfirmed = false;
            }
          } else if (nameConfirmed !== undefined) {
            const was = cur.nameConfirmed !== false;
            if (was !== nameConfirmed) log.push({ field: "nameConfirmed", before: was, after: nameConfirmed });
            if (nameConfirmed) delete next.nameConfirmed;
            else next.nameConfirmed = false;
          }
          if (page !== undefined) {
            const before = cur.url ?? null;
            if (page) {
              next.url = page.trim();
              next.urlKey = canonicalUrlKey(page);
            } else {
              delete next.url;
              delete next.urlKey;
            }
            if (before !== (next.url ?? null)) log.push({ field: "page", before, after: next.url ?? null });
            if (page) {
              const other = mine.find((s) => s.id !== cur.id && s.urlKey && s.urlKey === next.urlKey);
              if (other) log.push({ field: "warning", before: null, after: `${other.name} already uses this page` });
            }
          }
          if (keywords) set("keywords", cleanList("keywords", keywords));
          if (brands) set("brands", cleanList("brands", brands));
          if (synonyms) set("synonyms", cleanList("synonyms", synonyms));
          if (tiers) set("tiers", tiers.map((x) => Object.fromEntries(Object.entries({ name: x.name.trim(), price: x.price?.trim(), warranty: x.warranty?.trim(), notes: x.notes?.trim() }).filter(([, v]) => v))));
          if (turnaround !== undefined) set("turnaround", turnaround ? turnaround.trim() : undefined);
          if (notes !== undefined) set("notes", notes ? notes.trim() : undefined);
          if (core !== undefined) set("core", core ? true : undefined);
          if (mainKeyword !== undefined) {
            if (mainKeyword) {
              // Any keyword on the roster, tracked or not: tracking is the owner's switch, a main keyword is a choice about the page.
              const tracked = (t.trackedKeyword || []).filter((k) => k.projectId === p.id);
              const hit = tracked.find((k) => k.query.trim().toLowerCase() === mainKeyword.trim().toLowerCase());
              if (!hit) throw new Error(`"${mainKeyword}" is not on ${p.name}'s keyword roster. Add it first (add_tracked_keyword with track: false), or pick one of: ${tracked.slice(0, 12).map((k) => k.query).join(", ") || "none"}.`);
              set("mainKeyword", hit.query);
            } else set("mainKeyword", undefined);
          }
          changes = log.filter((x) => x.field !== "warning");
          after = next;
          const warnings = log.filter((x) => x.field === "warning").map((x) => x.after);
          if (warnings.length) after = { ...after, __warnings: warnings };
          if (!log.some((x) => x.field !== "warning")) return { ops: [] };
          next.updatedAt = c.now;
          return { ops: [{ op: "put", table: "servicePage", row: next }] };
        },
        { dryRun },
      );
      const warn = after?.__warnings;
      const say = !changes.length ? "Nothing to change: the service already says this." : dryRun ? `Would ${changes[0].field === "service" ? "add" : "change"} the service "${after.name}" (${changes.map((x) => x.field).join(", ")}).` : `${changes[0].field === "service" ? "Added" : "Changed"} the service "${after.name}" (${changes.map((x) => x.field).join(", ")}).`;
      const cityWarnings = elsewhere.map((e) => `"${e.keyword}" names ${e.place}: it belongs on the ${e.place} location page, not on this service page (a service page is ${p.business?.addressLocality || "the shop's home city"}'s). Take it off this list and file it with add_tracked_keyword (track: false, targetPage: that location page).`);
      const allWarn = [...(warn || []), ...cityWarnings];
      return json({
        project: projectRef(p),
        service: after && { id: after.id, name: after.name },
        ...writeReport(say, { ...out, changes }),
        ...(allWarn.length ? { warnings: allWarn } : {}),
        ...(elsewhere.length ? { otherCity: elsewhere } : {}),
        ...(evidence ? { evidence } : {}),
      });
    }),
  );

  // --- profiles -------------------------------------------------------------------------------
  server.registerTool(
    "seed_profiles",
    {
      title: "Add the standard profile rows",
      description: `Write (dryRun: true first). Adds the ${PROFILE_SEED.length} standard platform rows (Google Business Profile, Facebook, Instagram, YouTube, ... for the business, the owner and ops) that the client does not have yet, each with status 'unknown' (nobody has looked). Create-only: a row that exists, with its URL and verified date, is never touched.`,
      inputSchema: { project: PROJECT, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun }) => {
      const p = await resolveProject(project);
      const c = clock();
      let added = 0;
      let kept = 0;
      const out = await writeTables(
        ["profileEntry"],
        (t) => {
          const have = new Set((t.profileEntry || []).filter((e) => e.projectId === p.id).map((e) => e.id));
          const ops = [];
          added = 0;
          kept = have.size;
          for (const [platform, belongsTo] of PROFILE_SEED) {
            const id = profileId(p.id, platform, belongsTo);
            if (have.has(id)) continue;
            ops.push({ op: "insert", table: "profileEntry", row: { id, projectId: p.id, platformKey: platformKey(platform), platform, belongsTo, status: "unknown", updatedAt: c.now } });
            added++;
          }
          return { ops };
        },
        { dryRun },
      );
      const say = !added ? `Nothing to add: all ${PROFILE_SEED.length} standard rows are there.` : `${dryRun ? "Would add" : "Added"} ${added} profile row(s); ${kept} already there were not touched.`;
      return json({ project: projectRef(p), ...writeReport(say, { ...out, changes: out.changes.map((x) => ({ platform: x.after?.platform, belongsTo: x.after?.belongsTo, status: x.status })) }) });
    }),
  );

  server.registerTool(
    "upsert_profile",
    {
      title: "Add or update one platform profile",
      description:
        "Write (dryRun: true first). One row of the client's profile inventory (citation / sameAs): adds it when the platform + belongsTo is new, otherwise changes only the fields passed. haveIt = the CLIENT controls it (not the same as it existing); status live / not-created / unknown; profileUrl; bioLinksToSite = the profile links back to the client's site; inLiveSchemaSameAs = it is in the site's live schema sameAs; lastVerified = the day someone actually looked. Never invent: setting status 'live', or lastVerified, needs evidence (the URL you checked or a note of how you know). A new platform name that slugs like an existing one is that row, never a duplicate.",
      inputSchema: {
        project: PROJECT,
        platform: z.string().min(1).max(80).describe('As the operator writes it: "Facebook Page", "Yelp".'),
        belongsTo: z.enum(["business", "owner", "ops"]),
        haveIt: z.boolean().optional(),
        status: z.enum(["live", "not-created", "unknown"]).optional(),
        profileUrl: z.string().max(500).nullable().optional().describe("Full URL. null clears."),
        bioLinksToSite: z.boolean().optional(),
        inLiveSchemaSameAs: z.boolean().optional(),
        lastVerified: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe("yyyy-mm-dd, the day it was really checked. null clears."),
        notes: z.string().max(1000).nullable().optional(),
        dryRun: DRY_RUN,
        evidence: EVIDENCE,
      },
    },
    guarded(async ({ project, platform, belongsTo, haveIt, status, profileUrl, bioLinksToSite, inLiveSchemaSameAs, lastVerified, notes, dryRun, evidence }) => {
      const p = await resolveProject(project);
      noRules("profile", { platform, profileUrl, notes });
      if ((status === "live" || (lastVerified !== undefined && lastVerified !== null)) && !evidence) throw new Error("Setting status 'live' or a lastVerified date needs evidence: the URL you checked, or how you know. Nothing was written.");
      if (profileUrl) {
        let u;
        try {
          u = new URL(profileUrl);
        } catch {
          throw new Error(`"${profileUrl}" is not a URL.`);
        }
        if (!/^https?:$/.test(u.protocol)) throw new Error(`"${profileUrl}" must be an http(s) URL.`);
      }
      const c = clock();
      if (!platformKey(platform)) throw new Error("The platform needs a name.");
      let log = [];
      let isNew = false;
      const out = await writeTables(
        ["profileEntry"],
        (t) => {
          const id = profileId(p.id, platform, belongsTo);
          const cur = (t.profileEntry || []).find((e) => e.id === id);
          isNew = !cur;
          const next = cur ? { ...cur } : { id, projectId: p.id, platformKey: platformKey(platform), platform: platform.trim(), belongsTo, status: "unknown", updatedAt: c.now };
          log = isNew ? [{ field: "profile", before: null, after: `${next.platform} (${belongsTo})` }] : [];
          const set = (field, value, drop) => {
            const before = next[field] ?? null;
            if (drop) delete next[field];
            else next[field] = value;
            if (JSON.stringify(before) !== JSON.stringify(next[field] ?? null)) log.push({ field, before, after: next[field] ?? null });
          };
          if (haveIt !== undefined) set("haveIt", haveIt);
          if (status !== undefined) set("status", status);
          if (profileUrl !== undefined) set("profileUrl", profileUrl?.trim(), !profileUrl);
          if (bioLinksToSite !== undefined) set("bioLinksToSite", bioLinksToSite);
          if (inLiveSchemaSameAs !== undefined) set("inLiveSchemaSameAs", inLiveSchemaSameAs);
          if (lastVerified !== undefined) set("lastVerified", lastVerified, !lastVerified);
          if (notes !== undefined) set("notes", notes?.trim(), !notes);
          if (!log.length) return { ops: [] };
          next.updatedAt = c.now;
          return { ops: [{ op: "put", table: "profileEntry", row: next }] };
        },
        { dryRun },
      );
      const say = !log.length ? "Nothing to change: the profile already says this." : `${dryRun ? "Would " : ""}${isNew ? (dryRun ? "add" : "Added") : dryRun ? "change" : "Changed"} ${isNew ? "the profile" : "the profile's"} ${log.map((x) => x.field).join(", ")}.`;
      return json({ project: projectRef(p), ...writeReport(say, { ...out, changes: log }), ...(evidence ? { evidence } : {}) });
    }),
  );

  // --- intake --------------------------------------------------------------------------------
  server.registerTool(
    "update_intake_answer",
    {
      title: "Tick or annotate an intake answer",
      description:
        "Write (dryRun: true first). On one intake answer: applied (the operator's bookkeeping: has this been acted on) and/or notes (your note, beside the answer, never over it). The answer text is stored word for word and is never changed by anything. Find ids with intake_answers.",
      inputSchema: { project: PROJECT, answerId: z.string().min(1), applied: z.boolean().optional(), notes: z.string().max(2000).nullable().optional().describe("null clears."), dryRun: DRY_RUN },
    },
    guarded(async ({ project, answerId, applied, notes, dryRun }) => {
      const p = await resolveProject(project);
      if (applied === undefined && notes === undefined) throw new Error("Pass applied and/or notes.");
      if (notes) noRules("notes", notes);
      const c = clock();
      let log = [];
      const out = await writeTables(
        ["intakeAnswer"],
        (t) => {
          const cur = (t.intakeAnswer || []).find((a) => a.id === answerId && a.projectId === p.id);
          if (!cur) throw new Error(`No intake answer ${answerId} on ${p.name}.`);
          const next = { ...cur };
          log = [];
          if (applied !== undefined && (cur.applied ?? false) !== applied) {
            log.push({ field: "applied", before: cur.applied ?? false, after: applied });
            next.applied = applied;
          }
          if (notes !== undefined && (cur.notes ?? null) !== (notes ? notes.trim() : null)) {
            log.push({ field: "notes", before: cur.notes ?? null, after: notes ? notes.trim() : null });
            if (notes) next.notes = notes.trim();
            else delete next.notes;
          }
          return log.length ? { ops: [{ op: "put", table: "intakeAnswer", row: next }] } : { ops: [] };
        },
        { dryRun },
      );
      void c;
      const say = !log.length ? "Nothing to change." : `${dryRun ? "Would change" : "Changed"} ${log.map((x) => x.field).join(" and ")} on the answer.`;
      return json({ project: projectRef(p), answerId, ...writeReport(say, { ...out, changes: log }) });
    }),
  );

  server.registerTool(
    "carry_intake_answer",
    {
      title: "Carry what the client said into their record",
      description:
        "Write (dryRun: true first). Puts a value you worked out from an intake answer into the business record (business.<field>), the owner (owner.<field>) or a service (service:<id>.turnaround or .notes), and in the same write ticks the answer applied and stamps where it went (appliedTo), so the record shows the value came from the client's own words. The answer text is never changed. You give the value (the same checks as update_project apply: phone, email, URL, dates, hours ...); if it is only your reading of the answer, say so in evidence. The owner's gender and date of birth are app-only.",
      inputSchema: {
        project: PROJECT,
        answerId: z.string().min(1).describe("From intake_answers."),
        to: z.string().min(3).max(120).describe('"business.foundingDate", "owner.bio", "service:<serviceId>.turnaround".'),
        value: z.union([z.string(), z.number(), z.boolean(), z.array(z.any())]).describe("What to write there."),
        dryRun: DRY_RUN,
        evidence: EVIDENCE,
      },
    },
    guarded(async ({ project, answerId, to, value, dryRun, evidence }) => {
      const p = await resolveProject(project);
      const target = parseTarget(to);
      const c = clock();
      let log = [];
      let patchedValue;
      const names = ["project", "intakeAnswer", "servicePage"];
      const out = await writeTables(
        names,
        (t) => {
          const ans = (t.intakeAnswer || []).find((a) => a.id === answerId && a.projectId === p.id);
          if (!ans) throw new Error(`No intake answer ${answerId} on ${p.name}.`);
          const ops = [];
          log = [];
          if (target.kind === "service") {
            const s = (t.servicePage || []).find((x) => x.id === target.serviceId && x.projectId === p.id);
            if (!s) throw new Error(`No service ${target.serviceId} on ${p.name}.`);
            if (typeof value !== "string") throw new Error(`${target.field} is text.`);
            noRules(to, value);
            const v = value.trim();
            if (!v) throw new Error("The value is empty.");
            log.push({ field: `service:${s.name}.${target.field}`, before: s[target.field] ?? null, after: v });
            ops.push({ op: "put", table: "servicePage", row: { ...s, [target.field]: v, updatedAt: c.now } });
          } else {
            const proj = (t.project || []).find((x) => x.id === p.id);
            if (!proj || proj.trashedAt) throw new Error(`${p.name} is gone or in the trash.`);
            const schema = target.kind === "business" ? BUSINESS : OWNER;
            const parsed = schema.partial().safeParse({ [target.field]: value });
            if (!parsed.success) throw new Error(`${to}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
            const cleaned = cleanFacts(target.kind, { [target.field]: parsed.data[target.field] });
            patchedValue = cleaned[target.field];
            log.push({ field: to, before: proj[target.kind]?.[target.field] ?? null, after: cleaned[target.field] });
            ops.push({ op: "put", table: "project", row: { ...proj, [target.kind]: mergeFacts(proj[target.kind], cleaned), updatedAt: c.now, updatedBy: CLAUDE } });
          }
          if (!ans.applied || ans.appliedTo !== to) log.push({ field: "answer.appliedTo", before: ans.appliedTo ?? null, after: to });
          ops.push({ op: "put", table: "intakeAnswer", row: { ...ans, applied: true, appliedTo: to } });
          return { ops };
        },
        { dryRun },
      );
      forgetProjects();
      return json({
        project: projectRef(p),
        answerId,
        ...writeReport(`${dryRun ? "Would carry" : "Carried"} the answer into ${to}${patchedValue !== undefined ? ` (${JSON.stringify(patchedValue)})` : ""} and ${dryRun ? "mark" : "marked"} it applied.`, { ...out, changes: log }),
        ...(evidence ? { evidence } : {}),
      });
    }),
  );
}
