import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { CustomDeploymentEntry } from '@comfyorg/telemetry/types'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { markRaw, nextTick } from 'vue'

import type { useExternalLink } from '@/composables/useExternalLink'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import type {
  DeploymentCompatibilityMark,
  useDeploymentCompatibility,
} from '@/platform/workspace/composables/useDeploymentCompatibility'
import {
  loadedEvent,
  reduceDeploymentPick,
} from '@/platform/workspace/deploymentPickState'
import {
  trackBuildOfferClicked,
  trackBuildOfferShown,
  trackDeploymentLinkClicked,
} from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { testI18n } from '@/utils/__tests__/testI18n'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'

import WorkflowNeedsDeploymentCard from './WorkflowNeedsDeploymentCard.vue'

const marks = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  return reactive(new Map<string, DeploymentCompatibilityMark | null>())
})
const failedCheck = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  return reactive<{ nodeTypes: string[] | null; retryPending: boolean }>({
    nodeTypes: null,
    retryPending: false,
  })
})
vi.mock(
  import('@/platform/workspace/composables/useDeploymentCompatibility'),
  async () => {
    const { computed } = await import('vue')
    return {
      workflowNodeTypes: vi.fn(() => []),
      useDeploymentCompatibility: () =>
        fromPartial<ReturnType<typeof useDeploymentCompatibility>>({
          markFor: (id: string | null) => marks.get(id ?? '') ?? null,
          failedCheckNodeTypes: computed(() => failedCheck.nodeTypes),
          retryPending: computed(() => failedCheck.retryPending),
        }),
    }
  },
)

vi.mock(import('@/platform/workspace/openWorkflowForCheck'), () => ({
  openWorkflowForCheck: (missingNodes) => {
    const missingNodeTypes = missingNodes.map((node) =>
      typeof node === 'string' ? node : node.type,
    )
    return { nodeTypes: [...missingNodeTypes, 'SaveImage'], missingNodeTypes }
  },
}))

vi.mock(import('@/platform/workspace/platformFrame/customDeploymentTelemetry'))

vi.mock(import('@/config/comfyApi'), () => ({
  getComfyPlatformBaseUrl: () => 'https://platform.comfy.org',
}))

vi.mock(import('@/composables/useExternalLink'), () => ({
  useExternalLink: () =>
    fromPartial<ReturnType<typeof useExternalLink>>({
      buildDocsUrl: (path: string) => `https://docs.comfy.org${path}`,
    }),
}))

const ROOT = toRootGraphId('6c5d4e3f-2a1b-4c9d-8e7f-0a1b2c3d4e5f')

const missingNodeTypes: MissingNodeType[] = [
  { type: 'BiRefNet', cnrId: 'comfyui-birefnet', isReplaceable: false },
  { type: 'RMBG', cnrId: 'comfyui-rmbg', isReplaceable: false },
  { type: 'Impact', cnrId: 'comfyui-impact-pack', isReplaceable: false },
  { type: 'KJ', cnrId: 'comfyui-kjnodes', isReplaceable: false },
  { type: 'QwenImage21Cache', isReplaceable: false },
  { type: 'OldSampler', cnrId: 'comfyui-old', isReplaceable: true },
]

function checkpoint(name: string): MissingModelCandidate {
  return {
    nodeType: 'CheckpointLoaderSimple',
    widgetName: 'ckpt_name',
    name,
    directory: 'checkpoints',
    isMissing: true,
    isAssetSupported: false,
  }
}

function deployment(id: string): WorkspaceDeployment {
  return {
    deployment_id: id,
    deployment_name: id,
    build_name: 'Acme Studio pipeline',
    release_id: `rel-${id}`,
    status: 'ready',
    created_at: '2026-10-01T00:00:00Z',
    can_start: false,
  }
}

