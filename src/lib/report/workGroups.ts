// The "Work completed" and "Did it work?" sections of the monthly client report (docs/REPORTS-PLAN.md §2.5, §2.6).
//
// Work is grouped the way a shop owner thinks of it (pages cleaned up, page improvements, internal links, links and articles, press,
// Google Business Profile, other), each item as the plain line a client reads, its date, and before → after where it was kept. An item
// done by evidence says so. "Did it work?" lists finished work 28, 56 and 90 days on with the verdict, labelled indicative.
//
// Pure.

import { VERDICT_TEXT, type WorkVerdict } from "../work/results.ts";
import { kindLabel } from "../work/types.ts";
import { startMonthOf } from "../work/months.ts";
import { clientKindLabel } from "./brand/plain.ts";
import { pageLabel, safeLine } from "./evidence.ts";
import { isPlanningLine, progressLine } from "./progressLines.ts";

export interface GroupWork {
  id: string;
  kind: string;
  title: string;
  subjectKind?: string;
  subjectValue?: string;
  doneOn?: string;
  doneMonth?: string;
  startedOn?: string;
  startedMonth?: string;
  reportMonth?: string;
  observed?: string;
  clientLine?: string;
  doneBy?: string;
  targetService?: string;
  deliveredCount?: number;
  proof?: { source: string; at: string; before?: string; after?: string };
}

/** Where the work was done: on the client's own website, or away from it (other sites, Google's listing). The report splits "Work completed" this way. */
export type WorkSide = "site" | "off";
export const SIDE_LABEL: Record<WorkSide | "other", { title: string; sub: string }> = {
  site: { title: "On your website", sub: "Changes made to your own pages." },
  off: { title: "Away from your website", sub: "Links, articles and listings on other sites." },
  other: { title: "Other", sub: "" },
};

export const WORK_GROUPS: { key: string; label: string; side: WorkSide; kinds: string[] }[] = [
  { key: "pages", side: "site", label: "Pages cleaned up", kinds: ["redirect", "canonical", "indexing", "sitemap"] },
  { key: "improvements", side: "site", label: "Page improvements", kinds: ["copy", "headings", "title-meta", "schema", "schema-sameas", "images", "faq", "new-page", "service-page", "location-page", "blog", "entity", "homepage-fixes", "nap", "socials", "speed"] },
  { key: "internal", side: "site", label: "Internal links", kinds: ["internal-links"] },
  { key: "links", side: "off", label: "Links and articles", kinds: ["outreach", "citation", "guest-post", "link-purchase", "force-index", "citations-campaign", "cloud-links"] },
  // Links to the Google listing are their own group: the report never mixes them with links to the website (FIX 16).
  { key: "listing-links", side: "off", label: "Links to your Google listing", kinds: ["gbp-links"] },
  { key: "press", side: "off", label: "Press", kinds: ["pr"] },
  { key: "gbp", side: "off", label: "Google Business Profile", kinds: ["gmb-categories", "gmb-services", "gmb-post", "gmb-photos", "gmb-reviews", "gmb-hours"] },
];
const OTHER: { key: string; label: string; side: WorkSide | "other" } = { key: "other", label: "Other", side: "other" };

/**
 * Tracking housekeeping RankLens records for itself (a baseline saved, a first scan received, monitoring stored, a roster filed). It is proof of setup, not work
 * done for the client: the monthly report says it in one line in the starting month, and Since we started leaves it out.
 */
export const TRACKING_KINDS = new Set(["tracking-setup", "tracking-first-result", "monitoring-summary", "baseline-saved"]);
export const internalSetupLine = (s: string) => /\b(?:filed .*?(?:saved|search|keyword).*?roster|updated saved tracking settings|added .*?(?:selected )?searches to (?:the )?tracking roster|stored completed monitoring results from .*?tracking sources)\b/i.test(s);

export const groupOf = (kind: string): { key: string; label: string; side: WorkSide | "other" } => WORK_GROUPS.find((g) => g.kinds.includes(kind)) ?? OTHER;

