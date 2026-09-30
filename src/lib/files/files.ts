// ---------------------------------------------------------------------------
// The file store from the app (server/filesApi.mjs): upload a File, get the
// FileRef the vault keeps, and the URL that shows it. Bytes never go into the
// vault — only the returned reference does.
// ---------------------------------------------------------------------------

import type { FileRef } from "@/lib/placement/types";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"] as const;

export class FileUploadError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Upload one file; resolves to the reference to store on the record. */
export async function uploadFile(file: Blob & { name?: string }): Promise<FileRef> {
  if (file.size > MAX_FILE_BYTES) throw new FileUploadError(`A file can be at most 10 MB; this one is ${(file.size / 1024 / 1024).toFixed(1)} MB.`, "too-large");
  const res = await fetch("/api/files", {
    method: "POST",
    headers: { "content-type": file.type || "application/octet-stream", ...(file.name ? { "x-file-name": encodeURIComponent(file.name) } : {}) },
    body: file,
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; ref?: FileRef; message?: string; code?: string } | null;
  if (!res.ok || !body?.ref) throw new FileUploadError(body?.message || `Upload failed (HTTP ${res.status}).`, body?.code);
  const { deduped: _d, ...ref } = body.ref as FileRef & { deduped?: boolean };
  return ref;
}

/** A URL that shows the file (redirects to a short-lived signed link): usable as <img src> or a link. */
export function fileUrl(ref: Pick<FileRef, "sha256">): string {
  return `/api/files/${ref.sha256}`;
}

export async function filesUsage(): Promise<{ configured: boolean; usedBytes?: number; files?: number; capBytes: number; reason?: string }> {
  const res = await fetch("/api/files/usage");
  return res.json();
}
