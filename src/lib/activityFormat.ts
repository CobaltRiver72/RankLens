// ---------------------------------------------------------------------------
// A change, in words: "Status: verified → wrong-target", "Last check: dofollow
// → /?utm_source=GBP, anchor "Visit website", wrong target".
//
// The activity log stores whole rows before and after; showing the differing
// fields raw printed things like `lastCheck {"checkedAt":…}`. This turns each
// changed field into a label and two short readable values. Shared by the
// Claude activity screen and the MCP's list_activity, so both say the same.
//
// Pure: the MCP server loads it directly.
// ---------------------------------------------------------------------------

import { kindLabel } from "./work/types.ts";
import { fmtDateTime } from "./ui/format.ts";

type Row = Record<string, unknown>;

/** Fields that change on every write and say nothing. */
const NOISE = new Set(["updatedAt", "updatedBy", "createdAt", "createdBy", "id", "projectId"]);

const LABELS: Record<string, string> = {
  lastCheck: "Last check",
  linkedWorkItemIds: "Linked work",
  plannedFor: "Month",
  doneOn: "Done on",
  subjectValue: "Subject",
  subjectKind: "Subject type",
  pageUrl: "Target page",
  targetPage: "Target page",
  targetPosition: "Target position",
  liveUrl: "Live URL",
  verifiedAt: "Verified",
  lastVerifiedAt: "Last verified",
  verifiedHow: "How verified",
  anchorType: "Anchor type",
  anchorText: "Anchor",
  vendorDomain: "Vendor",
  archivedAt: "Archived",
  workItemId: "Work item",
  evidencePath: "Evidence file",
  sourceTool: "Found by",
  firstSeen: "First seen",
};

/** "lastVerifiedAt" → "Last verified"; "anchorText" → "Anchor". */
export function fieldLabel(field: string): string {
  if (LABELS[field]) return LABELS[field];
  const words = field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";
const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** One field's value, readable. */
export function describeValue(field: string, v: unknown): string {
  if (v === undefined || v === null || v === "") return "—";
  if (field === "lastCheck" && typeof v === "object") {
    const c = v as Row;
    if (c.outcome === "unreachable" || c.statusCode === null) return "page unreachable";
    if (!c.found) return `no link to the client (HTTP ${c.statusCode})`;
    const lands = String(c.resolvedUrl ?? c.linkUrl ?? "").replace(/&amp;/g, "&");
    const bits = [`${String(c.rel ?? "")} link${lands ? ` to ${pathOf(lands)}` : ""}`.trim(), c.anchor ? `anchor "${String(c.anchor).replace(/&amp;/g, "&")}"` : ""];
    if (c.outcome) bits.push(String(c.outcome).replace("-", " "));
    return clip(bits.filter(Boolean).join(", "));
  }
  if (field === "steps" && Array.isArray(v)) {
    const active = (v as Row[]).filter((st) => !st.retired);
    return clip(`${active.length} step${active.length === 1 ? "" : "s"}: ${active.map((st) => (st.title as string) || kindLabel(String(st.kind))).join(", ")}`);
  }
  if (field === "kind" && typeof v === "string") return kindLabel(v);
  if (typeof v === "number") {
    // Timestamps (ms since 1970, 2001 onwards) read as a date and time in the owner's zone ("Thu 15 Oct, 2:29 PM PDT").
    if (/At$/.test(field) && v > 1e12) return fmtDateTime(v);
    return String(v);
  }
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "string") return clip(/^https?:\/\//i.test(v) ? v.replace(/^https?:\/\/(www\.)?/i, "") : v);
  if (Array.isArray(v)) {
    if (v.every((x) => typeof x === "string" || typeof x === "number")) return v.length ? clip(v.join(", ")) : "none";
    return `${v.length} item${v.length === 1 ? "" : "s"}`;
  }
  if (typeof v === "object") {
    const parts = Object.entries(v as Row)
      .filter(([, x]) => x !== undefined && x !== null && typeof x !== "object")
      .slice(0, 4)
      .map(([k, x]) => `${fieldLabel(k).toLowerCase()} ${describeValue(k, x)}`);
    return parts.length ? clip(parts.join(", ")) : "(details)";
  }
  return clip(String(v));
}

export interface FieldChange {
  field: string;
  label: string;
  from: string;
  to: string;
}

/** The fields that differ between two versions of a row, in words. Empty for a create. */
export function describeChanges(before: Row | null | undefined, after: Row | null | undefined): FieldChange[] {
  if (!before || !after) return [];
  const out: FieldChange[] = [];
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (NOISE.has(k)) continue;
    if (JSON.stringify(before[k]) === JSON.stringify(after[k])) continue;
    out.push({ field: k, label: fieldLabel(k), from: describeValue(k, before[k]), to: describeValue(k, after[k]) });
  }
  return out;
}

/** A record's name for a list: its title, keyword, target page or amount. */
export function recordTitle(r: Row | null | undefined, key: string): string {
  if (!r) return key;
  for (const f of ["title", "label", "query", "keyword", "value", "targetPage", "name", "domain"]) {
    const v = r[f];
    if (typeof v === "string" && v.trim()) return v;
  }
  if (typeof r.month === "string" && typeof r.amount === "number") return `${r.month} budget: ${r.amount} ${r.currency ?? ""}`.trim();
  return key;
}
