/**
 * Warn when what is left of the Agent's own pot is below about one typical
 * turn. The monthly free allowance is 70 cents and a free user typically gets
 * about three turns from it, so a turn costs roughly 25 cents.
 */
export const AGENT_LOW_ALLOWANCE_CENTS = 25

/**
 * True when the served Agent pot is still drawable but below one typical
 * turn. Absent (never held, older server) and exhausted (0) are not "low":
 * exhaustion already has the out-of-credits card.
 */
export function isAgentAllowanceLow(remainingCents: number | undefined) {
  return (
    remainingCents !== undefined &&
    remainingCents > 0 &&
    remainingCents < AGENT_LOW_ALLOWANCE_CENTS
  )
}
