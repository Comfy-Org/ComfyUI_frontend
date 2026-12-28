import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import LiteGraphCanvasSplitterOverlay from '@/components/LiteGraphCanvasSplitterOverlay.vue'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useBottomPanelStore } from '@/stores/workspace/bottomPanelStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type { SidebarTabExtension } from '@/types/extensionTypes'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
vi.mock(import('firebase/auth'))

async function collectTabOrder(
  user: ReturnType<typeof userEvent.setup>,
  expectedOrder: readonly string[],
): Promise<string[]> {
  const visited: string[] = []
  const expectedSet = new Set(expectedOrder)
  for (
    let step = 0;
    step < 20 && visited.length < expectedOrder.length;
    step++
  ) {
    await user.tab()
    const label = document.activeElement?.textContent.trim()
    if (label && expectedSet.has(label) && !visited.includes(label)) {
      visited.push(label)
    }
  }
  return visited
}

const PROBE_SIDEBAR_TAB: SidebarTabExtension = {
  id: 'probe',
  title: 'Probe',
  type: 'custom',
  render: () => {},
}

describe('LiteGraphCanvasSplitterOverlay', () => {
  const initialInnerWidth = window.innerWidth

  afterEach(() => {
    if (window.innerWidth !== initialInnerWidth) {
      window.innerWidth = initialInnerWidth
      window.dispatchEvent(new Event('resize'))
    }
  })

  function renderStatefulSidePanels() {
    vi.mocked(useSettingStore().get).mockImplementation((id) => {
      if (id === 'Comfy.Sidebar.Location') return 'left'
      if (id === 'Comfy.RightSidePanel.IsOpen') return true
      return false
    })
    const sidebarTabStore = useSidebarTabStore()
    sidebarTabStore.sidebarTabs = [PROBE_SIDEBAR_TAB]
    sidebarTabStore.activeSidebarTabId = 'probe'
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
    })
    render(LiteGraphCanvasSplitterOverlay, {
      slots: {
        'side-bar-panel': '<input aria-label="Sidebar draft" />',
        'right-side-panel': '<input aria-label="Properties draft" />',
      },
      global: { plugins: [getActivePinia()!, i18n] },
    })
  }

  it('preserves side panel state while focus mode hides the panels', async () => {
    renderStatefulSidePanels()
    await fireEvent.update(
      screen.getByRole('textbox', { name: 'Sidebar draft' }),
      'sidebar value',
    )
    await fireEvent.update(
      screen.getByRole('textbox', { name: 'Properties draft' }),
      'properties value',
    )

    useWorkspaceStore().focusMode = true
    await nextTick()
    useWorkspaceStore().focusMode = false
    await nextTick()

    expect(screen.getByRole('textbox', { name: 'Sidebar draft' })).toHaveValue(
      'sidebar value',
    )
    expect(
      screen.getByRole('textbox', { name: 'Properties draft' }),
    ).toHaveValue('properties value')
  })

  it.for(['left', 'right'] as const)(
    'renders the %s sidebar as a full-screen overlay on narrow viewports',
    async (location) => {
      vi.mocked(useSettingStore().get).mockImplementation((id) => {
        if (id === 'Comfy.Sidebar.Location') return location
        if (id === 'Comfy.RightSidePanel.IsOpen') return false
        return false
      })
      const sidebarTabStore = useSidebarTabStore()
      sidebarTabStore.sidebarTabs = [
        { id: 'probe', title: 'Probe', type: 'custom', render: () => {} },
      ]
      sidebarTabStore.activeSidebarTabId = 'probe'
      const i18n = createI18n({
        legacy: false,
        locale: 'en',
        messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
      })
      render(LiteGraphCanvasSplitterOverlay, {
        slots: { 'side-bar-panel': '<div>Sidebar content</div>' },
        global: { plugins: [getActivePinia()!, i18n] },
      })

      expect(
        screen.getByRole('complementary', { name: 'Sidebar' }),
      ).toHaveClass(
        'max-md:absolute',
        'max-md:inset-0',
        'max-md:z-50',
        'max-md:h-full',
        'max-md:w-full',
        'max-md:max-w-none',
      )
    },
  )

  it('closes the mobile properties panel when the sidebar opens', async () => {
    const matchMediaSpy = vi
      .spyOn(window, 'matchMedia')
      .mockImplementation((query) =>
        fromPartial<MediaQueryList>({
          media: query,
          matches: query.includes('max-width: 767'),
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }),
      )
    onTestFinished(() => matchMediaSpy.mockRestore())

    const settingStore = useSettingStore()
    settingStore.$patch({
      settingValues: {
        'Comfy.Sidebar.Location': 'left',
        'Comfy.UseNewMenu': 'Top',
        'Comfy.RightSidePanel.IsOpen': false,
      },
    })
    const propertiesPanelStore = usePropertiesPanelStore()
    const sidebarTabStore = useSidebarTabStore()
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
    })
    render(LiteGraphCanvasSplitterOverlay, {
      slots: {
        'side-bar-panel': '<div>Sidebar content</div>',
        'right-side-panel': '<div>Properties content</div>',
      },
      global: { plugins: [getActivePinia()!, i18n] },
    })
    expect(propertiesPanelStore.openPanel()).toBe(true)
    await nextTick()

    sidebarTabStore.sidebarTabs = [PROBE_SIDEBAR_TAB]
    sidebarTabStore.activeSidebarTabId = 'probe'
    await nextTick()

    expect(propertiesPanelStore.isOpen).toBe(false)
  })

  it('preserves side panel state during Agent node selection', async () => {
    renderStatefulSidePanels()
    await fireEvent.update(
      screen.getByRole('textbox', { name: 'Sidebar draft' }),
      'sidebar value',
    )
    await fireEvent.update(
      screen.getByRole('textbox', { name: 'Properties draft' }),
      'properties value',
    )

    useCanvasStore().isPickingNodes = true
    await nextTick()
    useCanvasStore().stopNodePicking()
    await nextTick()

    expect(screen.getByRole('textbox', { name: 'Sidebar draft' })).toHaveValue(
      'sidebar value',
    )
    expect(
      screen.getByRole('textbox', { name: 'Properties draft' }),
    ).toHaveValue('properties value')
  })

  it('disables the bottom resize handle while the bottom panel is hidden', async () => {
    useBottomPanelStore().activePanel = null
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: {} },
    })
    render(LiteGraphCanvasSplitterOverlay, { global: { plugins: [i18n] } })
    await nextTick()

    expect(screen.getByRole('separator', { hidden: true })).not.toHaveAttribute(
      'tabindex',
      '0',
    )
  })

  it('persists the final keyboard resize without writing each step', async () => {
    vi.useFakeTimers()
    localStorage.removeItem('bottom-panel-splitter')
    useBottomPanelStore().activePanel = 'shortcuts'
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: {} },
    })
    render(LiteGraphCanvasSplitterOverlay, { global: { plugins: [i18n] } })
    await nextTick()
    await nextTick()
    await vi.advanceTimersByTimeAsync(100)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    screen.getByRole('separator').focus()
    const savedBeforeResize = localStorage.getItem('bottom-panel-splitter')

    await user.keyboard('{ArrowUp>2}')
    expect(localStorage.getItem('bottom-panel-splitter')).toBe(
      savedBeforeResize,
    )

    await user.keyboard('{/ArrowUp}')
    expect(localStorage.getItem('bottom-panel-splitter')).toBe('[30,70]')
  })

  it('renders content passed into the agent-panel slot so the docked panel can host in graph mode', () => {
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
    })

    render(LiteGraphCanvasSplitterOverlay, {
      slots: {
        'agent-panel':
          '<div data-testid="agent-panel-probe">docked panel</div>',
      },
      global: {
        plugins: [getActivePinia()!, i18n],
      },
    })

    const probe = screen.getByTestId('agent-panel-probe')
    expect(probe.textContent).toBe('docked panel')
  })

  it('keeps tabs with the graph and Agent panel during graph node selection', async () => {
    const pinia = getActivePinia()!
    vi.mocked(useSettingStore().get).mockImplementation((id) => {
      if (id === 'Comfy.Sidebar.Location') return 'left'
      if (id === 'Comfy.UseNewMenu') return 'Top'
      if (id === 'Comfy.RightSidePanel.IsOpen') return true
      return false
    })
    useBottomPanelStore().activePanel = 'shortcuts'

    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
    })

    render(LiteGraphCanvasSplitterOverlay, {
      slots: {
        'workflow-tabs': '<div data-testid="workflow-tabs">tabs</div>',
        'side-toolbar': '<div data-testid="side-toolbar">toolbar</div>',
        topmenu: '<div data-testid="topmenu">top menu</div>',
        'right-side-panel': '<div data-testid="right-panel">right</div>',
        'bottom-panel': '<div data-testid="bottom-panel">bottom</div>',
        'graph-canvas-panel': '<div data-testid="graph">graph</div>',
        'agent-panel': '<div data-testid="agent-panel">agent</div>',
      },
      global: {
        plugins: [pinia, i18n],
      },
    })

    expect(screen.getByTestId('workflow-tabs')).toBeInTheDocument()
    expect(screen.getByTestId('side-toolbar')).toBeInTheDocument()
    expect(screen.getByTestId('topmenu')).toBeInTheDocument()
    expect(screen.getByTestId('right-panel')).toBeInTheDocument()
    expect(screen.getByTestId('bottom-panel')).toBeInTheDocument()

    useCanvasStore().isPickingNodes = true
    await nextTick()

    expect(screen.getByTestId('workflow-tabs')).toBeInTheDocument()
    expect(screen.getByTestId('side-toolbar')).toBeInTheDocument()
    expect(screen.getByTestId('topmenu')).toBeInTheDocument()
    expect(screen.getByTestId('right-panel')).not.toBeVisible()
    expect(screen.getByTestId('bottom-panel')).not.toBeVisible()
    expect(screen.getByTestId('graph')).toBeInTheDocument()
    expect(screen.getByTestId('agent-panel')).toBeInTheDocument()

    useCanvasStore().stopNodePicking()
    await nextTick()

    expect(screen.getByTestId('topmenu')).toBeInTheDocument()
  })
  it('reserves room for the sidebar so the Agent panel stops before it', async () => {
    const agentPanelStore = useAgentPanelStore()
    const sidebarTabStore = useSidebarTabStore()
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
    })

    render(LiteGraphCanvasSplitterOverlay, {
      global: {
        plugins: [getActivePinia()!, i18n],
      },
    })

    window.innerWidth = 1200
    window.dispatchEvent(new Event('resize'))
    agentPanelStore.toggleMaximize()
    await nextTick()
    const widthWithoutSidebar = agentPanelStore.width

    sidebarTabStore.sidebarTabs = [PROBE_SIDEBAR_TAB]
    sidebarTabStore.activeSidebarTabId = 'probe'
    await nextTick()

    expect(agentPanelStore.width).toBeLessThan(widthWithoutSidebar)

    sidebarTabStore.activeSidebarTabId = null
    await nextTick()

    expect(agentPanelStore.width).toBe(widthWithoutSidebar)
  })

  it('preserves bottom panel content when the Agent panel becomes visible', async () => {
    const agentPanelStore = useAgentPanelStore()
    agentPanelStore.enabled = true
    agentPanelStore.isOpen = false
    agentPanelStore.consentAccepted = false

    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
    })

    render(LiteGraphCanvasSplitterOverlay, {
      slots: {
        'bottom-panel': '<input aria-label="Extension state" />',
      },
      global: {
        plugins: [i18n],
      },
    })
    await fireEvent.update(
      screen.getByRole('textbox', { hidden: true }),
      'draft',
    )

    agentPanelStore.isOpen = true
    await nextTick()

    expect(screen.getByRole('textbox', { hidden: true })).toHaveValue('draft')
  })

  it('reserves room for the properties panel alongside the sidebar when maximizing the Agent panel', async () => {
    const settingStore = useSettingStore()
    settingStore.$patch({
      settingValues: {
        'Comfy.Sidebar.Location': 'left',
        'Comfy.UseNewMenu': 'Top',
        'Comfy.RightSidePanel.IsOpen': false,
      },
    })
    vi.mocked(settingStore.set).mockImplementation(async (id, value) => {
      settingStore.$patch({ settingValues: { [id]: value } })
      return { status: 'saved' }
    })
    const agentPanelStore = useAgentPanelStore()
    const sidebarTabStore = useSidebarTabStore()
    const propertiesPanelStore = usePropertiesPanelStore()

    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
    })

    render(LiteGraphCanvasSplitterOverlay, {
      global: {
        plugins: [getActivePinia()!, i18n],
      },
    })

    window.innerWidth = 1100
    window.dispatchEvent(new Event('resize'))
    agentPanelStore.toggleMaximize()
    await nextTick()
    const widthWithoutProperties = agentPanelStore.width
    expect(widthWithoutProperties).toBe(1100 - 56 - 160)

    expect(propertiesPanelStore.openPanel()).toBe(true)
    await nextTick()
    expect(propertiesPanelStore.isOpen).toBe(true)
    const widthWithProperties = agentPanelStore.width
    expect(widthWithProperties).toBe(1100 - 56 - 241 - 160)
    expect(agentPanelStore.isOverlay).toBe(false)

    sidebarTabStore.sidebarTabs = [PROBE_SIDEBAR_TAB]
    sidebarTabStore.activeSidebarTabId = 'probe'
    await nextTick()
    expect(agentPanelStore.width).toBe(420)
    expect(agentPanelStore.isOverlay).toBe(false)

    useCanvasStore().linearMode = true
    await nextTick()
    agentPanelStore.setMinimumWorkspaceWidth(800)
    propertiesPanelStore.closePanel()
    await nextTick()
    expect(agentPanelStore.width).toBe(300)
    expect(agentPanelStore.isOverlay).toBe(true)

    useCanvasStore().linearMode = false
    sidebarTabStore.activeSidebarTabId = null
    await nextTick()
    expect(propertiesPanelStore.isOpen).toBe(false)
    expect(agentPanelStore.width).toBe(widthWithoutProperties)
  })

  it('flips agent dock side and DOM order without remounting when sidebar moves to the right', async () => {
    const settingStore = useSettingStore()
    settingStore.$patch({
      settingValues: {
        'Comfy.Sidebar.Location': 'left',
        'Comfy.UseNewMenu': 'Top',
        'Comfy.RightSidePanel.IsOpen': true,
      },
    })

    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
    })

    render(LiteGraphCanvasSplitterOverlay, {
      slots: {
        'side-toolbar': '<button type="button">Rail</button>',
        topmenu: '<button type="button">Run</button>',
        'agent-panel': `
          <template #agent-panel="{ dockSide, hasOpaqueNeighbor }">
            <Teleport to="body" :disabled="true">
              <div
                data-testid="agent-slot-props"
                :data-dock-side="dockSide"
                :data-opaque="String(hasOpaqueNeighbor)"
              >
                <input aria-label="Agent draft" />
              </div>
            </Teleport>
          </template>
        `,
        'right-side-panel': '<div data-testid="properties-probe" />',
      },
      global: {
        plugins: [getActivePinia()!, i18n],
      },
    })

    const probe = screen.getByTestId('agent-slot-props')
    const railButton = screen.getByRole('button', { name: 'Rail' })
    const runButton = screen.getByRole('button', { name: 'Run' })
    const agentDraft = screen.getByRole('textbox', { name: 'Agent draft' })
    await fireEvent.update(agentDraft, 'keep me')

    expect(probe).toHaveAttribute('data-dock-side', 'right')
    expect(probe).toHaveAttribute('data-opaque', 'false')
    expect(
      railButton.compareDocumentPosition(runButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      runButton.compareDocumentPosition(probe) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    settingStore.$patch({
      settingValues: { 'Comfy.Sidebar.Location': 'right' },
    })
    await nextTick()

    expect(screen.getByTestId('agent-slot-props')).toBe(probe)
    expect(screen.getByRole('button', { name: 'Rail' })).toBe(railButton)
    expect(probe).toHaveAttribute('data-dock-side', 'left')
    expect(probe).toHaveAttribute('data-opaque', 'false')
    expect(agentDraft).toHaveValue('keep me')
    expect(
      runButton.compareDocumentPosition(probe) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy()
    expect(
      runButton.compareDocumentPosition(railButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    settingStore.$patch({
      settingValues: { 'Comfy.Sidebar.Location': 'left' },
    })
    await nextTick()

    expect(screen.getByTestId('agent-slot-props')).toBe(probe)
    expect(screen.getByRole('button', { name: 'Rail' })).toBe(railButton)
    expect(probe).toHaveAttribute('data-dock-side', 'right')
    expect(agentDraft).toHaveValue('keep me')
    expect(
      railButton.compareDocumentPosition(runButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      runButton.compareDocumentPosition(probe) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it.for([
    {
      sidebarLocation: 'right' as const,
      expectedOrder: [
        'Properties control',
        'Agent control',
        'Run control',
        'Canvas control',
        'Sidebar control',
        'Rail control',
      ],
    },
    {
      sidebarLocation: 'left' as const,
      expectedOrder: [
        'Rail control',
        'Sidebar control',
        'Run control',
        'Canvas control',
        'Agent control',
        'Properties control',
      ],
    },
  ])(
    'moves keyboard Tab focus in visual panel order when sidebar is on the $sidebarLocation',
    async ({ sidebarLocation, expectedOrder }) => {
      const settingStore = useSettingStore()
      settingStore.$patch({
        settingValues: {
          'Comfy.Sidebar.Location': sidebarLocation,
          'Comfy.UseNewMenu': 'Top',
          'Comfy.RightSidePanel.IsOpen': true,
        },
      })

      const sidebarTabStore = useSidebarTabStore()
      sidebarTabStore.sidebarTabs = [PROBE_SIDEBAR_TAB]
      sidebarTabStore.activeSidebarTabId = 'probe'

      const i18n = createI18n({
        legacy: false,
        locale: 'en',
        messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
      })

      render(LiteGraphCanvasSplitterOverlay, {
        slots: {
          'side-toolbar': '<button type="button">Rail control</button>',
          'side-bar-panel': '<button type="button">Sidebar control</button>',
          topmenu: '<button type="button">Run control</button>',
          'graph-canvas-panel': '<button type="button">Canvas control</button>',
          'agent-panel': '<button type="button">Agent control</button>',
          'right-side-panel':
            '<button type="button">Properties control</button>',
        },
        global: {
          plugins: [getActivePinia()!, i18n],
        },
      })

      const visited = await collectTabOrder(userEvent.setup(), expectedOrder)

      expect(visited).toEqual(expectedOrder)
    },
  )

  it('scales side panel minimums proportionally to protect the center panel across sidebar sides and select mode', async () => {
    const resizeCallbacks = new Map<Element, ResizeObserverCallback>()
    class MockResizeObserver implements ResizeObserver {
      readonly callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      observe(target: Element) {
        resizeCallbacks.set(target, this.callback)
      }
      unobserve(target: Element) {
        resizeCallbacks.delete(target)
      }
      disconnect() {
        resizeCallbacks.clear()
      }
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver)

    try {
      const settingStore = useSettingStore()
      settingStore.$patch({
        settingValues: {
          'Comfy.Sidebar.Location': 'left',
          'Comfy.UseNewMenu': 'Top',
          'Comfy.RightSidePanel.IsOpen': true,
        },
      })
      const sidebarTabStore = useSidebarTabStore()
      sidebarTabStore.sidebarTabs = [PROBE_SIDEBAR_TAB]
      sidebarTabStore.activeSidebarTabId = 'probe'
      const agentPanelStore = useAgentPanelStore()
      agentPanelStore.enabled = true
      agentPanelStore.consentAccepted = true
      agentPanelStore.isOpen = true

      window.innerWidth = 1400
      window.dispatchEvent(new Event('resize'))

      const i18n = createI18n({
        legacy: false,
        locale: 'en',
        messages: { en: { sideToolbar: { sidebar: 'Sidebar' } } },
      })

      render(LiteGraphCanvasSplitterOverlay, {
        slots: {
          'side-bar-panel': '<div>sidebar</div>',
          'right-side-panel': '<div>properties</div>',
          'agent-panel': '<div>agent</div>',
        },
        global: {
          plugins: [getActivePinia()!, i18n],
        },
      })

      const deliverSplitterWidth = (width: number) => {
        for (const [target, callback] of resizeCallbacks) {
          callback(
            [
              {
                target,
                contentRect: new DOMRect(0, 0, width, 800),
                borderBoxSize: [{ inlineSize: width, blockSize: 800 }],
                contentBoxSize: [{ inlineSize: width, blockSize: 800 }],
                devicePixelContentBoxSize: [
                  { inlineSize: width, blockSize: 800 },
                ],
              },
            ],
            new MockResizeObserver(() => {}),
          )
        }
      }

      const separatorFor = (panelId: string) =>
        screen
          .getAllByRole('separator')
          .find((el) => el.getAttribute('aria-controls') === panelId)

      await nextTick()
      deliverSplitterWidth(1000)
      await nextTick()
      await nextTick()

      expect(separatorFor('first-side-panel')).toHaveAttribute(
        'aria-valuemin',
        '24',
      )
      expect(separatorFor('main-panel')).toHaveAttribute('aria-valuemin', '58')

      deliverSplitterWidth(1400)
      await nextTick()
      await nextTick()

      expect(separatorFor('first-side-panel')).toHaveAttribute(
        'aria-valuemin',
        '22',
      )
      expect(separatorFor('main-panel')).toHaveAttribute('aria-valuemin', '41')

      settingStore.$patch({
        settingValues: { 'Comfy.Sidebar.Location': 'right' },
      })
      await nextTick()
      deliverSplitterWidth(1000)
      await nextTick()
      await nextTick()

      expect(separatorFor('first-side-panel')).toHaveAttribute(
        'aria-valuemin',
        '18',
      )
      expect(separatorFor('main-panel')).toHaveAttribute('aria-valuemin', '58')

      const workflowStore = useWorkflowStore()
      workflowStore.provideChangeTracker(ChangeTracker)
      const workflow = await workflowStore
        .createTemporary('select-mode.json')
        .load()
      workflow.activeMode = 'builder:inputs'
      workflowStore.activeWorkflow = workflow
      await nextTick()
      deliverSplitterWidth(1000)
      await nextTick()
      await nextTick()

      expect(separatorFor('first-side-panel')).toHaveAttribute(
        'aria-valuemin',
        '15',
      )
      expect(separatorFor('first-side-panel')).toHaveAttribute(
        'aria-valuemax',
        '58',
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