export interface WorkLine {
  /** The work item's id, so the owner can edit the line it came from. */
  id: string;
  kind?: string;
  line: string;
  doneOn: string;
  /** yyyy-mm: the month the work started, when it was recorded (the report prints a range when it is before the finish month). */
  startedMonth?: string;
  /** yyyy-mm: the report month chosen for the item (absent: the finish month). */
  reportMonth?: string;
  /** "Title: old → new" kept with the item: from the proof, or the owner's own note. */
  beforeAfter?: string;
  /** Marked done because RankLens (or LinkMap) saw it, not because someone ticked it. */
  proven: boolean;
  proof?: GroupWork["proof"];
}
export interface WorkGroup {
  key: string;
  label: string;
  side: WorkSide | "other";
  items: WorkLine[];
}

/** The line a client reads for an item that has no client line of its own: what kind of work it was, and where. Never the internal title. */
export function defaultLine(w: GroupWork): string {
  const where = w.subjectKind === "page" && w.subjectValue ? ` on your ${pageLabel(w.subjectValue) === "home" ? "home page" : `${pageLabel(w.subjectValue)} page`}` : "";
  return `${clientKindLabel(w.kind, kindLabel(w.kind))}${where}.`.replace(/\.\.$/, ".");
}

/** The line for finished work: the item's own client line, else the Fix 10 line for its kind (src/lib/report/progressLines.ts), else the kind's plain label. */
export function doneLine(w: GroupWork, posts = 1): string {
  const own = w.clientLine && !isPlanningLine(w.clientLine) ? w.clientLine : undefined;
  const made = progressLine(w, posts);
  return safeLine(own || made || w.clientLine || defaultLine(w), made || defaultLine(w));
}

export function buildWorkGroups(done: readonly GroupWork[]): WorkGroup[] {
  const postsIn = new Map<string, number>();
  for (const w of done) if (w.kind === "gmb-post") { const m = (w.doneOn || w.doneMonth || "").slice(0, 7); postsIn.set(m, (postsIn.get(m) ?? 0) + 1); }
  const order = [...WORK_GROUPS.map((g) => ({ key: g.key, label: g.label, side: g.side as WorkSide | "other" })), OTHER];
  return order
    .map((g) => ({
      ...g,
      items: done
        .filter((w) => groupOf(w.kind).key === g.key && (w.doneOn || w.doneMonth))
        .sort((a, b) => (a.doneOn || a.doneMonth || "").localeCompare(b.doneOn || b.doneMonth || ""))
        .map((w): WorkLine => {
          // A redirect or a placed link keeps page addresses in its proof: the client line already says it in words, so the addresses are left off the page.
          const wordsOnly = w.proof?.source === "redirect" || w.proof?.source === "placement";
          const ba = !wordsOnly && (w.proof?.before || w.proof?.after) ? `${w.proof?.before ? `${w.proof.before} → ` : ""}${w.proof?.after ?? ""}` : "";
          return { id: w.id, kind: w.kind, line: doneLine(w, postsIn.get((w.doneOn || w.doneMonth || "").slice(0, 7)) ?? 1), doneOn: (w.doneOn || w.doneMonth) as string, ...(startMonthOf(w) ? { startedMonth: startMonthOf(w) } : {}), ...(w.reportMonth ? { reportMonth: w.reportMonth } : {}), ...(ba ? { beforeAfter: ba } : {}), proven: w.doneBy === "evidence", ...(w.proof?{proof:w.proof}:{}) };
        }),
    }))
    .filter((g) => g.items.length);
}

export interface DidItWork {
  line: string;
  doneOn: string;
  /** About how many days after the work the reading was made: 28, 56 or 90. */
  after: 28 | 56 | 90;
  verdict: WorkVerdict;
  verdictText: string;
  note: string;
}

const DAY = 86_400_000;
const READ = new Set<WorkVerdict>(["improved", "declined", "flat", "mixed"]);

