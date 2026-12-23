let liveAgentTurn = false

export function withLiveAgentTurnWrites<T>(
  { isLiveAgentTurn }: { isLiveAgentTurn: boolean },
  fn: () => T,
): T {
  const previous = liveAgentTurn
  liveAgentTurn = isLiveAgentTurn
  try {
    return fn()
  } finally {
    liveAgentTurn = previous
  }
}

export function isLiveAgentTurnWrite(): boolean {
  return liveAgentTurn
}
