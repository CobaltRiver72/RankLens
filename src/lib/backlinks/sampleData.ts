// Bundled sample backlink exports (GSC + Ahrefs + Semrush) so the Backlinks
// module is never blank. The fixture data is hand-crafted so reconciliation
// surfaces several buckets for the sample client "acmeplumbing.com":
//   - a link in GSC + Ahrefs + Semrush        → confirmed (url)
//   - an Ahrefs link whose DOMAIN is in GSC    → confirmed (domain-level)
//   - GSC-only linking pages (no crawler)      → gsc-only
//   - an Ahrefs+Semrush link absent from GSC   → crawler-unverified (cross-crawler)
//   - Ahrefs-/Semrush-only dofollow links      → crawler-unverified
//   - nofollow / ugc / sponsored crawler links → crawler-unverified (rel badges)
// Files live in /sample-data/backlinks and are imported as raw text via Vite's ?raw.
import gscTopLinkingSites from "../../../sample-data/backlinks/gsc-top-linking-sites.csv?raw";
import gscLatestLinks from "../../../sample-data/backlinks/gsc-latest-links.csv?raw";
import ahrefsBacklinks from "../../../sample-data/backlinks/ahrefs-backlinks.csv?raw";
import semrushBacklinks from "../../../sample-data/backlinks/semrush-backlinks.csv?raw";

import { importBacklinkFiles } from "./importer";
import type { InputFile } from "@/lib/worker/messages";
import type { BacklinkImportSummary } from "@/lib/backlinks/types";

function asFile(name: string, text: string): InputFile {
  return { name, buffer: new TextEncoder().encode(text).buffer };
}

/**
 * Load the sample backlink dataset (GSC + Ahrefs + Semrush) into a project.
 * Returns the import summary so the UI can show reconciled counts.
 */
export async function loadSampleBacklinks(
  projectId: string,
  onProgress?: (pct: number, msg: string) => void,
): Promise<BacklinkImportSummary> {
  const files: InputFile[] = [
    asFile("gsc-top-linking-sites.csv", gscTopLinkingSites),
    asFile("gsc-latest-links.csv", gscLatestLinks),
    asFile("ahrefs-backlinks.csv", ahrefsBacklinks),
    asFile("semrush-backlinks.csv", semrushBacklinks),
  ];
  return importBacklinkFiles(projectId, files, onProgress);
}
