import { getActivePinia, storeToRefs } from 'pinia'
import type { Pinia } from 'pinia'
import { render, screen, waitFor, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'
import { defineComponent, nextTick, provide, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import { testI18n } from '@/utils/__tests__/testI18n'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useDialogStore } from '@/stores/dialogStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import type { FollowedBuild } from '@/platform/workspace/platformFrame/platformFrameBuild'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { setCanvasSelection } from '@/utils/__tests__/canvasSelectionTestUtils'
import {
  createTestCanvasElement,
  createTestDragAndScale
} from '@/utils/__tests__/canvasTestUtils'
import { app } from '@/scripts/app'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'
import { addCompatibleSlider } from '@/platform/workflowErrors/nodeReplacement/__fixtures__/compatibleSliders'
import { useCompatibilityOfferStore } from '@/platform/workflowErrors/nodeReplacement/compatibilityOfferStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useDeprecatedNodesStore } from '@/platform/workflowErrors/nodeReplacement/deprecatedNodesStore'
import { isLGraphNode } from '@/utils/litegraphUtil'
import { getNodeByExecutionId } from '@/utils/graphTraversalUtil'
import { Rectangle } from '@/lib/litegraph/src/infrastructure/Rectangle'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas, Subgraph } from '@/lib/litegraph/src/litegraph'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  nodeError,
  runtimeError,
  validationError
} from '@/utils/__tests__/nodeErrorHelpers'
import { useFocusNode } from '@/composables/canvas/useFocusNode'
import { WorkflowErrorManagerKey } from '@/platform/workflowErrors/workflowErrorManager'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'
import type { AskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import { createWorkflowErrorManager } from '@/platform/customNodes/manager/composables/workflowErrorManager'

import ErrorGroupList from '@/platform/workflowErrors/panel/ErrorGroupList.vue'

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))

vi.mock<unknown>(import('@/scripts/app'), () => {
  const rootGraph = {
    id: 'root',
    nodes: [],
    subgraphs: new Map(),
    serialize: vi.fn(() => ({})),
    getNodeById: vi.fn()
  }
  Object.assign(rootGraph, { rootGraph })
  return {
    app: {
      rootGraph,
      rootGraphOrUndefined: rootGraph
    }
  }
})

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(
  import('@/platform/distribution/types'),
  () =>
    ({
      DISTRIBUTION: 'localhost',
      get isCloud() {
        return distribution.isCloud
      },
      isDesktop: false,
      isNightly: false
    }) as const
)

vi.mock(import('@/utils/graphTraversalUtil'), () => ({
  getNodeByExecutionId: vi.fn(),
  getExecutionIdByNode: vi.fn(),
  getRootParentNode: vi.fn(() => null),
  forEachNode: vi.fn(),
  mapAllNodes: vi.fn(() => [])
}))

vi.mock<unknown>(import('@/utils/litegraphUtil'), () => ({
  isLGraphNode: vi.fn(() => false)
}))

vi.mock(import('@/composables/useCopyToClipboard'), () => ({
  useCopyToClipboard: vi.fn(() => ({
    copyToClipboard: vi.fn()
  }))
}))

vi.mock(
  import('@/platform/workflowErrors/missingModel/missingModelDownload'),
  () => ({
    downloadModel: vi.fn(),
    fetchModelMetadata: vi.fn().mockResolvedValue({
      fileSize: null,
      gatedRepoUrl: null
    }),
    isModelDownloadable: vi.fn(() => true),
    toBrowsableUrl: vi.fn((url: string) => url)
  })
)

const ROOT_GRAPH = fromPartial<LGraph>(app.rootGraph)
const SUBGRAPH = fromPartial<Subgraph>({
  id: 'subgraph',
  isRootGraph: false,
  nodes: [],
  rootGraph: ROOT_GRAPH
})
app.rootGraph.subgraphs.set(SUBGRAPH.id, SUBGRAPH)
const SAMPLER_BOUNDS = [10, 20, 30, 40] as const
const LOADER_BOUNDS = [50, 60, 70, 80] as const

