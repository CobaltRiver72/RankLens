// ---------------------------------------------------------------------------
// Carrying what a client said into the record, without touching what they
// said.
//
// The intake table is testimony and never changes. But an answer is only
// useful once its CONTENT reaches a field the generator reads, and retyping
// fifty-five answers by hand is how a tool ends up unused. So this is the
// bridge: it reads an answer, works out what it would write and where, and
// writes it only when the operator presses the button.
//
// THREE RULES, all of them learned from the same failure elsewhere in this
// codebase — a machine reading a sentence and getting it confidently wrong.
//
// 1. IT SHOWS THE VALUE BEFORE IT WRITES IT. Every target renders exactly
//    what would land in the field. A coating price written as a sentence of
//    several tiers parsed to the warranty term in front of the first one, for
//    months, because nothing ever displayed the interpretation next to the
//    words it came from.
//
// 2. IT REFUSES RATHER THAN GUESSES. A target that cannot read an answer says
//    what it needed instead, and no button appears. Most intake answers are
//    sentences naming two package tiers at once, or a warranty plus the
//    credit that goes with it — and there is no honest automatic reading of
//    those. They are left for a person, with a copy button, which
//    is not a failure of this module but the correct answer.
//
// 3. IT RECORDS WHERE IT WENT. The business record holds a value and no
//    history; appliedTo on the answer is the only thing that will later say
//    this came from the client's own mouth rather than from somebody's guess.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { saysNothing } from "@/lib/client/intakeRules";
import { upsertService, type ServicePage } from "@/lib/client/services";

/** What a carry would do, rendered for the operator before it does it. */
export type CarryPlan =
  | { ok: true; shown: string }
  | { ok: false; because: string };

export interface CarryTarget {
  /** Stable, and stored on the answer as provenance: "business.foundingDate". */
  path: string;
  /** What the operator reads: "Business ▸ Founded". */
  label: string;
  /** True when the target is one service among several and needs picking. */
  needsService?: boolean;
  /** What this answer would become, or why it cannot become anything. */
  plan(answer: string): CarryPlan;
  /** Do it, and say whether anything was actually written. `serviceId` is set
   *  only for service-scoped targets. */
  apply(projectId: string, answer: string, serviceId?: string): Promise<boolean>;
  /** Where it landed, for the provenance stamp. Defaults to `path`; the
   *  service-scoped targets name the service they wrote to, because
   *  "service.turnaround" does not say WHICH service and the operator has
   *  several. */
  stamp?(serviceName?: string): string;
}

// --- readers -----------------------------------------------------------------

/** "1996-03-01", "1996-03", "1996" — and nothing else. */
function readIsoDate(raw: string): string | undefined {
  const t = raw.trim();
  return /^\d{4}(-\d{2}(-\d{2})?)?$/.test(t) ? t : undefined;
}

