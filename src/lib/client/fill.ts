// ---------------------------------------------------------------------------
// Filling the client record from what the client already told you.
//
// The intake tab was shipped first and on its own it was half a feature: the
// answers arrived, sat in their own tab, and the Business, Owner and Services
// tabs stayed as empty as before. Twenty-five answers became twenty-five
// things to copy by hand, which is the same work as before with an extra step.
// The operator's reaction was the correct one — "I thought the data would go
// in Business, Owner and Services".
//
// So this reads the answers and writes the record. Three rules make it safe
// enough to run without reading every row first.
//
// IT WRITES NOTHING UNTIL IT IS ACCEPTED. planFill() only reads; every write
// is a closure the caller runs after the operator has seen the value and the
// answer it came from, side by side.
//
// IT IS FILL-ONLY. A field somebody has already typed into is never
// overwritten — it is reported as already set and skipped. The record is the
// operator's; this only fills blanks.
//
// AND IT REFUSES LOUDLY. An answer whose shape is not regular enough to be
// certain about is not "best effort"-ed into a field; it comes back in
// leftForYou with the reason, so the thing the operator still has to do is a
// short list instead of a silent gap. fillParse.ts is where that line is
// drawn and it is drawn deliberately hard.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import type { BusinessFacts, OwnerIdentity } from "@/lib/client/types";
import { addService, upsertService, type ServicePage, type ServiceTier } from "@/lib/client/services";
import { addBrand, allBrands, brandId } from "@/lib/schema/brands";
import { saysNothing, type IntakeAnswer } from "@/lib/client/intakeRules";
import { targetFor } from "@/lib/client/carry";
import {
  mergeTiers,
  parseLabelledPackages,
  parseNamedPrices,
  parseNamedWarranties,
  parseProductLines,
  parseTierNames,
} from "@/lib/client/fillParse";

/** One proposed change, with the evidence for it. */
export interface FillWrite {
  id: string;
  /** "Owner ▸ Name", "Ceramic Coating ▸ Tiers & pricing". */
  label: string;
  /** Exactly what will be written, rendered. */
  shown: string;
  /** Answers this came from, so the operator checks the reading not the rule. */
  from: { fieldId: string; answer: string }[];
  /** True when this creates something rather than filling a blank. */
  creates?: boolean;
  /**
   * Do it, and say whether anything was actually written.
   *
   * The answer matters because the answers are stamped with where they went.
   * A write whose target had gone — its service unticked, or filled by hand
   * since the list was drawn up — used to do nothing and stamp the answer
   * anyway, which is the record asserting a value that is not there.
   */
  apply: () => Promise<boolean>;
}

export interface FillPlan {
  writes: FillWrite[];
  /** Answers with content that nothing could safely map, and why. */
  leftForYou: { fieldId: string; fieldLabel: string; answer: string; why: string }[];
  /** Fields that already hold something. Never touched. */
  alreadySet: { label: string; fieldId: string }[];
  /** Answers that say nothing — "n/a", "No". Not a gap, so not listed above. */
  emptyAnswers: number;
}

/**
 * Which service an intake field belongs to, by the prefix of its id.
 *
 * The SECTION would be the obvious source and it is the wrong one: real
 * sections read "Ceramic Coating and Paint Correction" and "Window Tinting
 * and Windshield Protection Film", which are two services each, and splitting
 * prose on "and" is how a tool invents a service called "Windshield
 * Protection Film" that nobody sells separately. The field id prefix is the
 * form's own stable key and it does not have that problem.
 */
interface ServiceGroup {
  key: string;
  /** The name a service gets if this project has none matching. */
  name: string;
  /** Field ids belonging to it, beyond those starting with `key`. */
  extra?: string[];
  /** Lower-case fragments that mean an EXISTING service is this one. */
  terms: string[];
}