function createNodeFixture(
  id: string,
  title: string,
  graph: LGraph,
  bounds: readonly [number, number, number, number]
) {
  const node = new LGraphNode(title)
  node.id = toNodeId(id)
  node.graph = graph
  Object.defineProperty(node, 'boundingRect', {
    value: Rectangle.from(bounds)
  })
  graph.nodes.push(node)
  return node
}

let SAMPLER_NODE: LGraphNode
let LOADER_NODE: LGraphNode

function seedTwoErrorGroups(pinia: Pinia) {
  const executionErrorStore = useExecutionErrorStore(pinia)
  executionErrorStore.recordNodeErrors({
    '1': {
      class_type: 'KSampler',
      dependent_outputs: [],
      errors: [
        {
          type: 'required_input_missing',
          message: 'Required input is missing',
          details: '',
          extra_info: { input_name: 'clip' }
        }
      ]
    },
    '2': {
      class_type: 'CLIPLoader',
      dependent_outputs: [],
      errors: [
        {
          type: 'weird_error',
          message: 'Something odd happened',
          details: ''
        }
      ]
    }
  })
}

function renderList(pinia: Pinia, askAgentPort?: AskAgentPort) {
  const user = userEvent.setup()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { template: '<div />' } }]
  })
  const Host = defineComponent({
    components: { ErrorGroupList },
    setup() {
      provide(WorkflowErrorManagerKey, createWorkflowErrorManager())
      if (askAgentPort) provide(AskAgentPortKey, askAgentPort)
      const { selectedItems } = storeToRefs(useCanvasStore(pinia))
      const { focusNode } = useFocusNode()
      return { selectedItems, focusNode }
    },
    template:
      '<ErrorGroupList :selected-items="selectedItems" @locate-node="focusNode" />'
  })
  render(Host, {
    global: {
      plugins: [testI18n, pinia, router],
      stubs: {
        AsyncSearchInput: {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template:
            '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
        }
      }
    }
  })
  return { user }
}

function createCanvasFixture(pinia: Pinia, graph = ROOT_GRAPH) {
  const canvas = fromPartial<LGraphCanvas>({
    graph,
    read_only: false,
    subgraph: undefined,
    canvas: createTestCanvasElement({ width: 900, height: 700 }),
    dpr: 1,
    ds: createTestDragAndScale(900, 700),
    animateToBounds: vi.fn()
  })
  canvas.setGraph = vi.fn((nextGraph) => {
    canvas.graph = nextGraph
    canvas.subgraph = nextGraph.isRootGraph ? undefined : nextGraph
  })
  useCanvasStore(pinia).canvas = canvas
  return canvas
}

function getSectionByTitle(title: string) {
  const sections = screen.getAllByTestId('error-group-execution')
  const section = sections.find((s) => within(s).queryByText(title))
  expect(section).toBeDefined()
  return section!
}

function isSectionExpanded(section: HTMLElement) {
  const [header] = within(section).getAllByRole('button', { hidden: true })
  return header.getAttribute('aria-expanded') === 'true'
}

