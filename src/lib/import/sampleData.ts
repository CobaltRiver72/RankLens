// Bundled sample GSC export (two monthly snapshots) so the app is never blank.
// Files live in /sample-data and are imported as raw text via Vite's ?raw.
import apr_queries from "../../../sample-data/2024-04_Queries.csv?raw";
import apr_pages from "../../../sample-data/2024-04_Pages.csv?raw";
import apr_dates from "../../../sample-data/2024-04_Dates.csv?raw";
import may_queries from "../../../sample-data/2024-05_Queries.csv?raw";
import may_pages from "../../../sample-data/2024-05_Pages.csv?raw";
import may_dates from "../../../sample-data/2024-05_Dates.csv?raw";

import { importFiles } from "./importer";
import type { InputFile } from "@/lib/worker/messages";

const SAMPLE_BRAND_TERMS = ["acme", "acmeplumbing"];

function asFile(name: string, text: string): InputFile {
  return { name, buffer: new TextEncoder().encode(text).buffer };
}

interface SamplePeriod {
  label: string;
  rangeStart: string;
  rangeEnd: string;
  files: InputFile[];
}

const PERIODS: SamplePeriod[] = [
  {
    label: "April 2024",
    rangeStart: "2024-04-01",
    rangeEnd: "2024-04-30",
    files: [
      asFile("2024-04_Queries.csv", apr_queries),
      asFile("2024-04_Pages.csv", apr_pages),
      asFile("2024-04_Dates.csv", apr_dates),
    ],
  },
  {
    label: "May 2024",
    rangeStart: "2024-05-01",
    rangeEnd: "2024-05-31",
    files: [
      asFile("2024-05_Queries.csv", may_queries),
      asFile("2024-05_Pages.csv", may_pages),
      asFile("2024-05_Dates.csv", may_dates),
    ],
  },
];

/**
 * Load the sample dataset (two snapshots) into a project.
 * Returns the id of the most-recent (May) snapshot so the UI can activate it.
 */
export async function loadSampleData(
  projectId: string,
  onProgress?: (pct: number, message: string) => void,
): Promise<string> {
  let lastSnapshotId = "";
  for (let i = 0; i < PERIODS.length; i++) {
    const p = PERIODS[i];
    const res = await importFiles({
      projectId,
      files: p.files.map((f) => ({ name: f.name, buffer: f.buffer.slice(0) })),
      brandTerms: SAMPLE_BRAND_TERMS,
      label: p.label,
      sourceType: "sample",
      rangeStart: p.rangeStart,
      rangeEnd: p.rangeEnd,
      onProgress: (pct, msg) => {
        const base = (i / PERIODS.length) * 100;
        onProgress?.(Math.round(base + pct / PERIODS.length), `${p.label}: ${msg}`);
      },
    });
    lastSnapshotId = res.snapshotId;
  }
  return lastSnapshotId;
}