/** "2 to 5", "2-5", "12", "12+" → a range. Both ends, never one invented. */
function readRange(raw: string): { min: number; max?: number } | undefined {
  const t = raw.trim();
  const two = /^(\d{1,6})\s*(?:to|-|–|—)\s*(\d{1,6})$/i.exec(t);
  if (two) {
    const a = Number(two[1]);
    const b = Number(two[2]);
    return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  const one = /^(\d{1,6})\s*\+?$/.exec(t);
  if (one) {
    // "12+" is a floor with no ceiling; "12" is exactly twelve.
    return t.endsWith("+") ? { min: Number(one[1]) } : { min: Number(one[1]), max: Number(one[1]) };
  }
  return undefined;
}

async function patchBusiness(projectId: string, patch: Record<string, unknown>): Promise<void> {
  const cur = await db.project.get(projectId);
  if (!cur) return;
  await db.project.update(projectId, { business: { ...(cur.business ?? {}), ...patch } });
}

async function patchOwner(projectId: string, patch: Record<string, unknown>): Promise<void> {
  const cur = await db.project.get(projectId);
  if (!cur) return;
  await db.project.update(projectId, { owner: { ...(cur.owner ?? {}), ...patch } });
}

// --- the targets --------------------------------------------------------------

const FOUNDED: CarryTarget = {
  path: "business.foundingDate",
  label: "Business ▸ Founded",
  plan(a) {
    const d = readIsoDate(a);
    return d
      ? { ok: true, shown: d }
      : { ok: false, because: "needs a date on its own, like 1996-03-01 or 1996" };
  },
  async apply(projectId, a) {
    const d = readIsoDate(a);
    if (!d) return false;
    await patchBusiness(projectId, { foundingDate: d });
    return true;
  },
};

const EMPLOYEES: CarryTarget = {
  path: "business.numberOfEmployees",
  label: "Business ▸ Employees",
  plan(a) {
    const r = readRange(a);
    if (!r) return { ok: false, because: "needs a count or a range, like 12 or 2 to 5" };
    return { ok: true, shown: r.max === undefined ? `${r.min} or more` : r.max === r.min ? `${r.min}` : `${r.min} to ${r.max}` };
  },
  async apply(projectId, a) {
    const r = readRange(a);
    if (!r) return false;
    await patchBusiness(projectId, { employeesMin: r.min, employeesMax: r.max });
    return true;
  },
};

const GENDER: CarryTarget = {
  path: "owner.gender",
  label: "Owner ▸ Gender (private note)",
  plan(a) {
    const t = a.trim();
    return t && !saysNothing(t) ? { ok: true, shown: t } : { ok: false, because: "nothing to record" };
  },
  async apply(projectId, a) {
    if (!a.trim()) return false;
    await patchOwner(projectId, { gender: a.trim() });
    return true;
  },
};

const OWNER_NAME: CarryTarget = {
  path: "owner.name",
  label: "Owner ▸ Name",
  plan(a) {
    // Trimmed for READING only. Real answers arrive with the trailing space
    // the client typed and the stored answer keeps it, byte for byte; what
    // goes in the name field is a name.
    const parts = a.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return { ok: false, because: "nothing to record" };
    if (parts.length === 1) return { ok: true, shown: `${parts[0]} (as a display name — no surname given)` };
    return { ok: true, shown: `${parts[0]} / ${parts.slice(1).join(" ")}` };
  },
  async apply(projectId, a) {
    const parts = a.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return false;
    // One word is not a first name with a missing surname — it is what this
    // person goes by. Splitting it into firstName and an empty lastName would
    // publish half a person.
    if (parts.length === 1) await patchOwner(projectId, { displayName: parts[0] });
    else await patchOwner(projectId, { firstName: parts[0], lastName: parts.slice(1).join(" ") });
    return true;
  },
};

const BIRTH_DATE: CarryTarget = {
  path: "owner.birthDate",
  label: "Owner ▸ Date of birth (private note)",
  plan(a) {
    const d = readIsoDate(a);
    return d ? { ok: true, shown: d } : { ok: false, because: "needs a date like 1984-02-11" };
  },
  async apply(projectId, a) {
    const d = readIsoDate(a);
    if (!d) return false;
    await patchOwner(projectId, { birthDate: d });
    return true;
  },
};

const EDUCATION: CarryTarget = {
  path: "owner.education",
  label: "Owner ▸ Education (private note)",
  plan(a) {
    const t = a.trim();
    return t && !saysNothing(t) && t.length <= 160
      ? { ok: true, shown: t }
      : { ok: false, because: "nothing to record" };
  },
  async apply(projectId, a) {
    if (!a.trim()) return false;
    await patchOwner(projectId, { education: a.trim() });
    return true;
  },
};

/**
 * The owner's photo — but only when the answer is actually a web address.
 *
 * The intake form collects a FILE and the answer that reaches here is the
 * filename it was saved under. A filename is not a URL and there is no way to
 * turn one into the other without knowing where it ended up, so this refuses
 * and says where to paste the real address. It exists so the answer stops
 * being reported as "no field in the record holds this", which was simply
 * untrue — the field is right there on the Owner tab.
 */
const PHOTO: CarryTarget = {
  path: "owner.imageUrl",
  label: "Owner ▸ Photo URL",
  plan(a) {
    const t = a.trim();
    if (/^https?:\/\/\S+$/i.test(t)) return { ok: true, shown: t };
    return {
      ok: false,
      because: "a filename, not a web address — upload it and paste the https:// link into Owner ▸ Photo URL",
    };
  },
  async apply(projectId, a) {
    const t = a.trim();
    if (!/^https?:\/\/\S+$/i.test(t)) return false;
    await patchOwner(projectId, { imageUrl: t });
    return true;
  },
};

const TURNAROUND: CarryTarget = {
  path: "service.turnaround",
  label: "Services ▸ Turnaround",
  needsService: true,
  plan(a) {
    const t = a.trim();
    return t && !saysNothing(t)
      ? { ok: true, shown: t }
      : { ok: false, because: "nothing to record" };
  },
  stamp(serviceName) {
    return serviceName ? `service.turnaround (${serviceName})` : "service.turnaround";
  },
  async apply(projectId, a, serviceId) {
    if (!serviceId) return false;
    const svc = (await db.servicePage.get(serviceId)) as ServicePage | undefined;
    // A service that has since been deleted, or belongs to another client, is
    // not somewhere to write. Returning false keeps the answer unstamped
    // rather than claiming a value that is not anywhere.
    if (!svc || svc.projectId !== projectId) return false;
    // Verbatim, because a turnaround is never published — it is there for the
    // operator to write page copy from, and "1 to 2 days" is what they want
    // to read, not a normalisation of it.
    await upsertService({ ...svc, turnaround: a.trim() });
    return true;
  },
};

/**
 * The target an intake field id maps to, if any.
 *
 * Matched on the field id rather than the label, because the label is prose
 * and changes between form revisions. Suffix matching for the per-service
 * ones, since every service prefixes its own: ppfTurnaround, coatTurnaround,
 * tintTurnaround.
 *
 * MOST FIELD IDS MAP TO NOTHING, and that is the honest answer rather than a
 * gap to fill. "Which coating packages do you offer?" is answered with "Both
 * 3-Year and 5-Year", which is a sentence about two tiers that do not exist
 * in the record yet; no rule turns it into tier rows without inventing
 * prices, names and an ordering nobody gave.
 */
export function targetFor(fieldId: string): CarryTarget | undefined {
  const f = String(fieldId ?? "").toLowerCase();
  if (f === "founded" || f === "foundingdate" || f === "foundeddate") return FOUNDED;
  if (f === "employees" || f === "numberofemployees" || f === "staff" || f === "headcount") return EMPLOYEES;
  if (f === "gender") return GENDER;
  if (f === "dob" || f === "dateofbirth" || f === "birthdate") return BIRTH_DATE;
  if (f === "education") return EDUCATION;
  if (f === "photo" || f === "headshot" || f === "ownerphoto") return PHOTO;
  if (f === "fullname" || f === "ownername") return OWNER_NAME;
  if (f.endsWith("turnaround")) return TURNAROUND;
  return undefined;
}

/**
 * Carry one answer into the record and stamp the answer with where it went.
 *
 * The stamp is the whole reason this is one function rather than two calls:
 * a value in the business record with no provenance is indistinguishable from
 * a value somebody typed from memory, and six months later nobody can tell
 * which facts came from the client.
 */
export async function carryAnswer(
  answerId: string,
  projectId: string,
  target: CarryTarget,
  answer: string,
  serviceId?: string,
): Promise<boolean> {
  const wrote = await target.apply(projectId, answer, serviceId);
  // ONLY stamp what actually happened. A tick and a "carried into
  // business.foundingDate" beside an answer whose write silently did nothing
  // is worse than no stamp: it is the record asserting a value that is not
  // anywhere, in the one place built to be trustworthy.
  if (!wrote) return false;
  const serviceName = serviceId ? (await db.servicePage.get(serviceId))?.name : undefined;
  await db.intakeAnswer.update(answerId, {
    applied: true,
    appliedTo: target.stamp ? target.stamp(serviceName) : target.path,
  });
  return true;
}
