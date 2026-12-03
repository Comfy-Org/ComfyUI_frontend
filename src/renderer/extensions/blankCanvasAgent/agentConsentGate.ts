/**
 * Runs `onAccept` once the user has agent consent. Without it, the consent
 * flow decides: it calls `onAccept` on accept and nothing on decline.
 */
export async function runWithAgentConsent(
  {
    enabled,
    accepted,
    withConsent
  }: {
    enabled: boolean
    accepted: boolean
    withConsent: (onAccept: () => void) => Promise<void>
  },
  onAccept: () => void
): Promise<void> {
  if (!enabled) return
  if (accepted) {
    onAccept()
    return
  }
  await withConsent(onAccept)
}
