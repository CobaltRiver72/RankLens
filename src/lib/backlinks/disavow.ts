// ---------------------------------------------------------------------------
// Backlink module — Google disavow file builder.
//
// Turns a set of queued "disavow-review" actions into a valid disavow.txt for
// upload to Google's Disavow Links tool. Everything runs locally; the file is
// built in-memory and handed to the browser's download — nothing is uploaded.
//
// Format (per Google's spec):
//   • lines beginning with `#` are comments (ignored by Google)
//   • `domain:example.com` disavows every link from that registrable domain
//   • a bare URL on its own line disavows that single linking page
//
// Disavowing is destructive to rankings — the caller surfaces that warning.
// ---------------------------------------------------------------------------

/** Reduce a domainKey / host / URL to a bare registrable-domain host. */
function toRegistrableDomain(raw: string): string {
  let s = raw.trim().toLowerCase();
  if (s === "") return "";
  // Strip scheme, credentials, path/query/fragment, then a leading www.
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.replace(/^[^/@]*@/, "");
  s = s.split(/[/?#]/, 1)[0] ?? s;
  s = s.replace(/^www\./, "");
  return s;
}

export function buildDisavowText(opts: {
  domains: string[];
  urls: string[];
  project?: string;
}): string {
  const { domains, urls, project } = opts;

  const label = project && project.trim() !== "" ? project.trim() : "project";
  const lines: string[] = [
    `# RankLens disavow export — ${label} — generated locally`,
  ];

  // Dedup + sort the registrable domains.
  const domainSet = new Set<string>();
  for (const d of domains) {
    const host = toRegistrableDomain(d);
    if (host !== "") domainSet.add(host);
  }
  for (const host of [...domainSet].sort()) {
    lines.push(`domain:${host}`);
  }

  // Dedup + sort the bare linking-page URLs (skip any already covered by a
  // domain line is Google's job; we keep them verbatim as exported).
  const urlSet = new Set<string>();
  for (const u of urls) {
    const trimmed = u.trim();
    if (trimmed !== "") urlSet.add(trimmed);
  }
  for (const url of [...urlSet].sort()) {
    lines.push(url);
  }

  return `${lines.join("\n")}\n`;
}

/** Build a text/plain Blob and trigger a download (mirrors downloadCsv). */
export function downloadDisavow(text: string, projectSlug: string): void {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${projectSlug}-disavow.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
