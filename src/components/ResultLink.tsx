// A ranking result's full address — domain and path — as a link that opens the page in a new tab.
// Shown readable (no https://, percent-escapes decoded) and wrapped, never cut off, so the exact page
// that ranks can be read and visited. Deeper results stored as a domain only link to the domain.

import { ExternalLink } from "lucide-react";
import { safeHref } from "@/lib/safeHref";
import { cn } from "@/lib/utils";

/** "https://www.site.com/a%20b/?x=1" → "www.site.com/a b/?x=1" */
export function readableUrl(href: string): string {
  let s = href.replace(/^https?:\/\//i, "");
  try {
    s = decodeURI(s);
  } catch {
    /* leave escapes as they are */
  }
  // A home page reads as the bare domain ("site.com", not "site.com/"); a deeper path keeps its slash.
  return s.indexOf("/") === s.length - 1 ? s.slice(0, -1) : s;
}

export function ResultLink({ url, domain, className }: { url?: string | null; domain?: string | null; className?: string }) {
  const href = safeHref(url) ?? safeHref(domain);
  if (!href) return domain ? <span className={cn("text-xs text-muted-foreground", className)}>{domain}</span> : null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      title={href}
      className={cn("inline-flex min-w-0 max-w-full items-start gap-1 text-xs text-primary underline-offset-4 hover:underline", className)}
      onClick={(e) => e.stopPropagation()}
    >
      <span className="min-w-0 break-all">{readableUrl(href)}</span>
      <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}
