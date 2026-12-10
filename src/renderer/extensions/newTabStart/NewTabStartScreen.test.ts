import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, defineComponent, h, nextTick, ref } from 'vue'

import { i18n } from '@/i18n'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { useAgentAttachments } from '@/workbench/extensions/agent/composables/agent/useAgentAttachments'

import NewTabStartScreen from './NewTabStartScreen.vue'
import { useStartScreenVisibility } from './useStartScreenVisibility'

vi.mock(import('./useStartScreenVisibility'), () => ({
  useStartScreenVisibility: vi.fn()
}))

const mockDismiss = vi.hoisted(() => vi.fn())

vi.mock(import('./useStartScreenActions'), () => ({
  useStartScreenActions: () => ({
    canAskAgent: computed(() => true),
    isOpeningAgent: ref(false),
    isAgentPanelOpen: computed(() => false),
    busyTemplateId: computed(() => null),
    dismiss: mockDismiss,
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
  useStartScreenArea: () =>
    computed(() => ({ top: '0px', left: '0px', width: '0px', height: '0px' }))
}))

vi.mock(import('./search/recentWorkflows'), () => ({
  useRecentWorkflows: () => ({
    rows: computed(() => []),
    loaded: ref(true)
  }),
  recentLabel: () => '',
  workflowFolder: () => undefined
}))

vi.mock(import('./search/useStartScreenSearch'), () => ({
  useStartScreenSearch: () => ({
    popular: computed(() => []),
    results: computed(() => ({ recent: [], templates: [], targets: [] })),
    isPending: ref(false),
    isShown: computed(() => false),
    activeTarget: computed(() => null),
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
  import('@/workbench/extensions/agent/composables/agent/useAgentAttachments'),
  () => ({
    useAgentAttachments: vi.fn()
  })
)

function mountStartScreen(initialVisible = true) {
  vi.spyOn(api, 'getSystemStats').mockReturnValue(new Promise(() => {}))
  const addFiles = vi.fn(async () => true)
  vi.mocked(useAgentAttachments).mockReturnValue({
    addFiles,
    cancelUpload: vi.fn()
  } as never)

  const visible = ref(initialVisible)
  vi.mocked(useStartScreenVisibility).mockReturnValue({
    visible: computed(() => visible.value)
  })

  const workflowStore = useWorkflowStore()
  const tab = new ComfyWorkflow({
    path: 'workflows/Unsaved Workflow.json',
    modified: 0,
    size: -1
  })
  workflowStore.attachWorkflow(tab, 0)
  workflowStore.activeWorkflow = tab as LoadedComfyWorkflow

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

  const ComposerStub = defineComponent({
    setup(_, { expose }) {
      expose({ focus: () => {} })
      return () => h('div')
    }
  })

  const view = render(NewTabStartScreen, {
    global: {
      plugins: [i18n, getActivePinia()!],
      stubs: {
        Composer: ComposerStub,
        Transition: false
      }
    }
  })

  return { visible, canvasEl, onCanvasWheel, addFiles, ...view }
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

function dispatchDrag(
  target: EventTarget,
  type: 'dragstart' | 'dragenter' | 'dragleave' | 'dragover' | 'drop',
  data: {
    files?: File[]
    types?: string[]
    relatedTarget?: EventTarget | null
  } = {}
): DragEvent {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'relatedTarget', {
    value: data.relatedTarget ?? null
  })
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      files: data.files ?? [],
      types: data.types ?? ['Files']
    }
  })
  target.dispatchEvent(event)
  return event as DragEvent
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

describe('NewTabStartScreen file drop behavior', () => {
  it('shows no hint and leaves file drops unhandled when the composer is closed', async () => {
    const { addFiles } = mountStartScreen(true)
    const searchBox = screen.getByTestId('new-tab-start-search-box')
    const workflow = new File(['{}'], 'flow.json', {
      type: 'application/json'
    })

    dispatchDrag(searchBox, 'dragenter', { types: ['Files'] })
    await nextTick()

    expect(screen.queryByTestId('new-tab-start-composer-drop-hint')).toBeNull()
    expect(screen.getByTestId('new-tab-start')).toHaveAttribute(
      'data-dragging',
      'true'
    )
    expect(screen.queryByTestId('new-tab-start-composer')).toBeNull()

    const drop = dispatchDrag(searchBox, 'drop', { files: [workflow] })
    expect(drop.defaultPrevented).toBe(false)
    expect(addFiles).not.toHaveBeenCalled()
  })

  it.for([
    { label: 'start screen root', testId: 'new-tab-start' },
    { label: 'chips bar', testId: 'new-tab-start-chips' },
    { label: 'empty workflow button', testId: 'new-tab-start-empty-workflow' },
    { label: 'recent list', testId: 'new-tab-start-recent-scroller' }
  ])(
    'leaves a drop on the start screen outside the open composer ($label) unhandled',
    async ({ testId }) => {
      const { addFiles } = mountStartScreen(true)
      await userEvent.click(screen.getByTestId('new-tab-start-ask-agent'))
      expect(
        await screen.findByTestId('new-tab-start-composer')
      ).toBeInTheDocument()

      const workflow = new File(['{}'], 'flow.json', {
        type: 'application/json'
      })
      const drop = dispatchDrag(screen.getByTestId(testId), 'drop', {
        files: [workflow]
      })

      expect(drop.defaultPrevented).toBe(false)
      expect(addFiles).not.toHaveBeenCalled()
    }
  )

  it('keeps only the open composer interactive during file drags and passes through non-file drags', async () => {
    mountStartScreen(true)
    await userEvent.click(screen.getByTestId('new-tab-start-ask-agent'))
    const composer = await screen.findByTestId('new-tab-start-composer')
    const root = screen.getByTestId('new-tab-start')

    expect(composer).toHaveClass(
      'group-data-dragging-files/screen:pointer-events-auto'
    )

    dispatchDrag(window, 'dragenter', { types: ['Files'] })
    await nextTick()
    expect(root).toHaveAttribute('data-dragging', 'true')
    expect(root).toHaveAttribute('data-dragging-files', 'true')

    dispatchDrag(window, 'dragleave')
    dispatchDrag(window, 'dragstart', { types: [MIME_ASSET_INFO] })
    await nextTick()
    expect(root).toHaveAttribute('data-dragging', 'true')
    expect(root).not.toHaveAttribute('data-dragging-files')
  })

  it('offers an empty workflow under Start from scratch and dismisses on click', async () => {
    mountStartScreen(true)
    const row = screen.getByRole('button', { name: /Empty workflow/ })

    expect(
      screen.getByRole('heading', { name: 'Start from scratch' })
    ).toBeVisible()
    expect(row).toHaveTextContent('Double-click anywhere to add a node')
    await userEvent.click(row)

    expect(mockDismiss).toHaveBeenCalledOnce()
  })
})
