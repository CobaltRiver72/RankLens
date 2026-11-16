// ---------------------------------------------------------------------------
// What the PDF job does (docs/JOBS.md). One place, used by the report service (the app's route and the server's runner) and, in tests, by the Slack
// tools. This replaces serialPdf: "one PDF at a time" is now the pdf kind's limit of 1, and a busy PDF maker (another job holds Chrome, for example
// the monthly handoff) is waited for a little instead of being an error.
//
// The handler makes the PDF, then hands it to every ask that gets a delivery (Slack asks: the bot registered the function), after a step boundary so
// a cancelled job never posts. The owner/draft rules are the delivery function's (slackTools.mjs deliverReportPdf): they are not repeated here.
// ---------------------------------------------------------------------------

import { JobFailure } from "./jobs.mjs";

/** How long a PDF job may take altogether (the PDF itself takes under a minute; the rest is waiting for a busy maker). */
export const PDF_MAX_MS = 6 * 60_000;

const redact = (m) => String(m ?? "").replace(/xox[a-z]-[A-Za-z0-9-]+|sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+/g, "[removed]").replace(/\s+/g, " ").slice(0, 200);

/** The failure of making the PDF, with the one plain line a person is told and the note the Settings page keeps (the same words as before jobs). */
function pdfFailure(e, job) {
  const owner = job.params?.ownerName || "Kalraj";
  if (e?.status === 404) {
    const what = job.params?.clientName && job.params?.monthName ? `${job.params.monthName} report for ${job.params.clientName}` : "report";
    return new JobFailure(e.message, { status: 404, code: e.code ?? "not-found", plain: `There is no ${what} yet, so there is no PDF to send.` });
  }
  if (e?.status === 429) return new JobFailure(e.message, { status: 429, code: e.code ?? "busy", plain: "The PDF maker is busy, try again in a minute.", note: "The PDF maker was busy when a report PDF was asked for." });
  return new JobFailure(e?.message || "The PDF could not be made.", {
    status: Number.isInteger(e?.status) ? e.status : 500,
    code: e?.code ?? "pdf-failed",
    diagnostic: e?.diagnostic ?? null,
    plain: `I couldn't make the PDF just now. Please try again in a minute; if it keeps happening, tag ${owner}.`,
    note: `The report PDF could not be made: ${redact(e?.message || e)}`,
  });
}

/**
 * @param {ReturnType<import("./jobs.mjs").createJobs>} jobs
 * @param {{ makePdf: (client: string, month: string) => Promise<{ bytes: Uint8Array, stored: object }>, tries?: number, waitMs?: number, sleep?: (ms: number) => Promise<void> }} o
 */
export function registerPdfJob(jobs, { makePdf, tries = 6, waitMs = 5000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  jobs.register(
    "pdf",
    async (job, ctx) => {
      ctx.checkpoint();
      let made;
      for (let i = 0; ; i++) {
        try {
          made = await makePdf(job.client, job.month);
          break;
        } catch (e) {
          if (e?.status === 429 && i < tries - 1) {
            await sleep(waitMs);
            ctx.checkpoint();
            continue;
          }
          throw pdfFailure(e, job);
        }
      }
      ctx.checkpoint();
      const out = await ctx.deliver(made);
      // Every Slack ask failed (the file could not be attached): the job failed, and each ask is told its own line from the job row.
      if (out.failed && !out.delivered) throw new JobFailure(out.firstLine, { code: "delivery-failed", plain: out.firstLine, note: out.firstNote });
      return { payload: made, result: { status: made.stored?.status ?? null, delivered: out.delivered, failed: out.failed } };
    },
    { limit: 1, free: true, maxMs: PDF_MAX_MS, label: "report PDF" },
  );
}

/**
 * A DOCUMENT as a PDF (Slack's client_document: a snapshot, an audit summary, a task sheet ...) is a job too (2026-11-15: "The PDF maker is busy" while a
 * report PDF was being made). It has its own slot, and a busy PDF maker (a report PDF holds Chrome) is waited for, like a report PDF does, instead of
 * being an error. The document text is in the job's params (params.document: md, filename, title, comment); delivery is the bot's.
 * @param {{ makePdf: (md: string) => Promise<Uint8Array>, tries?: number, waitMs?: number, sleep?: (ms: number) => Promise<void> }} o
 */
export function registerDocumentJob(jobs, { makePdf, tries = 12, waitMs = 5000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  jobs.register(
    "document_pdf",
    async (job, ctx) => {
      ctx.checkpoint();
      let bytes;
      for (let i = 0; ; i++) {
        try {
          bytes = await makePdf(job.params.document.md);
          break;
        } catch (e) {
          if (e?.status === 429 && i < tries - 1) {
            await sleep(waitMs);
            ctx.checkpoint();
            continue;
          }
          throw pdfFailure(e, job);
        }
      }
      ctx.checkpoint();
      const made = { bytes };
      const out = await ctx.deliver(made);
      if (out.failed && !out.delivered) throw new JobFailure(out.firstLine, { code: "delivery-failed", plain: out.firstLine, note: out.firstNote });
      return { payload: made, result: { delivered: out.delivered, failed: out.failed } };
    },
    { limit: 1, free: true, maxMs: PDF_MAX_MS, label: "document PDF" },
  );
}