describe('ErrorGroupList selection emphasis', () => {
  beforeEach(() => {
    ROOT_GRAPH.nodes.length = 0
    SUBGRAPH.nodes.length = 0
    SAMPLER_NODE = createNodeFixture(
      '1',
      'SamplerNode',
      ROOT_GRAPH,
      SAMPLER_BOUNDS
    )
    LOADER_NODE = createNodeFixture(
      '2',
      'LoaderNode',
      ROOT_GRAPH,
      LOADER_BOUNDS
    )
    vi.mocked(isLGraphNode).mockReturnValue(true)
    vi.mocked(getNodeByExecutionId).mockImplementation((_, nodeId) =>
      nodeId === '1' ? SAMPLER_NODE : LOADER_NODE
    )
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 0
    })
  })

  it('opens cloud deployment from a reported out-of-memory issue', async () => {
    const pinia = getActivePinia()!
    vi.mocked(useFeatureFlags().flags).openOnCloudEnabled = true
    useExecutionErrorStore(pinia).recordExecutionError({
      ...runtimeError('1'),
      exception_type: 'torch.OutOfMemoryError',
      exception_message: 'CUDA out of memory'
    })
    const { user } = renderList(pinia)

    await user.click(
      screen.getByRole('button', {
        name: 'Deploy your setup to Comfy Cloud'
      })
    )

    await waitFor(() =>
      expect(
        useDialogStore(pinia).isDialogOpen('global-run-on-comfy-cloud')
      ).toBe(true)
    )
  })

  it('opens only the group named by view details', async () => {
    const pinia = getActivePinia()!
    seedTwoErrorGroups(pinia)
    const { user } = renderList(pinia)

    const samplerSection = getSectionByTitle('Missing connection')
    const loaderSection = getSectionByTitle('Validation failed')
    await user.click(
      within(samplerSection).getByRole('button', { name: 'Collapse' })
    )
    await user.click(
      within(loaderSection).getByRole('button', { name: 'Collapse' })
    )
    expect(isSectionExpanded(samplerSection)).toBe(false)
    expect(isSectionExpanded(loaderSection)).toBe(false)

    const groupKey = samplerSection.getAttribute('data-group-key')
    assert.exists(groupKey)
    useErrorsTabRequestStore(pinia).requestDetails([groupKey])
    await nextTick()

    expect(isSectionExpanded(samplerSection)).toBe(true)
    expect(isSectionExpanded(loaderSection)).toBe(false)
    expect(
      within(samplerSection).getByText(
        'SamplerNode is missing a required input: clip'
      )
    ).toBeInTheDocument()
    expect(
      within(loaderSection).queryByText('Something odd happened')
    ).not.toBeInTheDocument()
  })

  it('expands matched groups, collapses others, and restores on deselect', async () => {
    const pinia = getActivePinia()!
    seedTwoErrorGroups(pinia)
    renderList(pinia)

    const samplerSection = getSectionByTitle('Missing connection')
    const loaderSection = getSectionByTitle('Validation failed')
    expect(isSectionExpanded(samplerSection)).toBe(true)
    expect(isSectionExpanded(loaderSection)).toBe(true)

    setCanvasSelection([SAMPLER_NODE])
    await waitFor(() => {
      expect(isSectionExpanded(loaderSection)).toBe(false)
    })
    expect(isSectionExpanded(samplerSection)).toBe(true)

    setCanvasSelection([])
    await waitFor(() => {
      expect(isSectionExpanded(loaderSection)).toBe(true)
    })
    expect(isSectionExpanded(samplerSection)).toBe(true)
  })

  it('expands only matched groups for a selection that predates mount', async () => {
    const pinia = getActivePinia()!
    seedTwoErrorGroups(pinia)
    setCanvasSelection([SAMPLER_NODE])

    renderList(pinia)

    await waitFor(() => {
      expect(isSectionExpanded(getSectionByTitle('Validation failed'))).toBe(
        false
      )
    })
    expect(isSectionExpanded(getSectionByTitle('Missing connection'))).toBe(
      true
    )
  })

  it('leaves manual collapse state alone for selections without errors', async () => {
    const pinia = getActivePinia()!
    seedTwoErrorGroups(pinia)
    const { user } = renderList(pinia)

    const loaderSection = getSectionByTitle('Validation failed')
    const [loaderHeader] = within(loaderSection).getAllByRole('button')
    await user.click(loaderHeader)
    expect(isSectionExpanded(loaderSection)).toBe(false)

    setCanvasSelection([
      createNodeFixture('99', 'Unrelated', ROOT_GRAPH, [0, 0, 0, 0])
    ])
    await waitFor(() => {
      // No emphasis: the strip falls back to the workflow summary
      expect(screen.getByTestId('selection-context-strip')).toHaveTextContent(
        '2 nodes — 2 errors'
      )
    })
    expect(isSectionExpanded(loaderSection)).toBe(false)
    expect(isSectionExpanded(getSectionByTitle('Missing connection'))).toBe(
      true
    )
  })

  it('always shows the strip: workflow summary by default, selection while emphasized', async () => {
    const pinia = getActivePinia()!
    seedTwoErrorGroups(pinia)
    renderList(pinia)

    const strip = screen.getByTestId('selection-context-strip')
    expect(strip).toHaveTextContent('2 nodes — 2 errors')

    setCanvasSelection([SAMPLER_NODE])
    await waitFor(() => {
      expect(strip).toHaveTextContent('SamplerNode — 1 issue')
    })

    setCanvasSelection([SAMPLER_NODE, LOADER_NODE])
    await waitFor(() => {
      expect(strip).toHaveTextContent('2 nodes selected — 2 issues')
    })

    setCanvasSelection([])
    await waitFor(() => {
      expect(strip).toHaveTextContent('2 nodes — 2 errors')
    })
  })

  const production: WorkspaceDeployment = {
    deployment_id: 'dep-1',
    deployment_name: 'production',
    build_id: 'build-7',
    build_name: 'video-minimax-h3 copy',
    release_id: 'rel-3',
    status: 'ready',
    created_at: '2026-10-01T00:00:00Z',
    can_start: false
  }

  function showMissingModelOn(bootDeployment: WorkspaceDeployment | null) {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    const pinia = getActivePinia()!
    useDeploymentPickStore(pinia).bootDeployment = bootDeployment
    useMissingModelStore(pinia).setMissingModels([
      {
        nodeId: '1',
        nodeType: 'VAELoader',
        widgetName: 'vae_name',
        name: 'qwen_image_2.1_vae.safetensors',
        directory: 'vae',
        isMissing: true,
        isAssetSupported: true
      }
    ])
    renderList(pinia)
    return screen.getByTestId('errors-summary-hero')
  }

  it.for([
    { runsOn: 'a deployment', bootDeployment: production, sendsToBuild: true },
    { runsOn: 'Comfy Cloud', bootDeployment: null, sendsToBuild: false }
  ])(
    'on $runsOn, the summary sends a missing model to the Build: $sendsToBuild',
    ({ bootDeployment, sendsToBuild }) => {
      const hero = showMissingModelOn(bootDeployment)

      expect(
        within(hero).queryByText(
          'Add these to video-minimax-h3 copy, then deploy a new version.'
        ) !== null
      ).toBe(sendsToBuild)
      expect(
        within(hero).queryByRole('link', { name: /Edit build on Platform/ }) !==
          null
      ).toBe(sendsToBuild)
      expect(
        within(hero).queryByRole('button', {
          name: /Build with your agent/
        })
      ).not.toBeInTheDocument()
    }
  )

  it.for([
    { runsOn: 'a deployment', bootDeployment: production, offersImport: false },
    { runsOn: 'Comfy Cloud', bootDeployment: null, offersImport: true }
  ])(
    'on $runsOn, a missing model offers Comfy Cloud import: $offersImport',
    ({ bootDeployment, offersImport }) => {
      showMissingModelOn(bootDeployment)

      const group = screen.getByTestId('error-group-missing-model')
      expect(
        within(group).queryByRole('button', { name: 'Import' }) !== null
      ).toBe(offersImport)
    }
  )

  it('asks for a reload instead of the Build once the deployment runs a newer release', () => {
    Object.assign(useDeploymentPickStore(getActivePinia()), {
      changeSinceBoot: 'release'
    })

    const hero = showMissingModelOn(production)

    expect(
      within(hero).getByText('Finish setup before running the workflow')
    ).toBeInTheDocument()
    expect(
      within(hero).getByText(
        'This deployment now runs a different Release. Reload to get its nodes.'
      )
    ).toBeInTheDocument()
    expect(
      within(hero).queryByRole('button', { name: /Build with your agent/ })
    ).not.toBeInTheDocument()
  })

  it('names the Build in the summary as its owner wrote it', () => {
    const hero = showMissingModelOn({
      ...production,
      build_name: "R&D's studio"
    })

    expect(
      within(hero).getByText(
        "Add these to R&D's studio, then deploy a new version."
      )
    ).toBeInTheDocument()
  })

  it('names the deployment in the summary when its Build has no name', () => {
    const hero = showMissingModelOn({
      ...production,
      build_name: '  ',
      deployment_name: "R&D's studio"
    })

    expect(
      within(hero).getByText(
        "Add these to R&D's studio's build on Platform, then deploy a new version."
      )
    ).toBeInTheDocument()
  })

  it.for([
    {
      build: 'has a name',
      buildName: 'video-minimax-h3 copy',
      summary: 'Add these models to video-minimax-h3 copy.'
    },
    {
      build: 'has no name',
      buildName: '  ',
      summary: "Add these models to production's build."
    }
  ])(
    'promises no new version when the frame installs the models and the Build $build',
    ({ buildName, summary }) => {
      vi.spyOn(
        usePlatformFrameStore(getActivePinia()),
        'isAvailable'
      ).mockReturnValue(true)

      const hero = showMissingModelOn({ ...production, build_name: buildName })

      expect(within(hero).getByText(summary)).toBeInTheDocument()
      expect(within(hero).queryByText(/deploy a new version/)).toBeNull()
      expect(
        within(hero).getByRole('button', {
          name: 'Add the missing models to the build'
        })
      ).toBeInTheDocument()
    }
  )

  function showMissingCustomNodesOnComfyCloud() {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    const pinia = getActivePinia()!
    const pickStore = useDeploymentPickStore(pinia)
    pickStore.state = {
      phase: 'ready',
      deployments: [],
      pickedDeploymentId: null,
      pickSource: 'browser',
      defaultDeploymentId: null,
      gonePickedDeploymentId: null,
      goneDefaultDeploymentId: null,
      buildsVisible: true
    }
    pickStore.bootDeployment = null
    useMissingNodesErrorStore(pinia).setMissingNodeTypes([
      {
        type: 'VHS_VideoCombine',
        cnrId: 'comfyui-videohelpersuite',
        isReplaceable: false
      }
    ])
    return pinia
  }

  it('on Comfy Cloud, the summary offers a custom deployment for custom nodes Cloud lacks', () => {
    renderList(showMissingCustomNodesOnComfyCloud())

    const hero = screen.getByTestId('errors-summary-hero')
    expect(
      within(hero).getByText("Comfy Cloud doesn't have these custom nodes")
    ).toBeInTheDocument()
    expect(
      within(hero).getByRole('button', { name: 'Set up a Custom Build' })
    ).toBeInTheDocument()
  })

  it('puts Ask agent beside Set up a Custom Build, leaving the title and description full width', () => {
    renderList(showMissingCustomNodesOnComfyCloud(), {
      canAskAgent: ref(true),
      askAgentAboutIssues: vi.fn(() => Promise.resolve())
    })

    const actions = screen.getByTestId('errors-summary-custom-deployment')
    expect(
      within(actions).getByRole('button', { name: 'Set up a Custom Build' })
    ).toBeInTheDocument()
    expect(
      within(actions).getByTestId('error-card-ask-agent')
    ).toBeInTheDocument()
    expect(screen.getAllByTestId('error-card-ask-agent')).toHaveLength(1)
    expect(screen.getByTestId('errors-summary-title')).toHaveTextContent(
      'Setup required'
    )
    expect(screen.getByTestId('errors-summary-description')).toHaveTextContent(
      "Comfy Cloud doesn't have these custom nodes"
    )
  })

  it('keeps the general setup line beside the offer when other setup is also missing', () => {
    const pinia = showMissingCustomNodesOnComfyCloud()
    useMissingModelStore(pinia).setMissingModels([
      {
        nodeId: '1',
        nodeType: 'VAELoader',
        widgetName: 'vae_name',
        name: 'qwen_image_2.1_vae.safetensors',
        directory: 'vae',
        isMissing: true,
        isAssetSupported: true
      }
    ])
    renderList(pinia)

    const hero = screen.getByTestId('errors-summary-hero')
    expect(
      within(hero).getByText('Finish setup before running the workflow')
    ).toBeInTheDocument()
    expect(
      within(hero).getByRole('button', { name: 'Set up a Custom Build' })
    ).toBeInTheDocument()
  })

  describe('while a first Custom Build runs from Comfy Cloud', () => {
    const firstBuild = (): FollowedBuild => ({
      kind: 'new',
      buildId: 'build-9',
      accountId: 'uid-ana',
      workspaceId: 'ws-1',
      deploymentId: 'dep-9',
      deploymentName: 'qa-deployment',
      releaseId: 'rel-1',
      version: 1,
      previousReleaseId: null,
      previousVersion: null,
      stage: 'building',
      progress: { step: 3, of: 7 },
      startedAt: Date.now()
    })

    it('shows the build progress and links to it on Platform in place of Set up a Custom Build', () => {
      const pinia = showMissingCustomNodesOnComfyCloud()
      usePlatformFrameStore(pinia).build = firstBuild()
      renderList(pinia)

      const actions = screen.getByTestId('errors-summary-custom-deployment')
      const link = within(actions).getByRole('link', { name: /^Building v1/ })
      expect(link).toHaveTextContent('~12 min left')
      expect(new URL(link.getAttribute('href') ?? '').pathname).toBe(
        '/profile/builds/build-9/releases/rel-1'
      )
      expect(
        within(actions).queryByRole('button', {
          name: 'Set up a Custom Build'
        })
      ).not.toBeInTheDocument()
    })

    it('shows the build progress once the new deployment is listed and the offer is gone', () => {
      const pinia = showMissingCustomNodesOnComfyCloud()
      useDeploymentPickStore(pinia).state = {
        phase: 'ready',
        deployments: [{ ...production, deployment_id: 'dep-9' }],
        pickedDeploymentId: null,
        pickSource: 'browser',
        defaultDeploymentId: null,
        gonePickedDeploymentId: null,
        goneDefaultDeploymentId: null,
        buildsVisible: true
      }
      usePlatformFrameStore(pinia).build = firstBuild()
      renderList(pinia)

      expect(
        screen.getByRole('link', { name: /^Building v1/ })
      ).toBeInTheDocument()
    })

    it('keeps the first build row once the editor parked that build', () => {
      const pinia = showMissingCustomNodesOnComfyCloud()
      usePlatformFrameStore(pinia).parkedBuilds = [firstBuild()]
      renderList(pinia)

      expect(
        screen.getByRole('link', { name: /^Building v1/ })
      ).toHaveTextContent('~12 min left')
    })

    it('shows no first build row for a parked build with no deployment yet', () => {
      const pinia = showMissingCustomNodesOnComfyCloud()
      usePlatformFrameStore(pinia).parkedBuilds = [
        { ...firstBuild(), deploymentId: '' }
      ]
      renderList(pinia)

      expect(
        screen.queryByTestId('deployment-build-running')
      ).not.toBeInTheDocument()
    })

    it('shows no first build row for a build the editor adopted from the deployment list', () => {
      const pinia = showMissingCustomNodesOnComfyCloud()
      usePlatformFrameStore(pinia).build = { ...firstBuild(), adopted: true }
      renderList(pinia)

      expect(
        screen.queryByTestId('deployment-build-running')
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Set up a Custom Build' })
      ).toBeInTheDocument()
    })

    it('shows no first build row once the build finished', () => {
      const pinia = showMissingCustomNodesOnComfyCloud()
      usePlatformFrameStore(pinia).build = { ...firstBuild(), stage: 'failed' }
      renderList(pinia)

      expect(
        screen.queryByTestId('deployment-build-running')
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Set up a Custom Build' })
      ).toBeInTheDocument()
    })
  })

  it('offers no custom deployment while running on a deployment', () => {
    showMissingCustomNodesOnComfyCloud()
    useDeploymentPickStore(getActivePinia()).bootDeployment = production
    renderList(getActivePinia()!)

    expect(
      screen.queryByRole('button', { name: 'Set up a Custom Build' })
    ).not.toBeInTheDocument()
  })

  it('labels a missing-only selection as an issue', async () => {
    const pinia = getActivePinia()!
    useMissingModelStore(pinia).setMissingModels([
      {
        nodeId: '1',
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        name: 'missing.safetensors',
        isMissing: true,
        isAssetSupported: false
      }
    ])
    renderList(pinia)

    setCanvasSelection([SAMPLER_NODE])

    const strip = screen.getByTestId('selection-context-strip')
    await waitFor(() => {
      expect(strip).toHaveTextContent('SamplerNode — 1 issue')
    })
    expect(strip).not.toHaveTextContent(/\berrors?\b/i)
  })

  it('preserves special characters in execution item accessible names', () => {
    const nodeDisplayName = 'A & B <C>'
    vi.mocked(getNodeByExecutionId).mockImplementation((_, nodeId) =>
      nodeId === '1'
        ? createNodeFixture(
            SAMPLER_NODE.id,
            nodeDisplayName,
            ROOT_GRAPH,
            SAMPLER_BOUNDS
          )
        : LOADER_NODE
    )
    const pinia = getActivePinia()!
    seedTwoErrorGroups(pinia)

    renderList(pinia)

    expect(
      screen.getByRole('button', { name: /Info for A & B <C>/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Locate A & B <C>/ })
    ).toBeInTheDocument()
    expect(screen.queryAllByLabelText(/&(?:amp|lt|gt);/)).toHaveLength(0)
  })

  it('locates an execution error through the real root-graph focus path', async () => {
    const pinia = getActivePinia()!
    seedTwoErrorGroups(pinia)
    const { user } = renderList(pinia)
    const canvas = createCanvasFixture(pinia, ROOT_GRAPH)

    await user.click(screen.getByRole('button', { name: 'SamplerNode - clip' }))

    await waitFor(() => {
      expect(canvas.animateToBounds).toHaveBeenCalledWith(
        SAMPLER_NODE.boundingRect,
        { viewport: [0, 0, 900, 700] }
      )
    })
    expect(canvas.setGraph).not.toHaveBeenCalled()
  })

  it('locates an execution error through the real subgraph navigation path', async () => {
    const subgraphLoaderNode = createNodeFixture(
      LOADER_NODE.id,
      LOADER_NODE.title,
      SUBGRAPH,
      LOADER_BOUNDS
    )
    vi.mocked(getNodeByExecutionId).mockImplementation((_, nodeId) =>
      nodeId === '2' ? subgraphLoaderNode : SAMPLER_NODE
    )
    const pinia = getActivePinia()!
    seedTwoErrorGroups(pinia)
    const { user } = renderList(pinia)
    const canvas = createCanvasFixture(pinia, ROOT_GRAPH)

    await user.click(screen.getByRole('button', { name: 'LoaderNode' }))

    await waitFor(() => {
      expect(canvas.subgraph).toBe(SUBGRAPH)
      expect(canvas.setGraph).toHaveBeenCalledWith(SUBGRAPH)
      expect(canvas.animateToBounds).toHaveBeenCalledWith(
        subgraphLoaderNode.boundingRect,
        { viewport: [0, 0, 900, 700] }
      )
    })
  })
})

