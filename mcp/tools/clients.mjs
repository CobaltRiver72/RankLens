// Client setup (docs/MCP-PARITY-PLAN.md §1): onboard and correct a client without the browser.
//   get_project      READ.  Everything RankLens holds about a client's identity: name, domain, notes, industry, start date, business
//                           and owner facts, the soft rules (brand/service terms, cities, competitor names, places, AI aliases) and URL exclusions.
//   create_project   WRITE (dryRun first). A new client: name + domain, optionally every field update_project takes.
//   update_project   WRITE (dryRun first). Change any of those fields; only what is passed changes.
//   set_exclusions   READ + WRITE. The URL patterns and pages hidden from every Search Console number.
// Trash, restore and delete stay in the app. The Search Console property is NEVER set here: only the user connects Google
// (connect_gsc_property, after their yes). The owner's date of birth and gender are recorded by the app and stay out of the MCP.
import crypto from "node:crypto";
import { z } from "zod";
import { normalizeDomain, projectDomain } from "../../src/lib/projectDomain.ts";
import { isStartDay, startPatch, startedDay } from "../../src/lib/report/startDate.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DEDUPE, DRY_RUN, EVIDENCE, PROJECT, forgetProjects, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { gsc, gscClientForProject } from "../gscSource.mjs";

// --- what may be written ------------------------------------------------------------

const AGENCY = /shop[^\p{L}\p{N}]{0,3}positioner/iu;
const DISAVOW = /disavow/i;
const BUSINESS_KINDS = ["auto-detailing", "window-tint", "ppf", "auto-body", "car-wash", "auto-repair", "other"];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The nullable string every scalar fact is: a value sets it, null (or "") clears it, leaving it out changes nothing. */
const S = (max = 500) => z.string().max(max).nullable().optional();
const STRS = (max = 300, n = 100) => z.array(z.string().min(1).max(max)).max(n);

export const BUSINESS = z
  .object({
    legalName: S(200).describe("Registered entity name."),
    gmbName: S(200).describe("The name on the Google Business Profile."),
    alternateNames: STRS(200, 20).nullable().optional(),
    businessKind: z.enum(BUSINESS_KINDS).nullable().optional(),
    description: S(2000),
    disambiguatingDescription: S(1000),
    website: S(300).describe("Full https URL."),
    streetAddress: S(200),
    addressLine2: S(200),
    addressLocality: S(100).describe("City."),
    addressRegion: S(50).describe("State, e.g. FL."),
    postalCode: S(20),
    addressCountry: S(2).describe("ISO-2, e.g. US."),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    hasMap: S(500).describe("Google Maps share link."),
    telephone: S(40).describe("Any US format; stored as +1XXXXXXXXXX. Other countries: start with +."),
    email: S(200),
    priceRange: S(20).describe('e.g. "$$".'),
    foundingDate: S(10).describe("yyyy or yyyy-mm-dd."),
    employeesMin: z.number().int().min(0).max(100000).nullable().optional(),
    employeesMax: z.number().int().min(0).max(100000).nullable().optional(),
    serviceRadiusM: z.number().min(1).max(500000).nullable().optional().describe("How far they travel, in metres."),
    hours: z
      .array(z.object({ day: z.enum(WEEKDAYS), opens: z.string().optional().describe("HH:MM, 24h."), closes: z.string().optional(), closed: z.boolean().optional() }))
      .max(21)
      .nullable()
      .optional()
      .describe("Replaces the whole hours list. A day may repeat for a split shift."),
    logoUrl: S(500),
    imageUrls: STRS(500, 30).nullable().optional(),
    gbpDescription: S(750).describe("The OFFICIAL Google Business Profile description, exactly as Google shows it (up to 750 characters). Never put it in disambiguatingDescription."),
    gbpPrimaryCategory: S(150).describe('The Google Business Profile\'s primary category, exactly as Google words it, e.g. "Car detailing service".'),
    gbpAdditionalCategories: STRS(150, 20).nullable().optional().describe("The profile's additional categories. Replaces the list."),
  })
  .strict()
  .describe("Business facts; merged field by field into what is there. null clears a field.");

