import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, within } from '@testing-library/vue'
import type { DetachedWindowAPI } from 'happy-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useAppModeStore } from '@/stores/appModeStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import type { SidebarTabExtension } from '@/types/extensionTypes'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'

import LinearView from './LinearView.vue'

vi.mock(import('firebase/auth'))

interface ViewState {
  sidebarLocation: 'left' | 'right'
  isBuilderMode: boolean
  isArrangeMode: boolean
  activeTab: SidebarTabExtension | null
  hasOutputs: boolean
}

const setMinimumWorkspaceWidth = vi.fn<(px: number, floorPx?: number) => void>()
const agentDock = vi.hoisted(() => ({ docked: true }))

vi.mock(
  import('@/workbench/extensions/agent/composables/useAgentDockMount'),

  async () => {
    const { computed, defineComponent, h } = await import('vue')
    return {
      useAgentDockMount: () => ({
        docked: computed(() => agentDock.docked),
        DockedAgentPanel: defineComponent({
          name: 'DockedAgentPanel',
          setup: () => () => h('div', { 'data-testid': 'docked-agent-panel' }),
        }),
        setMinimumWorkspaceWidth,
      }),
    }
  },
)

function setViewport(width: number) {
  const happyDOM = (window as unknown as { happyDOM?: DetachedWindowAPI })
    .happyDOM
  if (!happyDOM) {
    throw new Error('window.happyDOM is unavailable to set viewport')
  }
  happyDOM.setViewport({ width, height: 800 })
}

const DESKTOP_WIDTH = 1280
const MOBILE_WIDTH = 640

function leafStub(testId: string) {
  return { template: `<div data-testid="${testId}" />` }
}

const baseStubs = {
  DockedAgentPanel: {
    props: {
      hasOpaqueNeighbor: Boolean,
      dockSide: { type: String, default: 'right' },
    },
    template:
      '<div data-testid="docked-agent-panel" :data-has-opaque-neighbor="String(hasOpaqueNeighbor)" :data-dock-side="dockSide"><input aria-label="Agent draft" /></div>',
  },
  MobileDisplay: leafStub('mobile-display'),
  AppBuilder: leafStub('app-builder'),
  AppModeToolbar: leafStub('app-mode-toolbar'),
  ExtensionSlot: leafStub('extension-slot'),
  SideToolbar: leafStub('side-toolbar'),
  TopbarBadges: leafStub('topbar-badges'),
  TopbarSubscribeButton: leafStub('topbar-subscribe-button'),
  WorkflowTabs: leafStub('workflow-tabs'),
  LinearControls: leafStub('linear-controls'),
  LinearPreview: leafStub('linear-preview'),
  LinearProgressBar: leafStub('linear-progress-bar'),
}

function renderView(overrides: Partial<ViewState> = {}) {
  const state: ViewState = {
    sidebarLocation: 'left',
    isBuilderMode: false,
    isArrangeMode: false,
    activeTab: null,
    hasOutputs: false,
    ...overrides,
  }
  useWorkflowStore().activeWorkflow = createMockLoadedWorkflow({
    activeMode: state.isArrangeMode
      ? 'builder:arrange'
      : state.isBuilderMode
        ? 'builder:inputs'
        : 'app',
  })
  useSettingStore().settingValues['Comfy.Sidebar.Location'] =
    state.sidebarLocation
  Object.assign(useSidebarTabStore(), { activeSidebarTab: state.activeTab })
  Object.assign(useAppModeStore(), { hasOutputs: state.hasOutputs })
  return render(LinearView, {
    global: { stubs: baseStubs },
  })
}

const sampleTab: SidebarTabExtension = {
  id: 'assets',
  title: 'Assets',
  type: 'custom',
  render: () => {},
}

