// What a logged change can be (the "Log a change" button, docs/DATA-PLAN.md §4). Pure: the app and the MCP share it.
// A logged change is a row in the existing `annotation` table: kind = one of these, label = a plain line, url = the page, and the
// optional `keywords` and `note` below. Nothing else is new.

export const CHANGE_KINDS = [
  { kind: "title", label: "Title" },
  { kind: "meta", label: "Meta description" },
  { kind: "content", label: "Content" },
  { kind: "schema", label: "Schema" },
  { kind: "internal-links", label: "Internal links" },
  { kind: "gbp", label: "Google Business Profile" },
  { kind: "technical", label: "Technical" },
  { kind: "other", label: "Other" },
] as const;

export type ChangeKind = (typeof CHANGE_KINDS)[number]["kind"];

/** Every annotation kind there is: the older ones first, then the logged-change kinds not already there. */
export const ANNOTATION_KINDS = ["launch", "redirect", "title", "content", "schema", "links", "gbp", "algorithm-update", "note", "meta", "internal-links", "technical", "other"] as const;

export const changeKindLabel = (kind: string): string => CHANGE_KINDS.find((k) => k.kind === kind)?.label ?? ({ launch: "Launch", redirect: "Redirect", links: "Links", "algorithm-update": "Google update", note: "Note" } as Record<string, string>)[kind] ?? kind;

export const MAX_KEYWORDS = 20;

export interface LoggedChange {
  kind: string;
  /** yyyy-mm-dd */
  date: string;
  url?: string;
  keywords?: string[];
  note?: string;
}

/** The plain line a logged change gets as its label, e.g. "Title changed on /ceramic-coating/: new title for ceramic coating Naples". */
export function changeLabel(c: Pick<LoggedChange, "kind" | "url" | "note">): string {
  const where = c.url ? ` on ${shortUrl(c.url)}` : "";
  const note = (c.note ?? "").trim().replace(/\s+/g, " ");
  const head = `${changeKindLabel(c.kind)} changed${where}`;
  return (note ? `${head}: ${note}` : head).slice(0, 300);
}

/** A page address as the path (or the host for the home page), for a label. */
export function shortUrl(u: string): string {
  try {
    const p = new URL(u.includes("://") ? u : `https://${u}`);
    return p.pathname === "/" ? p.hostname : `${p.pathname}${p.search}`.slice(0, 80);
  } catch {
    return u.slice(0, 80);
  }
}

/** Keywords as typed (comma or line separated) → unique, trimmed, capped. */
export function parseKeywords(text: string | string[]): string[] {
  const parts = Array.isArray(text) ? text : String(text).split(/[\n,;]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const k = p.trim().replace(/\s+/g, " ");
    const key = k.toLowerCase();
    if (!k || seen.has(key)) continue;
    seen.add(key);
    out.push(k.slice(0, 120));
    if (out.length >= MAX_KEYWORDS) break;
  }
  return out;
}
