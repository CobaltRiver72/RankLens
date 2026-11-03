// The Marketplace and the Link Plan, the parts Claude couldn't do (docs/MCP-PARITY-PLAN.md §7):
//   upsert_vendor       add a vendor, or edit its price, tags, contacts and notes (replace, not only append)
//   get_placement_kit   one planned link's kit: the article, link, author, images, checks, status and what was sent
// (list_vendors' needsData / untagged filters and link_plan's kit status, fees, paid date and invoice reference are in
// marketplace.mjs; link_spend is in linkSpend.mjs.)
//
// A vendor is the agency's own directory row: no client's data and no paid metric is touched here. DR and traffic have their
// own provenance (an import or a live Ahrefs check) and are never written by hand.
import { z } from "zod";
import { normalizeDomain } from "../../src/lib/projectDomain.ts";
import { vendorNeedsData } from "../../src/lib/marketplace/types.ts";
import { readiness, kitId } from "../../src/lib/placement/kit.ts";
import { CLAUDE, clock, randomId, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, EVIDENCE, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { showPlanItem, vendorTables, vendorView } from "./marketplace.mjs";
import { checkContext, runChecks, showCheck, showKit, showProfile } from "./placement.mjs";
import { copyView } from "./richBlocks.mjs";

const VENDOR_STATUS = z.enum(["available", "shortlisted", "contacted", "purchased", "rejected"]);
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const PRICE_FIELDS = ["minPrice", "avgPrice", "medianPrice", "sellersCount"];

/** Trim, drop empties, dedupe case-insensitively keeping the first spelling (the app's normalizeTags). */
function normalizeTags(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list ?? []) {
    const t = String(raw ?? "").trim();
    const k = t.toLowerCase();
    if (!t || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

const CONTACT = z
  .object({
    id: z.string().optional().describe("An existing contact's id (from vendor_detail): edits it."),
    label: z.string().max(200).optional(),
    email: z.string().max(300).optional(),
    url: z.string().max(2000).optional().describe("Website or contact form."),
  })
  .refine((c) => c.id || c.label || c.email || c.url, "A contact needs at least a label, email or url.");

const contactKey = (c) => (c.email ? `e:${c.email.trim().toLowerCase()}` : c.url ? `u:${c.url.trim().toLowerCase()}` : null);

/** A contact in the app's shape. Fields the tool doesn't write (a seller's responsiveness badge, price date) stay when it edits one. */
function buildContact(input, existing) {
  const base = existing ?? { id: `c|${randomId()}` };
  const next = { ...base };
  for (const k of ["label", "email", "url"]) if (input[k] !== undefined) next[k] = input[k].trim() || undefined;
  return next;
}

export function registerVendorTools(server) {
  server.registerTool(
    "upsert_vendor",
    {
      title: "Add or edit a Link Marketplace vendor",
      description:
        "Add a site to the Link Marketplace directory, or edit one already there (found by domain or id): what a link costs (minPrice, avgPrice, medianPrice, sellersCount; null clears one), tags (replace with tags, or addTags / removeTags), contacts (replace with contacts, or addContacts / removeContacts by id or email) and notes (notes replaces them; appendNote adds a dated line), and its status. The same fields the app's pricing editor writes, so a vendor with a price leaves the Needs data queue. Domain authority and traffic are NOT writable here: they come from an import or a live Ahrefs check. Nothing is deleted (reject a vendor with status: rejected). dryRun shows the exact before/after.",
      inputSchema: {
        vendor: z.string().min(1).describe("The vendor's domain (any spelling) or id. An unknown domain is added."),
        minPrice: z.number().min(0).nullable().optional().describe("What you'd actually pay. null clears it."),
        avgPrice: z.number().min(0).nullable().optional(),
        medianPrice: z.number().min(0).nullable().optional(),
        sellersCount: z.number().int().min(0).nullable().optional(),
        tags: z.array(z.string().max(80)).max(50).optional().describe("Replaces the vendor's tags."),
        addTags: z.array(z.string().max(80)).max(50).optional(),
        removeTags: z.array(z.string().max(80)).max(50).optional(),
        contacts: z.array(CONTACT).max(30).optional().describe("Replaces the contact list. An entry with an id (or the same email) keeps that contact's other fields."),
        addContacts: z.array(CONTACT).max(30).optional(),
        removeContacts: z.array(z.string()).max(30).optional().describe("Contact ids or emails to remove."),
        notes: z.string().max(8000).optional().describe("Replaces the notes. An empty string clears them."),
        appendNote: z.string().max(2000).optional().describe("Adds a dated line to the notes."),
        status: VENDOR_STATUS.optional(),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ vendor, dryRun, evidence, ...a }) => {
      if (a.contacts && (a.addContacts || a.removeContacts)) throw new Error("Pass contacts (replace the list) OR addContacts / removeContacts, not both.");
      if (a.tags && (a.addTags || a.removeTags)) throw new Error("Pass tags (replace) OR addTags / removeTags, not both.");
      const dom = normalizeDomain(vendor);
      const out = await writeTables(
        ["linkVendor"],
        (t) => {
          const rows = t.linkVendor || [];
          const cur = rows.find((v) => v.id === vendor) ?? (dom ? rows.find((v) => normalizeDomain(v.domain) === dom) : undefined);
          if (!cur && !dom) throw new Error(`"${vendor}" is neither a vendor in the Marketplace nor a web address (e.g. example.com).`);
          const { now, today } = clock();
          const row = cur ? { ...cur } : { id: `lv|${dom}`, domain: dom, status: "available", contacts: [], source: "manual (claude)", createdAt: now, createdBy: CLAUDE };
          for (const f of PRICE_FIELDS) {
            if (a[f] === undefined) continue;
            if (a[f] === null) delete row[f];
            else row[f] = a[f];
          }
          if (a.tags || a.addTags || a.removeTags) {
            const drop = new Set(normalizeTags(a.removeTags).map((x) => x.toLowerCase()));
            row.tags = normalizeTags(a.tags ?? [...(row.tags ?? []), ...(a.addTags ?? [])]).filter((x) => !drop.has(x.toLowerCase()));
          }
          if (a.contacts) {
            const old = row.contacts ?? [];
            row.contacts = a.contacts.map((c) => {
              const hit = (c.id && old.find((x) => x.id === c.id)) || (contactKey(c) && old.find((x) => contactKey(x) === contactKey(c)));
              if (c.id && !hit) throw new Error(`No contact ${c.id} on ${row.domain}.`);
              return buildContact(c, hit);
            });
          } else if (a.addContacts || a.removeContacts) {
            let list = [...(row.contacts ?? [])];
            const gone = new Set((a.removeContacts ?? []).map((x) => String(x).trim().toLowerCase()));
            list = list.filter((c) => !gone.has(String(c.id).toLowerCase()) && !(c.email && gone.has(c.email.trim().toLowerCase())));
            for (const c of a.addContacts ?? []) {
              const hit = c.id ? list.find((x) => x.id === c.id) : contactKey(c) ? list.find((x) => contactKey(x) === contactKey(c)) : undefined;
              if (c.id && !hit) throw new Error(`No contact ${c.id} on ${row.domain}.`);
              const next = buildContact(c, hit);
              list = hit ? list.map((x) => (x === hit ? next : x)) : [...list, next];
            }
            row.contacts = list;
          }
          if (a.notes !== undefined) row.notes = a.notes.trim() || undefined;
          if (a.appendNote) row.notes = `${row.notes ? `${row.notes}\n` : ""}${today} (Claude): ${a.appendNote}`;
          if (a.status) row.status = a.status;
          // Nothing asked for differs from what is there: no write, no new updatedAt.
          if (cur && JSON.stringify(row) === JSON.stringify(cur)) return { ops: [], result: { created: false, same: row } };
          Object.assign(row, { updatedAt: now, updatedBy: CLAUDE, ...(evidence ? { evidence } : {}) });
          return { ops: [{ op: cur ? "put" : "insert", table: "linkVendor", row }], result: { created: !cur } };
        },
        { dryRun },
      );
      const ch = out.changes[0];
      const before = ch ? ch.before : out.result.same;
      const after = ch ? ch.after : out.result.same;
      const fields = ["minPrice", "avgPrice", "medianPrice", "sellersCount", "status", "notes", "tags", "contacts"];
      const changed = before
        ? fields.filter((f) => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null)).map((f) => ({ field: f, from: before[f] ?? null, to: after[f] ?? null }))
        : fields.filter((f) => after[f] !== undefined && !(Array.isArray(after[f]) && !after[f].length)).map((f) => ({ field: f, from: null, to: after[f] }));
      const { flags } = await vendorTables();
      const created = out.result?.created ?? ch?.status === "insert";
      const name = after.domain;
      return json({
        ...writeReport(
          created ? `${dryRun ? "Would add" : "Added"} ${name} to the Marketplace.` : changed.length ? `${dryRun ? "Would update" : "Updated"} ${name}: ${changed.map((c) => c.field).join(", ")}.` : `Already as asked: nothing to change on ${name}.`,
          out,
        ),
        vendor: { ...vendorView(after, flags), contacts: (after.contacts ?? []).map((c) => ({ id: c.id, label: c.label ?? null, email: c.email ?? null, url: c.url ?? null })) },
        changed,
        needsData: vendorNeedsData(after),
      });
    }),
  );

  server.registerTool(
    "get_placement_kit",
    {
      title: "Read a placement kit",
      description:
        "One planned link's placement kit, read in full: the article (HTML and text; the HTML is what the editor shows), the anchor and target (with its rel and the paragraph it sits in), extra links, the meta title and description and the word count asked for, the author (the saved profile's name and bio) and byline, images with alt text, the pre-order checks run again now (blocks, warnings, what passed, what could not be checked), whether it is ready to send, the Sent version if one was frozen (what went to the vendor), and the planned link it belongs to. Pass the kit id or the planned link's id. A planned link with no kit returns the plan row and says so.",
      inputSchema: { id: z.string().describe("The kit id (kit|<linkPlanItemId>) or the planned link's id (from link_plan)."), checkLinks: z.boolean().optional().describe("Also ask each link's address (free, a few seconds).") },
    },
    guarded(async ({ id, checkLinks }) => {
      const names = ["placementKit", "placementVersion", "authorProfile", "prRelease", "linkPlanItem", "linkVendor", "project", "sitePage"];
      const { tables: t } = await readTables(names);
      const kit = (t.placementKit || []).find((k) => k.id === id || k.linkPlanItemId === id);
      const item = (t.linkPlanItem || []).find((i) => i.id === (kit?.linkPlanItemId ?? id));
      if (!kit) {
        if (!item) throw new Error(`No kit or planned link "${id}". Planned links are in link_plan.`);
        const p = await resolveProject(item.projectId);
        return json({ project: projectRef(p), kit: null, plan: showPlanItem(item), note: `No kit yet for this planned link (${kitId(item.id)} would be its id): create_placement_kit.` });
      }
      const p = await resolveProject(kit.projectId);
      const ctx = await checkContext(p, kit, item);
      const res = runChecks({ p, kit, t, projects: t.project || [], ctx });
      const profile = (t.authorProfile || []).find((a) => a.id === kit.authorProfileId);
      const sent = (t.placementVersion || []).find((v) => v.id === kit.sentVersionId);
      const ready = readiness(kit, res);
      return json({
        project: projectRef(p),
        kit: { ...showKit(kit), copyHtml: kit.copyHtml ?? null, images: (kit.images ?? []).map((i) => ({ sha256: i.file?.sha256 ?? null, name: i.file?.name ?? null, alt: i.alt, caption: i.caption ?? null, source: i.source ?? null, license: i.license ?? null, size: i.size ?? null, align: i.align ?? null, featured: !!i.featured })) },
        plan: item ? showPlanItem(item) : null,
        author: profile ? showProfile(profile) : null,
        checksNow: showCheck(res),
        // The outline (every block, link and picture with an id) and the editor's copy checks; with checkLinks the server asks each link's address.
        copy: await copyView({ kind: "article", html: kit.copyHtml || "", p, tables: t, images: kit.images, mainTarget: kit.link?.targetUrl, wordTarget: kit.wordCountTarget, selfId: kit.id, checkLinks, withAnchors: true }),
        readiness: ready,
        sentVersion: sent ? { id: sent.id, capturedAt: iso(sent.capturedAt), title: sent.title ?? null, links: sent.links ?? [], author: sent.author ?? null, copyText: sent.copyText } : null,
        storedChecksAt: iso(kit.checkedAt),
        source: "the vault's placementKit, placementVersion and linkPlanItem tables; checks run now with the app's own rules.",
      });
    }),
  );
}
