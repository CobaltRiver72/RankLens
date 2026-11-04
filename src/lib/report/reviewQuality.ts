// The November report run (October report and November preview) has unverified
// monthly review counts. Keep these months suppressed when rebuilt later too.
// Set this to the first trustworthy reporting month only after the data repair is verified.
const verifiedFrom: string | null = null;
export const suppressNewReviews = (month: string) => month >= "2026-10" && (verifiedFrom === null || month < verifiedFrom);
export const isReviewReplyLine = (line: string) => /replied to \d+ customer reviews?/i.test(line);
