/** Allow only a real user click to open an absolute web link from a sandboxed report. */
export function attachReportLinks(doc: Document, open: (url: string) => void): () => void {
  const click = (event: MouseEvent) => {
    const target = event.target as Node | null;
    const element = target?.nodeType === 1 ? target as Element : target?.parentElement;
    const anchor = element?.closest('a[href]');
    if (!anchor) return;
    const raw = anchor.getAttribute('href')?.trim() ?? '';
    // Fragment navigation stays inside the report frame.
    if (raw.startsWith('#')) return;
    event.preventDefault();
    if (!event.isTrusted || event.button !== 0 || !/^https?:\/\//i.test(raw) || /[\x00-\x20\x7f\\]/.test(raw)) return;
    try {
      const url = new URL(raw);
      if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password) return;
      open(url.href);
    } catch { /* Invalid links do not navigate the preview. */ }
  };
  doc.addEventListener('click', click, true);
  return () => doc.removeEventListener('click', click, true);
}

/** Attach from the parent, which retains popup permission; never grant it to the report. */
export function attachPreviewLinks(doc: Document): () => void {
  return attachReportLinks(doc, url => { window.open(url, '_blank', 'noopener,noreferrer'); });
}
