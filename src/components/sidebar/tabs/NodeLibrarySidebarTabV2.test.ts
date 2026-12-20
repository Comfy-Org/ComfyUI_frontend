import { getActivePinia } from 'pinia'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'

import NodeLibrarySidebarTabV2 from './NodeLibrarySidebarTabV2.vue'

const hoisted = vi.hoisted(() => ({
  mockSearchNode: vi.fn<(query: string) => unknown[]>(() => []),
}))

vi.mock<unknown>(import('@/services/nodeSearchService'), () => ({
  NodeSearchService: class {
    searchNode = hoisted.mockSearchNode
  },
}))

vi.mock(import('@/platform/storage/useSafeStorage'), { spy: true })

vi.mock(import('@/composables/node/useNodeDragToCanvas'))

import { useCanInstallNodePacks } from '@/components/searchbox/nodeSearchAgentContext'

vi.mock(import('@/components/searchbox/nodeSearchAgentContext'), {
  spy: true,
})

vi.mock<unknown>(import('@/services/nodeOrganizationService'), () => ({
  DEFAULT_TAB_ID: 'essentials',
  DEFAULT_SORTING_ID: 'alphabetical',
  nodeOrganizationService: {
    organizeNodesTab: vi.fn(() => []),
    getSortingStrategies: vi.fn(() => []),
  },
}))

vi.mock<unknown>(import('./nodeLibrary/AllNodesPanel.vue'), () => ({
  default: {
    name: 'AllNodesPanel',
    template: '<div data-testid="all-panel"><slot /></div>',
    props: ['sections', 'expandedKeys', 'fillNodeInfo'],
  },
}))

vi.mock<unknown>(import('./nodeLibrary/EssentialNodesPanel.vue'), () => ({
  default: {
    name: 'EssentialNodesPanel',
    template: '<div data-testid="essential-panel"><slot /></div>',
    props: ['root', 'expandedKeys', 'flatNodes'],
  },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      sideToolbar: {
        nodeLibraryTab: {
          noMatchingNodes: 'No nodes match "{query}"',
        },
      },
      nodeSearch: {
        askAgent: { findAndInstall: 'Ask agent to find and install it' },
      },
    },
  },
})

describe('NodeLibrarySidebarTabV2', () => {
  beforeEach(() => {
    vi.mocked(useCanInstallNodePacks).mockReturnValue(computed(() => true))
    vi.mocked(useSafeLocalStorage).mockImplementation((_key, defaultValue) =>
      ref(defaultValue),
    )
    hoisted.mockSearchNode.mockReturnValue([])
    askAgentPort.canAskAgent.value = false
    askAgentPort.askAgentAboutIssues.mockClear()
  })

  describe('asking the agent from All nodes', () => {
    async function searchAllNodes(query: string) {
      const user = userEvent.setup()
      renderComponent()
      const [, allTab] = screen.getAllByRole('tab')
      await user.click(allTab)
      await user.type(screen.getByRole('combobox'), query)
      return user
    }

    const askRow = () =>
      screen.queryByRole('button', { name: 'Ask agent to find and install it' })

    it('offers the agent under the empty state and asks about the query', async () => {
      askAgentPort.canAskAgent.value = true
      const user = await searchAllNodes('ipadapter')

      expect(screen.getByText('No nodes match "ipadapter"')).toBeVisible()
      await user.click(askRow()!)

      expect(askAgentPort.askAgentAboutIssues).toHaveBeenCalledWith(
        expect.objectContaining({
          entryPoint: 'node_search',
          label: 'ipadapter',
        }),
      )
    })

    it('offers the agent after the results too', async () => {
      askAgentPort.canAskAgent.value = true
      hoisted.mockSearchNode.mockReturnValue([{ name: 'VAEEncode' }])
      await searchAllNodes('vae')

      expect(screen.getByTestId('all-panel')).toBeInTheDocument()
      expect(askRow()).toBeInTheDocument()
    })

    it('leaves the agent out when it is off', async () => {
      await searchAllNodes('ipadapter')

      expect(askRow()).not.toBeInTheDocument()
    })
  })

  const askAgentPort = {
    canAskAgent: ref(false),
    askAgentAboutIssues: vi.fn(async () => {}),
  }

  function renderComponent() {
    return render(NodeLibrarySidebarTabV2, {
      global: {
        plugins: [getActivePinia()!, i18n],
        provide: { [AskAgentPortKey]: askAgentPort },
        stubs: {
          teleport: true,
        },
      },
    })
  }

  it('should render with tabs', () => {
    renderComponent()

    const triggers = screen.getAllByRole('tab')
    expect(triggers).toHaveLength(2)
  })

  it('should render only the selected panel', () => {
    renderComponent()

    expect(screen.getByTestId('essential-panel')).toBeInTheDocument()
    expect(screen.queryByTestId('all-panel')).not.toBeInTheDocument()
    expect(screen.queryByTestId('blueprints-panel')).not.toBeInTheDocument()
  })

  describe('search empty state', () => {
    it('does not render the empty state when search query is empty', () => {
      renderComponent()

      expect(screen.queryByText(/No nodes match/)).not.toBeInTheDocument()
      expect(screen.getByTestId('essential-panel')).toBeInTheDocument()
    })

    it('renders the empty state with the query when search has no matches', async () => {
      const user = userEvent.setup()
      hoisted.mockSearchNode.mockReturnValue([])
      renderComponent()

      const [, allTab] = screen.getAllByRole('tab')
      await user.click(allTab)
      await user.type(screen.getByRole('combobox'), 'gibberish')

      expect(screen.getByText('No nodes match "gibberish"')).toBeInTheDocument()
      expect(screen.queryByTestId('all-panel')).not.toBeInTheDocument()
    })

    it('hides the empty state when the search has matches', async () => {
      const user = userEvent.setup()
      hoisted.mockSearchNode.mockReturnValue([{ name: 'KSampler' }])
      renderComponent()

      await user.type(screen.getByRole('combobox'), 'ksampler')

      expect(screen.queryByText(/No nodes match/)).not.toBeInTheDocument()
      expect(screen.getByTestId('essential-panel')).toBeInTheDocument()
    })

    it('hides the empty state once the query is cleared', async () => {
      const user = userEvent.setup()
      hoisted.mockSearchNode.mockReturnValue([])
      renderComponent()

      const [, allTab] = screen.getAllByRole('tab')
      await user.click(allTab)

      const input = screen.getByRole('combobox')
      await user.type(input, 'gibberish')
      expect(screen.getByText('No nodes match "gibberish"')).toBeInTheDocument()

      await user.clear(input)

      expect(screen.queryByText(/No nodes match/)).not.toBeInTheDocument()
      expect(screen.getByTestId('all-panel')).toBeInTheDocument()
    })
  })
})
