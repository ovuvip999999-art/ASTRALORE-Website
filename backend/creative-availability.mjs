/**
 * Return the next UTC midnight as an ISO timestamp.
 * ASTRA's daily creative allowance is keyed by UTC database date.
 */
export function nextUtcDailyResetAt(now = new Date()) {
  const instant = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(instant.getTime())) {
    throw new TypeError("A valid date is required to calculate the daily reset.");
  }
  return new Date(Date.UTC(
    instant.getUTCFullYear(),
    instant.getUTCMonth(),
    instant.getUTCDate() + 1
  )).toISOString();
}
