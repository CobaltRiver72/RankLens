// The agencies a client report can carry, and the client's choice, in the vault (tables `reportAgency` and `project.reportBrand`). An agency is hidden, never deleted.

import { db, uid } from "@/lib/db";
import { DEFAULT_ACCENT, agencyProblem, cleanWebsite, type ReportAgency, type ReportBrandChoice } from "./brands";

export interface AgencyInput {
  id?: string;
  name: string;
  website: string;
  accent: string;
  /** undefined: leave the saved logo; "": remove it; a data URI: use it. */
  logo?: string;
}

/** Save a new agency, or edit one. Throws the reason in plain words when the input can't be saved. */
export async function saveAgency(input: AgencyInput): Promise<ReportAgency> {
  const why = agencyProblem({ name: input.name, accent: input.accent || DEFAULT_ACCENT, logo: input.logo });
  if (why) throw new Error(why);
  const now = Date.now();
  const cur = input.id ? await db.reportAgency.get(input.id) : undefined;
  const row: ReportAgency = {
    id: cur?.id ?? uid(),
    name: input.name.trim(),
    ...(cleanWebsite(input.website) ? { website: cleanWebsite(input.website) } : {}),
    accent: (input.accent || DEFAULT_ACCENT).toLowerCase(),
    ...((input.logo === undefined ? cur?.logo : input.logo) ? { logo: input.logo === undefined ? cur?.logo : input.logo } : {}),
    ...(cur?.hidden ? { hidden: true } : {}),
    createdAt: cur?.createdAt ?? now,
    updatedAt: now,
  };
  await db.reportAgency.put(row);
  return row;
}

export async function setAgencyHidden(id: string, hidden: boolean): Promise<void> {
  await db.reportAgency.update(id, { hidden, updatedAt: Date.now() });
}

/** Choose the brand a client's reports carry. */
export async function setClientBrand(projectId: string, choice: ReportBrandChoice): Promise<void> {
  await db.project.update(projectId, { reportBrand: choice, updatedAt: Date.now() });
}
