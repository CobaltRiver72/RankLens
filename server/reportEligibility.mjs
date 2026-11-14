// November 11 roster decisions, keyed by immutable RankLens project ID.
export const REPORT_CLASSIFICATIONS = Object.freeze({
  '14685b31-1ece-49df-9fbc-4edc679bdba6': 'Offboarded',
  'bd5eba18-db28-4f82-905c-c31f13a7d0e2': 'Offboarded',
  'cd0dda3b-af91-4268-b7b5-7140fa4f92c4': 'Website only',
  '600ba795-64c5-4108-a5f7-6a6607eb4422': 'Website only',
  'e2f0d23e-26c9-46e8-9d2d-7b83f4740213': 'Website only',
  '17847817-2ff4-4720-866e-d8e26ade78a0': 'Check only',
  'claude-8d311e971a8b4bab855d9afb': 'Google Ads only; pending owner confirmation',
  '777e4e9f-181b-44f3-a6dc-21f9e3f2d209': 'Sample',
  'de8334b7-ec40-4c47-ba66-36b9a6da618c': 'Pre-launch',
});

// Projects observed in the 2026-11-11 roster capture remain legacy even if their timestamp is missing.
export const LEGACY_REPORT_PROJECT_IDS = new Set([
  "05d94303-55e2-49e8-a003-d9c6ad070c5a",
  "072ee9a4-9be0-43dd-9e5a-1a261facabc5",
  "07f126f4-fa41-4e54-85d8-8d5c28ee23cf",
  "0a91239f-2af2-44c9-8903-2aa1eeefa439",
  "0eb9f4c0-e2e6-4e70-9c7b-f4a1452d4a98",
  "12886766-b288-4eb0-a8fe-c9cccb52800a",
  "14685b31-1ece-49df-9fbc-4edc679bdba6",
  "17847817-2ff4-4720-866e-d8e26ade78a0",
  "196d27de-11c1-4656-8bb1-95aba5624fec",
  "19d37e07-20f2-4706-89f9-d77699823db4",
  "1a198498-4197-4f4d-b9ea-c85b368113d8",
  "203405c4-bd5e-42be-99a2-9c90ca285d68",
  "21523a55-969d-4926-baaf-a531127b9334",
  "2966cdc0-b67c-41d8-9a8f-2a364883d6c3",
  "2e404abd-fd10-40a7-b9b5-6bf3b9103abc",
  "37719221-6a43-4f20-87c8-ce0086650316",
  "49da92af-bc09-4748-8b4e-da1b1682a044",
  "4c36efb1-9257-4679-aa85-9fb8199c11fc",
  "56223e2a-6bc8-4a27-90af-4db3d372d8b7",
  "600ba795-64c5-4108-a5f7-6a6607eb4422",
  "60258a39-9645-4ba5-aba8-2716bd73ed82",
  "61f17451-345f-429a-bedb-3da273aa09f6",
  "6783cffa-606b-4f3b-a3a3-0e1e20c758ea",
  "6dac5499-9636-4c03-880a-868b4c5ba8ff",
  "777e4e9f-181b-44f3-a6dc-21f9e3f2d209",
  "78e46203-7edc-42a9-aee8-152705583b0c",
  "791f41ea-f090-42b2-bc20-0b72652f9ee3",
  "7e49239e-69fc-4553-a819-79b194f126d1",
  "8fb90eca-fef0-4475-878b-133563d1b647",
  "91d47d31-db5f-4990-a55e-9a94baabcb39",
  "9c1a425d-6e6b-4b31-9705-9082d9eb2e43",
  "a80633cf-e529-4c72-96f6-0958ff60074a",
  "a8703451-d3ef-498e-b83e-9572fe2dfac3",
  "b86b28ed-7140-41cb-b3a5-a6a4d01025c5",
  "bcd2b947-016e-43c0-9841-ef944139cba0",
  "bd5eba18-db28-4f82-905c-c31f13a7d0e2",
  "c1aee93a-40b6-4062-a214-e949002920a9",
  "cc4394c8-3cf3-4668-ab92-b5262ce1b693",
  "cd0dda3b-af91-4268-b7b5-7140fa4f92c4",
  "claude-0eb023304d79f75e5f9a68cd",
  "claude-8d311e971a8b4bab855d9afb",
  "dae0d3dc-1855-4520-b0e0-4ea91e9fa7a2",
  "de8334b7-ec40-4c47-ba66-36b9a6da618c",
  "e2f0d23e-26c9-46e8-9d2d-7b83f4740213",
  "e4084275-d3a0-4190-9c05-92ea08b75daf",
  "ee58f3d7-7f4f-4c98-bf72-63fd9059c589",
  "f4a63938-6c62-4b5c-a444-8a3a636ef474"
]);

