import { usePreferredReducedMotion } from '@vueuse/core'
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useLitegraphService } from '@/services/litegraphService'

import { useStartScreenShown } from './startScreenShell'

const EXIT_DURATION_MS = 200
const EXIT_EASING = 'ease-out'

const loadHolds = ref(0)
let fitOnReturn = false

/** Keeps the side panel hidden while a start-screen load runs, then fits the graph once it is back. */
export async function holdSidePanelWhileLoading<T>(
  load: () => Promise<T>,
): Promise<T> {
  loadHolds.value++
  fitOnReturn = true
  try {
    return await load()
  } finally {
    loadHolds.value--
  }
}

/** Fits the graph once the side panel is back, for a load outside the start screen. */
export function fitWhenSidePanelReturns(fit: boolean): void {
  fitOnReturn = fit
}

function takeFitOnReturn(): boolean {
  const fit = fitOnReturn
  fitOnReturn = false
  return fit
}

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
      : []),
  ]
  const width = parts.reduce((sum, el) => sum + el.offsetWidth, 0)
  return { parts, offscreen: `translateX(${isLast ? width : -width}px)` }
}

/** Hides the properties panel while the start screen shows, without touching the saved preference. */
export function useStartScreenSidePanel({
  panelOpen,
  panelElementId,
}: {
  panelOpen: Ref<boolean>
  panelElementId: () => string
}) {
  const { startScreenShown } = useStartScreenShown()
  const reducedMotion = usePreferredReducedMotion()

  const wantsHidden = computed(
    () => startScreenShown.value || loadHolds.value > 0,
  )
  const hidden = ref(wantsHidden.value)
  let generation = 0
  let pendingFrame: number | undefined
  let concealed: HTMLElement[] = []

  const slides = () => reducedMotion.value !== 'reduce'

  function reveal(): void {
    for (const el of concealed) el.style.visibility = ''
    concealed = []
  }

  function release(): void {
    if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame)
    pendingFrame = undefined
    reveal()
  }

  function afterLayout(run: () => void): void {
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = undefined
        run()
      })
    })
  }

  async function slideOut(run: number): Promise<void> {
    release()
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
                fill: 'forwards',
              },
            ).finished,
        ),
      ).catch(() => undefined)
    }
    if (run === generation) hidden.value = true
  }

  async function slideIn(run: number, fit: boolean): Promise<void> {
    release()
    hidden.value = false
    if (!panelOpen.value) return
    await nextTick()
    const found = panelParts(panelElementId())
    if (!found || run !== generation) return
    for (const el of found.parts) {
      for (const animation of el.getAnimations()) animation.cancel()
      el.style.visibility = 'hidden'
    }
    concealed = found.parts
    afterLayout(() => {
      if (run !== generation) return
      if (fit) useLitegraphService().fitView()
      reveal()
      const parts = panelParts(panelElementId())
      if (!parts || !slides()) return
      for (const el of parts.parts) {
        el.animate(
          [{ transform: parts.offscreen }, { transform: 'translateX(0)' }],
          { duration: EXIT_DURATION_MS, easing: EXIT_EASING },
        )
      }
    })
  }

  watch(wantsHidden, (hide) => {
    const run = ++generation
    void (hide ? slideOut(run) : slideIn(run, takeFitOnReturn()))
  })
  onScopeDispose(release)

  return { hidden }
}
