import { usePreferredReducedMotion } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useLitegraphService } from '@/services/litegraphService'

import { usePrototypeStates } from './prototypeStates'
import { useShellTreatment } from './shellTreatment'

const EXIT_DURATION_MS = 200

const loadHolds = ref(0)
let fitOnReturn = false

/**
 * Keeps the side panel hidden while a template or file loads from the start
 * screen, then fits the graph to the view once the panel is back, so the
 * nodes land centred beside it instead of sliding over.
 */
export async function holdSidePanelWhileLoading<T>(
  load: () => Promise<T>
): Promise<T> {
  loadHolds.value++
  fitOnReturn = true
  try {
    return await load()
  } finally {
    loadHolds.value--
  }
}

function afterLayout(run: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(run))
}

/**
 * Hides the properties panel while the start screen shows, without touching
 * the saved preference, and slides it back in from the right on exit.
 */
export function useStartScreenSidePanel({
  panelOpen,
  panelElementId
}: {
  panelOpen: Ref<boolean>
  panelElementId: () => string
}) {
  const { startScreenShown } = useShellTreatment()
  const { sidePanel, exit } = usePrototypeStates()
  const reducedMotion = usePreferredReducedMotion()

  const hidden = computed(
    () =>
      sidePanel.value === 'hide' &&
      (startScreenShown.value || loadHolds.value > 0)
  )

  watch(
    hidden,
    (isHidden, wasHidden) => {
      if (isHidden || !wasHidden) return
      const shouldFit = fitOnReturn
      fitOnReturn = false
      if (!panelOpen.value) return
      const panel = document.getElementById(panelElementId())
      if (!panel) return
      const slides =
        exit.value === 'animated' && reducedMotion.value !== 'reduce'
      // Keep the panel invisible until it and the new nodes have their real
      // size, fit the graph beside it, then slide it in.
      panel.style.visibility = 'hidden'
      afterLayout(() => {
        if (shouldFit) useLitegraphService().fitView()
        panel.style.visibility = ''
        if (!slides) return
        panel.animate(
          [{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }],
          { duration: EXIT_DURATION_MS, easing: 'ease-out' }
        )
      })
    },
    { flush: 'post' }
  )

  return { hidden }
}
