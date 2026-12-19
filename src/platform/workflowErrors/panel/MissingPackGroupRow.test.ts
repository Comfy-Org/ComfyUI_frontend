import type { ReleaseUnsupportedPack } from '@comfyorg/ingest-types'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import type { Mock } from 'vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ref } from 'vue'
import { computed, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import type { MissingPackGroup } from '@/platform/workflowErrors/panel/useErrorGroups'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import type { WorkflowErrorManager } from '@/platform/workflowErrors/workflowErrorManager'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'
import { WorkflowErrorManagerKey } from '@/platform/workflowErrors/workflowErrorManager'
import type { components } from '@/types/comfyRegistryTypes'

import MissingPackGroupRow from './MissingPackGroupRow.vue'

const mockInstallAllPacks = vi.fn()
const mockIsInstalling = ref(false)
const mockShouldShowManagerButtons = ref(false)
const mockMissingNodePacks = ref<components['schemas']['Node'][]>([])
const mockIsLoading = ref(false)
const mockIsPackInstalled = vi.fn(() => false)
const mockGetReservedActionLabel = vi.fn<
  (packId: string) => string | undefined
>(() => undefined)
const mockCancelReservation = vi.fn(async (_packId: string) => {})
const manager: WorkflowErrorManager = {
  useMissingNodes: () => ({
    missingNodePacks: mockMissingNodePacks,
    missingCoreNodes: computed(() => ({})),
    isLoading: mockIsLoading
  }),
  useManagerState: () => ({
    shouldShowManagerButtons: mockShouldShowManagerButtons,
    shouldShowInstallButton: computed(() => false)
  }),
  usePackInstall: () => ({
    isInstalling: mockIsInstalling,
    installAllPacks: mockInstallAllPacks
  }),
  useApplyChanges: () => ({
    isRestarting: computed(() => false),
    applyChanges: vi.fn()
  }),
  isPackInstalled: mockIsPackInstalled,
  getReservedActionLabel: mockGetReservedActionLabel,
  cancelReservation: mockCancelReservation,
  hasReservedActions: () => false,
  openManager: vi.fn()
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: {
    en: {
      manager: {
        reserved: { cancelFor: 'Cancel reservation for {name}: {action}' }
      },
      g: {
        cancel: 'Cancel',
        install: 'Install',
        loading: 'Loading',
        search: 'Search'
      },
      rightSidePanel: {
        locateNodeFor: 'Locate {item}',
        missingNodePacks: {
          unknownPack: 'Unknown pack',
          installing: 'Installing...',
          installed: 'Installed',
          viewInManager: 'View in Manager',
          collapse: 'Collapse',
          expand: 'Expand',
          unsupportedOnBuild: 'Not supported on this build: {cause}',
          unsupportedOnBuildNoCause: 'Not supported on this build'
        }
      }
    }
  },
  missingWarn: false,
  fallbackWarn: false
})

function makeGroup(
  overrides: Partial<MissingPackGroup> = {}
): MissingPackGroup {
  return {
    packId: 'my-pack',
    nodeTypes: [
      { type: 'MissingA', nodeId: '10', isReplaceable: false },
      { type: 'MissingB', nodeId: '11', isReplaceable: false }
    ],
    isResolving: false,
    ...overrides
  }
}

const nvidiaVfx: ReleaseUnsupportedPack = {
  folder: 'ComfyUI-NVIDIA-VFX',
  registry_id: 'comfyui-nvidia-vfx',
  repository: 'https://github.com/NVIDIA/ComfyUI-NVIDIA-VFX',
  cause: 'needs a GPU'
}

function buildLeftOut(pack: ReleaseUnsupportedPack | undefined) {
  return vi
    .spyOn(useDeploymentPickStore(), 'unsupportedPackFor')
    .mockImplementation((cnrId) =>
      pack && cnrId === pack.registry_id ? pack : undefined
    )
}

function packGroup(cnrId: string | undefined): MissingPackGroup {
  return makeGroup({
    packId: cnrId ?? 'comfyui-nvidia-vfx',
    nodeTypes: [
      { type: 'NVVFXSuperRes', nodeId: '7', cnrId, isReplaceable: false }
    ]
  })
}

