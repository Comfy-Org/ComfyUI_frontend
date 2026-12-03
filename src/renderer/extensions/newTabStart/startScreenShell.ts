import { computed, ref } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

// Each mounted start screen marks itself shown. A set, not a boolean, so a
// hot reload that mounts the new screen before the old one unmounts keeps
// the toolbars hidden.
const shownScreens = ref(new Set<symbol>())
const startScreenShown = computed(() => shownScreens.value.size > 0)

function markStartScreen(id: symbol, shown: boolean): void {
  const next = new Set(shownScreens.value)
  if (shown) next.add(id)
  else next.delete(id)
  shownScreens.value = next
}

/** Whether the new-tab start screen is showing, for the shell around it. */
export function useStartScreenShown() {
  return { startScreenShown, markStartScreen }
}

const CHROME_TRANSITION =
  'transition duration-200 ease-out motion-reduce:transition-opacity'

/**
 * Hides a canvas toolbar while the start screen shows: it fades and moves
 * toward its edge, and only fades under reduced motion. Bind `hidden` to
 * `inert` so it cannot be reached while hidden.
 */
export function useStartScreenChrome(edge: 'top' | 'bottom') {
  const chromeClass = computed(() =>
    cn(
      CHROME_TRANSITION,
      startScreenShown.value &&
        cn(
          'opacity-0 motion-reduce:translate-y-0',
          edge === 'top' ? '-translate-y-2' : 'translate-y-2'
        )
    )
  )
  return { hidden: startScreenShown, chromeClass }
}