const GROUPS: ServiceGroup[] = [
  { key: "ppf", name: "Paint Protection Film", extra: ["headlightPPF"], terms: ["ppf", "paint protection", "clear bra"] },
  { key: "coat", name: "Ceramic Coating", terms: ["ceramic", "coating"] },
  {
    key: "tint",
    name: "Window Tinting",
    extra: ["chameleonColors", "chameleonColors_other", "windshieldFilm"],
    terms: ["tint", "window film"],
  },
  { key: "paintCorrection", name: "Paint Correction", terms: ["paint correction", "polish", "buffing"] },
];

function groupFor(fieldId: string): ServiceGroup | undefined {
  // Longest key first so "paintCorrection" is not eaten by a shorter prefix.
  const ordered = [...GROUPS].sort((a, b) => b.key.length - a.key.length);
  return ordered.find((g) => fieldId.startsWith(g.key) || g.extra?.includes(fieldId));
}

/** The suffix after the group key: "coatWarranty" → "warranty". */
function roleOf(fieldId: string, g: ServiceGroup): string {
  if (g.extra?.includes(fieldId)) return fieldId.toLowerCase();
  return fieldId.slice(g.key.length).toLowerCase();
}

/**
 * The existing services a group could mean.
 *
 * All of them, not "one or nothing". Exactly one is a match. Two or more is a
 * question for the operator — and it used to come back as nothing, which the
 * caller read as "this client has no such service" and proposed creating one:
 * whose id could belong to one of the two, so the "new" service's tiers,
 * brands and notes were written straight over hand-typed ones.
 */
function matchServices(g: ServiceGroup, services: readonly ServicePage[]): ServicePage[] {
  return services.filter((s) => {
    const n = s.name.toLowerCase();
    return g.terms.some((t) => n.includes(t));
  });
}

/** Whether the record already holds what a single-field target would write.
 *  Asked when the list is drawn up AND again at the moment of writing, since
 *  the operator may have filled it in by hand in between. */
function holds(path: string, business: BusinessFacts, owner: OwnerIdentity): boolean {
  switch (path) {
    case "business.foundingDate": return !!business.foundingDate;
    case "business.numberOfEmployees": return business.employeesMin !== undefined || business.employeesMax !== undefined;
    case "owner.gender": return !!owner.gender;
    case "owner.birthDate": return !!owner.birthDate;
    case "owner.education": return !!owner.education;
    case "owner.imageUrl": return !!owner.imageUrl;
    case "owner.name": return !!(owner.firstName || owner.lastName || owner.displayName);
    default: return false;
  }
}

function tierText(t: ServiceTier[]): string {
  return t.map((x) => [x.name, x.price, x.warranty].filter(Boolean).join(" · ")).join("   |   ");
}

/**
 * Work out everything that could be filled, and write none of it.
 */
