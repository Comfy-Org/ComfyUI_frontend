type StartScreenExit = 'animated' | 'instant'

/** Leave-transition classes: a short fade, lift and shrink, instant under reduced motion. */
export function startScreenExitClasses(exit: StartScreenExit): {
  leaveActiveClass: string
  leaveToClass: string
} {
  if (exit === 'instant') return { leaveActiveClass: '', leaveToClass: '' }
  return {
    leaveActiveClass:
      'transition duration-200 ease-out motion-reduce:transition-none',
    leaveToClass: '-translate-y-2 scale-98 opacity-0'
  }
}