it.for([
  { name: 'missing without a failed run', nodeErrors: null, badgeCount: 0 },
  {
    name: 'missing and blocked the last run',
    nodeErrors: {
      '1': nodeError([validationError('value_not_in_list', 'ckpt_name')])
    },
    badgeCount: 1
  }
])(
  'blocked-run badge count is $badgeCount when $name',
  ({ nodeErrors, badgeCount }) => {
    const pinia = getActivePinia()!
    useMissingModelStore(pinia).setMissingModels([
      {
        nodeId: '1',
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        name: 'missing.safetensors',
        directory: 'checkpoints',
        isMissing: true,
        isAssetSupported: false
      }
    ])
    useExecutionErrorStore(pinia).recordNodeErrors(nodeErrors)

    renderList(pinia)

    expect(screen.getByTestId('error-group-missing-model')).toBeInTheDocument()
    expect(screen.queryAllByTestId('blocked-last-run-indicator')).toHaveLength(
      badgeCount
    )
  }
)

function activePinia(): Pinia {
  const pinia = getActivePinia()
  assert(pinia, 'No active Pinia')
  return pinia
}

function showCompatibleSliderInRootGraph() {
  const shownRootGraph = app.rootGraphOrUndefined
  const graph = new LGraph()
  const Slider = addCompatibleSlider(graph)
  Object.assign(app, { rootGraphOrUndefined: graph })
  onTestFinished(() => {
    Object.assign(app, { rootGraphOrUndefined: shownRootGraph })
  })
  return { graph, Slider }
}