export const OWNER = z
  .object({
    firstName: S(100),
    lastName: S(100),
    displayName: S(150),
    role: z.enum(["owner", "founder", "ceo", "other"]).nullable().optional(),
    roleLabel: S(100),
    telephone: S(40),
    email: S(200),
    imageUrl: S(500).describe("Photo reference (a URL or a file-store link)."),
    bio: S(3000),
    disambiguatingDescription: S(1000),
    occupation: S(150),
    education: S(300),
  })
  .strict()
  .describe("The person behind the business; merged field by field. null clears a field. Date of birth and gender are app-only.");

const GSC_REFUSAL = z.string().optional().describe("NOT ACCEPTED. Search Console is connected only by the user (connect_gsc_property, after their yes); passing this is refused.");

const FIELDS = {
  notes: S(5000).describe("Free notes about the client. null clears."),
  industry: STRS(60, 20).optional().describe('Industry tags, e.g. ["window-tint"]. Replaces the list.'),
  startedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe("The day the SEO project started (yyyy-mm-dd): the change log counts from here. null clears."),
  business: BUSINESS.optional(),
  owner: OWNER.optional(),
  brandTerms: STRS(100, 100).optional().describe("Words that make a Search Console query 'branded'. Replaces the list."),
  serviceTerms: STRS(100, 100).optional().describe("Service words used to classify keywords. Replaces the list."),
  cities: STRS(100, 200).optional().describe("Cities the client serves. Replaces the list."),
  competitorNames: STRS(150, 100).optional().describe("Competitors' business names as they appear in queries. Replaces the list."),
  localPlaces: z
    .array(z.object({ name: z.string().min(1).max(100), region: z.string().max(10).describe('USPS abbreviation, e.g. "FL"; "" if unknown.') }))
    .max(200)
    .optional()
    .describe("The Local grid's place list. Replaces the list; a place already there keeps its source and date."),
  aiAliases: z
    .object({ client: STRS(150, 30).optional(), competitors: z.record(z.string(), STRS(150, 30)).optional() })
    .strict()
    .optional()
    .describe("Extra names that identify the client (and competitors, by domain) in AI answers. Each part given replaces that part."),
};

// --- cleaning -------------------------------------------------------------------------

const isEmpty = (v) => v === null || v === "" || (Array.isArray(v) && v.length === 0);

function banned(path, v) {
  if (typeof v === "string") {
    if (AGENCY.test(v) || DISAVOW.test(v)) throw new Error(`${path}: that text breaks a RankLens rule (the agency name and disavow never go in a client's record). Nothing was written.`);
  } else if (Array.isArray(v)) v.forEach((x, i) => banned(`${path}[${i}]`, x));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) banned(`${path}.${k}`, x);
}

function phone(path, v) {
  const digits = v.replace(/\D/g, "");
  if (v.trim().startsWith("+")) {
    if (digits.length < 8 || digits.length > 15) throw new Error(`${path}: "${v}" is not a phone number.`);
    return `+${digits}`;
  }
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits[0] === "1") return `+${digits}`;
  throw new Error(`${path}: "${v}" is not a phone number. Use 10 digits, or start with + and the country code.`);
}

function url(path, v) {
  let u;
  try {
    u = new URL(v);
  } catch {
    throw new Error(`${path}: "${v}" is not a URL.`);
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error(`${path}: "${v}" must be an http(s) URL.`);
  return v.trim();
}

/** Check and tidy one facts object. Returns only keys that were passed; a clear is `undefined` marked in `clears`. */
export function cleanFacts(kind, patch) {
  const out = {};
  for (const [k, raw] of Object.entries(patch)) {
    const path = `${kind}.${k}`;
    if (raw === undefined) continue;
    if (isEmpty(raw)) {
      out[k] = null; // clear
      continue;
    }
    banned(path, raw);
    let v = typeof raw === "string" ? raw.trim() : raw;
    if (k === "telephone") v = phone(path, v);
    else if (k === "email") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new Error(`${path}: "${v}" is not an email address.`);
      v = v.toLowerCase();
    } else if (["website", "logoUrl", "hasMap", "imageUrl"].includes(k)) v = url(path, v);
    else if (k === "imageUrls") v = v.map((u, i) => url(`${path}[${i}]`, u));
    else if (k === "addressCountry") v = v.toUpperCase();
    else if (k === "foundingDate" && !/^\d{4}(-\d{2}-\d{2})?$/.test(v)) throw new Error(`${path}: use yyyy or yyyy-mm-dd.`);
    else if (k === "hours") {
      for (const h of v) {
        if (!h.closed && !(TIME.test(h.opens ?? "") && TIME.test(h.closes ?? ""))) throw new Error(`${path}: ${h.day} needs opens and closes as HH:MM (24h), or closed: true.`);
      }
      v = v.map((h) => (h.closed ? { day: h.day, closed: true } : { day: h.day, opens: h.opens, closes: h.closes }));
    }
    out[k] = v;
  }
  if (kind === "business" && out.employeesMin != null && out.employeesMax != null && out.employeesMin > out.employeesMax) throw new Error("business.employeesMin is more than employeesMax.");
  return out;
}

