// ---------------------------------------------------------------------------
// Backlink module — the original preset predicates.
//
// These are no longer rendered. The chip row they powered was replaced by the
// filter bar (filterFields.ts BACKLINK_VIEWS expresses all eleven as filter
// states), because a chip filtered the table INVISIBLY: a "0 rows" screen could
// be caused by a chip you had forgotten was on, and there was no way to see or
// edit what it was doing.
//
// They are KEPT, deliberately, as the equality oracle for that translation —
// assertViewParity() in src/lib/filters/parity.ts compares each View's row set
// against the predicate here, id for id. Two of the eleven are genuinely easy to
// mistranslate ("Lost" ORs three tool flags = 274 rows, not linkLive === "lost"
// = 199; "Nofollow/UGC" must keep the UGC and mixed rows), and a wrong
// translation returns a plausible number rather than an error. Do not delete
// these without deleting the parity test that depends on them.
// ---------------------------------------------------------------------------

import type { LinkEntity } from "@/lib/backlinks/types";
import { isEditableLink } from "@/lib/backlinks/linkType";

export interface BacklinkPreset {
  key: string;
  label: string;
  hint: string;
  predicate: (e: LinkEntity) => boolean;
}

export const BACKLINK_PRESETS: BacklinkPreset[] = [
  {
    key: "all",
    label: "All",
    hint: "Every reconciled link.",
    predicate: () => true,
  },
  {
    key: "confirmed",
    label: "Confirmed",
    hint: "In the GSC export and in a crawler tool.",
    predicate: (e) => e.bucket === "confirmed",
  },
  {
    key: "editable",
    label: "Editable (fixable)",
    hint: "Profiles, citations, directories & socials — listings you control and can fix NAP on. Best-effort shortlist; still verify each.",
    predicate: (e) => isEditableLink(e),
  },
  {
    key: "ahrefs-only",
    label: "Ahrefs only",
    hint: "Found by Ahrefs only (no other crawler, not in the GSC export).",
    predicate: (e) => e.inAhrefs && !e.inSemrush && !e.inMangools && !e.inDataforseo && e.gsc === "none",
  },
  {
    key: "semrush-only",
    label: "Semrush only",
    hint: "Found by Semrush only (no other crawler, not in the GSC export).",
    predicate: (e) => e.inSemrush && !e.inAhrefs && !e.inMangools && !e.inDataforseo && e.gsc === "none",
  },
  {
    key: "mangools-only",
    label: "Mangools only",
    hint: "Found by Mangools only (no other crawler, not in the GSC export).",
    predicate: (e) => e.inMangools && !e.inAhrefs && !e.inSemrush && !e.inDataforseo && e.gsc === "none",
  },
  {
    key: "dataforseo-only",
    label: "DataForSEO only",
    hint: "Found by DataForSEO only (no other crawler, not in the GSC export).",
    predicate: (e) => e.inDataforseo && !e.inAhrefs && !e.inSemrush && !e.inMangools && e.gsc === "none",
  },
  {
    key: "gsc-only",
    label: "GSC only",
    hint: "In the GSC export but no crawler tool has the link.",
    predicate: (e) => e.bucket === "gsc-only",
  },
  {
    key: "not-in-gsc-export",
    label: "Not in GSC export",
    hint: "A crawler found it but it is not in the GSC export — absence is not proof Google ignores it.",
    predicate: (e) => e.gsc === "none" && (e.inAhrefs || e.inSemrush || e.inMangools || e.inDataforseo),
  },
  {
    key: "dofollow",
    label: "Dofollow",
    hint: "Links with no rel=nofollow restriction.",
    predicate: (e) => !e.nofollow,
  },
  {
    key: "nofollow-ugc",
    label: "Nofollow/UGC",
    hint: "Nofollow, UGC, or sponsored links.",
    predicate: (e) => e.nofollow || e.ugc || e.sponsored,
  },
  {
    key: "lost",
    label: "Lost",
    hint: "Reported lost by Ahrefs, Semrush, Mangools, or DataForSEO.",
    predicate: (e) => !!e.ahrefsLost || !!e.semrushLost || !!e.mangoolsLost || !!e.dataforseoLost,
  },
];
