import { render, screen, within } from '@testing-library/vue'
import type { DetachedWindowAPI } from 'happy-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useSharedAppLanding } from '@/platform/cloud/signedOutPreview/sharedAppLanding'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useAppModeStore } from '@/stores/appModeStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import type { SidebarTabExtension } from '@/types/extensionTypes'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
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

vi.mock(
  import('@/workbench/extensions/agent/composables/useAgentDockMount'),

  async () => {
    const { computed, defineComponent, h } = await import('vue')
    return {
      useAgentDockMount: () => ({
        docked: computed(() => true),
        DockedAgentPanel: defineComponent({
          name: 'DockedAgentPanel',
          setup: () => () => h('div', { 'data-testid': 'docked-agent-panel' })
        })
      })
    }
  }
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
    props: { hasOpaqueNeighbor: Boolean },
    template:
      '<div data-testid="docked-agent-panel" :data-has-opaque-neighbor="String(hasOpaqueNeighbor)" />'
  },
  MobileDisplay: leafStub('mobile-display'),
  SharedAppLanding: leafStub('shared-app-landing'),
  AppBuilder: leafStub('app-builder'),
  AppModeToolbar: leafStub('app-mode-toolbar'),
  ExtensionSlot: leafStub('extension-slot'),
  SideToolbar: leafStub('side-toolbar'),
  TopbarBadges: leafStub('topbar-badges'),
  TopbarSubscribeButton: leafStub('topbar-subscribe-button'),
  WorkflowTabs: leafStub('workflow-tabs'),
  LinearControls: leafStub('linear-controls'),
  LinearPreview: leafStub('linear-preview'),
  LinearProgressBar: leafStub('linear-progress-bar')
}

function renderView(overrides: Partial<ViewState> = {}) {
  const state: ViewState = {
    sidebarLocation: 'left',
    isBuilderMode: false,
    isArrangeMode: false,
    activeTab: null,
    hasOutputs: false,
    ...overrides
  }
  useWorkflowStore().activeWorkflow = createMockLoadedWorkflow({
    activeMode: state.isArrangeMode
      ? 'builder:arrange'
      : state.isBuilderMode
        ? 'builder:inputs'
        : 'app'
  })
  useSettingStore().settingValues['Comfy.Sidebar.Location'] =
    state.sidebarLocation
  Object.assign(useSidebarTabStore(), { activeSidebarTab: state.activeTab })
  Object.assign(useAppModeStore(), { hasOutputs: state.hasOutputs })
  return render(LinearView, {
    global: { stubs: baseStubs }
  })
}

const sampleTab: SidebarTabExtension = {
  id: 'assets',
  title: 'Assets',
  type: 'custom',
  render: () => {}
}

function expectRenderedBefore(first: HTMLElement, second: HTMLElement) {
  expect(
    first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
}

describe('LinearView', () => {
  beforeEach(() => {
    setViewport(DESKTOP_WIDTH)
    useSharedAppLanding().value = null
  })

  it.for([
    { width: MOBILE_WIDTH, shown: 'shared-app-landing' },
    { width: DESKTOP_WIDTH, shown: 'workflow-tabs' }
  ])(
    'shows $shown for an open shared-app landing at $width px',
    ({ width, shown }) => {
      setViewport(width)
      useSharedAppLanding().value = {
        shareId: 'share1',
        title: 'Shared app',
        inputs: []
      }
      renderView()

      expect(screen.getByTestId(shown)).toBeInTheDocument()
      expect(screen.queryByTestId('mobile-display')).not.toBeInTheDocument()
    }
  )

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

  it('hosts the docked agent panel after the center content', () => {
    renderView()

    expectRenderedBefore(
      screen.getByTestId('linear-preview'),
      screen.getByTestId('docked-agent-panel')
    )
  })

  it('shows the toolbar and puts the active tab before the controls for a left sidebar', () => {
    renderView({
      sidebarLocation: 'left',
      activeTab: sampleTab,
      hasOutputs: true
    })

    expect(screen.getByTestId('side-toolbar')).toBeInTheDocument()
    expect(screen.getByTestId('app-mode-toolbar')).toBeInTheDocument()
    expectRenderedBefore(
      screen.getByTestId('extension-slot'),
      screen.getByTestId('linear-controls')
    )
  })

  it('puts the controls before the active tab when the sidebar is on the right', () => {
    renderView({
      sidebarLocation: 'right',
      activeTab: sampleTab,
      hasOutputs: true
    })

    expectRenderedBefore(
      screen.getByTestId('linear-controls'),
      screen.getByTestId('extension-slot')
    )
  })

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
      isArrangeMode: true
    })

    expect(screen.getByTestId('app-builder')).toBeInTheDocument()
    expect(screen.queryByTestId('side-toolbar')).not.toBeInTheDocument()
    expect(screen.queryByTestId('app-mode-toolbar')).not.toBeInTheDocument()
  })

  it('shows the app builder in the left panel for right sidebar arrange mode', () => {
    renderView({
      sidebarLocation: 'right',
      isBuilderMode: true,
      isArrangeMode: true
    })

    expect(screen.getByTestId('app-builder')).toBeInTheDocument()
    expect(screen.queryByTestId('side-toolbar')).not.toBeInTheDocument()
  })

  it('tells the panel its neighbour is opaque, since app mode hides the canvas', () => {
    renderView()

    expect(screen.getByTestId('docked-agent-panel')).toHaveAttribute(
      'data-has-opaque-neighbor',
      'true'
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
})