/** Merge a cleaned patch into an existing facts object (null removes a key). */
export function mergeFacts(cur, patch) {
  const next = { ...(cur ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete next[k];
    else next[k] = v;
  }
  return Object.keys(next).length ? next : undefined;
}

const list = (path, a) => {
  banned(path, a);
  const seen = new Set();
  const out = [];
  for (const x of a) {
    const t = x.trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
};

const toDay = (ms) => (typeof ms === "number" ? new Date(ms).toISOString().slice(0, 10) : null);

/**
 * The fields of a project row after applying `args`, plus a list of what changes.
 * `cur` is the row as it is now (or {} for a new one).
 */
function applyFields(cur, args, now) {
  const next = { ...cur };
  const changes = [];
  const set = (field, value, label = field) => {
    const before = cur[field];
    if (value === undefined || value === null || (Array.isArray(value) && !value.length)) delete next[field];
    else next[field] = value;
    if (JSON.stringify(before ?? null) !== JSON.stringify(next[field] ?? null)) changes.push({ field: label, before: before ?? null, after: next[field] ?? null });
  };
  if (args.name !== undefined) {
    banned("name", args.name);
    const n = args.name.trim();
    if (!n) throw new Error("A client needs a name.");
    set("name", n);
  }
  if (args.domain !== undefined) {
    const d = normalizeDomain(args.domain);
    if (!d) throw new Error(`"${args.domain}" is not a domain.`);
    set("domain", d);
    set("client", d); // the app's New Project dialog keeps the bare host in `client` too
  }
  if (args.notes !== undefined) {
    if (args.notes) banned("notes", args.notes);
    set("notes", args.notes ? args.notes.trim() : undefined);
  }
  if (args.industry) set("industry", list("industry", args.industry));
  if (args.startedAt !== undefined) {
    if (args.startedAt !== null && !isStartDay(args.startedAt)) throw new Error(`startedAt: "${args.startedAt}" is not a date.`);
    // The app's start day: `startedOn` (what the baseline, backups and cost months read) and `startedAt` kept in step.
    const before = startedDay(cur) || null;
    const after = args.startedAt || null;
    if (before !== after) changes.push({ field: "startedAt", before, after });
    else if ((cur.startedOn ?? null) !== after) changes.push({ field: "startedOn", before: cur.startedOn ?? null, after });
    const { startedOn, startedAt } = startPatch(after ?? "");
    if (startedOn) Object.assign(next, { startedOn, startedAt });
    else {
      delete next.startedOn;
      delete next.startedAt;
    }
  }
  for (const f of ["brandTerms", "serviceTerms", "cities", "competitorNames"]) if (args[f]) set(f, list(f, args[f]));
  if (args.localPlaces) {
    banned("localPlaces", args.localPlaces);
    const had = new Map((cur.localPlaces ?? []).map((p) => [`${p.name.toLowerCase()}|${(p.region || "").toUpperCase()}`, p]));
    const seen = new Set();
    const places = [];
    for (const p of args.localPlaces) {
      const name = p.name.trim();
      const region = (p.region || "").trim().toUpperCase();
      const key = `${name.toLowerCase()}|${region}`;
      if (!name || seen.has(key)) continue;
      seen.add(key);
      places.push(had.get(key) ?? { name, region, source: "manual", addedAt: now });
    }
    set("localPlaces", places);
  }
  if (args.aiAliases) {
    banned("aiAliases", args.aiAliases);
    const a = { ...(cur.aiAliases ?? {}) };
    if (args.aiAliases.client) a.client = list("aiAliases.client", args.aiAliases.client);
    if (args.aiAliases.competitors) {
      a.competitors = {};
      for (const [dom, names] of Object.entries(args.aiAliases.competitors)) {
        const d = normalizeDomain(dom);
        if (!d) throw new Error(`aiAliases.competitors: "${dom}" is not a domain.`);
        const ns = list(`aiAliases.competitors.${d}`, names);
        if (ns.length) a.competitors[d] = ns;
      }
    }
    set("aiAliases", a.client?.length || Object.keys(a.competitors ?? {}).length ? a : undefined);
  }
  for (const kind of ["business", "owner"]) {
    if (!args[kind]) continue;
    const patch = cleanFacts(kind, args[kind]);
    const merged = mergeFacts(cur[kind], patch);
    for (const [k, v] of Object.entries(patch)) {
      const before = cur[kind]?.[k] ?? null;
      const after = v === null ? null : v;
      if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ field: `${kind}.${k}`, before, after });
    }
    if (merged) next[kind] = merged;
    else delete next[kind];
  }
  return { next, changes };
}

