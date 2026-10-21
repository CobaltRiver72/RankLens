// ---------------------------------------------------------------------------
// The Keyword page's one-line summary ("Google #4 on computer, #11 on phone · Maps #3 · Search Console 34.7 · 120 impressions in the last 28
// days · named by 2 of 4 AI tools"), written once for the page (src/views/keyword/Header.tsx) and the MCP's keyword_overview. Pure.
//
// Every piece is optional: a part with nothing stored says so in its own words ("not checked on phone") and is never left out silently, so the
// line never claims a position a screen does not show.
// ---------------------------------------------------------------------------

/** A position in a check of known depth: null = not in the results read ("#" or ">20"). */
export interface DeviceRead {
  position: number | null;
  depth: number;
}

export interface SummaryInput {
  /** Devices the keyword is checked on (keywordDevices): a device it is not checked on is not mentioned. */
  devices: readonly ("desktop" | "mobile")[];
  /** Per device: the latest check's read, or null when none is stored. */
  google: { desktop: DeviceRead | null; mobile: DeviceRead | null };
  /** The Google Maps position (1–100) from the latest map check; null = no map check stored. */
  maps: DeviceRead | null;
  /** Search Console for the period: average position, impressions; null = no Search Console data for it. */
  searchConsole: { position: number | null; impressions: number; periodLabel: string } | null;
  /** AI tools that named the client, of the tools that answered; null = no AI answer read. */
  ai: { named: number; of: number } | null;
  /** A part whose read has not answered yet (or failed) says so, instead of "not read yet", which would claim nothing is stored. */
  pending?: Partial<Record<"google" | "maps" | "ai" | "searchConsole", "loading" | "failed" | "none">>;
}

const DEV_WORD = { desktop: "computer", mobile: "phone" } as const;
const num = (n: number) => n.toLocaleString("en-US");

export const placeText = (r: DeviceRead): string => (r.position != null ? `#${r.position}` : `not in the top ${r.depth}`);

/** The summary as the parts that make it, so the page can lay them out and the MCP can send them as a list. */
export function summaryParts(i: SummaryInput): string[] {
  const out: string[] = [];
  const devs = i.devices.length ? i.devices : (["desktop"] as const);
  const g = devs.map((d) => ({ d, r: i.google[d] }));
  const wait = (part: "google" | "maps" | "ai" | "searchConsole", name: string) => {
    const w = i.pending?.[part];
    return w === "failed" ? `${name}: could not be read` : w === "loading" ? `${name}: reading…` : w === "none" ? `${name}: no period selected` : null;
  };
  if (g.every((x) => !x.r) && wait("google", "Google")) out.push(wait("google", "Google")!);
  else if (g.every((x) => !x.r)) out.push("Google: not checked yet");
  else if (devs.length === 1) out.push(`Google ${g[0].r ? placeText(g[0].r) : "not checked"}${g[0].d === "mobile" ? " on phone" : ""}`);
  else out.push(`Google ${g.map((x) => (x.r ? `${placeText(x.r)} on ${DEV_WORD[x.d]}` : `not checked on ${DEV_WORD[x.d]}`)).join(", ")}`);
  out.push(i.maps ? `Maps ${placeText(i.maps)}` : wait("maps", "Maps") ?? "Maps: not checked");
  if (i.searchConsole && i.searchConsole.impressions > 0) {
    out.push(`Search Console ${i.searchConsole.position != null ? i.searchConsole.position.toFixed(1) : "—"}`);
    out.push(`${num(i.searchConsole.impressions)} impression${i.searchConsole.impressions === 1 ? "" : "s"} ${i.searchConsole.periodLabel}`);
  } else out.push(wait("searchConsole", "Search Console") ?? "Search Console: nothing in this period");
  out.push(i.ai && i.ai.of > 0 ? `named by ${i.ai.named} of ${i.ai.of} AI tool${i.ai.of === 1 ? "" : "s"}` : wait("ai", "AI") ?? "AI: not read yet");
  return out;
}

export const summaryLine = (i: SummaryInput): string => summaryParts(i).join(" · ");
