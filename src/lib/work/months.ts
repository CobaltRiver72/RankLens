// Which month's client report shows a piece of work, and how its dates read. Pure, no imports (the MCP loads this through Node's type stripping).
//
// A finished item has a finish (doneOn, or doneMonth when the day is unknown) and, optionally, a start (startedOn or startedMonth). `reportMonth`
// says which month's report shows it; unset, it is the finish month. `reportEligible: false` keeps it out of every client report.

export interface WorkMonths {
  doneOn?: string;
  doneMonth?: string;
  startedOn?: string;
  startedMonth?: string;
  reportMonth?: string;
  reportEligible?: boolean;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const isMonth = (v: unknown): v is string => typeof v === "string" && MONTH_RE.test(v);
export const isDay = (v: unknown): v is string => typeof v === "string" && DAY_RE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** The month the work finished: the day's month, else the month the owner confirmed. */
export const finishMonthOf = (w: WorkMonths): string | undefined => (w.doneOn ? w.doneOn.slice(0, 7) : w.doneMonth) || undefined;
/** The month the work started, when it was recorded. */
export const startMonthOf = (w: WorkMonths): string | undefined => (w.startedOn ? w.startedOn.slice(0, 7) : w.startedMonth) || undefined;
/** The report month: the one chosen, else the month it finished. */
export const reportMonthOf = (w: WorkMonths): string | undefined => w.reportMonth || finishMonthOf(w);
/** False only when the owner switched the item off for client reports. Old rows have no value and show. */
export const showsInReport = (w: Pick<WorkMonths, "reportEligible">): boolean => w.reportEligible !== false;

const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "October 2026" for 2026-10 (or a day in it). Empty when it is not a month. */
export function monthName(value: string | undefined): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/.exec(value ?? "");
  return m ? `${NAMES[Number(m[2]) - 1]} ${m[1]}` : "";
}

/**
 * What a client reads for when work happened: "October 2026", or, when it started in one month and finished in another,
 * "October to November 2026" (the year is said once when both months are in it, twice when they are not).
 */
export function monthSpanLabel(start: string | undefined, finish: string | undefined): string {
  const f = (finish ?? "").slice(0, 7), s = (start ?? "").slice(0, 7);
  if (!isMonth(f)) return isMonth(s) ? monthName(s) : "";
  if (!isMonth(s) || s >= f) return monthName(f);
  const sameYear = s.slice(0, 4) === f.slice(0, 4);
  return sameYear ? `${NAMES[Number(s.slice(5)) - 1]} to ${monthName(f)}` : `${monthName(s)} to ${monthName(f)}`;
}

/** An empty string means "not given / cleared" (the Work Plan screen sends an emptied date that way), so it is never an error. Throws the sentence a person should read when a date field is not a date. Only the fields given are checked. */
export function checkWorkMonths(w: Partial<Record<"startedOn" | "startedMonth" | "reportMonth" | "doneMonth" | "doneOn", unknown>>): void {
  for (const k of ["startedMonth", "reportMonth", "doneMonth"] as const) if (w[k] != null && w[k] !== "" && !isMonth(w[k])) throw new Error(`${k} must be a month written yyyy-mm.`);
  for (const k of ["startedOn", "doneOn"] as const) if (w[k] != null && w[k] !== "" && !isDay(w[k])) throw new Error(`${k} must be a real day written yyyy-mm-dd.`);
}