// --- reads --------------------------------------------------------------------------

/** What is still missing for the site's schema and the reports to be accurate (derived from the record, nothing invented). */
function gapsOf(p) {
  const b = p.business ?? {};
  const miss = [];
  if (!b.streetAddress || !b.addressLocality || !b.addressRegion || !b.postalCode) miss.push("business address");
  if (!b.telephone) miss.push("business phone");
  if (!b.hours?.length) miss.push("opening hours");
  if (!b.website) miss.push("business website");
  if (!b.gmbName && !b.legalName) miss.push("business name (Google profile or legal)");
  if (typeof b.latitude !== "number" || typeof b.longitude !== "number") miss.push("map coordinates");
  if (!p.owner || !(p.owner.displayName || p.owner.firstName)) miss.push("owner");
  if (!p.cities?.length) miss.push("cities");
  if (!p.serviceTerms?.length) miss.push("service terms");
  if (!p.gscProperty) miss.push("Search Console (the user connects it)");
  return miss;
}

// Kept out of every read and every write here: the app records them and publishes them nowhere.
const PRIVATE_OWNER = new Set(["gender", "birthDate"]);
const publicOwner = (o) => (o ? Object.fromEntries(Object.entries(o).filter(([k]) => !PRIVATE_OWNER.has(k))) : null);

function describe(p) {
  return {
    ...projectRef(p),
    status: p.trashedAt ? `in the trash since ${toDay(p.trashedAt)} (purged ${toDay(p.purgeAt)}); restore it in the app` : "active",
    notes: p.notes ?? null,
    industry: p.industry ?? [],
    startedAt: startedDay(p) || null,
    searchConsole: p.gscProperty ? { property: p.gscProperty, note: "Connected by the user." } : { property: null, note: "Not connected. Only the user connects Search Console." },
    business: p.business ?? null,
    owner: publicOwner(p.owner),
    brandTerms: p.brandTerms ?? [],
    serviceTerms: p.serviceTerms ?? [],
    cities: p.cities ?? [],
    competitorNames: p.competitorNames ?? [],
    competitorDomains: p.competitorDomains ?? [],
    competitorNotes: Object.entries(p.competitorNotes ?? {}).map(([domain, n]) => ({ domain, status: n.status, note: n.note, by: n.by, at: new Date(n.at).toISOString() })),
    localPlaces: (p.localPlaces ?? []).map((x) => ({ name: x.name, region: x.region, source: x.source })),
    aiAliases: p.aiAliases ?? null,
    exclusions: { patterns: p.excludedPatterns ?? [], pages: p.excludedPages ?? [] },
    missing: gapsOf(p),
    record: { createdAt: new Date(p.createdAt).toISOString(), updatedAt: new Date(p.updatedAt).toISOString(), createdBy: p.createdBy ?? null, updatedBy: p.updatedBy ?? null },
  };
}

const REGISTRY_NOTE =
  "Rules (brand terms, cities, service terms) and URL exclusions reach the Search Console store when the app next loads: the browser pushes the client list whenever it changes. Until then the MCP's Search Console numbers use the old rules.";

const currentRow = async (id) => {
  const row = ((await readTables(["project"])).tables.project || []).find((x) => x.id === id);
  if (!row) throw new Error("The client is gone.");
  return row;
};

