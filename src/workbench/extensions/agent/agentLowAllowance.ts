export const AGENT_LOW_ALLOWANCE_CENTS = 25

export function isAgentAllowanceLow(remainingCents: number | undefined) {
  return (
    remainingCents !== undefined &&
    remainingCents > 0 &&
    remainingCents < AGENT_LOW_ALLOWANCE_CENTS
  )
}
