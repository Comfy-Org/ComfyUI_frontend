import { computed, ref } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

/**
 * DES-1383 PROTOTYPE ONLY. How the shell around the blank-canvas start screen
 * looks, picked in the review state selector so Alex can compare:
 * - `none`: today's shell.
 * - `scrim`: dim the canvas and its chrome; the tab bar and sidebar stay.
 * - `hideToolbars`: fade and slide the canvas-only toolbars out while the
 *   start screen shows, and back in when it leaves.
 * Delete before the production PRs, or promote it to a canvas-chrome store
 * if a treatment is picked.
 */
type ShellTreatment = 'none' | 'scrim' | 'hideToolbars'
type ChromeEdge = 'top' | 'bottom'

const treatment = ref<ShellTreatment>('none')
const startScreenShown = ref(false)

/** Always on, so the chrome also animates back in when the screen leaves. */
const CHROME_TRANSITION =
  'transition duration-200 ease-out motion-reduce:transition-opacity'

export function useShellTreatment() {
  return { treatment, startScreenShown }
}

export function useCanvasChromeTreatment(edge: ChromeEdge) {
  const active = computed(() =>
    startScreenShown.value ? treatment.value : 'none'
  )
  const hidden = computed(() => active.value === 'hideToolbars')
  const chromeClass = computed(() =>
    cn(
      CHROME_TRANSITION,
      // The bottom chrome sits under the start screen's scrim already.
      active.value === 'scrim' && edge === 'top' && 'opacity-40',
      hidden.value && 'opacity-0 motion-reduce:translate-y-0',
      hidden.value && (edge === 'top' ? '-translate-y-2' : 'translate-y-2')
    )
  )
  return { hidden, chromeClass }
}
