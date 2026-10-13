// LinkMap's edited article is plain text; the kit's article is HTML with the link in it. This turns the first into the second the way the kit's own
// text-to-HTML does (paragraphs on blank lines, everything escaped), and puts the planned link on the first mention of the anchor. If the anchor isn't
// in the text there is nowhere to put the link, and the edit can't be used as it is. Pure.

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type RevisionHtml = { ok: true; html: string } | { ok: false; reason: string };

export function revisionToHtml(text: string, anchor: string, targetUrl: string): RevisionHtml {
  const body = String(text ?? "").trim();
  const a = String(anchor ?? "").trim();
  if (!body) return { ok: false, reason: "LinkMap's edit has no text." };
  if (!a) return { ok: false, reason: "There is no anchor text to link." };
  const at = body.toLowerCase().indexOf(a.toLowerCase());
  if (at < 0) return { ok: false, reason: `The anchor "${a}" isn't in LinkMap's edit, so the link has nowhere to go. Edit the article by hand, or ask LinkMap to redo it.` };
  const marked = `${body.slice(0, at)}\u0000${body.slice(at, at + a.length)}\u0001${body.slice(at + a.length)}`;
  const html = marked
    .split(/\n{2,}/)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n")
    .replace("\u0000", `<a href="${esc(targetUrl)}">`)
    .replace("\u0001", "</a>");
  return { ok: true, html };
}