function renderRow(
  props: Partial<{
    group: MissingPackGroup
    showInfoButton: boolean
  }> = {},
  askAgentPort?: { canAskAgent: Ref<boolean>; askAgentAboutIssues: Mock }
) {
  const user = userEvent.setup()
  const onLocateNode = vi.fn()
  const onOpenManagerInfo = vi.fn()
  render(MissingPackGroupRow, {
    props: {
      group: makeGroup(),
      showInfoButton: false,
      onLocateNode,
      onOpenManagerInfo,
      ...props
    },
    global: {
      plugins: [i18n],
      provide: {
        [WorkflowErrorManagerKey]: manager,
        ...(askAgentPort ? { [AskAgentPortKey]: askAgentPort } : {})
      }
    }
  })
  return { user, onLocateNode, onOpenManagerInfo }
}

function agentPort() {
  return { canAskAgent: ref(true), askAgentAboutIssues: vi.fn() }
}

describe('MissingPackGroupRow', () => {
  beforeEach(() => {
    mockIsPackInstalled.mockReturnValue(false)
    mockShouldShowManagerButtons.value = false
    mockIsInstalling.value = false
    mockMissingNodePacks.value = []
    mockIsLoading.value = false
  })

  describe('Basic Rendering', () => {
    it('renders pack name from packId', () => {
      renderRow()
      expect(screen.getByText(/my-pack/)).toBeInTheDocument()
    })

    it('exposes the full pack name as a tooltip', () => {
      renderRow({
        group: makeGroup({
          nodeTypes: [{ type: 'MissingA', isReplaceable: false }]
        })
      })
      expect(screen.getByTitle(/my-pack/)).toBeInTheDocument()
    })

    it('renders "Unknown pack" when packId is null', () => {
      renderRow({ group: makeGroup({ packId: null }) })
      expect(screen.getByText(/Unknown pack/)).toBeInTheDocument()
    })

    it('renders loading text when isResolving is true', () => {
      renderRow({ group: makeGroup({ isResolving: true }) })
      expect(screen.getByText(/Loading/)).toBeInTheDocument()
    })

    it('does not render header locate while pack metadata is resolving', () => {
      renderRow({
        group: makeGroup({
          isResolving: true,
          nodeTypes: [{ type: 'OnlyNode', nodeId: '100', isReplaceable: false }]
        })
      })

      expect(
        screen.queryByRole('button', { name: 'Locate OnlyNode' })
      ).not.toBeInTheDocument()
      expect(
        screen.queryAllByRole('button', { name: /^Locate / })
      ).toHaveLength(0)
    })

    it('renders node count', () => {
      renderRow()
      expect(screen.getByText('2')).toBeInTheDocument()
    })
  })

  describe('Node Type List', () => {
    it('hides multiple nodeTypes behind the expand control by default', () => {
      renderRow()
      expect(screen.queryByText('MissingA')).not.toBeInTheDocument()
      expect(screen.queryByText('MissingB')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument()
    })

    it('shows unknown pack nodeTypes by default', () => {
      renderRow({ group: makeGroup({ packId: null }) })

      expect(
        screen.getByRole('button', { name: 'Collapse' })
      ).toBeInTheDocument()
      expect(screen.getByText('MissingA')).toBeInTheDocument()
      expect(screen.getByText('MissingB')).toBeInTheDocument()
    })

    it('renders all nodeTypes after expanding', async () => {
      const { user } = renderRow({
        group: makeGroup({
          nodeTypes: [
            { type: 'NodeA', nodeId: '1', isReplaceable: false },
            { type: 'NodeB', nodeId: '2', isReplaceable: false },
            { type: 'NodeC', nodeId: '3', isReplaceable: false }
          ]
        })
      })

      await user.click(screen.getByRole('button', { name: 'Expand' }))

      expect(screen.getByText('NodeA')).toBeInTheDocument()
      expect(screen.getByText('NodeB')).toBeInTheDocument()
      expect(screen.getByText('NodeC')).toBeInTheDocument()
    })

    it('hides multiple nodeTypes again after collapsing', async () => {
      const { user } = renderRow()

      await user.click(screen.getByRole('button', { name: 'Expand' }))
      expect(screen.getByText('MissingA')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Collapse' }))
      expect(screen.queryByText('MissingA')).not.toBeInTheDocument()
    })

    it('hides a single nodeType without an expand control', () => {
      renderRow({
        group: makeGroup({
          nodeTypes: [{ type: 'OnlyNode', nodeId: '1', isReplaceable: false }]
        })
      })

      expect(screen.queryByText('OnlyNode')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Expand' })
      ).not.toBeInTheDocument()
    })

    it('emits locateNode when the pack label is clicked for one nodeType', async () => {
      const { user, onLocateNode } = renderRow({
        group: makeGroup({
          nodeTypes: [{ type: 'OnlyNode', nodeId: '100', isReplaceable: false }]
        })
      })

      await user.click(screen.getByRole('button', { name: 'my-pack' }))

      expect(onLocateNode).toHaveBeenCalledWith('100')
    })

    it('moves locate to the header when there is one nodeType', async () => {
      const { user, onLocateNode } = renderRow({
        group: makeGroup({
          nodeTypes: [{ type: 'OnlyNode', nodeId: '100', isReplaceable: false }]
        })
      })

      await user.click(screen.getByRole('button', { name: 'Locate OnlyNode' }))

      expect(onLocateNode).toHaveBeenCalledWith('100')
    })

    it('emits locateNode when expanded child Locate button is clicked', async () => {
      const { user, onLocateNode } = renderRow()
      await user.click(screen.getByRole('button', { name: 'Expand' }))

      await user.click(screen.getByRole('button', { name: 'Locate MissingA' }))

      expect(onLocateNode).toHaveBeenCalledWith('10')
    })

    it('emits locateNode when node label is clicked', async () => {
      const { user, onLocateNode } = renderRow()
      await user.click(screen.getByRole('button', { name: 'Expand' }))
      await user.click(screen.getByRole('button', { name: 'MissingA' }))
      expect(onLocateNode).toHaveBeenCalledWith('10')
    })

    it('does not show Locate for nodeType without nodeId', () => {
      renderRow({
        group: makeGroup({
          nodeTypes: [{ type: 'NoId', isReplaceable: false }]
        })
      })
      expect(
        screen.queryByRole('button', { name: 'Locate NoId' })
      ).not.toBeInTheDocument()
      expect(
        screen.queryAllByRole('button', { name: /^Locate / })
      ).toHaveLength(0)
    })

    it('handles mixed nodeTypes with and without nodeId', async () => {
      const { user } = renderRow({
        group: makeGroup({
          nodeTypes: [
            { type: 'WithId', nodeId: '100', isReplaceable: false },
            { type: 'WithoutId', isReplaceable: false }
          ]
        })
      })
      await user.click(screen.getByRole('button', { name: 'Expand' }))
      expect(screen.getByText('WithId')).toBeInTheDocument()
      expect(screen.getByText('WithoutId')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Locate WithId' })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Locate WithoutId' })
      ).not.toBeInTheDocument()
      expect(
        screen.queryAllByRole('button', { name: /^Locate / })
      ).toHaveLength(1)
    })
  })

  describe('Manager Integration', () => {
    it('hides install UI when shouldShowManagerButtons is false', () => {
      mockShouldShowManagerButtons.value = false
      renderRow()
      expect(
        screen.queryByRole('button', { name: 'Install' })
      ).not.toBeInTheDocument()
    })

    it('hides install UI when packId is null', () => {
      mockShouldShowManagerButtons.value = true
      renderRow({ group: makeGroup({ packId: null }) })
      expect(
        screen.queryByRole('button', { name: 'Install' })
      ).not.toBeInTheDocument()
    })

    it('shows Search when packId exists but pack not in registry', () => {
      mockShouldShowManagerButtons.value = true
      mockIsPackInstalled.mockReturnValue(false)
      mockMissingNodePacks.value = []
      renderRow()
      expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument()
    })

    it('shows "Installed" state when pack is installed', () => {
      mockShouldShowManagerButtons.value = true
      mockIsPackInstalled.mockReturnValue(true)
      mockMissingNodePacks.value = [{ id: 'my-pack', name: 'My Pack' }]
      renderRow()
      expect(screen.getByText('Installed')).toBeInTheDocument()
    })

    it('shows spinner when installing', () => {
      mockShouldShowManagerButtons.value = true
      mockIsInstalling.value = true
      mockMissingNodePacks.value = [{ id: 'my-pack', name: 'My Pack' }]
      renderRow()
      expect(screen.getByTestId('dot-spinner')).toBeInTheDocument()
    })

    it('shows install button when not installed and pack found', () => {
      mockShouldShowManagerButtons.value = true
      mockIsPackInstalled.mockReturnValue(false)
      mockMissingNodePacks.value = [{ id: 'my-pack', name: 'My Pack' }]
      renderRow()
      expect(
        screen.getByRole('button', { name: 'Install' })
      ).toBeInTheDocument()
    })

    it('calls installAllPacks when Install button is clicked', async () => {
      mockShouldShowManagerButtons.value = true
      mockIsPackInstalled.mockReturnValue(false)
      mockMissingNodePacks.value = [{ id: 'my-pack', name: 'My Pack' }]
      const { user } = renderRow()
      await user.click(screen.getByRole('button', { name: 'Install' }))
      expect(mockInstallAllPacks).toHaveBeenCalledOnce()
    })

    it('offers Cancel in place of Install while the pack has a reservation', async () => {
      mockShouldShowManagerButtons.value = true
      mockMissingNodePacks.value = [{ id: 'my-pack', name: 'My Pack' }]
      mockGetReservedActionLabel.mockImplementation((packId) =>
        packId === 'my-pack' ? 'Install reserved' : undefined
      )
      const { user } = renderRow()

      expect(screen.getByText('Install reserved')).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Install' })
      ).not.toBeInTheDocument()
      await user.click(
        screen.getByRole('button', {
          name: 'Cancel reservation for My Pack: Install reserved'
        })
      )
      expect(mockCancelReservation).toHaveBeenCalledWith('my-pack')
      expect(mockInstallAllPacks).not.toHaveBeenCalled()
    })

    it('shows loading spinner when registry is loading', () => {
      mockShouldShowManagerButtons.value = true
      mockIsLoading.value = true
      renderRow()
      expect(screen.getByTestId('dot-spinner')).toBeInTheDocument()
    })
  })

  describe('Info Button', () => {
    it('shows Info button when showInfoButton true and packId not null', () => {
      renderRow({ showInfoButton: true })
      expect(
        screen.getByRole('button', { name: 'View in Manager' })
      ).toBeInTheDocument()
    })

    it('hides Info button when showInfoButton is false', () => {
      renderRow({ showInfoButton: false })
      expect(
        screen.queryByRole('button', { name: 'View in Manager' })
      ).not.toBeInTheDocument()
    })

    it('hides Info button when packId is null', () => {
      renderRow({
        showInfoButton: true,
        group: makeGroup({ packId: null })
      })
      expect(
        screen.queryByRole('button', { name: 'View in Manager' })
      ).not.toBeInTheDocument()
    })

    it('emits openManagerInfo when Info button is clicked', async () => {
      const { user, onOpenManagerInfo } = renderRow({ showInfoButton: true })
      await user.click(screen.getByRole('button', { name: 'View in Manager' }))
      expect(onOpenManagerInfo).toHaveBeenCalledWith('my-pack')
    })
  })

  describe('Pack the build could not load', () => {
    it.for([
      {
        name: 'the cause',
        pack: nvidiaVfx,
        text: 'Not supported on this build: needs a GPU'
      },
      {
        name: 'the cause as logged',
        pack: { ...nvidiaVfx, cause: 'bad <module>: a/b & missing' },
        text: 'Not supported on this build: bad <module>: a/b & missing'
      },
      {
        name: 'only that, with no cause logged',
        pack: { ...nvidiaVfx, cause: '' },
        text: 'Not supported on this build'
      }
    ])('says $name', ({ pack, text }) => {
      const lookup = buildLeftOut(pack)

      renderRow({ group: packGroup('comfyui-nvidia-vfx') })

      expect(lookup).toHaveBeenCalledWith('comfyui-nvidia-vfx')
      expect(screen.getByText(text, { exact: true })).toBeInTheDocument()
    })

    it('says nothing for a pack whose nodes carry no registry id', () => {
      const lookup = buildLeftOut(nvidiaVfx)

      renderRow({ group: packGroup(undefined) })

      expect(lookup).not.toHaveBeenCalled()
      expect(
        screen.queryByText(/Not supported on this build/)
      ).not.toBeInTheDocument()
    })

    it('says the cause when a later node carries the matching registry id', () => {
      buildLeftOut(nvidiaVfx)

      renderRow({
        group: makeGroup({
          packId: 'comfyui-nvidia-vfx',
          nodeTypes: [
            {
              type: 'OtherNode',
              nodeId: '6',
              cnrId: 'comfyui-impact-pack',
              isReplaceable: false
            },
            {
              type: 'NVVFXSuperRes',
              nodeId: '7',
              cnrId: 'comfyui-nvidia-vfx',
              isReplaceable: false
            }
          ]
        })
      })

      expect(
        screen.getByText('Not supported on this build: needs a GPU', {
          exact: true
        })
      ).toBeInTheDocument()
    })

    it('shows the row as before when the build left no matching pack out', () => {
      buildLeftOut(undefined)

      renderRow({ group: packGroup('comfyui-nvidia-vfx') })

      expect(screen.getByText('comfyui-nvidia-vfx')).toBeInTheDocument()
      expect(
        screen.queryByText(/Not supported on this build/)
      ).not.toBeInTheDocument()
    })
  })

  describe('Edge Cases', () => {
    it('handles empty nodeTypes array', () => {
      renderRow({ group: makeGroup({ nodeTypes: [] }) })
      expect(screen.getByText('0')).toBeInTheDocument()
    })
  })
})

