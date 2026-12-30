import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type {
  ComfyNode,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { ref, toRaw, watch } from 'vue'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))

import type { GlobalSubgraphData } from '@comfyorg/api-client/ComfyApi'
import { TemplateIncludeOnDistributionEnum } from '@comfyorg/api-client/templateTypes'
import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import { reportError } from '@comfyorg/telemetry/reportError'

import { ASSERTION_FAILURE_PREFIX } from '@/base/assert'
import { useToast } from '@/components/ui/toast/toastStore'
import { workflowToClipboardItems } from '@/core/graph/clipboard/workflowToClipboardItems'
import { createCanvas } from '@/lib/litegraph/src/__fixtures__/canvasHarness'
import { LiteGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
  enableSubgraphNodeCreation,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import {
  hideInput,
  isInputHidden,
} from '@/lib/litegraph/src/subgraph/hiddenInputsProperty'
import { useSettingStore } from '@/platform/settings/settingStore'
import { resetReportedWorkflowStateAnomaliesForTests } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { projectWorkflowDraftKey } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { app as comfyApp } from '@/scripts/app'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useDialogService } from '@/services/dialogService'
import { useLitegraphService } from '@/services/litegraphService'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useSubgraphStore } from '@/stores/subgraphStore'
import { BLUEPRINT_TYPE_PREFIX } from '@/utils/blueprintUtils'

const mockDistributionTypes = vi.hoisted(() => ({
  isCloud: false,
  isDesktop: false,
}))
vi.mock(import('@/platform/distribution/types'), () => mockDistributionTypes)

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/scripts/api'))
vi.mock(import('@/services/dialogService'))

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: {
    canvas: {
      ds: { visible_area: [0, 0, 0, 0] },
      selected_nodes: null,
    },
    loadGraphData: vi.fn(),
  },
}))

const mockGraph = {
  nodes: [{ type: '123' }],
  definitions: { subgraphs: [{ id: '123' }] },
}