/** Finished work whose age at the end of the month is about 28, 56 or 90 days (within ten), with the verdict the Work Log computed. Indicative only. */
export function buildDidItWork(done: readonly GroupWork[], notes: Record<string, { verdict: WorkVerdict; note: string; basis?: number | null }> | undefined, monthEnd: string): DidItWork[] {
  if (!notes) return [];
  const end = Date.parse(`${monthEnd}T00:00:00Z`);
  const out: DidItWork[] = [];
  for (const w of done) {
    const n = notes[w.id];
    if (!n || !READ.has(n.verdict) || !w.doneOn) continue;
    const age = Math.round((end - Date.parse(`${w.doneOn}T00:00:00Z`)) / DAY);
    const win = ([28, 56, 90] as const).find((d) => Math.abs(age - d) <= 10);
    if (!win) continue;
    // "Read after" is the window the verdict was read at (the shortest one ready, src/lib/work/results.ts), not the item's age: an item 56 days old
    // is still judged on its first 28 days. The note opens with it ("Up after the work (28 days; …").
    const basis = n.basis ?? Number(/\((\d+) days/.exec(n.note)?.[1]);
    const after = ([28, 56, 90] as const).find((d) => d === basis) ?? win;
    out.push({ line: safeLine(w.clientLine || defaultLine(w), defaultLine(w)), doneOn: w.doneOn, after, verdict: n.verdict, verdictText: VERDICT_TEXT[n.verdict], note: n.note });
  }
  return out.sort((a, b) => a.after - b.after || a.doneOn.localeCompare(b.doneOn)).slice(0, 12);
}

/**
 * Which finished items get a "did it work?" reading in a report for `monthEnd`: first those about 28, 56 or 90 days old (the readings the
 * Did it work? section shows), then the month's own (an early read), at most `cap`, nearest to a window first. `measurable` says whether
 * Search Console can read the item at all.
 */
export function pickForResults<T extends { doneOn?: string; status: string }>(items: readonly T[], monthEnd: string, month: string, cap: number, measurable: (w: T) => boolean): T[] {
  const end = Date.parse(`${monthEnd}T00:00:00Z`);
  const age = (w: T) => Math.round((end - Date.parse(`${w.doneOn}T00:00:00Z`)) / DAY);
  const near = (w: T) => Math.min(...[28, 56, 90].map((d) => Math.abs(age(w) - d)));
  const ok = items.filter((w) => w.status === "done" && w.doneOn && w.doneOn <= monthEnd && age(w) <= 100 && measurable(w));
  const windows = ok.filter((w) => near(w) <= 10).sort((a, b) => near(a) - near(b));
  const monthly = ok.filter((w) => (w.doneOn as string).startsWith(month) && !windows.includes(w));
  return [...windows, ...monthly].slice(0, cap);
}

/** A group of finished work as a phrase with its count, in a shop owner's words: "3 page improvements", "6 on your Google profile". */
export function groupPhrase(key: string, n: number): string {
  const s = (one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  switch (key) {
    case "pages":
      return s("page clean-up", "page clean-ups");
    case "improvements":
      return s("page improvement", "page improvements");
    case "internal":
      return s("link between your pages", "links between your pages");
    case "links":
      return s("link or article on another site", "links and articles on other sites");
    case "listing-links":
      return s("link to your Google listing", "links to your Google listing");
    case "press":
      return s("press item", "press items");
    case "gbp":
      return `${n} on your Google profile`;
    default:
      return `${n} other`;
  }
}

/**
 * Planned work that has no line of its own, grouped by what it is: five items of the same kind are one line with a count, not the kind's name five times. `n` is how many.
 * Null when the kind has no plain wording (the caller keeps the item's own line).
 */
export function plannedPhrase(kind: string, n: number): string | null {
  const many = n > 1;
  switch (kind) {
    case "force-index":
      return many ? `Getting ${n} new links noticed by Google` : "Getting a new link noticed by Google";
    case "citation":
      return many ? `${n} new business directory listings` : "A new business directory listing";
    case "citations-campaign":
      return "Cleaning up your business listings";
    case "socials":
      return "Collecting your social profiles";
    case "link-purchase":
      return many ? `${n} new links placed on other websites` : "A new link placed on another website";
    case "gbp-links":
      return "Building links that point to your Google listing";
    case "outreach":
      return "Asking other websites for links";
    case "guest-post":
      return many ? `${n} articles on other websites` : "An article on another website";
    case "gmb-post":
      return many ? `${n} posts on your Google profile` : "A post on your Google profile";
    case "gmb-photos":
      return "Adding photos to your Google profile";
    case "gmb-reviews":
      return "Review requests";
    case "gmb-categories":
    case "gmb-services":
    case "gmb-hours":
      return "Updating your Google profile";
    case "pr":
      return many ? `${n} press releases` : "A press release";
    case "internal-links":
      return many ? `Links between ${n} of your pages` : null;
    default:
      return null;
  }
}