describe('Ask agent where the row would otherwise end', () => {
  it('offers it when the registry has no entry for the pack', () => {
    mockShouldShowManagerButtons.value = true
    renderRow({ group: makeGroup({ packId: null }) }, agentPort())

    expect(screen.getByTestId('missing-pack-ask-agent')).toBeVisible()
    mockShouldShowManagerButtons.value = false
  })

  it('offers it when the manager is unavailable to install', () => {
    renderRow({ group: makeGroup() }, agentPort())

    expect(screen.getByTestId('missing-pack-ask-agent')).toBeVisible()
  })

  it('stays out of the way when Install is offered', () => {
    mockShouldShowManagerButtons.value = true
    mockMissingNodePacks.value = [{ id: 'my-pack' }]

    renderRow({ group: makeGroup() }, agentPort())

    expect(screen.getByText('Install')).toBeVisible()
    expect(screen.queryByTestId('missing-pack-ask-agent')).toBeNull()
  })

  it('hands over every node type the pack is missing', async () => {
    const port = agentPort()
    const { user } = renderRow({ group: makeGroup({ packId: null }) }, port)

    await user.click(screen.getByTestId('missing-pack-ask-agent'))

    const context = port.askAgentAboutIssues.mock.calls[0][0]
    expect(
      context.problems.map((p: { nodeType: string }) => p.nodeType)
    ).toEqual(['MissingA', 'MissingB'])
    expect(context.problems[0]).toMatchObject({ category: 'missing_node' })
  })

  it('tells the agent the pack is simply unknown to the registry', async () => {
    const port = agentPort()
    const { user } = renderRow({ group: makeGroup({ packId: null }) }, port)

    await user.click(screen.getByTestId('missing-pack-ask-agent'))

    expect(port.askAgentAboutIssues.mock.calls[0][0]).toMatchObject({
      packId: null,
      reason: 'not_in_registry'
    })
  })

  it('tells the agent the registry has the pack but can’t install it here', async () => {
    mockShouldShowManagerButtons.value = false
    const port = agentPort()
    const { user } = renderRow({ group: makeGroup() }, port)

    await user.click(screen.getByTestId('missing-pack-ask-agent'))

    expect(port.askAgentAboutIssues.mock.calls[0][0]).toMatchObject({
      packId: 'my-pack',
      reason: 'manager_unavailable'
    })
  })
})