function appendToSubgraphDefinitions(
  state: ComfyWorkflowJSON,
  node: object,
): void {
  for (const definition of (state.definitions?.subgraphs ?? []) as {
    nodes?: unknown[]
  }[])
    definition.nodes = [...(definition.nodes ?? []), node]
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

describe('useSubgraphStore', () => {
  let store: ReturnType<typeof useSubgraphStore>
  async function mockFetch(
    filenames: Record<string, unknown>,
    globalSubgraphs: Record<string, GlobalSubgraphData> = {},
  ) {
    vi.mocked(api.listUserDataFullInfo).mockResolvedValue(
      Object.keys(filenames).map((filename) => ({
        path: filename,
        modified: new Date().getTime(),
        size: 1, // size !== -1 for remote workflows
      })),
    )
    vi.mocked(api).getUserData = vi.fn((f) =>
      Promise.resolve({
        status: 200,
        text: () => Promise.resolve(JSON.stringify(filenames[f.slice(10)])),
      } as Response),
    )
    vi.mocked(api.getGlobalSubgraphs).mockResolvedValue(globalSubgraphs)
    return await store.fetchSubgraphs()
  }

  function userBlueprintNames() {
    return useNodeDefStore()
      .nodeDefs.filter((d) => d.category === 'Subgraph Blueprints/User')
      .map((d) => d.name)
  }

  beforeEach(() => {
    useWorkflowStore().provideChangeTracker(ChangeTracker)
    resetReportedWorkflowStateAnomaliesForTests()
    vi.mocked(useDialogService().prompt).mockResolvedValue('testname')
    vi.mocked(useDialogService().confirm).mockResolvedValue(true)
    mockDistributionTypes.isCloud = false
    mockDistributionTypes.isDesktop = false
    vi.mocked(useCanvasStore().getCanvas).mockImplementation(
      () => comfyApp.canvas,
    )
    store = useSubgraphStore()
  })

  function selectSubgraphNodeToPublish() {
    const rootGraph = createTestRootGraph()
    const cleanup = enableSubgraphNodeCreation(rootGraph)
    onTestFinished(cleanup)
    const subgraph = rootGraph.createSubgraph(
      createTestSubgraph().asSerialisable(),
    )
    const subgraphNode = createTestSubgraphNode(subgraph)
    const graph = subgraphNode.graph!
    graph.add(subgraphNode)
    const previousCanvas = comfyApp.canvas
    const canvas = createCanvas(graph)
    onTestFinished(() => {
      comfyApp.canvas = previousCanvas
      canvas.unbindEvents()
      canvas.canvas.remove()
    })
    comfyApp.canvas = canvas
    canvas.selectItems([subgraphNode])
    vi.mocked(api.storeUserData).mockResolvedValue(
      Response.json({
        path: 'subgraphs/testname.json',
        modified: Date.now(),
        size: 2,
      }),
    )
    return { subgraph, subgraphNode }
  }

  it.for([
    { confirmed: true, storeCalls: 1 },
    { confirmed: false, storeCalls: 0 },
  ])(
    'requires confirmation before replacing an unloaded blueprint (confirmed: $confirmed)',
    async ({ confirmed, storeCalls }) => {
      selectSubgraphNodeToPublish()
      vi.mocked(useDialogService().confirm).mockResolvedValue(confirmed)
      vi.mocked(api.listUserDataFullInfo).mockResolvedValue([
        { path: 'testname.json', modified: 1, size: 1 },
      ])
      vi.mocked(api.getUserData).mockImplementation(async () =>
        Response.json(mockGraph),
      )
      await store.publishSubgraph()
      expect(useDialogService().confirm).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'overwriteBlueprint',
          itemList: ['testname'],
        }),
      )
      expect(api.storeUserData).toHaveBeenCalledTimes(storeCalls)
    },
  )
  it('publishes a new filename without overwrite confirmation', async () => {
    const { subgraph } = selectSubgraphNodeToPublish()
    vi.mocked(api.listUserDataFullInfo).mockResolvedValue([
      { path: 'another-blueprint.json', modified: 1, size: 1 },
    ])
    vi.mocked(api.getUserData).mockImplementation(async () =>
      Response.json(mockGraph),
    )

    await store.publishSubgraph()

    expect(useDialogService().confirm).not.toHaveBeenCalled()
    expect(api.storeUserData).toHaveBeenCalledExactlyOnceWith(
      'subgraphs/testname.json',
      expect.any(String),
      expect.anything(),
    )
    const saved = zComfyWorkflow.parse(
      JSON.parse(String(vi.mocked(api.storeUserData).mock.calls[0][1])),
    )
    expect(saved.nodes).toEqual([
      expect.objectContaining({ type: subgraph.id, title: 'testname' }),
    ])
    expect(saved.definitions?.subgraphs).toEqual([
      expect.objectContaining({ id: subgraph.id }),
    ])
  })

  it("publishes without the instance's or a nested host's Hide", async () => {
    const { subgraph, subgraphNode } = selectSubgraphNodeToPublish()
    function addSeedSource(graph: typeof subgraph) {
      const source = new LGraphNode('Source')
      graph.add(source)
      const input = source.addInput('seed', 'INT')
      const widget = source.addWidget('number', 'seed', 1, () => {})
      input.widget = { name: widget.name }
      graph.addInput('seed', 'INT')
      graph.inputNode.slots[0].connect(input, source)
    }
    const inner = subgraph.rootGraph.createSubgraph(
      createTestSubgraph().asSerialisable(),
    )
    addSeedSource(inner)
    const nestedHost = createTestSubgraphNode(inner, { parentGraph: subgraph })
    subgraph.add(nestedHost)
    hideInput(nestedHost, 'seed')
    addSeedSource(subgraph)
    hideInput(subgraphNode, 'seed')
    expect(subgraphNode.serialize().properties).toHaveProperty('hiddenInputs', [
      'seed',
    ])
    vi.mocked(api.listUserDataFullInfo).mockResolvedValue([])
    vi.mocked(api.getUserData).mockImplementation(async () =>
      Response.json(mockGraph),
    )

    await store.publishSubgraph()

    const saved = zComfyWorkflow.parse(
      JSON.parse(String(vi.mocked(api.storeUserData).mock.calls[0][1])),
    )
    expect(saved.nodes[0].properties).not.toHaveProperty('hiddenInputs')
    const publishedOuter = saved.definitions?.subgraphs.find(
      (definition) => definition.id === subgraph.id,
    )
    const publishedNested = publishedOuter?.nodes.find(
      (node) => node.type === inner.id,
    )
    assert(publishedNested)
    expect(publishedNested.properties).not.toHaveProperty('hiddenInputs')
    expect(isInputHidden(nestedHost, 'seed')).toBe(true)
    expect(isInputHidden(subgraphNode, 'seed')).toBe(true)
  })

  it('saves an edited blueprint without Hide while the live host keeps it', async () => {
    await useSettingStore().set('Comfy.Workflow.Persist', true)
    const { subgraph, subgraphNode } = selectSubgraphNodeToPublish()
    const source = new LGraphNode('Source')
    subgraph.add(source)
    const input = source.addInput('seed', 'INT')
    const widget = source.addWidget('number', 'seed', 1, () => {})
    input.widget = { name: widget.name }
    subgraph.addInput('seed', 'INT')
    subgraph.inputNode.slots[0].connect(input, source)
    vi.mocked(api.listUserDataFullInfo).mockResolvedValue([])
    vi.mocked(api.getUserData).mockImplementation(async () =>
      Response.json({
        nodes: [{ ...subgraphNode.serialize(), id: 77 }],
        definitions: { subgraphs: [subgraph.asSerialisable()] },
      }),
    )
    await store.publishSubgraph()

    const workflow = useWorkflowStore().getWorkflowByPath(
      'subgraphs/testname.json',
    )
    assert(workflow?.activeState)
    hideInput(subgraphNode, 'seed')
    const hiddenNode = subgraphNode.serialize()
    expect(hiddenNode.properties).toHaveProperty('hiddenInputs', ['seed'])
    workflow.activeState.nodes = [
      {
        ...workflow.activeState.nodes[0],
        properties: hiddenNode.properties as ComfyNode['properties'],
      },
    ]
    appendToSubgraphDefinitions(workflow.activeState, {
      ...hiddenNode,
      id: 999,
    })
    vi.mocked(api.getUserData).mockImplementation(async () =>
      Response.json(
        JSON.parse(String(vi.mocked(api.storeUserData).mock.calls[0][1])),
      ),
    )
    const outer = workflow.activeState.definitions!.subgraphs[0]
    const nestedCopy = JSON.parse(JSON.stringify(outer))
    nestedCopy.id = crypto.randomUUID()
    nestedCopy.nodes.find(
      (node: ComfyNode) => node.id === 999,
    ).properties.hiddenInputs = ['nested-seed']
    Object.assign(outer, { definitions: { subgraphs: [nestedCopy] } })
    vi.mocked(api.storeUserData).mockClear()
    vi.mocked(api.storeUserData).mockImplementation(async () =>
      Response.json({
        path: 'subgraphs/testname.json',
        modified: Date.now(),
        size: 2,
      }),
    )

    await workflow.save({ overwrite: true })

    const saved: ComfyWorkflowJSON = JSON.parse(
      String(vi.mocked(api.storeUserData).mock.calls[0][1]),
    )
    expect(saved.nodes[0].properties).not.toHaveProperty('hiddenInputs')
    const savedNested = (
      (saved.definitions?.subgraphs ?? []) as {
        nodes?: { id: number; properties?: object }[]
      }[]
    ).flatMap((definition) => definition.nodes ?? [])
    expect(savedNested).toContainEqual(expect.objectContaining({ id: 999 }))
    expect(
      savedNested.filter((node) => 'hiddenInputs' in (node.properties ?? {})),
    ).toEqual([])

    const reinserted = createTestSubgraphNode(subgraph, { id: 77 })
    reinserted.configure(saved.nodes[0] as never)
    expect(isInputHidden(reinserted, 'seed')).toBe(false)
    expect(isInputHidden(subgraphNode, 'seed')).toBe(true)
    expect(workflow.isModified).toBe(false)

    const tracker = workflow.changeTracker
    assert(tracker?.activeState)
    const deepNodes = (state: ComfyWorkflowJSON) =>
      JSON.parse(JSON.stringify(state))
        .definitions.subgraphs[0].definitions.subgraphs[0].nodes.filter(
          (node: ComfyNode) => node.id === 999,
        )
        .map((node: ComfyNode) => node.properties.hiddenInputs)
    expect(deepNodes(saved)).toEqual([undefined])
    expect(deepNodes(tracker.activeState)).toEqual([['nested-seed']])
    expect(deepNodes(tracker.initialState)).toEqual([['nested-seed']])
    const outerNode999 = (state: ComfyWorkflowJSON) =>
      JSON.parse(JSON.stringify(state))
        .definitions.subgraphs[0].nodes.filter(
          (node: ComfyNode) => node.id === 999,
        )
        .map((node: ComfyNode) => node.properties.hiddenInputs)
    expect(outerNode999(tracker.initialState)).toEqual([['seed']])
    const hiddenOn = (state: typeof tracker.activeState) =>
      [
        ...state.nodes,
        ...(state.definitions?.subgraphs ?? []).flatMap(
          (d) => (d as { nodes?: ComfyNode[] }).nodes ?? [],
        ),
      ].filter((node) => 'hiddenInputs' in node.properties)
    const cached = store.getBlueprint(BLUEPRINT_TYPE_PREFIX + 'testname')
    const items = workflowToClipboardItems(cached)
    assert(items?.nodes?.[0])
    const insertedBeforeReload = createTestSubgraphNode(subgraph, { id: 78 })
    insertedBeforeReload.configure(items.nodes[0])
    expect(isInputHidden(insertedBeforeReload, 'seed')).toBe(false)
    expect(hiddenOn(cached)).toEqual([])
    expect(isInputHidden(subgraphNode, 'seed')).toBe(true)
    expect(hiddenOn(tracker.initialState)).not.toHaveLength(0)
    expect(
      ChangeTracker.graphEqual(tracker.initialState, tracker.activeState),
    ).toBe(true)
    expect(
      useWorkflowDraftStoreV2().getDraft(projectWorkflowDraftKey(workflow)),
    ).toBeNull()

    const loaded = await workflow.load()
    expect(hiddenOn(loaded.initialState)).not.toHaveLength(0)
    const sidebarItems = workflowToClipboardItems(toRaw(loaded.insertionState))
    assert(sidebarItems?.nodes?.[0])
    const insertedFromSidebar = createTestSubgraphNode(subgraph, { id: 79 })
    insertedFromSidebar.configure(sidebarItems.nodes[0])
    expect(isInputHidden(insertedFromSidebar, 'seed')).toBe(false)
    expect(hiddenOn(loaded.insertionState)).toEqual([])
    expect(isInputHidden(subgraphNode, 'seed')).toBe(true)
  })

  it('keeps a blueprint modified when it is edited during the save', async () => {
    const { subgraph, subgraphNode } = selectSubgraphNodeToPublish()
    const source = new LGraphNode('Source')
    subgraph.add(source)
    const input = source.addInput('seed', 'INT')
    const widget = source.addWidget('number', 'seed', 1, () => {})
    input.widget = { name: widget.name }
    subgraph.addInput('seed', 'INT')
    subgraph.inputNode.slots[0].connect(input, source)
    vi.mocked(api.listUserDataFullInfo).mockResolvedValue([])
    vi.mocked(api.getUserData).mockImplementation(async () =>
      Response.json(mockGraph),
    )
    await store.publishSubgraph()

    const workflow = useWorkflowStore().getWorkflowByPath(
      'subgraphs/testname.json',
    )
    assert(workflow?.activeState)
    hideInput(subgraphNode, 'seed')
    const hiddenNode = subgraphNode.serialize()
    expect(hiddenNode.properties).toHaveProperty('hiddenInputs', ['seed'])
    workflow.activeState.nodes = [
      {
        ...workflow.activeState.nodes[0],
        properties: hiddenNode.properties as ComfyNode['properties'],
      },
    ]
    appendToSubgraphDefinitions(workflow.activeState, {
      ...hiddenNode,
      id: 999,
    })
    vi.mocked(api.storeUserData).mockImplementation(async () => {
      const tracker = workflow.changeTracker
      assert(tracker?.activeState)
      tracker.activeState = {
        ...tracker.activeState,
        extra: { editedDuringSave: true },
      }
      return Response.json({
        path: 'subgraphs/testname.json',
        modified: Date.now(),
        size: 2,
      })
    })

    await workflow.save({ overwrite: true })

    expect(workflow.isModified).toBe(true)
  })

  it('leaves the destination draft alone when the scope changes during the save', async () => {
    selectSubgraphNodeToPublish()
    vi.mocked(api.listUserDataFullInfo).mockResolvedValue([])
    vi.mocked(api.getUserData).mockImplementation(async () =>
      Response.json(mockGraph),
    )
    await store.publishSubgraph()

    const workflow = useWorkflowStore().getWorkflowByPath(
      'subgraphs/testname.json',
    )
    assert(workflow?.activeState)
    const drafts = useWorkflowDraftStoreV2()
    const key = projectWorkflowDraftKey(workflow)
    vi.mocked(api.storeUserData).mockImplementation(async () => {
      drafts.setAuthSubject('another-account')
      drafts.saveDraft(key, '{"nodes":[]}', {
        name: 'testname',
        isTemporary: false,
      })
      return Response.json({
        path: 'subgraphs/testname.json',
        modified: Date.now(),
        size: 2,
      })
    })

    await workflow.save({ overwrite: true })

    expect(drafts.getDraft(key)).not.toBeNull()
  })

  it('does not publish when existing filenames cannot be checked', async () => {
    selectSubgraphNodeToPublish()
    const listingError = new Error('Blueprint listing unavailable')
    vi.mocked(api.listUserDataFullInfo).mockRejectedValue(listingError)

    await store.publishSubgraph()

    expect(reportError).toHaveBeenCalledExactlyOnceWith(listingError, {
      errorType: 'error_checking_blueprint_overwrite',
      surface: 'graph',
    })
    expect(api.storeUserData).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        description: 'Blueprint listing unavailable',
      }),
    ])
  })

  it('should display published nodes in the node library', async () => {
    await mockFetch({ 'test.json': mockGraph })
    expect(userBlueprintNames()).toEqual(['SubgraphBlueprint.test'])
  })
  function makeSeedBlueprint(recursive: boolean) {
    const { subgraph, subgraphNode } = selectSubgraphNodeToPublish()
    const graph = subgraphNode.graph!
    const middle = graph.createSubgraph(createTestSubgraph().asSerialisable())
    const inner = graph.createSubgraph(createTestSubgraph().asSerialisable())
    class SeedSource extends LGraphNode {
      constructor() {
        super('Source')
        const input = this.addInput('seed', 'INT')
        const widget = this.addWidget('number', 'seed', 1, () => {})
        input.widget = { name: widget.name }
      }
    }
    LiteGraph.registerNodeType('test/SeedSource', SeedSource)
    const source = LiteGraph.createNode('test/SeedSource')!
    inner.add(source)
    const input = source.inputs[0]
    inner.addInput('seed', 'INT')
    inner.inputNode.slots[0].connect(input, source)
    const nested = createTestSubgraphNode(inner, { parentGraph: middle })
    middle.add(nested)
    hideInput(nested, 'seed')
    subgraph.add(createTestSubgraphNode(middle, { parentGraph: subgraph }))
    const data = graph.serialize()
    const definitions = data.definitions!.subgraphs
    assert.exists(definitions)
    const outer = definitions.find((entry) => entry.id === subgraph.id)!
    const children = definitions.filter((entry) => entry.id !== subgraph.id)
    if (recursive) {
      Object.assign(outer, { definitions: { subgraphs: children } })
      data.definitions = { subgraphs: [outer] }
    }
    return { data, nested }
  }

  it.for([false, true])(
    'loads blueprint boundary inputs when object info is trusted: %s',
    async (isTrusted) => {
      mockDistributionTypes.isCloud = isTrusted

      await mockFetch({
        'dynamic-boundaries.json': {
          ...mockGraph,
          nodes: [
            {
              type: '123',
              inputs: [
                { name: 'autogrow', type: 'COMFY_AUTOGROW_V3', link: null },
                { name: 'match', type: 'COMFY_MATCHTYPE_V3', link: null },
                { name: 'group', type: 'COMFY_DYNAMICGROUP_V3', link: null },
                { name: 'image', type: 'IMAGE', link: null },
              ],
              outputs: [
                { name: 'matched', type: 'COMFY_MATCHTYPE_V3', links: null },
                { name: 'image', type: 'IMAGE', links: null },
              ],
            },
          ],
        },
      })

      const blueprintDef = useNodeDefStore().nodeDefs.find(
        (def) => def.name === 'SubgraphBlueprint.dynamic-boundaries',
      )
      expect(blueprintDef).toBeDefined()
      expect(blueprintDef?.inputTypes).toEqual(['IMAGE'])
      expect(blueprintDef?.outputTypes).toEqual(['IMAGE'])
    },
  )
  it('should remove deleted blueprints from the node library', async () => {
    await mockFetch({ 'test.json': mockGraph })
    await store.deleteBlueprint('SubgraphBlueprint.test')
    expect(api.deleteUserData).toHaveBeenCalledWith('subgraphs/test.json')
    expect(userBlueprintNames()).toEqual([])
  })
  it('should allow subgraphs to be edited', async () => {
    await mockFetch({ 'test.json': mockGraph })
    await store.editBlueprint(BLUEPRINT_TYPE_PREFIX + 'test')
    //check active graph
    expect(comfyApp.loadGraphData).toHaveBeenCalled()
  })
  it('should allow subgraphs to be added to graph', async () => {
    const { subgraphNode } = selectSubgraphNodeToPublish()
    const graph = subgraphNode.graph!
    await mockFetch({ 'test.json': graph.serialize() })
    graph.remove(subgraphNode)
    const nodeDef = useNodeDefStore().nodeDefs.find(
      (definition) => definition.name === 'SubgraphBlueprint.test',
    )
    assert.exists(nodeDef)

    const inserted = useLitegraphService().addNodeOnGraph(nodeDef)

    assert.exists(inserted)
    expect(graph.nodes).toEqual([inserted])
    expect(inserted.title).toBe('test')
  })
  it.for([false, true])(
    'clears instance Hide on insertion (recursive definitions %s)',
    async (recursive) => {
      const { data, nested } = makeSeedBlueprint(recursive)
      await mockFetch({ 'test.json': data })
      const target = selectSubgraphNodeToPublish().subgraphNode
      const destination = target.graph!
      destination.remove(target)
      const nodeDef = useNodeDefStore().nodeDefs.find(
        (definition) => definition.name === 'SubgraphBlueprint.test',
      )
      assert.exists(nodeDef)
      const inserted = useLitegraphService().addNodeOnGraph(nodeDef)
      assert.exists(inserted)
      const copy = destination.serialize()
      const copies = copy.definitions!.subgraphs
      assert.exists(copies)
      expect(copies).toHaveLength(3)
      const root = copies.find((entry) => entry.id === copy.nodes[0].type)
      assert.exists(root)
      assert.exists(root.nodes)
      const middleId = root.nodes[0].type
      const published = copies.find((entry) => entry.id === middleId)
      assert.exists(published)
      assert.exists(published.nodes)
      const fresh = destination.subgraphs.get(published.id)!.nodes[0]
      expect(fresh.inputs[0].name).toBe('seed')
      expect(isInputHidden(fresh, 'seed')).toBe(false)
      expect(isInputHidden(nested, 'seed')).toBe(true)
      expect(published.nodes[0].properties).not.toHaveProperty('hiddenInputs')
    },
  )
  it('should return a deep copy from getBlueprint so mutations do not corrupt the cache', async () => {
    await mockFetch({ 'test.json': mockGraph })
    const first = store.getBlueprint(BLUEPRINT_TYPE_PREFIX + 'test')
    first.nodes[0].id = -1
    first.definitions!.subgraphs[0].id = 'corrupted'

    const second = store.getBlueprint(BLUEPRINT_TYPE_PREFIX + 'test')
    expect(second.nodes[0].id).not.toBe(-1)
    expect(second.definitions!.subgraphs[0].id).toBe('123')
  })
  it('should identify user blueprints as non-global', async () => {
    await mockFetch({ 'test.json': mockGraph })
    expect(store.isGlobalBlueprint('test')).toBe(false)
  })
  it('should identify global blueprints loaded from getGlobalSubgraphs', async () => {
    await mockFetch(
      {},
      {
        global_test: {
          name: 'Global Test Blueprint',
          info: { node_pack: 'comfy_essentials' },
          data: JSON.stringify(mockGraph),
        },
      },
    )
    expect(store.isGlobalBlueprint('global_test')).toBe(true)
  })
  it('should return false for non-existent blueprints', async () => {
    await mockFetch({ 'test.json': mockGraph })
    expect(store.isGlobalBlueprint('nonexistent')).toBe(false)
  })

  describe('isUserBlueprint', () => {
    it('should return true for user blueprints', async () => {
      await mockFetch({ 'test.json': mockGraph })
      expect(store.isUserBlueprint('SubgraphBlueprint.test')).toBe(true)
    })

    it('should return false for global blueprints', async () => {
      await mockFetch(
        {},
        {
          global_bp: {
            name: 'Global Blueprint',
            info: { node_pack: 'comfy_essentials' },
            data: JSON.stringify(mockGraph),
          },
        },
      )
      expect(store.isUserBlueprint('SubgraphBlueprint.global_bp')).toBe(false)
    })

    it('should return false for non-blueprint node types', () => {
      expect(store.isUserBlueprint('KSampler')).toBe(false)
    })

    it('should return false for undefined', () => {
      expect(store.isUserBlueprint(undefined)).toBe(false)
    })
  })

  describe('blueprint badge display', () => {
    it('should set isGlobal flag on global blueprints', async () => {
      await mockFetch(
        {},
        {
          global_bp: {
            name: 'Global Blueprint',
            info: { node_pack: 'some-uuid-string' },
            data: JSON.stringify(mockGraph),
          },
        },
      )
      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.global_bp',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.isGlobal).toBe(true)
    })

    it('should not set isGlobal flag on user blueprints', async () => {
      await mockFetch({ 'user-blueprint.json': mockGraph })
      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.user-blueprint',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.isGlobal).toBeUndefined()
    })

    it('should use blueprint python_module for global blueprints to show Blueprint badge', async () => {
      await mockFetch(
        {},
        {
          global_bp: {
            name: 'Global Blueprint',
            info: { node_pack: 'comfyui-ltx-video-0fbc55c6-long-uuid' },
            data: JSON.stringify(mockGraph),
          },
        },
      )
      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.global_bp',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.python_module).toBe('blueprint')
      expect(nodeDef?.nodeSource.displayText).toBe('Blueprint')
    })
  })

  it('should handle global blueprint with empty data gracefully', async () => {
    await mockFetch(
      {},
      {
        broken_blueprint: {
          name: 'Broken Blueprint',
          info: { node_pack: 'test_pack' },
          data: '',
        },
      },
    )
    expect(console.error).toHaveBeenCalledWith(
      'Failed to load subgraph blueprint',
      expect.any(Error),
    )
    expect(useNodeDefStore().blueprintNodeDefsByName.size).toBe(0)
  })

  it.for([
    {
      source: 'user',
      failedListing: 'listUserDataFullInfo',
      survivingBlueprint: 'SubgraphBlueprint.installed_test',
    },
    {
      source: 'installed',
      failedListing: 'getGlobalSubgraphs',
      survivingBlueprint: 'SubgraphBlueprint.user_test',
    },
  ] as const)(
    'loads the other blueprint source and reports a failed $source listing',
    async ({ failedListing, survivingBlueprint }) => {
      vi.mocked(api[failedListing]).mockRejectedValueOnce(
        new Error('Listing failed'),
      )

      await mockFetch(
        { 'user_test.json': mockGraph },
        {
          installed_test: {
            name: 'Installed Test',
            info: { node_pack: 'test_pack' },
            data: JSON.stringify(mockGraph),
          },
        },
      )

      expect([...useNodeDefStore().blueprintNodeDefsByName.keys()]).toEqual([
        survivingBlueprint,
      ])
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          description: 'Listing failed',
          kind: 'error',
        }),
      ])
    },
  )

  it('does not report an empty user blueprint as a load failure', async () => {
    const userBlueprints = [
      {
        path: 'Image Edit.json/move/subgraphs/my subgraph.json',
        content: '',
      },
      { path: 'corrupt.json', content: '{' },
      { path: 'kept.json', content: JSON.stringify(mockGraph) },
      {
        path: 'unsized.json',
        content: JSON.stringify(mockGraph),
        listsSize: false,
      },
    ]
    vi.mocked(api.listUserDataFullInfo).mockResolvedValue(
      userBlueprints.map(({ path, content, listsSize }) =>
        listsSize === false
          ? fromPartial<UserDataFullInfo>({ path, modified: Date.now() })
          : { path, modified: Date.now(), size: content.length },
      ),
    )
    vi.mocked(api.getUserData).mockImplementation(async (file) => {
      const blueprint = userBlueprints.find(
        ({ path }) => `subgraphs/${path}` === file,
      )
      return new Response(blueprint?.content ?? '', { status: 200 })
    })
    vi.mocked(api.getGlobalSubgraphs).mockResolvedValue({})

    await store.fetchSubgraphs()

    expect(userBlueprintNames()).toEqual(
      expect.arrayContaining([
        'SubgraphBlueprint.kept',
        'SubgraphBlueprint.unsized',
      ]),
    )
    expect(userBlueprintNames()).toHaveLength(2)
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        description: 'Workflow content is not valid JSON',
      }),
    ])
    expect(console.error).toHaveBeenCalledWith(
      `${ASSERTION_FAILURE_PREFIX}Workflow content is not valid JSON`,
    )
    expect(console.error).not.toHaveBeenCalledWith(
      `${ASSERTION_FAILURE_PREFIX}Workflow content is missing or empty`,
    )
  })

  it('should handle global blueprint with rejected data promise gracefully', async () => {
    await mockFetch(
      {},
      {
        failing_blueprint: {
          name: 'Failing Blueprint',
          info: { node_pack: 'test_pack' },
          data: fromAny<string, unknown>(
            Promise.reject(new Error('Network error')),
          ),
        },
      },
    )
    expect(console.error).toHaveBeenCalledWith(
      'Failed to load subgraph blueprint',
      expect.any(Error),
    )
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ description: 'Network error', kind: 'error' }),
    ])
    expect(useNodeDefStore().blueprintNodeDefsByName.size).toBe(0)
  })

  it('should load valid global blueprints even when others fail', async () => {
    await mockFetch(
      {},
      {
        broken: {
          name: 'Broken',
          info: { node_pack: 'test_pack' },
          data: '',
        },
        valid: {
          name: 'Valid Blueprint',
          info: { node_pack: 'test_pack' },
          data: JSON.stringify(mockGraph),
        },
      },
    )
    expect(console.error).toHaveBeenCalled()
    expect(useNodeDefStore().blueprintNodeDefsByName.size).toBe(1)
  })

  describe('while blueprints are still loading', () => {
    function describedGraph(description: string) {
      return JSON.stringify({
        ...mockGraph,
        extra: { BlueprintDescription: description },
      })
    }

    function globalBlueprint(
      data: Promise<string>,
      name = 'Global',
    ): GlobalSubgraphData {
      return { name, info: { node_pack: 'test_pack' }, data }
    }

    async function loadInTurn(
      loads: { resolve: (data: string) => void }[],
      gapMs: number,
    ) {
      for (const { resolve } of loads) {
        resolve(JSON.stringify(mockGraph))
        await vi.advanceTimersByTimeAsync(gapMs)
      }
    }

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
    })

    it('publishes loaded blueprints together without waiting for stalled ones', async () => {
      const loads = Array.from({ length: 5 }, () => createDeferred<string>())
      const stalled = new Promise<never>(() => {})
      vi.mocked(api.listUserDataFullInfo).mockReturnValue(stalled)
      vi.mocked(api.getGlobalSubgraphs).mockResolvedValue({
        stalled: globalBlueprint(stalled),
        ...Object.fromEntries(
          loads.map(({ promise }, i) => [
            `loaded_${i}`,
            globalBlueprint(promise, `loaded_${i}`),
          ]),
        ),
      })
      const nodeDefStore = useNodeDefStore()
      const libraryRebuilds: object[][] = []
      const stopWatching = watch(
        () => nodeDefStore.nodeDefs.map(({ name }) => name),
        (names) =>
          libraryRebuilds.push(
            names.map((name) => ({
              name,
              attached: useWorkflowStore().getWorkflowByPath(
                name.replace(BLUEPRINT_TYPE_PREFIX, 'subgraphs/') + '.json',
              )?.filename,
              cached: store.getBlueprint(name).nodes[0].title,
            })),
          ),
      )
      onTestFinished(stopWatching)

      void store.fetchSubgraphs()
      await loadInTurn(loads, 10)
      await vi.advanceTimersByTimeAsync(1000)

      expect(libraryRebuilds).toEqual([
        loads.map((_, i) => ({
          name: `SubgraphBlueprint.loaded_${i}`,
          attached: `loaded_${i}`,
          cached: `loaded_${i}`,
        })),
      ])
      expect(store.isGlobalBlueprint('loaded_0')).toBe(true)
    })

    it('keeps publishing while blueprints trickle in without a pause', async () => {
      const loads = Array.from({ length: 20 }, () => createDeferred<string>())
      vi.mocked(api.listUserDataFullInfo).mockResolvedValue([])
      vi.mocked(api.getGlobalSubgraphs).mockResolvedValue(
        Object.fromEntries(
          loads.map(({ promise }, i) => [`bp_${i}`, globalBlueprint(promise)]),
        ),
      )

      void store.fetchSubgraphs()
      await loadInTurn(loads.slice(0, -1), 100)

      expect(useNodeDefStore().blueprintNodeDefsByName.size).toBeGreaterThan(10)
    })

    it('attaches only the global blueprints that load', async () => {
      const withoutSubgraph = { ...mockGraph, definitions: { subgraphs: [] } }
      await mockFetch(
        {},
        {
          malformed: globalBlueprint(
            Promise.resolve(JSON.stringify(withoutSubgraph)),
            'malformed',
          ),
          valid: globalBlueprint(
            Promise.resolve(JSON.stringify(mockGraph)),
            'valid',
          ),
        },
      )

      const { getWorkflowByPath } = useWorkflowStore()
      expect(getWorkflowByPath('subgraphs/valid.json')).not.toBeNull()
      expect(getWorkflowByPath('subgraphs/malformed.json')).toBeNull()
    })

    const nodeType = BLUEPRINT_TYPE_PREFIX + 'test'
    const path = 'subgraphs/test.json'

    async function saveBlueprint(
      serverReply = Promise.resolve(),
      reloadFailure?: Error,
    ) {
      const workflow = useWorkflowStore().getWorkflowByPath(path)
      assert(workflow?.activeState?.definitions)
      workflow.activeState.definitions.subgraphs[0].extra = {
        BlueprintDescription: 'newer',
      }
      vi.mocked(api.storeUserData).mockImplementation(async (_, content) => {
        await serverReply
        vi.mocked(api.getUserData).mockImplementation(async () => {
          if (reloadFailure) throw reloadFailure
          return new Response(String(content))
        })
        return Response.json({ path, modified: Date.now(), size: 2 })
      })
      await workflow.save({ overwrite: true })
    }

    async function fetchNewerBlueprint() {
      vi.mocked(api.getUserData).mockImplementation(
        async () => new Response(describedGraph('newer')),
      )
      vi.mocked(api.getGlobalSubgraphs).mockResolvedValue({})
      await store.fetchSubgraphs()
    }

    async function deleteBlueprint(serverReply = Promise.resolve()) {
      vi.mocked(api.deleteUserData).mockImplementation(async () => {
        await serverReply
        return new Response(null, { status: 204 })
      })
      await store.deleteBlueprint(nodeType)
    }

    async function startOlderFetch() {
      await mockFetch({ 'test.json': JSON.parse(describedGraph('original')) })
      const olderLoad = createDeferred<Response>()
      vi.mocked(api.getUserData).mockReturnValueOnce(olderLoad.promise)
      vi.mocked(api.getGlobalSubgraphs).mockReturnValueOnce(
        new Promise(() => {}),
      )
      void store.fetchSubgraphs()
      await vi.advanceTimersByTimeAsync(0)
      return async function finishOlderLoad() {
        olderLoad.resolve(new Response(describedGraph('older')))
        await vi.advanceTimersByTimeAsync(0)
      }
    }

    function blueprintDescriptions() {
      return {
        library:
          useNodeDefStore().blueprintNodeDefsByName.get(nodeType)?.description,
        cached: store.isUserBlueprint(nodeType)
          ? store.getBlueprint(nodeType).extra?.BlueprintDescription
          : undefined,
      }
    }

    const older = { library: 'older', cached: 'older' }
    const newer = { library: 'newer', cached: 'newer' }
    const absent = { library: undefined, cached: undefined }
    const changes = [
      { change: 'save', apply: saveBlueprint, expected: newer },
      { change: 'newer fetch', apply: fetchNewerBlueprint, expected: newer },
      { change: 'delete', apply: deleteBlueprint, expected: absent },
    ]

    it.for(changes)(
      'keeps a $change made after an older fetch loaded the blueprint',
      async ({ apply, expected }) => {
        const finishOlderLoad = await startOlderFetch()

        await finishOlderLoad()
        await apply()
        await vi.advanceTimersByTimeAsync(1000)

        expect(blueprintDescriptions()).toEqual(expected)
      },
    )

    it.for(changes)(
      'keeps a $change made before an older fetch loaded the blueprint',
      async ({ apply, expected }) => {
        const finishOlderLoad = await startOlderFetch()

        await apply()
        const attached = useWorkflowStore().getWorkflowByPath(path)
        await finishOlderLoad()
        await vi.advanceTimersByTimeAsync(1000)

        expect(blueprintDescriptions()).toEqual(expected)
        expect(useWorkflowStore().getWorkflowByPath(path)).toBe(attached)
      },
    )

    const slowChanges = [
      { change: 'save', apply: saveBlueprint, expected: newer },
      { change: 'delete', apply: deleteBlueprint, expected: absent },
    ]

    it.for(slowChanges)(
      'does not publish an older load while a $change is in flight',
      async ({ apply, expected }) => {
        const finishOlderLoad = await startOlderFetch()
        const attached = useWorkflowStore().getWorkflowByPath(path)
        const serverReply = createDeferred<void>()

        await finishOlderLoad()
        const changing = apply(serverReply.promise)
        await vi.advanceTimersByTimeAsync(1000)

        expect(blueprintDescriptions().library).toBe('original')
        expect(useWorkflowStore().getWorkflowByPath(path)).toBe(attached)

        serverReply.resolve()
        await changing
        await vi.advanceTimersByTimeAsync(1000)

        expect(blueprintDescriptions()).toEqual(expected)
        expect(useWorkflowStore().getWorkflowByPath(path)).toBe(attached)
      },
    )

    it.for(slowChanges)(
      'publishes a held load after an in-flight $change fails',
      async ({ apply }) => {
        const finishOlderLoad = await startOlderFetch()
        const serverReply = createDeferred<void>()

        await finishOlderLoad()
        const changing = apply(serverReply.promise)
        await vi.advanceTimersByTimeAsync(1000)
        serverReply.reject(new Error('offline'))
        await expect(changing).rejects.toThrow('offline')
        await vi.advanceTimersByTimeAsync(1000)

        expect(blueprintDescriptions()).toEqual(older)
      },
    )

    it('does not publish an older load after a save succeeds but its reload fails', async () => {
      const finishOlderLoad = await startOlderFetch()
      const attached = useWorkflowStore().getWorkflowByPath(path)

      await finishOlderLoad()
      await expect(
        saveBlueprint(Promise.resolve(), new Error('offline')),
      ).rejects.toThrow('offline')
      await vi.advanceTimersByTimeAsync(1000)

      expect(blueprintDescriptions().library).toBe('original')
      expect(useWorkflowStore().getWorkflowByPath(path)).toBe(attached)
    })
  })

  describe('search_aliases support', () => {
    it('should include search_aliases from workflow extra', async () => {
      const mockGraphWithAliases = {
        nodes: [{ type: '123' }],
        definitions: {
          subgraphs: [{ id: '123' }],
        },
        extra: {
          BlueprintSearchAliases: ['alias1', 'alias2', 'my workflow'],
        },
      }
      await mockFetch({ 'test-with-aliases.json': mockGraphWithAliases })

      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.test-with-aliases',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.search_aliases).toEqual([
        'alias1',
        'alias2',
        'my workflow',
      ])
    })

    it('should include search_aliases from global blueprint info', async () => {
      await mockFetch(
        {},
        {
          global_with_aliases: {
            name: 'Global With Aliases',
            info: {
              node_pack: 'comfy_essentials',
              search_aliases: ['global alias', 'test alias'],
            },
            data: JSON.stringify(mockGraph),
          },
        },
      )

      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.global_with_aliases',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.search_aliases).toEqual(['global alias', 'test alias'])
    })

    it('should not have search_aliases if not provided', async () => {
      await mockFetch({ 'test.json': mockGraph })

      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.test',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.search_aliases).toBeUndefined()
    })

    it('should include description from workflow extra', async () => {
      const mockGraphWithDescription = {
        nodes: [{ type: '123' }],
        definitions: {
          subgraphs: [{ id: '123' }],
        },
        extra: {
          BlueprintDescription: 'This is a test blueprint',
        },
      }
      await mockFetch({
        'test-with-description.json': mockGraphWithDescription,
      })

      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.test-with-description',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.description).toBe('This is a test blueprint')
    })

    it('should not duplicate metadata in both workflow extra and subgraph extra when publishing', async () => {
      const { subgraph } = selectSubgraphNodeToPublish()
      subgraph.extra = {
        BlueprintDescription: 'Test description',
        BlueprintSearchAliases: ['alias1', 'alias2'],
      }

      await mockFetch({ 'testname.json': mockGraph })
      await store.publishSubgraph()

      expect(api.storeUserData).toHaveBeenCalledOnce()
      const savedWorkflowData = zComfyWorkflow.parse(
        JSON.parse(String(vi.mocked(api.storeUserData).mock.calls[0][1])),
      )
      expect(savedWorkflowData.extra).toEqual({
        BlueprintDescription: 'Test description',
        BlueprintSearchAliases: ['alias1', 'alias2'],
      })

      const subgraphExtra = savedWorkflowData.definitions?.subgraphs[0]?.extra
      expect(subgraphExtra?.BlueprintDescription).toBeUndefined()
      expect(subgraphExtra?.BlueprintSearchAliases).toBeUndefined()
    })
  })

  describe('subgraph definition category', () => {
    it('should use category from subgraph definition as default', async () => {
      const mockGraphWithCategory = {
        nodes: [{ type: '123' }],
        definitions: {
          subgraphs: [{ id: '123', category: 'Image Processing' }],
        },
      }
      await mockFetch(
        {},
        {
          categorized: {
            name: 'Categorized Blueprint',
            info: { node_pack: 'test_pack' },
            data: JSON.stringify(mockGraphWithCategory),
          },
        },
      )

      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.categorized',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.category).toBe('Subgraph Blueprints/Image Processing')
    })

    it('should use User override for user blueprints even with definition category', async () => {
      const mockGraphWithCategory = {
        nodes: [{ type: '123' }],
        definitions: {
          subgraphs: [{ id: '123', category: 'Image Processing' }],
        },
      }
      await mockFetch({ 'user-bp.json': mockGraphWithCategory })

      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.user-bp',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.category).toBe('Subgraph Blueprints/User')
    })

    it('should fallback to bare Subgraph Blueprints when no category anywhere', async () => {
      await mockFetch(
        {},
        {
          no_cat_global: {
            name: 'No Category Global',
            info: { node_pack: 'test_pack' },
            data: JSON.stringify(mockGraph),
          },
        },
      )

      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.no_cat_global',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.category).toBe('Subgraph Blueprints')
    })

    it('should let overrides take precedence over definition category', async () => {
      const mockGraphWithCategory = {
        nodes: [{ type: '123' }],
        definitions: {
          subgraphs: [{ id: '123', category: 'Image Processing' }],
        },
      }
      await mockFetch(
        {},
        {
          bp_override: {
            name: 'Override Blueprint',
            info: {
              node_pack: 'test_pack',
              category: 'Custom Category',
            },
            data: JSON.stringify(mockGraphWithCategory),
          },
        },
      )

      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.bp_override',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.category).toBe('Subgraph Blueprints/Custom Category')
    })
  })

  describe('essentials_category passthrough', () => {
    it('should prefer GlobalSubgraphData essentials_category over definition fallback', async () => {
      const graphWithEssentials = {
        ...mockGraph,
        definitions: {
          subgraphs: [
            {
              ...mockGraph.definitions.subgraphs[0],
              essentials_category: 'Image Tools',
            },
          ],
        },
      }
      await mockFetch(
        {},
        {
          bp_precedence: {
            name: 'Precedence Blueprint',
            info: { node_pack: 'test_pack' },
            data: JSON.stringify(graphWithEssentials),
            essentials_category: 'Video Generation',
          },
        },
      )
      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.bp_precedence',
      )
      expect(nodeDef?.essentials_category).toBe('Video Generation')
    })

    it('should pass essentials_category from GlobalSubgraphData to node def', async () => {
      await mockFetch(
        {},
        {
          bp_essentials: {
            name: 'Test Essentials Blueprint',
            info: { node_pack: 'test_pack', category: 'Test Category' },
            data: JSON.stringify(mockGraph),
            essentials_category: 'Image Generation',
          },
        },
      )
      const nodeDef = useNodeDefStore().nodeDefs.find(
        (d) => d.name === 'SubgraphBlueprint.bp_essentials',
      )
      expect(nodeDef).toBeDefined()
      expect(nodeDef?.essentials_category).toBe('Image Generation')
    })
  })

  describe('global blueprint filtering', () => {
    function globalBlueprint(
      overrides: Partial<GlobalSubgraphData['info']> = {},
    ): GlobalSubgraphData {
      return {
        name: 'Filtered Blueprint',
        info: { node_pack: 'test_pack', ...overrides },
        data: JSON.stringify(mockGraph),
      }
    }

    it('should exclude blueprints with requiresCustomNodes on non-cloud', async () => {
      await mockFetch(
        {},
        {
          bp: globalBlueprint({ requiresCustomNodes: ['custom-node-pack'] }),
        },
      )
      expect(store.isGlobalBlueprint('bp')).toBe(false)
    })

    it('should include blueprints with requiresCustomNodes on cloud', async () => {
      mockDistributionTypes.isCloud = true
      await mockFetch(
        {},
        {
          bp: globalBlueprint({ requiresCustomNodes: ['custom-node-pack'] }),
        },
      )
      expect(store.isGlobalBlueprint('bp')).toBe(true)
    })

    it('should include blueprints with empty requiresCustomNodes everywhere', async () => {
      await mockFetch({}, { bp: globalBlueprint({ requiresCustomNodes: [] }) })
      expect(store.isGlobalBlueprint('bp')).toBe(true)
    })

    it('should exclude blueprints whose includeOnDistributions does not match', async () => {
      await mockFetch(
        {},
        {
          bp: globalBlueprint({
            includeOnDistributions: [TemplateIncludeOnDistributionEnum.Cloud],
          }),
        },
      )
      expect(store.isGlobalBlueprint('bp')).toBe(false)
    })

    it('should include blueprints whose includeOnDistributions matches current distribution', async () => {
      await mockFetch(
        {},
        {
          bp: globalBlueprint({
            includeOnDistributions: [TemplateIncludeOnDistributionEnum.Local],
          }),
        },
      )
      expect(store.isGlobalBlueprint('bp')).toBe(true)
    })

    it('should include blueprints on desktop when includeOnDistributions has desktop', async () => {
      mockDistributionTypes.isDesktop = true
      await mockFetch(
        {},
        {
          bp: globalBlueprint({
            includeOnDistributions: [TemplateIncludeOnDistributionEnum.Desktop],
          }),
        },
      )
      expect(store.isGlobalBlueprint('bp')).toBe(true)
    })

    it('should include blueprints with no filtering fields', async () => {
      await mockFetch({}, { bp: globalBlueprint() })
      expect(store.isGlobalBlueprint('bp')).toBe(true)
    })
  })
})