// Parked clients retain their package, but a report must not generate new plan work.
export const PARKED_REPORT_CLIENTS = new Set(['21523a55-969d-4926-baaf-a531127b9334','b86b28ed-7140-41cb-b3a5-a6a4d01025c5']);

// The client statuses the owner can pick (Client page → Client status). 'active' is the one that gets monthly SEO reports; every other
// one is a reason a client is left out, kept on the project row with the owner's words. Nothing is deleted.
export const CLIENT_KINDS = Object.freeze({
  active: 'Active SEO',
  'website-only': 'Website only',
  offboarded: 'Off-boarded',
  paused: 'Paused',
  sample: 'Sample',
});

/** The status a stored reason belongs to, so the hard-coded roster list (and older rows with only a reason) read as one of the five. */
export function kindFromReason(reason) {
  const r = String(reason ?? '');
  if (/off-?board/i.test(r)) return 'offboarded';
  if (/website only/i.test(r)) return 'website-only';
  if (/sample/i.test(r)) return 'sample';
  if (/paused|pre-launch/i.test(r)) return 'paused';
  return null;
}

export function reportEligibility(p, packageResult = null) {
  if (!p) return { included: false, reason: 'Project not found' };
  const classification = p.reportingClassification;
  // The roster decision remains effective before migration; a reviewed explicit classification can supersede it.
  if (classification?.status === 'excluded') return { included: false, reason: classification.reason || 'Excluded from SEO reporting' };
  if (classification?.status !== 'seo' && REPORT_CLASSIFICATIONS[p.id]) return { included: false, reason: REPORT_CLASSIFICATIONS[p.id] };
  if (p.trashedAt || p.deletedAt || p.archivedAt || ['inactive','archived','cancelled'].includes(p.status)) return { included: false, reason: 'Project inactive or archived' };
  if (p.seo === false || p.isSample || /\(sample\)/i.test(p.name ?? '')) return { included: false, reason: p.isSample || /\(sample\)/i.test(p.name ?? '') ? 'Sample' : 'SEO reporting disabled' };
  if (packageResult?.effective?.reportType === 'none') return { included: false, reason: 'Package has no monthly report', code: 'package-no-report' };
  // Only the observed roster is grandfathered. Every other project, including
  // same-day creations and records with missing timestamps, needs a decision.
  if (classification?.status !== 'seo' && !LEGACY_REPORT_PROJECT_IDS.has(p.id)) return { included: false, reason: 'Reporting classification required' };
  return { included: true, reason: null, classification: classification?.status ?? 'legacy' };
}

export function classificationPlan(projects) {
  return Object.entries(REPORT_CLASSIFICATIONS).map(([id, reason]) => {
    const p = projects.find(x => x.id === id);
    const kind = kindFromReason(reason);
    const after = { status: 'excluded', ...(kind ? { kind } : {}), reason, source: '2026-11-11 owner brief' };
    return { id, name: p?.name ?? null, missing: !p, before: p?.reportingClassification ?? null, after, change: !!p && !p.reportingClassification };
  });
}
