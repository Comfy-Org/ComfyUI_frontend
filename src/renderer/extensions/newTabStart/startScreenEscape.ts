/** What Esc does on the start screen, innermost layer first. */
export type StartScreenEscape = 'ignore' | 'closeMenu' | 'dismiss'

export function startScreenEscape({
  handled,
  fromStartScreen,
  menuOpen,
  modalOpen
}: {
  handled: boolean
  fromStartScreen: boolean
  menuOpen: boolean
  modalOpen: boolean
}): StartScreenEscape {
  if (handled || modalOpen || !fromStartScreen) return 'ignore'
  return menuOpen ? 'closeMenu' : 'dismiss'
}

/** A bare Esc: not cancelling an IME candidate and with no modifier held, so it is the start screen's to act on. */
export function isPlainEscape(event: KeyboardEvent): boolean {
  return (
    event.key === 'Escape' &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  )
}
