/**
 * Executes a model operation without a shared/global inference queue.
 * Usage accounting and cooldowns are handled by the authenticated account's
 * own Stars ledger; this helper deliberately performs no global reservation.
 */
export async function runAstraModelWithoutSharedQueue({ run }) {
  if (typeof run !== "function") throw new TypeError("An ASTRA model callback is required.");
  return await run();
}
