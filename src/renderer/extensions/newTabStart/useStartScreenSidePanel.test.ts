import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as VueUse from '@vueuse/core'
import { computed, effectScope, nextTick, ref } from 'vue'

import { useLitegraphService } from '@/services/litegraphService'

import { useStartScreenShown } from './startScreenShell'
import {
  fitWhenSidePanelReturns,
  useStartScreenSidePanel
} from './useStartScreenSidePanel'

vi.mock(import('@/services/litegraphService'), () => ({
  useLitegraphService: vi.fn()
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

function mountPanel(): HTMLElement {
  const panel = document.createElement('div')
  panel.id = 'last-side-panel'
  panel.getAnimations = () => []
  document.body.append(panel)
  return panel
}

function setup() {
  const panel = mountPanel()
  const scope = effectScope()
  scope.run(() =>
    useStartScreenSidePanel({
      panelOpen: ref(true),
      panelElementId: () => 'last-side-panel'
    })
  )
  return { panel, stop: () => scope.stop() }
}

async function showScreen(shown: boolean): Promise<void> {
  useStartScreenShown().markStartScreen(screenId, shown)
  await nextTick()
  await nextTick()
}

beforeEach(() => {
  vi.mocked(VueUse.usePreferredReducedMotion).mockReturnValue(
    computed(() => 'reduce')
  )
  frames = new Map()
  vi.mocked(useLitegraphService).mockReturnValue({
    fitView
  } as unknown as ReturnType<typeof useLitegraphService>)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++nextFrame, callback)
    return nextFrame
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id)
  })
})

afterEach(() => {
  useStartScreenShown().markStartScreen(screenId, false)
  document.body.replaceChildren()
})

describe('useStartScreenSidePanel', () => {
  it('fits the graph when the panel returns, even if the dialog closes before the frame', async () => {
    setup()
    await showScreen(true)
    fitWhenSidePanelReturns(true)

    await showScreen(false)
    fitWhenSidePanelReturns(false)
    runFrames()

    expect(fitView).toHaveBeenCalledOnce()
  })

  it('shows the panel again once it is back', async () => {
    const { panel } = setup()
    await showScreen(true)

    await showScreen(false)
    expect(panel.style.visibility).toBe('hidden')
    runFrames()

    expect(panel.style.visibility).toBe('')
  })

  it('does not leave the panel invisible when the screen shows again before the panel returns', async () => {
    const { panel } = setup()
    await showScreen(true)
    fitWhenSidePanelReturns(true)
    await showScreen(false)

    await showScreen(true)
    runFrames()

    expect(panel.style.visibility).toBe('')
    expect(fitView).not.toHaveBeenCalled()
  })

  it('does not leave the panel invisible when it is torn down before the panel returns', async () => {
    const { panel, stop } = setup()
    await showScreen(true)
    await showScreen(false)

    stop()
    runFrames()

    expect(panel.style.visibility).toBe('')
  })
})
