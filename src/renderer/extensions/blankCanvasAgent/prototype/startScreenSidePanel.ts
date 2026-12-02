import { usePreferredReducedMotion } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useLitegraphService } from '@/services/litegraphService'

import { usePrototypeStates } from './prototypeStates'
import { useShellTreatment } from './shellTreatment'

const EXIT_DURATION_MS = 200
const EXIT_EASING = 'ease-out'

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

/**
 * Fits the graph once the side panel is back, for a load that happens
 * outside the start screen, such as from the templates dialog.
 */
export function fitWhenSidePanelReturns(fit: boolean): void {
  fitOnReturn = fit
}

function afterLayout(run: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(run))
}

/**
 * The panel and the splitter gutter that forms its inner edge, so the two
 * move as one object. Off-screen is right for the last panel, left for the
 * first.
 */
function panelParts(panelId: string) {
  const panel = document.getElementById(panelId)
  if (!panel) return undefined
  const isLast = panelId === 'last-side-panel'
  const gutter = isLast
    ? panel.previousElementSibling
    : panel.nextElementSibling
  const parts = [
    panel,
    ...(gutter instanceof HTMLElement &&
    gutter.hasAttribute('data-resize-handle')
      ? [gutter]
      : [])
  ]
  const width = parts.reduce((sum, el) => sum + el.offsetWidth, 0)
  return { parts, offscreen: `translateX(${isLast ? width : -width}px)` }
}

/**
 * Hides the properties panel while the start screen shows, without touching
 * the saved preference. The panel slides out when the start screen appears
 * and back in when it leaves, with its gutter, in step with the exit.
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

  const wantsHidden = computed(
    () =>
      sidePanel.value === 'hide' &&
      (startScreenShown.value || loadHolds.value > 0)
  )
  /** Lags `wantsHidden` while the panel slides out. */
  const hidden = ref(wantsHidden.value)
  let generation = 0

  const slides = () =>
    exit.value === 'animated' && reducedMotion.value !== 'reduce'

  async function slideOut(run: number): Promise<void> {
    const found = panelOpen.value ? panelParts(panelElementId()) : undefined
    if (found && slides()) {
      await Promise.all(
        found.parts.map(
          (el) =>
            el.animate(
              [{ transform: 'translateX(0)' }, { transform: found.offscreen }],
              {
                duration: EXIT_DURATION_MS,
                easing: EXIT_EASING,
                fill: 'forwards'
              }
            ).finished
        )
      ).catch(() => undefined)
    }
    if (run === generation) hidden.value = true
  }

  async function slideIn(run: number): Promise<void> {
    const shouldFit = fitOnReturn
    fitOnReturn = false
    hidden.value = false
    if (!panelOpen.value) return
    await nextTick()
    const found = panelParts(panelElementId())
    if (!found || run !== generation) return
    // Drop a slide-out that was interrupted, so its end state does not stick.
    for (const el of found.parts) {
      for (const animation of el.getAnimations()) animation.cancel()
    }
    // Keep the panel and gutter invisible until they and any new nodes
    // have their real size, fit the graph beside them, then slide in.
    for (const el of found.parts) el.style.visibility = 'hidden'
    afterLayout(() => {
      if (run !== generation) return
      if (shouldFit) useLitegraphService().fitView()
      const parts = panelParts(panelElementId())
      for (const el of found.parts) el.style.visibility = ''
      if (!parts || !slides()) return
      for (const el of parts.parts) {
        el.animate(
          [{ transform: parts.offscreen }, { transform: 'translateX(0)' }],
          { duration: EXIT_DURATION_MS, easing: EXIT_EASING }
        )
      }
    })
  }

  watch(wantsHidden, (hide) => {
    const run = ++generation
    void (hide ? slideOut(run) : slideIn(run))
  })

  return { hidden }
}
