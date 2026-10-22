// ---------------------------------------------------------------------------
// Whose name a client report carries. Two kinds, chosen per client:
//   A. "sp"     Shop Positioner: the agency's own skin (skin.ts), the default for every client.
//   B. "agency" a custom agency from the Agencies list (the vault table `reportAgency`): its name, logo, website and one accent colour on the
//               cover, the logo row and the footer, in the clean RankLens report look. No Shop Positioner name, logo, watermark or font anywhere in it.
// The words (the plain voice) and the hard rules are the same in both.
//
// The client's choice is `project.reportBrand`. Pure: types, validation and resolution only. Shared by the app, the server and the MCP.
// ---------------------------------------------------------------------------

/** What the client record keeps. Absent: Shop Positioner. */
export type ReportBrandChoice = { kind: "sp" } | { kind: "agency"; agencyId: string };

/** One custom agency (a vault table row, never deleted: it is hidden). */
export interface ReportAgency {
  id: string;
  name: string;
  /** Printed in the footer, e.g. "acmemarketing.com". Text only, never a link. */
  website?: string;
  /** A small image as a data URI (png, jpeg, webp or gif), made small in the browser so the vault row stays small. */
  logo?: string;
  /** "#rrggbb". */
  accent?: string;
  /** Hidden from the picker; a client already using it keeps it. */
  hidden?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** What a renderer needs: validated, ready to print. */
export type BrandSpec = { kind: "sp"; name: string; website: string } | { kind: "agency"; id: string; name: string; website: string; logo: string | null; accent: string };

export const SP_BRAND: BrandSpec = { kind: "sp", name: "Shop Positioner", website: "shoppositioner.com" };
/** The RankLens accent (--primary: 243 75% 59%). */
export const DEFAULT_ACCENT = "#5048e5";
/** A logo's data URI may not be longer than this (about 110 KB of image): it lives in a vault row. */
export const MAX_LOGO_CHARS = 150_000;
export const MAX_AGENCY_NAME = 80;

const ACCENT_RE = /^#[0-9a-f]{6}$/i;
const LOGO_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

export const validAccent = (s: unknown): s is string => typeof s === "string" && ACCENT_RE.test(s);
export const validLogo = (s: unknown): s is string => typeof s === "string" && s.length <= MAX_LOGO_CHARS && LOGO_RE.test(s);

/** "https://www.Acme.com/about" → "acme.com": a footer shows the site, not a link. */
export function cleanWebsite(raw: unknown): string {
  const t = String(raw ?? "").trim();
  if (!t) return "";
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    return u.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return t.replace(/[^\w.\-/]/g, "").slice(0, 80);
  }
}

/** Why an agency can't be saved, or null. */
export function agencyProblem(a: { name?: unknown; accent?: unknown; logo?: unknown }): string | null {
  const name = String(a.name ?? "").trim();
  if (!name) return "An agency needs a name.";
  if (name.length > MAX_AGENCY_NAME) return `A name is at most ${MAX_AGENCY_NAME} characters.`;
  if (/shop\s*positioner/i.test(name)) return "Shop Positioner is built in: choose it from the list instead of adding it.";
  if (a.accent != null && a.accent !== "" && !validAccent(a.accent)) return "The accent colour must be a colour like #1d4ed8.";
  if (a.logo != null && a.logo !== "" && !validLogo(a.logo)) return "The logo must be a small png, jpeg, webp or gif image.";
  return null;
}

/** The brand a client's report is drawn in. A missing, unknown or invalid choice is Shop Positioner. */
export function resolveBrand(choice: ReportBrandChoice | null | undefined, agencies: readonly ReportAgency[] | null | undefined): BrandSpec {
  if (choice?.kind !== "agency") return SP_BRAND;
  const a = (agencies ?? []).find((x) => x && x.id === choice.agencyId);
  if (!a || !String(a.name ?? "").trim()) return SP_BRAND;
  return { kind: "agency", id: a.id, name: String(a.name).trim().slice(0, MAX_AGENCY_NAME), website: cleanWebsite(a.website), logo: validLogo(a.logo) ? a.logo : null, accent: validAccent(a.accent) ? a.accent.toLowerCase() : DEFAULT_ACCENT };
}

/** A short key for "which brand drew this page" (stored in the page, compared on read). Includes a fingerprint, so editing an agency's logo or colour redraws a draft. */
export function brandKey(b: BrandSpec): string {
  if (b.kind === "sp") return "sp";
  let h = 5381;
  for (const ch of `${b.name}|${b.website}|${b.accent}|${b.logo ?? ""}`) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return `agency:${b.id}:${h.toString(36)}`;
}

/** What an answer or a screen says the brand is. */
export const brandLabel = (b: BrandSpec) => ({ kind: b.kind, ...(b.kind === "agency" ? { agencyId: b.id } : {}), name: b.name });

/** Reads a choice off a stored client record, tolerating anything. */
export function choiceOf(project: { reportBrand?: unknown } | null | undefined): ReportBrandChoice {
  const c = project?.reportBrand as { kind?: unknown; agencyId?: unknown } | undefined;
  return c?.kind === "agency" && typeof c.agencyId === "string" && c.agencyId ? { kind: "agency", agencyId: c.agencyId } : { kind: "sp" };
}
