import { classifyHeader, normHeader, type FieldKind } from "./normalize";

export type GscTableType = "queries" | "pages" | "dates" | "countries" | "devices" | "queryPages" | "unknown";

export interface ColumnMap {
  dimension: number; // index of the primary dimension column
  dimensionKind: Exclude<FieldKind, "clicks" | "impressions" | "ctr" | "position">;
  page: number; // secondary dimension (only for queryPages); else -1
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface DetectResult {
  type: GscTableType;
  columns: ColumnMap | null;
}

const METRIC_ORDER: FieldKind[] = ["clicks", "impressions", "ctr", "position"];

/** Guess a dimension from a file/sheet name when headers are unhelpful. */
function dimensionFromName(name?: string): FieldKind | null {
  if (!name) return null;
  const n = normHeader(name);
  if (n.includes("quer")) return "query";
  if (n.includes("page") || n.includes("url")) return "page";
  if (n.includes("date") || n.includes("day")) return "date";
  if (n.includes("countr")) return "country";
  if (n.includes("device")) return "device";
  return null;
}

/**
 * Detect which GSC table a set of headers represents and map its columns.
 * Falls back to column position when headers are localized beyond recognition.
 */
export function detectTable(headers: string[], nameHint?: string): DetectResult {
  const kinds = headers.map((h) => classifyHeader(h));
  const indexOf = (k: FieldKind) => kinds.indexOf(k);

  const dimKinds: FieldKind[] = ["query", "page", "date", "country", "device"];
  const presentDims = dimKinds.filter((k) => indexOf(k) >= 0);

  let type: GscTableType = "unknown";
  let dimensionKind: ColumnMap["dimensionKind"] = "query";
  let dimensionIdx = -1;
  let pageIdx = -1;

  const hasQuery = indexOf("query") >= 0;
  const hasPage = indexOf("page") >= 0;

  if (hasQuery && hasPage) {
    type = "queryPages";
    dimensionKind = "query";
    dimensionIdx = indexOf("query");
    pageIdx = indexOf("page");
  } else if (presentDims.length >= 1) {
    const k = presentDims[0] as ColumnMap["dimensionKind"];
    dimensionKind = k;
    dimensionIdx = indexOf(k);
    type = ({ query: "queries", page: "pages", date: "dates", country: "countries", device: "devices" } as const)[k];
  } else {
    // No recognizable dimension header — use the name hint, default to first column.
    const guess = dimensionFromName(nameHint);
    if (guess) {
      dimensionKind = guess as ColumnMap["dimensionKind"];
      type = ({ query: "queries", page: "pages", date: "dates", country: "countries", device: "devices" } as const)[
        guess as "query"
      ];
      dimensionIdx = 0;
    } else {
      return { type: "unknown", columns: null };
    }
  }

  // Map metrics by header; fill any missing from leftover columns in canonical order.
  const used = new Set<number>([dimensionIdx, pageIdx].filter((i) => i >= 0));
  const metric: Record<"clicks" | "impressions" | "ctr" | "position", number> = {
    clicks: -1,
    impressions: -1,
    ctr: -1,
    position: -1,
  };
  for (const m of METRIC_ORDER) {
    const i = indexOf(m);
    if (i >= 0) {
      metric[m as keyof typeof metric] = i;
      used.add(i);
    }
  }
  const leftovers = headers.map((_, i) => i).filter((i) => !used.has(i));
  for (const m of METRIC_ORDER) {
    if (metric[m as keyof typeof metric] < 0 && leftovers.length) {
      metric[m as keyof typeof metric] = leftovers.shift()!;
    }
  }

  return {
    type,
    columns: {
      dimension: dimensionIdx,
      dimensionKind,
      page: pageIdx,
      clicks: metric.clicks,
      impressions: metric.impressions,
      ctr: metric.ctr,
      position: metric.position,
    },
  };
}
