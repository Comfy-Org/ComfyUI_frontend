import { render, screen } from '@testing-library/vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, nextTick, ref } from 'vue'

import { i18n } from '@/i18n'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'

import NewTabStartScreen from './NewTabStartScreen.vue'
import { useStartScreenVisibility } from './useStartScreenVisibility'

vi.mock(import('./useStartScreenVisibility'), () => ({
  useStartScreenVisibility: vi.fn()
}))

vi.mock(import('./useStartScreenActions'), () => ({
  useStartScreenActions: () => ({
    canAskAgent: computed(() => true),
    isOpeningAgent: ref(false),
    isAgentPanelOpen: ref(false),
    busyTemplateId: computed(() => null),
    dismiss: vi.fn(),
    askAgent: vi.fn(async () => true),
    openAgentSkills: vi.fn(async () => undefined),
    withAgentConsent: vi.fn(async (onAccept: () => void) => {
      onAccept()
    }),
    isAgentConsented: vi.fn(() => true),
    browseTemplates: vi.fn(),
    openRecent: vi.fn(async () => undefined),
    openFile: vi.fn(async () => undefined),
    openTemplate: vi.fn(async () => undefined)
  })
}))

vi.mock(import('./useStartScreenArea'), () => ({
  useStartScreenArea: () => computed(() => ({}))
}))

vi.mock(import('./search/useRecentWorkflows'), () => ({
  useRecentWorkflows: () => ({
    rows: computed(() => []),
    loaded: ref(true)
  })
}))

vi.mock(import('./search/useStartScreenSearch'), () => ({
  useStartScreenSearch: () => ({
    results: computed(() => ({ recent: [], templates: [], targets: [] })),
    isPending: ref(false),
    isShown: computed(() => false),
    activeTarget: ref(null),
    move: vi.fn(),
    highlight: vi.fn()
  })
}))

vi.mock(import('./useStartScreenTracking'), () => ({
  useStartScreenTracking: () => ({
    shown: vi.fn(),
    closed: vi.fn(),
    action: vi.fn(),
    searchInput: vi.fn()
  })
}))

vi.mock(import('./useStartScreenComposerDraft'), () => ({
  useStartScreenComposerDraft: () => ({
    draftKeyFor: () => 'blank:tab',
    bindToTab: vi.fn(),
    carryText: vi.fn(),
    draftText: () => ''
  })
}))

vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useAgentAttachmentUploads'),
  () => ({
    useAgentAttachmentUploads: () =>
      ({
        attachment: { addFiles: vi.fn(async () => true), cancelUpload: vi.fn() }
      }) as never
  })
)

function mountStartScreen(initialVisible = true) {
  vi.spyOn(api, 'getSystemStats').mockReturnValue(new Promise(() => {}))
  const visible = ref(initialVisible)
  vi.mocked(useStartScreenVisibility).mockReturnValue({
    visible: computed(() => visible.value)
  })

  const canvasEl = document.createElement('canvas')
  document.body.append(canvasEl)
  const onCanvasWheel = vi.fn()
  canvasEl.addEventListener('wheel', onCanvasWheel, false)

  const canvasStore = useCanvasStore()
  canvasStore.canvas = { canvas: canvasEl } as unknown as LGraphCanvas

  onTestFinished(() => {
    canvasEl.removeEventListener('wheel', onCanvasWheel, false)
    canvasEl.remove()
    canvasStore.canvas = null
  })

  const view = render(NewTabStartScreen, {
    global: {
      plugins: [i18n],
      stubs: {
        Composer: true,
        Transition: false
      }
    }
  })

  return { visible, canvasEl, onCanvasWheel, ...view }
}

function dispatchWheel(target: EventTarget): WheelEvent {
  const event = new WheelEvent('wheel', {
    deltaY: 120,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(event)
  return event
}

describe('NewTabStartScreen wheel isolation', () => {
  it('swallows canvas wheel events while visible and releases them once hidden', async () => {
    const { visible, canvasEl, onCanvasWheel } = mountStartScreen(true)

    const blocked = dispatchWheel(canvasEl)
    expect(blocked.defaultPrevented).toBe(true)
    expect(onCanvasWheel).not.toHaveBeenCalled()

    visible.value = false
    await nextTick()

    const allowed = dispatchWheel(canvasEl)
    expect(allowed.defaultPrevented).toBe(false)
    expect(onCanvasWheel).toHaveBeenCalledTimes(1)
  })

  it('leaves wheel events on scrollable start-screen content untouched', () => {
    mountStartScreen(true)

    const scroller = screen.getByTestId('new-tab-start-recent-scroller')
    const onScrollerWheel = vi.fn()
    scroller.addEventListener('wheel', onScrollerWheel)

    const event = dispatchWheel(scroller)
    expect(event.defaultPrevented).toBe(false)
    expect(onScrollerWheel).toHaveBeenCalledTimes(1)
  })
})
