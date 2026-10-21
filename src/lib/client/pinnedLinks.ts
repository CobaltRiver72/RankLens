// ---------------------------------------------------------------------------
// A client's pinned links (2026-10-19: "a pinned row where I can add the links to important stuff", the first being the Google Drive
// folders of GMB photos: "so I can come to RankLens instead of finding a needle in Google Drive"). They sit at the top of the Client
// page, open in a new tab, and the MCP reads and writes the same list (mcp/tools/pinnedLinks.mjs).
//
// Stored on the client's own record (project.pinnedLinks), so they travel with the vault like the rest of it. Nothing is deleted:
// "Unpin" sets archivedAt, and an unpinned link can be pinned again. Pure rules, shared by the app and the MCP.
// ---------------------------------------------------------------------------

export type PinnedLinkKind = "folder" | "photos" | "doc" | "sheet" | "video" | "site" | "other";

export interface PinnedLink {
  id: string;
  name: string;
  url: string;
  kind: PinnedLinkKind;
  /** A line about it ("Ceramic coating jobs, Oct 2026"). */
  note?: string;
  addedAt: number;
  addedBy?: "operator" | "claude";
  updatedAt?: number;
  /** Unpinned: kept, off the row. */
  archivedAt?: number;
}

export const KIND_LABEL: Record<PinnedLinkKind, string> = {
  folder: "Folder",
  photos: "Photos",
  doc: "Document",
  sheet: "Spreadsheet",
  video: "Video",
  site: "Website",
  other: "Link",
};
export const KINDS = Object.keys(KIND_LABEL) as PinnedLinkKind[];
export const NAME_MAX = 80;
export const NOTE_MAX = 300;
export const MAX_PINNED = 30;

/** The link as typed, made a full https URL; null when it is not a web address (http or https only). */
export function cleanUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** A good guess at what a link is, from its address (a Drive folder is a folder, a Google Doc a document…). */
export function guessKind(url: string, name = ""): PinnedLinkKind {
  const u = url.toLowerCase();
  const n = name.toLowerCase();
  if (/photo|image|picture|pics\b|gallery/.test(n) || /photos\.google\.|photos\.app\.goo\.gl/.test(u)) return "photos";
  if (/drive\.google\.com\/drive\/(u\/\d+\/)?folders\//.test(u) || /dropbox\.com\/(scl\/fo|sh)\//.test(u)) return "folder";
  if (/docs\.google\.com\/spreadsheets\//.test(u) || /\.(xlsx?|csv)(\?|$)/.test(u)) return "sheet";
  if (/docs\.google\.com\/(document|presentation)\//.test(u) || /\.(pdf|docx?|pptx?)(\?|$)/.test(u)) return "doc";
  if (/youtube\.com|youtu\.be|vimeo\.com|loom\.com/.test(u) || /video/.test(n)) return "video";
  if (/drive\.google\.com\/file\//.test(u)) return "doc";
  return "site";
}

/** The pinned ones, in the order they were pinned. */
export const pinnedOf = (links: readonly PinnedLink[] | undefined) => (links ?? []).filter((l) => !l.archivedAt);
/** The unpinned ones, newest first. */
export const unpinnedOf = (links: readonly PinnedLink[] | undefined) => (links ?? []).filter((l) => l.archivedAt).sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));

const sameUrl = (a: string, b: string) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();

export type PinInput = { name: string; url: string; kind?: PinnedLinkKind; note?: string };

/** Checks a link before it is pinned or changed; the reason in words, or null when it is fine. */
export function problemWith(input: PinInput, links: readonly PinnedLink[] | undefined, editingId?: string): string | null {
  const name = input.name.trim();
  if (!name) return "Give it a name.";
  if (name.length > NAME_MAX) return `Keep the name under ${NAME_MAX} characters.`;
  const url = cleanUrl(input.url);
  if (!url) return "That isn't a web address. Paste the link from the browser's address bar.";
  if ((input.note ?? "").length > NOTE_MAX) return `Keep the note under ${NOTE_MAX} characters.`;
  const pinned = pinnedOf(links).filter((l) => l.id !== editingId);
  const dup = pinned.find((l) => sameUrl(l.url, url));
  if (dup) return `That link is already pinned as "${dup.name}".`;
  if (!editingId && pinned.length >= MAX_PINNED) return `${MAX_PINNED} links are pinned already. Unpin one first.`;
  return null;
}

/** The list with a new link pinned (it goes last). Throws the problem in words. */
export function pinLink(links: readonly PinnedLink[] | undefined, input: PinInput, id: string, now: number, by: "operator" | "claude"): PinnedLink[] {
  const problem = problemWith(input, links);
  if (problem) throw new Error(problem);
  const url = cleanUrl(input.url)!;
  const note = input.note?.trim();
  const link: PinnedLink = { id, name: input.name.trim(), url, kind: input.kind ?? guessKind(url, input.name), ...(note ? { note } : {}), addedAt: now, addedBy: by };
  return [...(links ?? []), link];
}

/** The list with one link changed (name, address, kind, note). */
export function editLink(links: readonly PinnedLink[] | undefined, id: string, patch: Partial<PinInput>, now: number): PinnedLink[] {
  const cur = (links ?? []).find((l) => l.id === id);
  if (!cur) throw new Error("That link isn't on this client.");
  const next = { name: patch.name ?? cur.name, url: patch.url ?? cur.url, kind: patch.kind ?? cur.kind, note: patch.note ?? cur.note };
  // An unpinned link is not held to the duplicate and cap rules (it is not on the row), but its name and note still are.
  const problem = problemWith(next, cur.archivedAt ? [] : links, id);
  if (problem) throw new Error(problem);
  const url = cleanUrl(next.url);
  if (!url) throw new Error("That isn't a web address.");
  const note = next.note?.trim();
  return (links ?? []).map((l) => {
    if (l.id !== id) return l;
    const { note: _drop, ...rest } = l;
    return { ...rest, name: next.name.trim(), url, kind: next.kind, ...(note ? { note } : {}), updatedAt: now };
  });
}

/** Unpin (kept, off the row) or pin again. */
export function setPinned(links: readonly PinnedLink[] | undefined, id: string, pinned: boolean, now: number): PinnedLink[] {
  const cur = (links ?? []).find((l) => l.id === id);
  if (!cur) throw new Error("That link isn't on this client.");
  if (pinned && cur.archivedAt) {
    const problem = problemWith(cur, links, id);
    if (problem) throw new Error(problem);
    if (pinnedOf(links).length >= MAX_PINNED) throw new Error(`${MAX_PINNED} links are pinned already. Unpin one first.`);
  }
  return (links ?? []).map((l) => {
    if (l.id !== id) return l;
    if (pinned) {
      const { archivedAt: _drop, ...rest } = l;
      return { ...rest, updatedAt: now };
    }
    return { ...l, archivedAt: l.archivedAt ?? now, updatedAt: now };
  });
}
