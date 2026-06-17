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

export interface DetectedTable {
  fileName: string;
  type: GscTableType;
  rows: number;
}

export interface ParsedImport {
  queries: ParsedQuery[];
  pages: ParsedPage[];
  dates: ParsedDate[];
  queryPages: ParsedQueryPage[];
  detected: DetectedTable[];
  rangeStart?: string;
  rangeEnd?: string;
}

export interface InputFile {
  name: string;
  buffer: ArrayBuffer;
}

export type WorkerRequest = {
  type: "parse";
  files: InputFile[];
  brandTerms: string[];
};

export type WorkerResponse =
  | { type: "progress"; pct: number; message: string }
  | { type: "done"; result: ParsedImport }
  | { type: "error"; message: string };