export async function planFill(projectId: string): Promise<FillPlan> {
  const [project, answers, services, catalogue] = await Promise.all([
    db.project.get(projectId),
    db.intakeAnswer.where("projectId").equals(projectId).toArray(),
    db.servicePage.where("projectId").equals(projectId).toArray(),
    allBrands(),
  ]);

  const plan: FillPlan = { writes: [], leftForYou: [], alreadySet: [], emptyAnswers: 0 };
  if (!project || answers.length === 0) return plan;

  const business = project.business ?? {};
  const owner = project.owner ?? {};
  const used = new Set<string>();
  const say = (a: IntakeAnswer) => ({ fieldId: a.fieldId, answer: a.answer });

  // --- the single-value fields, through the carry targets ------------------
  // Reused rather than reimplemented: "what is a founding date" must have one
  // answer in this app, not one per caller.
  for (const a of answers) {
    if (saysNothing(a.answer)) { plan.emptyAnswers++; used.add(a.fieldId); continue; }
    const t = targetFor(a.fieldId);
    if (!t || t.needsService) continue;
    used.add(a.fieldId);

    if (holds(t.path, business, owner)) { plan.alreadySet.push({ label: t.label, fieldId: a.fieldId }); continue; }

    const p = t.plan(a.answer);
    if (!p.ok) {
      plan.leftForYou.push({ fieldId: a.fieldId, fieldLabel: a.fieldLabel, answer: a.answer, why: p.because });
      continue;
    }
    plan.writes.push({
      id: `t:${a.fieldId}`,
      label: t.label,
      shown: p.shown,
      from: [say(a)],
      apply: async () => {
        // Fill-only at the moment of writing, not only when the list was
        // drawn up: the field may have been typed into since.
        const cur = await db.project.get(projectId);
        if (!cur || holds(t.path, cur.business ?? {}, cur.owner ?? {})) return false;
        if (!(await t.apply(projectId, a.answer))) return false;
        await db.intakeAnswer.update(a.id, { applied: true, appliedTo: t.path });
        return true;
      },
    });
  }

  // --- the per-service fields ----------------------------------------------
  const perGroup = new Map<string, IntakeAnswer[]>();
  for (const a of answers) {
    if (used.has(a.fieldId)) continue;
    const g = groupFor(a.fieldId);
    if (!g) continue;
    if (saysNothing(a.answer)) { plan.emptyAnswers++; used.add(a.fieldId); continue; }
    if (!perGroup.has(g.key)) perGroup.set(g.key, []);
    perGroup.get(g.key)!.push(a);
    used.add(a.fieldId);
  }

  for (const [key, group] of perGroup) {
    const g = GROUPS.find((x) => x.key === key)!;
    const matches = matchServices(g, services);
    // Two services that both answer to this group — "Ceramic Coating" and
    // "Ceramic Coating (Wheels)" — and nothing here can say which one the
    // client meant. Handed back whole rather than guessed between, and never
    // "solved" by creating a third.
    if (matches.length > 1) {
      const names = matches.map((s) => s.name).join(", ");
      for (const a of group) {
        plan.leftForYou.push({
          fieldId: a.fieldId,
          fieldLabel: a.fieldLabel,
          answer: a.answer,
          why: `this client has ${matches.length} services it could belong to (${names}) — fill it in on the right one by hand`,
        });
      }
      continue;
    }
    const existing = matches[0];
    const svcName = existing?.name ?? g.name;
    const pick = (role: string) => group.find((a) => roleOf(a.fieldId, g) === role);
    const label = (what: string) => `${svcName} ▸ ${what}`;

    // The service itself, when this client has none for it.
    let createdId: string | undefined;
    if (!existing) {
      plan.writes.push({
        id: `svc:${key}`,
        label: `Services ▸ new service`,
        shown: g.name,
        creates: true,
        from: group.slice(0, 2).map(say),
        apply: async () => {
          // A service of exactly this name may have been added by hand since
          // the list was drawn up. Then THAT is the target and nothing is
          // created; the writes below are fill-only, so its values stay.
          const same = (await db.servicePage.where("projectId").equals(projectId).toArray()).find(
            (s) => s.name.trim().toLowerCase() === g.name.toLowerCase(),
          );
          if (same) {
            createdId = same.id;
            return false;
          }
          createdId = await addService(projectId, g.name);
          const svc = await db.servicePage.get(createdId);
          // Named from this list, not proposed from a URL slug — so it is a
          // confirmed name and may reach the markup.
          if (svc) await upsertService({ ...svc, nameConfirmed: true });
          return true;
        },
      });
    }
    const targetId = () => existing?.id ?? createdId;
    /**
     * Change the target service, if there is one and `fn` has something to
     * change. `fn` returns undefined for a field that already holds a value:
     * FILL-ONLY is checked again here, at the moment of writing, because the
     * plan was drawn up from a read that may be minutes old.
     */
    const patch = async (fn: (s: ServicePage) => ServicePage | undefined): Promise<boolean> => {
      const id = targetId();
      if (!id) return false;
      const svc = await db.servicePage.get(id);
      const next = svc && fn(svc);
      if (!next) return false;
      await upsertService(next);
      return true;
    };
    const stamp = async (a: IntakeAnswer, to: string) => {
      await db.intakeAnswer.update(a.id, { applied: true, appliedTo: to });
    };

    // Brands — the product the shop actually installs.
    const brandAnswers = [pick("brand"), pick("productlines")].filter(Boolean) as IntakeAnswer[];
    const wantBrands: string[] = [];
    for (const a of brandAnswers) {
      const parsed = parseProductLines(a.answer) ?? [a.answer.trim()];
      for (const b of parsed) if (b && !wantBrands.some((x) => brandId(x) === brandId(b))) wantBrands.push(b);
    }
    if (wantBrands.length > 0) {
      if ((existing?.brands ?? []).length > 0) {
        plan.alreadySet.push({ label: label("Brands"), fieldId: brandAnswers[0].fieldId });
      } else {
        const unlisted = wantBrands.filter((b) => !catalogue.some((c) => c.id === brandId(b)));
        plan.writes.push({
          id: `brands:${key}`,
          label: label("Brands used"),
          shown: wantBrands.join(", ") + (unlisted.length ? `  (adds ${unlisted.join(", ")} to the catalogue)` : ""),
          from: brandAnswers.map(say),
          apply: async () => {
            if (!(await patch((s) => ((s.brands ?? []).length > 0 ? undefined : { ...s, brands: wantBrands })))) return false;
            for (const b of unlisted) await addBrand(b);
            for (const a of brandAnswers) await stamp(a, `${svcName}.brands`);
            return true;
          },
        });
      }
    }

    // Turnaround — recorded, never published. See services.ts.
    const turn = pick("turnaround");
    if (turn) {
      if (existing?.turnaround) plan.alreadySet.push({ label: label("Turnaround"), fieldId: turn.fieldId });
      else
        plan.writes.push({
          id: `turn:${key}`,
          label: label("Turnaround"),
          shown: turn.answer.trim(),
          from: [say(turn)],
          apply: async () => {
            if (!(await patch((s) => (s.turnaround ? undefined : { ...s, turnaround: turn.answer.trim() })))) return false;
            await stamp(turn, `${svcName}.turnaround`);
            return true;
          },
        });
    }

    // Notes — the client's own extra detail about the service.
    const note = pick("notes");
    if (note) {
      if (existing?.notes) plan.alreadySet.push({ label: label("Notes"), fieldId: note.fieldId });
      else
        plan.writes.push({
          id: `notes:${key}`,
          label: label("Notes"),
          shown: note.answer.trim(),
          from: [say(note)],
          apply: async () => {
            if (!(await patch((s) => (s.notes ? undefined : { ...s, notes: note.answer.trim() })))) return false;
            await stamp(note, `${svcName}.notes`);
            return true;
          },
        });
    }

    // Tiers — the part with real money in it.
    const pricing = pick("pricing");
    const addons = pick("addonpricing");
    const packages = pick("packages") ?? pick("tiers");
    const warranty = pick("warranty") ?? pick("warrantyconfirm");

    // Add-ons are priced rows of the same shape as tiers, so they join the
    // same list rather than being discarded — "Headlight Pair — $200" is a
    // real offer this shop makes. When no price was shared they are still
    // named rows, which is the documented "we do this, ask us" shape.
    const addonTiers = addons
      ? parseNamedPrices(addons.answer) ?? parseTierNames(addons.answer)?.map((name) => ({ name }))
      : undefined;
    const prices = [...(pricing ? parseNamedPrices(pricing.answer) ?? [] : []), ...(addonTiers ?? [])];
    // Packages are usually written out in prose, one labelled paragraph each.
    // That shape carries a description as well as a name, so it is tried
    // before the plain comma-list reading.
    const described = packages ? parseLabelledPackages(packages.answer) : undefined;
    const tierNames = packages && !described ? parseTierNames(packages.answer) : undefined;
    const warranties = warranty ? parseNamedWarranties(warranty.answer) : undefined;
    const flat = warranty && !warranties && warranty.answer.trim().length <= 60 ? warranty.answer.trim() : undefined;
    const merged = mergeTiers({
      prices: prices.length ? prices : undefined,
      described,
      names: tierNames,
      warranties,
      flatWarranty: flat,
    });

    if (merged.tiers.length > 0) {
      if ((existing?.tiers ?? []).length > 0) {
        plan.alreadySet.push({ label: label("Tiers & pricing"), fieldId: (pricing ?? packages ?? warranty)!.fieldId });
      } else {
        const rows: ServiceTier[] = merged.tiers.map((t) => ({
          name: t.name,
          price: t.price,
          warranty: t.warranty,
          notes: t.notes,
        }));
        const sources = [pricing, addons, packages, warranty].filter(Boolean) as IntakeAnswer[];
        plan.writes.push({
          id: `tiers:${key}`,
          label: label("Tiers & pricing"),
          shown: tierText(rows),
          from: sources.map(say),
          apply: async () => {
            if (!(await patch((s) => ((s.tiers ?? []).length > 0 ? undefined : { ...s, tiers: rows })))) return false;
            for (const a of sources) await stamp(a, `${svcName}.tiers`);
            return true;
          },
        });
      }
    }

    // Everything in this group that no rule above consumed.
    const consumed = new Set(
      [
        ...brandAnswers.map((a) => a.fieldId),
        turn?.fieldId,
        note?.fieldId,
        ...(merged.tiers.length > 0
          ? [pricing?.fieldId, addons?.fieldId, packages?.fieldId, warranty?.fieldId]
          : []),
      ].filter(Boolean) as string[],
    );
    for (const a of group) {
      if (consumed.has(a.fieldId)) continue;
      plan.leftForYou.push({
        fieldId: a.fieldId,
        fieldLabel: a.fieldLabel,
        answer: a.answer,
        why: whyNot(roleOf(a.fieldId, g), a.answer),
      });
    }
    if (merged.unmatchedWarranties.length > 0) {
      plan.leftForYou.push({
        fieldId: warranty!.fieldId,
        fieldLabel: warranty!.fieldLabel,
        answer: warranty!.answer,
        why: `names tier(s) no other answer lists (${merged.unmatchedWarranties.map((w) => w.name).join(", ")}) — a warranty must not invent the tier it warrants`,
      });
    }
  }

  // Answers belonging to no group and no target at all.
  for (const a of answers) {
    if (used.has(a.fieldId)) continue;
    if (saysNothing(a.answer)) { plan.emptyAnswers++; continue; }
    plan.leftForYou.push({
      fieldId: a.fieldId,
      fieldLabel: a.fieldLabel,
      answer: a.answer,
      why: "no field in the record holds this",
    });
  }

  plan.writes.sort((a, b) => a.label.localeCompare(b.label));
  plan.leftForYou.sort((a, b) => a.fieldId.localeCompare(b.fieldId));
  return plan;
}

