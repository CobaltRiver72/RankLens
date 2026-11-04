// The November report run (October report and November preview) has unverified
// monthly review counts. Keep these months suppressed when rebuilt later too.
// Set this to the first trustworthy reporting month only after the data repair is verified.
const reviewQuality: { verifiedFrom: string | null } = { verifiedFrom: null };
export const suppressNewReviews = (month: string) => month >= "2026-10" && (reviewQuality.verifiedFrom === null || month < reviewQuality.verifiedFrom);
export const isReviewReplyLine = (line: string) => /replied to \d+ customer reviews?/i.test(line);
