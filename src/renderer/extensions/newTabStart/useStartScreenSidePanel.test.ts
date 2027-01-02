import { fromAny } from '@total-typescript/shoehorn'
import * as VueUse from '@vueuse/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref } from 'vue'

import { useLitegraphService } from '@/services/litegraphService'

import { useStartScreenShown } from './startScreenShell'
import {
  fitWhenSidePanelReturns,
  useStartScreenSidePanel,
} from './useStartScreenSidePanel'

vi.mock(import('@/services/litegraphService'), () => ({
  useLitegraphService: vi.fn(),
}))
vi.mock(import('@vueuse/core'), { spy: true })

const fitView = vi.fn()
const screenId = Symbol('test start screen')
let frames = new Map<number, FrameRequestCallback>()
let nextFrame = 0

function runFrames(): void {
  for (let pass = 0; pass < 2; pass++) {
    const queued = [...frames.values()]
    frames = new Map()
    for (const callback of queued) callback(0)
  }
}

let activeScope: ReturnType<typeof effectScope> | undefined

function setup() {
  const panel = document.createElement('div')
  panel.id = 'last-side-panel'
  panel.getAnimations = () => []
  document.body.append(panel)
  activeScope = effectScope()
  activeScope.run(() =>
    useStartScreenSidePanel({
      panelOpen: ref(true),
      panelElementId: () => 'last-side-panel',
    }),
  )
  return { panel, stop: () => activeScope?.stop() }
}

async function showScreen(shown: boolean): Promise<void> {
  useStartScreenShown().markStartScreen(screenId, shown)
  await nextTick()
  await nextTick()
}

beforeEach(() => {
  vi.mocked(VueUse.usePreferredReducedMotion).mockReturnValue(
    computed(() => 'reduce'),
  )
  frames = new Map()
  vi.mocked(useLitegraphService).mockReturnValue(
    fromAny<ReturnType<typeof useLitegraphService>, unknown>({
      fitView,
    }),
  )
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++nextFrame, callback)
    return nextFrame
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id)
  })
})

afterEach(() => {
  activeScope?.stop()
  activeScope = undefined
  useStartScreenShown().markStartScreen(screenId, false)
  document.body.replaceChildren()
})

describe('useStartScreenSidePanel', () => {
  it('conceals the panel until layout settles, then reveals it and fits the graph even if fit is cleared before the frame', async () => {
    const { panel } = setup()
    await showScreen(true)
    fitWhenSidePanelReturns(true)

    await showScreen(false)
    expect(panel.style.visibility).toBe('hidden')
    fitWhenSidePanelReturns(false)
    runFrames()

    expect(panel.style.visibility).toBe('')
    expect(fitView).toHaveBeenCalledOnce()
  })

  it.for([
    { name: 'the screen shows again', interrupt: () => showScreen(true) },
    {
      name: 'the scope is torn down',
      interrupt: async (stop: () => void) => stop(),
    },
  ])(
    'reveals the panel and skips fitView if interrupted when $name before frames finish',
    async ({ interrupt }) => {
      const { panel, stop } = setup()
      await showScreen(true)
      fitWhenSidePanelReturns(true)
      await showScreen(false)

      await interrupt(stop)
      runFrames()

      expect(panel.style.visibility).toBe('')
      expect(fitView).not.toHaveBeenCalled()
    },
  )
})