function expectRenderedBefore(first: HTMLElement, second: HTMLElement) {
  expect(
    first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
}

function expectRenderedOrder(
  agent: HTMLElement,
  other: HTMLElement,
  agentFirst: boolean,
) {
  if (agentFirst) expectRenderedBefore(agent, other)
  else expectRenderedBefore(other, agent)
}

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

describe('LinearView', () => {
  beforeEach(() => {
    setViewport(DESKTOP_WIDTH)
    agentDock.docked = true
  })

  it('renders only the mobile display on small screens', () => {
    setViewport(MOBILE_WIDTH)
    renderView()

    expect(screen.getByTestId('mobile-display')).toBeInTheDocument()
    expect(screen.queryByTestId('workflow-tabs')).not.toBeInTheDocument()
    expect(screen.queryByTestId('linear-preview')).not.toBeInTheDocument()
  })

  it('renders the desktop layout with the center panel on larger screens', () => {
    renderView()

    expect(screen.queryByTestId('mobile-display')).not.toBeInTheDocument()
    expect(screen.getByTestId('workflow-tabs')).toBeInTheDocument()
    expect(screen.getByTestId('linear-header-progress-bar')).toBeInTheDocument()
    expect(screen.getByTestId('linear-preview')).toBeInTheDocument()
  })

  it.for([
    {
      sidebarLocation: 'left' as const,
      expectedDockSide: 'right',
      agentBeforeWorkspace: false,
    },
    {
      sidebarLocation: 'right' as const,
      expectedDockSide: 'left',
      agentBeforeWorkspace: true,
    },
  ])(
    'orders and docks the agent panel opposite the $sidebarLocation sidebar',
    ({ sidebarLocation, expectedDockSide, agentBeforeWorkspace }) => {
      renderView({ sidebarLocation })

      const workspace = screen.getByTestId('linear-workspace-column')
      const preview = screen.getByTestId('linear-preview')
      const agentPanel = screen.getByTestId('docked-agent-panel')

      expect(agentPanel).toHaveAttribute('data-dock-side', expectedDockSide)
      expect(agentPanel).toHaveAttribute('data-has-opaque-neighbor', 'true')
      expectRenderedOrder(agentPanel, workspace, agentBeforeWorkspace)
      expectRenderedOrder(agentPanel, preview, agentBeforeWorkspace)
    },
  )

  it('reorders the agent panel and flips dock-side without remounting when the sidebar flips', async () => {
    renderView({
      sidebarLocation: 'left',
      activeTab: sampleTab,
      hasOutputs: true,
    })

    const initialWorkspace = screen.getByTestId('linear-workspace-column')
    const initialPanel = screen.getByTestId('docked-agent-panel')
    const initialToolbar = screen.getByTestId('side-toolbar')
    const agentDraft = screen.getByRole('textbox', { name: 'Agent draft' })

    await fireEvent.update(agentDraft, 'keep app-mode draft')

    expect(initialPanel).toHaveAttribute('data-dock-side', 'right')
    expectRenderedBefore(initialToolbar, screen.getByTestId('extension-slot'))
    expectRenderedBefore(initialWorkspace, initialPanel)

    useSettingStore().settingValues['Comfy.Sidebar.Location'] = 'right'
    await nextTick()

    expect(screen.getByTestId('docked-agent-panel')).toBe(initialPanel)
    expect(screen.getByTestId('linear-workspace-column')).toBe(initialWorkspace)
    expect(screen.getByTestId('side-toolbar')).toBe(initialToolbar)
    expect(agentDraft).toHaveValue('keep app-mode draft')
    expect(initialPanel).toHaveAttribute('data-dock-side', 'left')
    expect(initialPanel).toHaveAttribute('data-has-opaque-neighbor', 'true')
    expectRenderedBefore(initialPanel, initialWorkspace)
    expectRenderedBefore(screen.getByTestId('extension-slot'), initialToolbar)

    useSettingStore().settingValues['Comfy.Sidebar.Location'] = 'left'
    await nextTick()

    expect(screen.getByTestId('docked-agent-panel')).toBe(initialPanel)
    expect(screen.getByTestId('linear-workspace-column')).toBe(initialWorkspace)
    expect(screen.getByTestId('side-toolbar')).toBe(initialToolbar)
    expect(agentDraft).toHaveValue('keep app-mode draft')
    expect(initialPanel).toHaveAttribute('data-dock-side', 'right')
    expect(initialPanel).toHaveAttribute('data-has-opaque-neighbor', 'true')
    expectRenderedBefore(initialToolbar, screen.getByTestId('extension-slot'))
    expectRenderedBefore(initialWorkspace, initialPanel)
  })

  it('shows the toolbar and puts the active tab before the controls for a left sidebar', () => {
    renderView({
      sidebarLocation: 'left',
      activeTab: sampleTab,
      hasOutputs: true,
    })

    expect(screen.getByTestId('side-toolbar')).toBeInTheDocument()
    expect(screen.getByTestId('app-mode-toolbar')).toBeInTheDocument()
    expectRenderedBefore(
      screen.getByTestId('side-toolbar'),
      screen.getByTestId('extension-slot'),
    )
    expectRenderedBefore(
      screen.getByTestId('extension-slot'),
      screen.getByTestId('linear-controls'),
    )
  })

  it('puts the controls before the active tab and the rail after both when the sidebar is on the right', () => {
    renderView({
      sidebarLocation: 'right',
      activeTab: sampleTab,
      hasOutputs: true,
    })

    expectRenderedBefore(
      screen.getByTestId('linear-controls'),
      screen.getByTestId('extension-slot'),
    )
    expectRenderedBefore(
      screen.getByTestId('extension-slot'),
      screen.getByTestId('side-toolbar'),
    )
  })

  it.for([
    {
      sidebarLocation: 'left' as const,
      expectedOrder: [
        'Rail control',
        'Tab control',
        'Preview control',
        'Workflow control',
        'Agent control',
      ],
    },
    {
      sidebarLocation: 'right' as const,
      expectedOrder: [
        'Agent control',
        'Workflow control',
        'Preview control',
        'Tab control',
        'Rail control',
      ],
    },
  ])(
    'moves keyboard Tab focus in visual app-mode order when sidebar is on the $sidebarLocation',
    async ({ sidebarLocation, expectedOrder }) => {
      useWorkflowStore().activeWorkflow = createMockLoadedWorkflow({
        activeMode: 'app',
      })
      useSettingStore().settingValues['Comfy.Sidebar.Location'] =
        sidebarLocation
      Object.assign(useSidebarTabStore(), { activeSidebarTab: sampleTab })
      Object.assign(useAppModeStore(), { hasOutputs: true })

      render(LinearView, {
        global: {
          stubs: {
            ...baseStubs,
            SideToolbar: {
              template: '<button type="button">Rail control</button>',
            },
            ExtensionSlot: {
              template: '<button type="button">Tab control</button>',
            },
            LinearPreview: {
              template: '<button type="button">Preview control</button>',
            },
            LinearControls: {
              template: '<button type="button">Workflow control</button>',
            },
            DockedAgentPanel: {
              props: {
                hasOpaqueNeighbor: Boolean,
                dockSide: { type: String, default: 'right' },
              },
              template: '<button type="button">Agent control</button>',
            },
          },
        },
      })

      const visited = await collectTabOrder(userEvent.setup(), expectedOrder)

      expect(visited).toEqual(expectedOrder)
    },
  )

  it('omits both side panels when there is no active tab or output', () => {
    renderView({ activeTab: null, hasOutputs: false })

    expect(screen.queryByTestId('extension-slot')).not.toBeInTheDocument()
    expect(screen.queryByTestId('linear-controls')).not.toBeInTheDocument()
    expect(screen.getByTestId('linear-preview')).toBeInTheDocument()
  })

  it('shows the app builder in the right panel for left sidebar arrange mode', () => {
    renderView({
      sidebarLocation: 'left',
      isBuilderMode: true,
      isArrangeMode: true,
    })

    expect(screen.getByTestId('app-builder')).toBeInTheDocument()
    expect(screen.queryByTestId('side-toolbar')).not.toBeInTheDocument()
    expect(screen.queryByTestId('app-mode-toolbar')).not.toBeInTheDocument()
  })

  it('shows the app builder in the left panel for right sidebar arrange mode', () => {
    renderView({
      sidebarLocation: 'right',
      isBuilderMode: true,
      isArrangeMode: true,
    })

    expect(screen.getByTestId('app-builder')).toBeInTheDocument()
    expect(screen.queryByTestId('side-toolbar')).not.toBeInTheDocument()
  })

  it('tells the panel its neighbour is opaque, since app mode hides the canvas', () => {
    renderView()

    expect(screen.getByTestId('docked-agent-panel')).toHaveAttribute(
      'data-has-opaque-neighbor',
      'true',
    )
  })

  it('docks the agent panel beside the workspace column, below the full-width tab bar', () => {
    renderView()

    // The tab bar spans above both, so neither it nor the panel sits inside
    // the workspace column any more.
    const column = within(screen.getByTestId('linear-workspace-column'))
    expect(column.queryByTestId('workflow-tabs')).toBeNull()
    expect(column.queryByTestId('docked-agent-panel')).toBeNull()

    expect(screen.getByTestId('workflow-tabs')).toBeInTheDocument()
    expect(screen.getByTestId('docked-agent-panel')).toBeInTheDocument()
  })

  it.for([
    {
      label: 'rail and center only',
      overrides: {
        sidebarLocation: 'left' as const,
        activeTab: null,
        hasOutputs: false,
      },
      viewportWidth: 1440,
      expectedMinWidth: [56 + 288, 56 + 160],
    },
    {
      label: 'left sidebar with assets tab and workflow controls',
      overrides: {
        sidebarLocation: 'left' as const,
        activeTab: sampleTab,
        hasOutputs: true,
      },
      viewportWidth: 1440,
      expectedMinWidth: [56 + 313 + 313 + 288, 56 + 313 + 313 + 160],
    },
    {
      label: 'right sidebar with assets tab and workflow controls',
      overrides: {
        sidebarLocation: 'right' as const,
        activeTab: sampleTab,
        hasOutputs: true,
      },
      viewportWidth: 1280,
      expectedMinWidth: [56 + 313 + 313 + 256, 56 + 313 + 313 + 160],
    },
    {
      label: 'arrange builder mode without rail',
      overrides: {
        sidebarLocation: 'left' as const,
        isBuilderMode: true,
        isArrangeMode: true,
        activeTab: null,
      },
      viewportWidth: 1440,
      expectedMinWidth: [313 + 288, 313 + 160],
    },
  ])(
    'reserves minimum workspace width from visible app-mode panels ($label)',
    ({ overrides, viewportWidth, expectedMinWidth }) => {
      setViewport(viewportWidth)
      renderView(overrides)

      expect(setMinimumWorkspaceWidth).toHaveBeenLastCalledWith(
        ...expectedMinWidth,
      )
    },
  )

  it.for([
    { docked: true, expectedClass: 'min-w-40', absentClass: 'min-w-[20vw]' },
    { docked: false, expectedClass: 'min-w-[20vw]', absentClass: 'min-w-40' },
  ])(
    'sizes the center panel floor for the agent dock (docked: $docked)',
    ({ docked, expectedClass, absentClass }) => {
      agentDock.docked = docked
      renderView({
        sidebarLocation: 'left',
        activeTab: sampleTab,
        hasOutputs: true,
      })

      const center = screen.getByTestId('linear-center-panel')
      expect(center).toHaveClass(expectedClass)
      expect(center).not.toHaveClass(absentClass)
    },
  )
})
