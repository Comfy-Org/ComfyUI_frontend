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
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'

import NewTabStartScreen from './NewTabStartScreen.vue'
import { useStartScreenVisibility } from './useStartScreenVisibility'

const mockDismiss = vi.hoisted(() => vi.fn())

vi.mock(import('./useStartScreenVisibility'), () => ({
  useStartScreenVisibility: vi.fn()
}))
vi.mock(import('./useStartScreenActions'), () => ({
  useStartScreenActions: () => ({
    canAskAgent: computed(() => true),
    isOpeningAgent: ref(false),
    isAgentPanelOpen: computed(() => false),
    busyTemplateId: computed(() => null),
    dismiss: mockDismiss,
    askAgent: vi.fn(async () => true),
    openAgentSkills: vi.fn(async () => undefined),
    withAgentConsent: vi.fn(async (onAccept: () => void) => onAccept()),
    isAgentConsented: vi.fn(() => true),
    browseTemplates: vi.fn(),
    openRecent: vi.fn(async () => undefined),
    openFile: vi.fn(async () => undefined),
    openTemplate: vi.fn(async () => undefined)
  })
}))
vi.mock(import('./search/recentWorkflows'), () => ({
  useRecentWorkflows: () => ({ rows: computed(() => []), loaded: ref(true) }),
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
vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useAgentAttachments'),
  () => ({ useAgentAttachments: vi.fn() })
)

const workflowFile = () =>
  new File(['{}'], 'flow.json', { type: 'application/json' })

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
      stubs: { Composer: ComposerStub, Transition: false }
    }
  })
  return { visible, tab, canvasEl, onCanvasWheel, addFiles, ...view }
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
  type:
    | 'dragstart'
    | 'dragenter'
    | 'dragleave'
    | 'dragover'
    | 'drop'
    | 'dragend',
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
    value: { files: data.files ?? [], types: data.types ?? ['Files'] }
  })
  target.dispatchEvent(event)
  return event as DragEvent
}

