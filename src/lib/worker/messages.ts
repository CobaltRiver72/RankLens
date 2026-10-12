// Shared types for the parse worker <-> main thread protocol.
import type { Intent } from "@/lib/db";
import type { GscTableType } from "@/lib/import/detect";

export interface ParsedQuery {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  branded: boolean;
  intent: Intent;
  geo?: string;
  modifier?: string;
}

export interface ParsedPage {
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface ParsedDate {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface ParsedQueryPage {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface ParsedBreakdown {
  key: string; // device or country value
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface DetectedTable {
  fileName: string;
  type: GscTableType;
  rows: number;
  /** An exact copy of a table already read in this import (e.g. Queries.csv beside the ZIP it came from): skipped, not added twice. */
  duplicateOf?: string;
}

export interface ImportMeta {
  searchType?: string;
  filters?: string[]; // human-readable "key: value" lines from Filters.csv
  queriesCapped?: boolean; // GSC manual export caps queries at 1000
}

export interface ParsedImport {
  queries: ParsedQuery[];
  pages: ParsedPage[];
  dates: ParsedDate[];
  queryPages: ParsedQueryPage[];
  devices: ParsedBreakdown[];
  countries: ParsedBreakdown[];
  detected: DetectedTable[];
  rangeStart?: string;
  rangeEnd?: string;
  meta: ImportMeta;
}

export interface InputFile {
  name: string;
  buffer: ArrayBuffer;
}

export type WorkerRequest = {
  type: "parse";
  files: InputFile[];
  brandTerms: string[];
  cities: string[];
  services: string[];
  normalizeUrls: boolean;
};

export type WorkerResponse =
  | { type: "progress"; pct: number; message: string }
  | { type: "done"; result: ParsedImport }
  | { type: "error"; message: string };