const CHOICE_NON_ANSWERS = /^(more than one|several|some of these|all of these|it depends|varies|both of these)\b/i;

function whyNot(role: string, answer: string): string {
  // A multiple-choice answer that resolved nothing is not a parsing problem —
  // the client has not actually answered, and the fix is to ask again.
  if (CHOICE_NON_ANSWERS.test(answer.trim()))
    return "the client picked an option that names nothing — worth asking them again";
  if (role === "pricing" || role === "addonpricing")
    return "no price here carries a currency symbol, so nothing says which number is money";
  if (role === "packages" || role === "tiers")
    return "neither a list of names nor labelled paragraphs — type the tiers in by hand";
  if (role === "warranty" || role === "warrantyconfirm")
    return "no tier to attach it to — fill the tiers in first and run this again";
  if (answer.length > 120) return "too long to be a field value — it is a paragraph";
  return "no rule reads this shape safely";
}

/**
 * Run the writes the operator kept, and count the ones that WROTE.
 *
 * In plan order, because a service has to exist before anything can be
 * written onto it — the create closure records the new id for the writes that
 * follow it. A kept write can still find nothing to do (its new service was
 * not kept, or the field was filled in by hand meanwhile), and counting it as
 * done is how "5 fields filled" appeared over a fill that filled four.
 */
export async function applyFill(plan: FillPlan, keep: ReadonlySet<string>): Promise<number> {
  let done = 0;
  const creates = plan.writes.filter((w) => w.creates && keep.has(w.id));
  const rest = plan.writes.filter((w) => !w.creates && keep.has(w.id));
  for (const w of [...creates, ...rest]) {
    if (await w.apply()) done++;
  }
  return done;
}