describe('NewTabStartScreen', () => {
  it('focuses the search box when it shows and on each new tab', async () => {
    const { visible } = mountStartScreen(false)

    visible.value = true
    await vi.waitFor(() =>
      expect(screen.getByTestId('new-tab-start-search')).toHaveFocus()
    )

    screen.getByTestId('new-tab-start-search').blur()
    const workflowStore = useWorkflowStore()
    const next = new ComfyWorkflow({
      path: 'workflows/Unsaved Workflow (2).json',
      modified: 0,
      size: -1
    })
    workflowStore.attachWorkflow(next, 1)
    workflowStore.activeWorkflow = next as LoadedComfyWorkflow
    await vi.waitFor(() =>
      expect(screen.getByTestId('new-tab-start-search')).toHaveFocus()
    )
  })

  it('swallows canvas wheel events while visible, releases on hide/unmount, and leaves scroller wheel untouched', async () => {
    const { visible, canvasEl, onCanvasWheel, unmount } =
      mountStartScreen(false)

    expect(dispatchWheel(canvasEl).defaultPrevented).toBe(false)
    expect(onCanvasWheel).toHaveBeenCalledTimes(1)

    visible.value = true
    await nextTick()
    expect(dispatchWheel(canvasEl).defaultPrevented).toBe(true)
    expect(onCanvasWheel).toHaveBeenCalledTimes(1)

    const scroller = screen.getByTestId('new-tab-start-recent-scroller')
    const onScrollerWheel = vi.fn()
    scroller.addEventListener('wheel', onScrollerWheel)
    expect(dispatchWheel(scroller).defaultPrevented).toBe(false)
    expect(onScrollerWheel).toHaveBeenCalledTimes(1)

    visible.value = false
    await nextTick()
    expect(dispatchWheel(canvasEl).defaultPrevented).toBe(false)
    expect(onCanvasWheel).toHaveBeenCalledTimes(2)

    visible.value = true
    await nextTick()
    unmount()
    expect(dispatchWheel(canvasEl).defaultPrevented).toBe(false)
    expect(onCanvasWheel).toHaveBeenCalledTimes(3)
  })

  it('shows no hint and leaves file drops unhandled when the composer is closed', async () => {
    const { addFiles } = mountStartScreen(true)
    const searchBox = screen.getByTestId('new-tab-start-search-box')

    dispatchDrag(searchBox, 'dragenter', { types: ['Files'] })
    await nextTick()
    expect(screen.queryByTestId('new-tab-start-composer-drop-hint')).toBeNull()
    expect(screen.getByTestId('new-tab-start')).toHaveAttribute(
      'data-dragging',
      'true'
    )
    expect(screen.queryByTestId('new-tab-start-composer')).toBeNull()

    expect(
      dispatchDrag(searchBox, 'drop', { files: [workflowFile()] })
        .defaultPrevented
    ).toBe(false)
    expect(addFiles).not.toHaveBeenCalled()
  })

  it.for([
    'new-tab-start',
    'new-tab-start-chips',
    'new-tab-start-empty-workflow',
    'new-tab-start-recent-scroller'
  ])(
    'leaves a drop on %s outside the open composer unhandled',
    async (testId) => {
      const { addFiles } = mountStartScreen(true)
      await userEvent.click(screen.getByTestId('new-tab-start-ask-agent'))
      await screen.findByTestId('new-tab-start-composer')

      const drop = dispatchDrag(screen.getByTestId(testId), 'drop', {
        files: [workflowFile()]
      })
      expect(drop.defaultPrevented).toBe(false)
      expect(addFiles).not.toHaveBeenCalled()
    }
  )

  it('tracks file and non-file drags across window boundaries and clears on leave or end', async () => {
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

    dispatchDrag(window, 'dragleave', {
      relatedTarget: document.body,
      types: ['Files']
    })
    await nextTick()
    expect(root).toHaveAttribute('data-dragging-files', 'true')

    dispatchDrag(window, 'dragleave')
    dispatchDrag(window, 'dragstart', { types: [MIME_ASSET_INFO] })
    await nextTick()
    expect(root).toHaveAttribute('data-dragging', 'true')
    expect(root).not.toHaveAttribute('data-dragging-files')

    dispatchDrag(window, 'dragend')
    await nextTick()
    expect(root).not.toHaveAttribute('data-dragging')
  })

  it('binds the composer draft per tab and carries typed search text into it', async () => {
    const { tab } = mountStartScreen(true)
    const composerStore = useAgentComposerStore()

    await userEvent.type(
      screen.getByTestId('new-tab-start-search'),
      'a knitted octopus'
    )
    await userEvent.click(screen.getByTestId('new-tab-start-ask-agent'))

    expect(composerStore.trackDraftThread).toHaveBeenCalledWith(null, tab.path)
    expect(composerStore.draft).toBe('a knitted octopus')

    const second = new ComfyWorkflow({
      path: 'workflows/Unsaved Workflow (2).json',
      modified: 0,
      size: -1
    })
    useWorkflowStore().attachWorkflow(second, 1)
    useWorkflowStore().activeWorkflow = second as LoadedComfyWorkflow
    await nextTick()
    await userEvent.click(screen.getByTestId('new-tab-start-ask-agent'))
    expect(composerStore.draft).toBe('')
  })

  it('offers an empty workflow under Start from scratch and marks a leaving screen inert', async () => {
    const { visible } = mountStartScreen(true)
    const root = screen.getByTestId('new-tab-start')
    const row = screen.getByRole('button', { name: /Empty workflow/ })

    expect(
      screen.getByRole('heading', { name: 'Start from scratch' })
    ).toBeVisible()
    expect(row).toHaveTextContent('Double-click anywhere to add a node')
    await userEvent.click(row)
    expect(mockDismiss).toHaveBeenCalledOnce()

    visible.value = false
    await nextTick()
    expect(root.inert).toBe(true)
  })
})
