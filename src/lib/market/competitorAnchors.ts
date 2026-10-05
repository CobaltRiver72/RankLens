// How a competitor's anchor is classified (Backlinks → Compare, "What it takes", the MCP's anchor_compare):
// its OWN name or domain is "branded"; empty / naked URL / generic by the usual rules; exact and partial by
// THIS client's keywords ("an anchor for a search the client wants"); the client's brand inside a
// competitor's anchor is "other", never the competitor's brand. Pure.

import { makeAnchorClassifier, type AnchorClassifier, type AnchorType } from "../backlinks/anchors.ts";

/** "naplesautoarmour.com" matches "Naples Auto Armour", "NaplesAutoArmour" and the domain itself. */
export function brandOf(domain: string): (text: string) => boolean {
  const d = domain.replace(/^www\./, "").toLowerCase();
  const label = d.split(".")[0].replace(/[^a-z0-9]/gi, "");
  return (text: string) => {
    const t = text.toLowerCase();
    return t.includes(d) || (label.length >= 4 && t.replace(/[^a-z0-9]/g, "").includes(label));
  };
}

export function competitorClassifier(domain: string, clientClassify: AnchorClassifier): (anchor: string | undefined) => AnchorType {
  const own = makeAnchorClassifier({ isBranded: brandOf(domain), keywords: [] });
  return (anchor) => {
    const t = own(anchor);
    if (t !== "other") return t;
    const k = clientClassify(anchor);
    return k === "branded" ? "other" : k;
  };
}
