/** What Esc does on version B's start screen, innermost layer first. */
export type StartScreenEscape = 'ignore' | 'closeMenu' | 'dismiss'

export function startScreenEscape({
  handled,
  fromStartScreen,
  menuOpen
}: {
  /** A field uses the key itself: the composer leaves, or a query clears. */
  handled: boolean
  /** The key came from the start screen or the canvas, not a dialog or panel. */
  fromStartScreen: boolean
  menuOpen: boolean
}): StartScreenEscape {
  if (handled || !fromStartScreen) return 'ignore'
  return menuOpen ? 'closeMenu' : 'dismiss'
}
