// What the editor's text carries, listed beside it: every link (anchor, target, rel, new tab, type) and every picture (alt text, caption,
// featured). Read from the same HTML the release stores, so what is listed is what goes out.
import * as React from "react";
import { Star } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { extractImages, extractLinks } from "@/lib/html/extract";
import { fileUrl } from "@/lib/files/files";
import type { FileRef } from "@/lib/placement/types";

const short = (u: string) => u.replace(/^https?:\/\//, "").replace(/\/$/, "");

export function LinksInText({ html, manual = [] }: { html: string; manual?: { url: string; anchor: string }[] }) {
  const links = React.useMemo(() => extractLinks(html), [html]);
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-semibold">Links in the text</h3>
      {links.length === 0 && manual.length === 0 && <p className="text-xs text-muted-foreground">No links yet. Select words in the text and use the Link button.</p>}
      <ul className="space-y-1 text-sm">
        {links.map((l, i) => (
          <li key={`${l.url}|${i}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 font-medium [overflow-wrap:anywhere]">“{l.anchor || "(no text)"}”</span>
            <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">→ {short(l.url)}</span>
            <Chip variant={l.rel ? "warning" : "neutral"}>{l.rel ?? "followed"}</Chip>
            {l.newTab && <Chip variant="neutral">new tab</Chip>}
            {l.anchorType && <Chip variant="info">{l.anchorType}</Chip>}
          </li>
        ))}
        {manual.map((l, i) => (
          <li key={`m|${l.url}|${i}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
            <span className="min-w-0 [overflow-wrap:anywhere]">“{l.anchor}”</span>
            <span className="min-w-0 text-xs [overflow-wrap:anywhere]">→ {short(l.url)}</span>
            <Chip variant="neutral">listed, not in the text</Chip>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PicturesInText({ html, files }: { html: string; files: readonly FileRef[] }) {
  const pics = React.useMemo(() => extractImages(html), [html]);
  if (!pics.length) return null;
  const known = new Map(files.map((f) => [f.sha256, f]));
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-semibold">Pictures</h3>
      <ul className="flex flex-wrap gap-3">
        {pics.map((p, i) => (
          <li key={`${p.sha256}|${i}`} className="flex w-56 gap-2 text-xs">
            {p.sha256 && known.has(p.sha256) ? <img src={fileUrl({ sha256: p.sha256 })} alt="" className="h-12 w-12 shrink-0 rounded object-cover" /> : <div className="h-12 w-12 shrink-0 rounded bg-muted" />}
            <div className="min-w-0 space-y-0.5">
              <p className={p.alt ? "[overflow-wrap:anywhere]" : "text-bad"}>{p.alt || "No alt text"}</p>
              {p.caption && <p className="text-muted-foreground [overflow-wrap:anywhere]">{p.caption}</p>}
              {p.featured && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Star className="h-3 w-3" aria-hidden /> Featured
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