export function registerClientTools(server) {
  server.registerTool(
    "get_project",
    {
      title: "Everything RankLens holds about one client",
      description:
        "Read-only. The client's record: name, domain, notes, industry, project start date, the business facts (legal and Google name, address, phone, email, hours, map point, price range, service radius, description, logo) and the owner (name, role, bio, photo), the brand and service terms, cities, competitor names, the Local grid's places, AI aliases, and the URL exclusions, plus 'missing': what is still empty that the site's schema and the reports need. Source: the project record in the hosted vault, with its last-changed date and who changed it. Search Console shows the property only; it is connected by the user. The owner's date of birth and gender are recorded by the app and never returned.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await currentRow((await resolveProject(project)).id);
      return json({ source: "project record in the hosted vault", ...describe(p) });
    }),
  );

  server.registerTool(
    "create_project",
    {
      title: "Add a new client",
      description:
        "Write (dryRun: true first, show the user, run it only on their yes). Creates a client from a name and a domain, with any of the facts update_project takes (business, owner, terms, cities, ...). Refused when the domain or the name already belongs to a client (a trashed one too: restore it in the app). It does NOT connect Search Console: only the user does that (connect_gsc_property, after their yes), so there is no gscProperty here. Nothing paid is switched on. Idempotent with dedupeKey. The app picks the new client up the next time it loads.",
      inputSchema: { name: z.string().min(1).max(150), domain: z.string().min(3).max(300).describe("Any form: https://www.acme.com/, acme.com."), gscProperty: GSC_REFUSAL, ...FIELDS, dryRun: DRY_RUN, dedupeKey: DEDUPE, evidence: EVIDENCE },
    },
    guarded(async ({ dryRun, dedupeKey, evidence, ...args }) => {
      if (args.gscProperty !== undefined) throw new Error("Search Console is connected by the user (connect_gsc_property, after their yes), not when a client is created.");
      const c = clock();
      const id = dedupeKey ? `claude-${crypto.createHash("sha1").update(`project|${dedupeKey}`).digest("hex").slice(0, 24)}` : crypto.randomUUID();
      let preview;
      const out = await writeTables(
        ["project"],
        (t) => {
          const rows = t.project || [];
          const prior = rows.find((x) => x.id === id);
          if (prior) {
            preview = { exists: true, row: prior };
            return { ops: [{ op: "insert", table: "project", row: prior }] };
          }
          const domain = normalizeDomain(args.domain);
          if (!domain) throw new Error(`"${args.domain}" is not a domain.`);
          const sameDomain = rows.find((x) => projectDomain(x) === domain);
          if (sameDomain) throw new Error(`${sameDomain.name} already has ${domain}${sameDomain.trashedAt ? " (in the trash: restore it in the app)" : ""}. Use update_project on it.`);
          const sameName = rows.find((x) => (x.name || "").trim().toLowerCase() === args.name.trim().toLowerCase());
          if (sameName) throw new Error(`A client named "${sameName.name}" already exists (${projectDomain(sameName) ?? "no domain"}). Pick a different name.`);
          const { next, changes } = applyFields({ id, createdAt: c.now, updatedAt: c.now }, args, c.now);
          const row = { ...next, createdBy: CLAUDE, updatedBy: CLAUDE, updatedAt: c.now };
          preview = { exists: false, row, fields: changes.map((x) => x.field) };
          return { ops: [{ op: "insert", table: "project", row }] };
        },
        { dryRun },
      );
      forgetProjects();
      const exists = preview.exists || out.changes[0]?.status === "exists";
      const row = out.changes[0]?.after ?? preview.row;
      const say = exists ? "Already exists (same dedupeKey): returned as is." : dryRun ? `Would add the client "${row.name}" (${row.domain}).` : `Added the client "${row.name}" (${row.domain}).`;
      return json({
        project: projectRef(row),
        ...writeReport(say, out),
        ...(evidence ? { evidence } : {}),
        fieldsSet: preview.fields ?? [],
        missing: gapsOf(row),
        next: "Search Console is connected by the user. Add keywords, services and the rank schedule when they ask. " + REGISTRY_NOTE,
      });
    }),
  );

  server.registerTool(
    "update_project",
    {
      title: "Correct a client's facts",
      description:
        "Write (dryRun: true first, show the user, run it only on their yes). Changes only the fields passed. Scalars set with a value and clear with null; business and owner merge field by field (null clears one field); the lists (industry, brandTerms, serviceTerms, cities, competitorNames, localPlaces, hours) REPLACE the whole list, so read get_project first. The dry run and the result show each field's before → after. Not here: the Search Console property (connect_gsc_property, after the user's yes), trash/restore/delete, and the owner's date of birth and gender (app only). Telephones are stored as +1XXXXXXXXXX. Text may not contain the agency's name or 'disavow'. Refused for a client in the trash.",
      inputSchema: { project: PROJECT, name: z.string().min(1).max(150).optional(), domain: z.string().min(3).max(300).optional().describe("Changes the canonical domain the client is found by."), gscProperty: GSC_REFUSAL, ...FIELDS, dryRun: DRY_RUN, evidence: EVIDENCE },
    },
    guarded(async ({ project, dryRun, evidence, ...args }) => {
      if (args.gscProperty !== undefined) throw new Error("Search Console is connected by the user (connect_gsc_property, after their yes).");
      const p = await resolveProject(project);
      const c = clock();
      let changes = [];
      let after;
      const out = await writeTables(
        ["project"],
        (t) => {
          const rows = t.project || [];
          const cur = rows.find((x) => x.id === p.id);
          if (!cur) throw new Error("The client is gone.");
          if (cur.trashedAt) throw new Error(`${cur.name} is in the trash. Restore it in the app first.`);
          if (args.domain !== undefined) {
            const d = normalizeDomain(args.domain);
            const clash = d && rows.find((x) => x.id !== cur.id && projectDomain(x) === d);
            if (clash) throw new Error(`${clash.name} already resolves to ${d}.`);
          }
          if (args.name !== undefined) {
            const clash = rows.find((x) => x.id !== cur.id && !x.trashedAt && (x.name || "").trim().toLowerCase() === args.name.trim().toLowerCase());
            if (clash) throw new Error(`A client named "${clash.name}" already exists.`);
          }
          const r = applyFields(cur, args, c.now);
          changes = r.changes;
          after = r.next;
          if (!changes.length) return { ops: [] };
          return { ops: [{ op: "put", table: "project", row: { ...r.next, updatedAt: c.now, updatedBy: CLAUDE } }] };
        },
        { dryRun },
      );
      forgetProjects();
      const say = !changes.length
        ? "Nothing to change: the record already says this."
        : dryRun
          ? `Would change ${changes.length} field(s): ${changes.map((x) => x.field).join(", ")}.`
          : `Changed ${changes.length} field(s): ${changes.map((x) => x.field).join(", ")}.`;
      const ruleChanged = changes.some((x) => ["brandTerms", "serviceTerms", "cities", "domain", "name"].includes(x.field));
      return json({
        project: projectRef(after ?? p),
        ...writeReport(say, { ...out, changes: changes.map((x) => ({ ...x, before: redact(x.before), after: redact(x.after) })) }),
        ...(evidence ? { evidence } : {}),
        ...(ruleChanged && !dryRun ? { note: REGISTRY_NOTE } : {}),
      });
    }),
  );

  server.registerTool(
    "set_exclusions",
    {
      title: "Hide junk URLs from a client's Search Console numbers",
      description:
        "Read and write. With nothing to add or remove it returns the client's exclusion lists. Otherwise adds/removes URL patterns (a substring such as /commodity/, lower-cased; at least 3 characters) and exact page URLs, hiding them from every Search Console number the app and the MCP report; nothing is deleted, restoring is the same call with remove. The dry run (and the result) says how many of the client's stored pages the patterns would hide and their clicks over the last 28 days, so a pattern that is too broad shows before it is saved. The Search Console store applies the lists when the app next loads (it pushes them).",
      inputSchema: {
        project: PROJECT,
        addPatterns: z.array(z.string().min(1).max(200)).max(50).optional(),
        removePatterns: z.array(z.string().min(1).max(200)).max(50).optional(),
        addPages: z.array(z.string().min(1).max(1000)).max(200).optional().describe("Exact page URLs."),
        removePages: z.array(z.string().min(1).max(1000)).max(200).optional(),
        dryRun: DRY_RUN,
        evidence: EVIDENCE,
      },
    },
    guarded(async ({ project, addPatterns = [], removePatterns = [], addPages = [], removePages = [], dryRun, evidence }) => {
      const p = await resolveProject(project);
      const asking = addPatterns.length + removePatterns.length + addPages.length + removePages.length > 0;
      if (!asking) {
        const cur = await currentRow(p.id);
        return json({ project: projectRef(cur), source: "project record in the hosted vault", patterns: cur.excludedPatterns ?? [], pages: cur.excludedPages ?? [] });
      }
      const patterns = addPatterns.map((x) => x.trim().toLowerCase()).filter(Boolean);
      for (const x of patterns) {
        banned("pattern", x);
        if (x.length < 3 || /^[/.\s]+$/.test(x) || /^https?:?\/*$/.test(x)) throw new Error(`The pattern "${x}" is too short or too broad: it could hide the whole site. Use at least 3 characters such as /commodity/.`);
      }
      const pages = addPages.map((u) => url("page", u));
      let before = { patterns: [], pages: [] };
      let afterLists;
      const c = clock();
      const out = await writeTables(
        ["project"],
        (t) => {
          const cur = (t.project || []).find((x) => x.id === p.id);
          if (!cur) throw new Error("The client is gone.");
          if (cur.trashedAt) throw new Error(`${cur.name} is in the trash. Restore it in the app first.`);
          before = { patterns: cur.excludedPatterns ?? [], pages: cur.excludedPages ?? [] };
          const rmP = new Set(removePatterns.map((x) => x.trim().toLowerCase()));
          const rmU = new Set(removePages.map((x) => x.trim()));
          const nextPatterns = [...new Set([...before.patterns.filter((x) => !rmP.has(x)), ...patterns])];
          const nextPages = [...new Set([...before.pages.filter((x) => !rmU.has(x)), ...pages])];
          afterLists = { patterns: nextPatterns, pages: nextPages };
          if (JSON.stringify(before) === JSON.stringify(afterLists)) return { ops: [] };
          const row = { ...cur, updatedAt: c.now, updatedBy: CLAUDE };
          if (nextPatterns.length) row.excludedPatterns = nextPatterns;
          else delete row.excludedPatterns;
          if (nextPages.length) row.excludedPages = nextPages;
          else delete row.excludedPages;
          return { ops: [{ op: "put", table: "project", row }] };
        },
        { dryRun },
      );
      forgetProjects();
      // What the new patterns would hide, from the stored Search Console pages (best effort: not every client syncs).
      let impact = { available: false, note: "No Search Console history is stored for this client, so the effect cannot be counted." };
      try {
        const g = await gscClientForProject(p.id);
        if (g) {
          const r = await gsc.pages(g, undefined, undefined, { limit: 5000 });
          const all = r.rows ?? [];
          const hit = (page) => {
            const u = String(page).toLowerCase();
            return afterLists.patterns.some((x) => u.includes(x)) || afterLists.pages.some((x) => x.toLowerCase() === u);
          };
          const hid = all.filter((x) => hit(x.page));
          const clicks = (rows) => rows.reduce((s, x) => s + (x.clicks ?? 0), 0);
          impact = {
            available: true,
            range: r.range ? `${r.range.start} → ${r.range.end}` : null,
            storedPagesChecked: all.length,
            pagesHidden: hid.length,
            clicksHidden: clicks(hid),
            clicksTotal: clicks(all),
            examples: hid.slice(0, 5).map((x) => x.page),
            ...(all.length && hid.length / all.length > 0.5 ? { warning: "These lists would hide more than half of the client's pages. Check the patterns." } : {}),
          };
        }
      } catch {
        /* the impact is a courtesy; the lists are what matter */
      }
      const same = JSON.stringify(before) === JSON.stringify(afterLists);
      const say = same ? "Nothing to change: the lists already say this." : dryRun ? "Would change the exclusion lists." : "Exclusion lists changed.";
      const compact = same ? [] : [{ field: "exclusions", before, after: afterLists }];
      return json({ project: projectRef(p), ...writeReport(say, { ...out, changes: compact }), ...(evidence ? { evidence } : {}), before, after: afterLists, impact, ...(same || dryRun ? {} : { note: REGISTRY_NOTE }) });
    }),
  );
}

/** Private owner fields never appear in a change report. */
function redact(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) return Object.fromEntries(Object.entries(v).filter(([k]) => !PRIVATE_OWNER.has(k)));
  return v;
}
