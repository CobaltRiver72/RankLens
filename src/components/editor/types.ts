// What the editor needs from the screen that hosts it, and what it hands back. Types only: the hosts load this without loading the editor.
import type { BlockClient } from "@/lib/html/blocks";
import type { FileRef } from "@/lib/placement/types";

export interface EditorContext {
  projectId: string;
  /** The client record the business blocks are filled from. */
  client: BlockClient;
  /** The client's own pages (site inventory), for the link picker. */
  pages: { url: string; label: string }[];
  /** The client's saved people, for the pull quote. */
  authors: { id: string; name: string }[];
  /** The article's author (a link article): adds an "About the author" button. */
  author?: { name: string; bio: string };
  /** Pictures already stored for this client (its releases and articles), to pick again. */
  library: { file: FileRef; alt: string }[];
  /** The client's Google listing id (the pin's, else the saved listing link's), for the Business Profile map. */
  listingCid: string | null;
  /** The type of an anchor text against the client's own keywords and brand ("exact", "partial", "branded", "naked", "generic", "other"). */
  classify?: (anchor: string) => string;
}

export interface EditorChange {
  /** Sanitized HTML ("" when the editor is empty). */
  html: string;
  /** Every file uploaded through this editor so far, so the host can keep the images in step. */
  files: FileRef[];
  /** True for the first report after loading: the HTML as the editor normalises it, to measure "unsaved" against. */
  initial?: boolean;
}
