/** What Esc does on the start screen, innermost layer first. */
export type StartScreenEscape = 'ignore' | 'closeMenu' | 'dismiss'

export function startScreenEscape({
  handled,
  fromStartScreen,
  menuOpen
}: {
  handled: boolean
  fromStartScreen: boolean
  menuOpen: boolean
}): StartScreenEscape {
  if (handled || !fromStartScreen) return 'ignore'
  return menuOpen ? 'closeMenu' : 'dismiss'
}