function renderCard({
  checked = {},
  nodeTypes = missingNodeTypes,
  models = [checkpoint('sd_xl_base_1.0.safetensors')],
  entry,
}: {
  entry?: CustomDeploymentEntry
  checked?: Record<string, DeploymentCompatibilityMark | null>
  nodeTypes?: MissingNodeType[]
  models?: MissingModelCandidate[]
} = {}) {
  const pinia = getActivePinia()!
  failedCheck.nodeTypes = null
  failedCheck.retryPending = false
  marks.clear()
  for (const [id, mark] of Object.entries(checked)) marks.set(id, mark)
  if (marks.size > 0) {
    marks.set('', {
      kind: 'missing',
      nodeTypes: ['BiRefNet', 'RMBG', 'Impact', 'KJ', 'QwenImage21Cache'],
    })
  }
  useDeploymentPickStore(pinia).state = reduceDeploymentPick(
    { phase: 'idle' },
    loadedEvent({
      builds_visible: true,
      pick_required: false,
      items: Object.keys(checked).map(deployment),
    }),
  )
  const graph = markRaw(new LGraph())
  graph.id = ROOT
  showGraphOnCanvas(graph)
  useWorkflowStore(pinia).activeWorkflow = fromPartial({
    path: 'workflows/needs-build.json',
    graph,
  })
  useMissingNodesErrorStore(pinia).surfaceMissingNodes(ROOT, nodeTypes)
  useMissingModelStore(pinia).setMissingModels(ROOT, models)
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(WorkflowNeedsDeploymentCard, {
    props: entry ? { entry } : {},
    global: { plugins: [pinia, testI18n] },
  })
  return user
}

