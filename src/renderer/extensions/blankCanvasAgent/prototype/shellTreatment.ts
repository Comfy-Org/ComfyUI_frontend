import { computed, ref } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

type ShellTreatment = 'none' | 'scrim' | 'hideToolbars'
type ChromeEdge = 'top' | 'bottom'

const treatment = ref<ShellTreatment>('none')
const startScreenShown = ref(false)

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
      active.value === 'scrim' && edge === 'top' && 'opacity-40',
      hidden.value && 'opacity-0 motion-reduce:translate-y-0',
      hidden.value && (edge === 'top' ? '-translate-y-2' : 'translate-y-2')
    )
  )
  return { hidden, chromeClass }
}
