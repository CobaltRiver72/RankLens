/** Shared report measurement contract. Missing evidence is never a numeric zero. */
export const CALCULATION_VERSION = '2026-11-06-reporting-v3';
export type DataState = 'measured' | 'checked-not-found' | 'not-checked-in-period' | 'unread' | 'failed' | 'stale' | 'disconnected' | 'insufficient-sample' | 'not-applicable';
/** FIX 21: the reason text of a reading whose every check was set aside as broken. */
export const CLEAN_READING = 'No clean reading';
export interface Measurement { state: DataState; value: number | null; at?: number; depth?: number; reason?: string }
export interface ReadingScope { checkedAt: number; keyword?: string; location?: string | null; device?: string | null; source?: string; checkedFrom?: unknown; status?:string }
const key = (v: unknown) => typeof v === 'object' ? JSON.stringify(v) : String(v ?? '').toLowerCase().trim();
export function comparisonProblem(before: ReadingScope | null | undefined, after: ReadingScope | null | undefined, through: number): string | null {
  if ([before?.status,after?.status].some(s=>s && !["done","ok","success","completed"].includes(s)))return "A reading is failed, unread, stale or incomplete.";
  if (!before || !after) return 'Only a baseline is available.';
  if (before.checkedAt >= after.checkedAt) return 'The earlier reading must precede the later reading.';
  if (before.checkedAt > through || after.checkedAt > through) return 'A reading is outside the reporting period.';
  for (const field of ['keyword','location','device','source','checkedFrom'] as const) {
    if (key(before[field]) !== key(after[field])) return `The ${field} differs between readings.`;
  }
  return null;
}
export function measurementWords(m: Measurement, period: string): string {
  if (m.state === 'measured') return String(m.value);
  if (m.state === 'checked-not-found') return m.depth ? `Outside first ${m.depth} results` : 'Not in the results read (depth not recorded)';
  if (m.state === 'not-checked-in-period') return `Not checked in ${period}`;
  return m.reason || ({unread:'Answer not read',failed:'Check failed',stale:'Reading is stale',disconnected:'Source not connected','insufficient-sample':'Too few readings','not-applicable':'Not applicable'}[m.state]);
}
