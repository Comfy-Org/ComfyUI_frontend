import { computed, ref } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

type ChromeEdge = 'top' | 'bottom'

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

const CHROME_TRANSITION =
  'transition duration-200 ease-out motion-reduce:transition-opacity'

export function useShellTreatment() {
  return { startScreenShown, markStartScreen }
}

export function useCanvasChromeTreatment(edge: ChromeEdge) {
  // The start screen hides the toolbars and dims the canvas with a scrim.
  const hidden = startScreenShown
  const chromeClass = computed(() =>
    cn(
      CHROME_TRANSITION,
      hidden.value && 'opacity-0 motion-reduce:translate-y-0',
      hidden.value && (edge === 'top' ? '-translate-y-2' : 'translate-y-2')
    )
  )
  return { hidden, chromeClass }
}
