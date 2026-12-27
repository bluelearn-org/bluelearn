export const requestDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function requestSummary(request) {
  if (request.resolved_edition_id) return "Resolved";
  if (request.answers) {
    const n = request.answers.length;

    return n ? `${n} answer${n === 1 ? "" : "s"}` : "Awaiting answers";
  }

  const n = request.claim_count;

  return n ? `${n} claim${n === 1 ? "" : "s"}` : "Unclaimed";
}