describe('WorkflowNeedsDeploymentCard', () => {
  it('names what the workflow lacks under the custom deployment pitch, without a video', () => {
    renderCard()

    expect(
      screen.getByRole('heading', {
        name: 'Create a Custom Build to run this workflow',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'A Custom Build adds what Comfy Cloud is missing, so this workflow just runs.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getAllByRole('listitem').map((point) => point.textContent.trim()),
    ).toEqual([
      "Use custom nodes and models that aren't on Comfy Cloud",
      'Work in ComfyUI on the GPU you choose',
      'Pay only while the GPU is running, plus storage',
    ])
    expect(screen.getByTestId('custom-deployment-missing')).toHaveTextContent(
      [
        '4 missing node packs',
        'comfyui-birefnet',
        '+3 more',
        '1 missing node',
        'QwenImage21Cache',
        '1 missing model',
        'sd_xl_base_1.0.safetensors',
      ].join(''),
    )
    expect(
      screen.queryByTestId('custom-deployment-missing'),
    ).not.toHaveTextContent('comfyui-old')
    expect(
      screen.getByRole('link', { name: /Create Custom Build/ }),
    ).toBeInTheDocument()
    expect(
      screen.queryByTestId('custom-deployment-video'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('custom-deployment-agent'),
    ).not.toBeInTheDocument()
  })

  it('opens the platform build wizard in a new tab when the editor has no Platform frame', async () => {
    vi.stubGlobal('__DISTRIBUTION__', 'cloud')
    const user = renderCard()
    useWorkflowStore().activeWorkflow = fromPartial({
      filename: 'portrait',
      activeState: { nodes: [{ id: 1, type: 'BiRefNet' }] },
      changeTracker: { prepareForSave: vi.fn() },
    })
    let reads = 0
    const open = vi.spyOn(window, 'open').mockReturnValue(
      fromPartial<Window>({
        get closed() {
          return reads++ > 0
        },
      }),
    )

    await user.click(screen.getByRole('link', { name: /Create Custom Build/ }))

    expect(open).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('/profile/builds/new?step=import&handoff='),
      '_blank',
    )
    expect(trackDeploymentLinkClicked).toHaveBeenCalledExactlyOnceWith(
      'build_on_platform',
    )
    expect(trackBuildOfferClicked).toHaveBeenCalledExactlyOnceWith({
      surface: 'dialog',
      offer: 'create',
      basis: 'no_builds',
    })
    expect(trackBuildOfferShown).toHaveBeenCalledExactlyOnceWith({
      surface: 'dialog',
      offer: 'create',
      basis: 'no_builds',
    })
  })

  it('shows the first name as written and counts the rest in a row that lists several', () => {
    renderCard({
      nodeTypes: [
        { type: 'BiRefNet', cnrId: 'comfyui-birefnet', isReplaceable: false },
      ],
      models: [
        checkpoint("SDXL/Tom's=a&b.safetensors"),
        checkpoint('SDXL/base.safetensors'),
        checkpoint('SDXL/a&b.safetensors'),
        checkpoint('SDXL/turbo.safetensors'),
      ],
    })

    expect(screen.getByTestId('custom-deployment-missing')).toHaveTextContent(
      "4 missing modelsSDXL/Tom's=a&b.safetensors+3 more",
    )
    expect(screen.getByRole('button', { name: '+3 more' })).toHaveAttribute(
      'title',
      'SDXL/base.safetensors, SDXL/a&b.safetensors, SDXL/turbo.safetensors',
    )
  })

  it('lists every missing name in the row when "+N more" is opened, and hides them again', async () => {
    const user = renderCard({
      models: [
        checkpoint('SDXL/first.safetensors'),
        checkpoint('SDXL/second.safetensors'),
        checkpoint('SDXL/third.safetensors'),
      ],
    })

    await user.click(screen.getByRole('button', { name: '+2 more' }))

    expect(screen.getByTestId('missing-items-names')).toHaveTextContent(
      'SDXL/first.safetensors, SDXL/second.safetensors, SDXL/third.safetensors',
    )

    await user.click(screen.getByRole('button', { name: 'Show less' }))

    expect(screen.queryByTestId('missing-items-names')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+2 more' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('offers to switch to a deployment that runs the workflow, saying what the others lack', async () => {
    const user = renderCard({
      checked: {
        experiments: { kind: 'missing', nodeTypes: ['RMBG'] },
        production: { kind: 'runs' },
      },
    })

    const runOn = screen.getByRole('combobox', { name: 'Run on' })
    expect(runOn).toHaveTextContent('production')
    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()
    expect(
      screen.queryByTestId('custom-deployment-agent'),
    ).not.toBeInTheDocument()

    await user.click(runOn)

    expect(
      await screen.findByRole('option', { name: /experiments/ }),
    ).toHaveTextContent('Missing 1 node')
  })

  it('turns Create into Switch when a later re-check finds a deployment that runs it', async () => {
    renderCard({
      checked: {
        production: { kind: 'unknown' },
        experiments: { kind: 'missing', nodeTypes: ['RMBG'] },
      },
    })
    expect(
      screen.getByRole('link', { name: /Create Custom Build/ }),
    ).toBeInTheDocument()

    marks.set('production', { kind: 'runs' })
    await nextTick()

    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /Create Custom Build/ }),
    ).not.toBeInTheDocument()
    expect(vi.mocked(trackBuildOfferShown).mock.calls).toEqual([
      [{ surface: 'dialog', offer: 'create', basis: 'check' }],
      [{ surface: 'dialog', offer: 'switch', basis: 'check' }],
    ])
  })

  it('counts the Create offer as shown only once the check answers', async () => {
    renderCard({ checked: { production: null } })
    expect(trackBuildOfferShown).not.toHaveBeenCalled()

    marks.set('production', { kind: 'missing', nodeTypes: ['RMBG'] })
    await nextTick()

    expect(vi.mocked(trackBuildOfferShown).mock.calls).toEqual([
      [{ surface: 'dialog', offer: 'create', basis: 'check' }],
    ])
  })

  it('counts no Create offer as shown when a later listing is refused', async () => {
    renderCard({
      checked: { production: { kind: 'missing', nodeTypes: ['RMBG'] } },
    })
    vi.mocked(trackBuildOfferShown).mockClear()

    const pickStore = useDeploymentPickStore()
    pickStore.state = reduceDeploymentPick(pickStore.state, {
      type: 'loadRefused',
    })
    await nextTick()

    expect(trackBuildOfferShown).not.toHaveBeenCalled()
  })

  it('keeps offering Switch while a new check of the workflow has not answered yet', async () => {
    renderCard({
      checked: {
        experiments: { kind: 'missing', nodeTypes: ['RMBG'] },
        production: { kind: 'runs' },
      },
    })
    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()

    marks.clear()
    await nextTick()

    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()
  })

  it('keeps offering Switch when a new check of the workflow fails or hangs', async () => {
    renderCard({
      checked: {
        experiments: { kind: 'missing', nodeTypes: ['RMBG'] },
        production: { kind: 'runs' },
      },
      nodeTypes: [{ type: 'RMBG', isReplaceable: false }],
    })
    marks.set('', { kind: 'missing', nodeTypes: ['RMBG'] })
    await nextTick()
    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()

    marks.clear()
    failedCheck.nodeTypes = ['RMBG', 'SaveImage']
    await nextTick()

    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()
  })

  it('keeps the checked Create offer when a new check of the workflow fails', async () => {
    renderCard({
      checked: { production: { kind: 'missing', nodeTypes: ['RMBG'] } },
      nodeTypes: [{ type: 'RMBG', isReplaceable: false }],
    })
    marks.set('', { kind: 'missing', nodeTypes: ['RMBG'] })
    await nextTick()
    expect(trackBuildOfferShown).toHaveBeenLastCalledWith({
      surface: 'dialog',
      offer: 'create',
      basis: 'check',
    })
    vi.mocked(trackBuildOfferShown).mockClear()

    marks.clear()
    failedCheck.nodeTypes = ['RMBG', 'SaveImage']
    await nextTick()

    expect(
      screen.getByRole('link', { name: /Create Custom Build/ }),
    ).toBeInTheDocument()
    expect(trackBuildOfferShown).not.toHaveBeenCalled()
  })

  it('offers to create a Custom Build from the editor’s missing list once every retry of the check has failed', async () => {
    renderCard({
      checked: { production: null },
      nodeTypes: [{ type: 'RMBG', isReplaceable: false }],
    })
    marks.clear()
    failedCheck.nodeTypes = ['RMBG', 'SaveImage']
    await nextTick()

    expect(
      screen.getByRole('link', { name: /Create Custom Build/ }),
    ).toBeInTheDocument()
    expect(trackBuildOfferShown).toHaveBeenLastCalledWith({
      surface: 'dialog',
      offer: 'create',
      basis: 'editor_missing_list',
    })
  })

  it('keeps offering Switch when the deployment it offered stops, so Run on can start it', async () => {
    renderCard({
      checked: {
        experiments: { kind: 'missing', nodeTypes: ['RMBG'] },
        production: { kind: 'runs' },
      },
    })
    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()

    useDeploymentPickStore().state = reduceDeploymentPick(
      { phase: 'idle' },
      loadedEvent({
        builds_visible: true,
        pick_required: false,
        items: [
          deployment('experiments'),
          { ...deployment('production'), status: 'stopped' },
        ],
      }),
    )
    await nextTick()

    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()
  })

  it('keeps offering Switch when the deployment it offered stops while a new check has not answered yet', async () => {
    renderCard({
      checked: {
        experiments: { kind: 'missing', nodeTypes: ['RMBG'] },
        production: { kind: 'runs' },
      },
    })
    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()

    marks.clear()
    useDeploymentPickStore().state = reduceDeploymentPick(
      { phase: 'idle' },
      loadedEvent({
        builds_visible: true,
        pick_required: false,
        items: [
          deployment('experiments'),
          { ...deployment('production'), status: 'stopped' },
        ],
      }),
    )
    await nextTick()

    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()
  })

  it('keeps its offer when another workflow opens behind the dialog', async () => {
    renderCard({
      checked: {
        experiments: { kind: 'missing', nodeTypes: ['RMBG'] },
        production: { kind: 'runs' },
      },
    })

    useWorkflowStore().activeWorkflow = fromPartial({ path: 'other.json' })
    marks.set('production', { kind: 'missing', nodeTypes: ['RMBG'] })
    await nextTick()

    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()
  })

  it('keeps offering Switch while the offered deployment stops and restarts with another workflow open behind the dialog', async () => {
    renderCard({
      checked: {
        experiments: { kind: 'missing', nodeTypes: ['RMBG'] },
        production: { kind: 'runs' },
      },
    })
    useWorkflowStore().activeWorkflow = fromPartial({ path: 'other.json' })

    useDeploymentPickStore().state = reduceDeploymentPick(
      { phase: 'idle' },
      loadedEvent({
        builds_visible: true,
        pick_required: false,
        items: [
          deployment('experiments'),
          { ...deployment('production'), status: 'stopped' },
        ],
      }),
    )
    await nextTick()
    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()

    useDeploymentPickStore().state = reduceDeploymentPick(
      { phase: 'idle' },
      loadedEvent({
        builds_visible: true,
        pick_required: false,
        items: [deployment('experiments'), deployment('production')],
      }),
    )
    await nextTick()
    expect(screen.getByRole('button', { name: 'Switch' })).toBeInTheDocument()
  })

  it('does not offer Switch when the offered deployment restarts on another Release while another workflow is open behind the dialog', async () => {
    renderCard({
      checked: {
        experiments: { kind: 'missing', nodeTypes: ['RMBG'] },
        production: { kind: 'runs' },
      },
    })
    useWorkflowStore().activeWorkflow = fromPartial({ path: 'other.json' })

    useDeploymentPickStore().state = reduceDeploymentPick(
      { phase: 'idle' },
      loadedEvent({
        builds_visible: true,
        pick_required: false,
        items: [
          deployment('experiments'),
          { ...deployment('production'), status: 'stopped' },
        ],
      }),
    )
    await nextTick()
    marks.set('production', { kind: 'missing', nodeTypes: ['RMBG'] })
    useDeploymentPickStore().state = reduceDeploymentPick(
      { phase: 'idle' },
      loadedEvent({
        builds_visible: true,
        pick_required: false,
        items: [
          deployment('experiments'),
          { ...deployment('production'), release_id: 'rel-production-2' },
        ],
      }),
    )
    await nextTick()

    expect(
      screen.queryByRole('button', { name: 'Switch' }),
    ).not.toBeInTheDocument()
  })

  it('asks for a Custom Build under the same title when the check finds each deployment lacks nodes', () => {
    renderCard({
      checked: {
        production: { kind: 'missing', nodeTypes: ['BiRefNet'] },
        experiments: { kind: 'missing', nodeTypes: ['RMBG'] },
      },
    })

    expect(
      screen.getByRole('heading', {
        name: 'Create a Custom Build to run this workflow',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /Create Custom Build/ }),
    ).toBeInTheDocument()
  })

  it.for([
    { openedFrom: undefined, frameEntry: 'workflow_dialog' },
    { openedFrom: 'errors_panel', frameEntry: 'errors_panel' },
  ] as const)(
    'opens the Platform frame from Create a Custom Build as $frameEntry when the editor has one',
    async ({ openedFrom, frameEntry }) => {
      const frames = usePlatformFrameStore()
      vi.spyOn(frames, 'isAvailable').mockReturnValue(true)
      const openFrame = vi.spyOn(frames, 'open').mockReturnValue(true)
      const openTab = vi.spyOn(window, 'open')
      const user = renderCard({ entry: openedFrom })

      await user.click(
        screen.getByRole('link', { name: 'Create Custom Build' }),
      )

      expect(openFrame).toHaveBeenCalledExactlyOnceWith(
        { step: 'new', handsOverWorkflow: true },
        frameEntry,
      )
      expect(openTab).not.toHaveBeenCalled()
    },
  )

  it('asks for a Custom Build when no deployment runs it and the build opens in the editor', () => {
    vi.spyOn(usePlatformFrameStore(), 'isAvailable').mockReturnValue(true)

    renderCard({
      checked: {
        production: { kind: 'missing', nodeTypes: ['BiRefNet'] },
      },
    })

    expect(
      screen.getByRole('heading', {
        name: 'Create a Custom Build to run this workflow',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Create Custom Build' }),
    ).toBeInTheDocument()
  })

  it('lists a model Comfy Cloud finds missing after the dialog opens', async () => {
    renderCard({ models: [] })
    expect(
      screen.getByTestId('custom-deployment-missing'),
    ).not.toHaveTextContent('missing model')

    useMissingModelStore().setMissingModels(ROOT, [
      checkpoint('sd_xl_base_1.0.safetensors'),
    ])
    await nextTick()

    expect(screen.getByTestId('custom-deployment-missing')).toHaveTextContent(
      '1 missing modelsd_xl_base_1.0.safetensors',
    )
  })
})
