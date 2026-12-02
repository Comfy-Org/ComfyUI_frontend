type StartScreenExit = 'animated' | 'instant'

/** Leave-transition classes for the start screen: a short fade, lift and shrink, or none. */
export function startScreenExitClasses(exit: StartScreenExit): {
  leaveActiveClass: string
  leaveToClass: string
} {
  if (exit === 'instant') return { leaveActiveClass: '', leaveToClass: '' }
  return {
    leaveActiveClass:
      'transition duration-200 ease-out motion-reduce:transition-opacity',
    leaveToClass:
      '-translate-y-2 scale-98 opacity-0 motion-reduce:translate-y-0 motion-reduce:scale-100'
  }
}