it('collapses the compatible replacements and deprecated nodes sections independently', async () => {
  const pinia = activePinia()
  useDeprecatedNodesStore(pinia).nodeTypes = [
    { type: 'ImageBatch', nodeId: '1', isReplaceable: true }
  ]
  showCompatibleSliderInRootGraph()
  const { user } = renderList(pinia)
  const deprecated = screen.getByTestId('deprecated-nodes-group')
  const offer = screen.getByTestId('compatibility-offer-group')

  expect(within(deprecated).getByText('ImageBatch')).toBeInTheDocument()
  expect(
    within(deprecated).getByRole('button', { name: 'Replace All' })
  ).toBeInTheDocument()

  await user.click(within(deprecated).getByRole('button', { name: 'Collapse' }))

  expect(isSectionExpanded(deprecated)).toBe(false)
  expect(isSectionExpanded(offer)).toBe(true)
})

it('shows the compatible replacements offer only while the Issues search matches the original node type', async () => {
  const pinia = activePinia()
  const { graph } = showCompatibleSliderInRootGraph()
  graph.nodes[0].title = 'Volume'
  const { user } = renderList(pinia)
  function offer() {
    return screen.queryByTestId('compatibility-offer-group')
  }
  expect(offer()).toBeInTheDocument()

  await user.type(screen.getByRole('textbox'), 'Volume')
  expect(offer()).not.toBeInTheDocument()
  expect(screen.getByText('No items match your search')).toBeInTheDocument()

  await user.clear(screen.getByRole('textbox'))
  await user.type(screen.getByRole('textbox'), 'KSampler')
  expect(offer()).not.toBeInTheDocument()
  expect(screen.getByText('No items match your search')).toBeInTheDocument()

  await user.clear(screen.getByRole('textbox'))
  await user.type(screen.getByRole('textbox'), ' slider ')
  expect(offer()).toBeInTheDocument()
  expect(
    screen.queryByText('No items match your search')
  ).not.toBeInTheDocument()
})

