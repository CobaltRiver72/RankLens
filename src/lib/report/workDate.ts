/** Client display only. Full completion dates remain in the saved evidence. */
export function workMonthLabel(value: string): string {
  const match=/^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/.exec(value);
  if(!match)return 'Date not recorded';
  const months=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
  return `${months[Number(match[2])-1]}, ${match[1]}`;
}

/** Apply the owner's display format after saved copy edits, without editing them. */
export function workMonthHtml(html: string): string {
  return html.replace(/(<span\b[^>]*class="[^"]*\bwork-date\b[^"]*"[^>]*>)([\s\S]*?)(<\/span>)/gi,(full,open:string,body:string,close:string)=>{
    const text=body.replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').trim();
    const match=/^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+(?:\d{1,2},?\s+)?(\d{4})$/i.exec(text);
    return match ? `${open}${match[1].slice(0,3).toUpperCase()}, ${match[2]}${close}` : full;
  });
}
