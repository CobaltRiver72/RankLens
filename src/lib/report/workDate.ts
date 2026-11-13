import { monthName, monthSpanLabel } from "../work/months.ts";

/** Client display only: "October 2026", never "OCT, 2026". Full completion dates remain in the saved evidence. */
export function workMonthLabel(value: string): string {
  return monthName(value) || "Date not recorded";
}

/** When a work line happened: its finish month, or "October to November 2026" when it started in an earlier month. */
export function workDateLabel(w: { doneOn: string; startedMonth?: string }): string {
  return monthSpanLabel(w.startedMonth, w.doneOn) || "Date not recorded";
}

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
/** Apply the owner's display format after saved copy edits, without editing them: a month and year is written in full ("Oct, 2026" becomes "October 2026"); a range or other words are left as typed. */
export function workMonthHtml(html: string): string {
  return html.replace(/(<span\b[^>]*class="[^"]*\bwork-date\b[^"]*"[^>]*>)([\s\S]*?)(<\/span>)/gi,(full,open:string,body:string,close:string)=>{
    const text=body.replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').trim();
    const match=/^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+(?:\d{1,2},?\s+)?(\d{4})$/i.exec(text);
    if(!match)return full;
    const name=MONTHS.find(m=>m.toLowerCase().startsWith(match[1].slice(0,3).toLowerCase()))!;
    return `${open}${name} ${match[2]}${close}`;
  });
}

/** One line per sentence in "Progress We Made For You": a later line with the same words as an earlier one is dropped, whatever put the words there (an owner edit typed over another row included). */
export function dedupeWorkList(html: string): string {
  return html.replace(/<section\b[^>]*\bid="onpageWork"[\s\S]*?<\/section>/,(section)=>{
    const seen=new Set<string>();
    return section.replace(/<li\b[^>]*>[\s\S]*?<\/li>/g,(li)=>{
      const text=li.replace(/<span\b[^>]*class="[^"]*\bwork-date\b[^"]*"[^>]*>[\s\S]*?<\/span>/i,'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim().toLowerCase();
      if(!text)return li;
      if(seen.has(text))return '';
      seen.add(text);
      return li;
    });
  });
}