it('counts the listed nodes in the compatible replacements offer, calls Accept, and Skip for Now withdraws it', async () => {
  const pinia = activePinia()
  const { graph, Slider } = showCompatibleSliderInRootGraph()
  graph.add(new Slider())
  useWorkflowStore(pinia).activeWorkflow = fromPartial<LoadedComfyWorkflow>({})
  const accept = vi
    .spyOn(useCompatibilityOfferStore(pinia), 'accept')
    .mockImplementation(() => {})
  const { user } = renderList(pinia)
  const offer = screen.getByTestId('compatibility-offer-group')

  expect(
    within(offer).getByTestId('error-section-count-badge')
  ).toHaveTextContent('2')
  expect(
    within(offer).getByText(/incompatible with the latest version of ComfyUI/)
  ).toBeInTheDocument()
  await user.click(
    within(offer).getByRole('button', {
      name: 'Use Compatible Replacements for 2 Nodes'
    })
  )
  expect(accept).toHaveBeenCalledOnce()

  await user.click(within(offer).getByRole('button', { name: 'Skip for Now' }))
  expect(
    screen.queryByTestId('compatibility-offer-group')
  ).not.toBeInTheDocument()
})

it('keeps the compatible replacements section collapsed after the Issues search hides it and shows it again', async () => {
  const pinia = activePinia()
  showCompatibleSliderInRootGraph()
  const { user } = renderList(pinia)
  await user.click(
    within(screen.getByTestId('compatibility-offer-group')).getByRole(
      'button',
      { name: 'Collapse' }
    )
  )

  await user.type(screen.getByRole('textbox'), 'KSampler')
  await user.clear(screen.getByRole('textbox'))

  expect(
    isSectionExpanded(screen.getByTestId('compatibility-offer-group'))
  ).toBe(false)
})
