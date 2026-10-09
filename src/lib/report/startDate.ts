// The day a client's SEO work began. The project field is `startedOn` ("yyyy-mm-dd", set in Client → Business); the server writes the client's baseline from it
// (docs/DATA-PLAN.md §5.2). `startedAt` (ms, UTC midnight) is the same day for the SERP change log, kept in step so neither screen disagrees.

export interface StartFields {
  startedOn?: string;
  startedAt?: number;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isStartDay = (v: string): boolean => DAY_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** The start day as yyyy-mm-dd, or "". */
export function startedDay(p: StartFields): string {
  if (p.startedOn && isStartDay(p.startedOn)) return p.startedOn;
  return p.startedAt ? new Date(p.startedAt).toISOString().slice(0, 10) : "";
}

/** The fields to write when the start day is set (or cleared with ""). */
export function startPatch(day: string): { startedOn: string | undefined; startedAt: number | undefined; updatedAt: number } {
  const ok = isStartDay(day);
  return { startedOn: ok ? day : undefined, startedAt: ok ? Date.parse(`${day}T00:00:00Z`) : undefined, updatedAt: Date.now() };
}
