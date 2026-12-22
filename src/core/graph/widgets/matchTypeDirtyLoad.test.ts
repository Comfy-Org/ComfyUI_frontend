import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/api'))

import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ISerialisedGraph } from '@comfyorg/graph-model/serialisation'
import type {
  ComfyWorkflowJSON,
  WorkflowJSON04,
} from '@comfyorg/graph-model/workflowSchema'

import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { withGraphConfiguring } from '@/platform/extensions/services/withGraphConfiguring'
import {
  bindCanvasTracker,
  resetCanvasTrackerForTest,
} from '@/platform/workflow/core/canvasTrackerOwnership'
import {
  ComfyWorkflow,
  useWorkflowStore,
} from '@/platform/workflow/management/stores/workflowStore'
import { api } from '@/scripts/api'
import { app } from '@/scripts/app'
import { useApp } from '@/scripts/appInstance'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useLitegraphService } from '@/services/litegraphService'
import { triggerCallbackOnAllNodes } from '@/utils/graphTraversalUtil'

const switchWorkflow = {
  id: 'c63a29cb-1dd4-49e4-a2b5-5f183d315183',
  revision: 0,
  last_node_id: 4,
  last_link_id: 3,
  nodes: [
    {
      id: 1,
      type: 'TestStringSource',
      pos: [0, 0],
      size: [200, 100],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
      inputs: [],
      outputs: [{ name: 'STRING', type: 'STRING', links: [1] }],
    },
    {
      id: 2,
      type: 'TestStringSource',
      pos: [0, 220],
      size: [200, 100],
      flags: {},
      order: 1,
      mode: 0,
      properties: {},
      inputs: [],
      outputs: [{ name: 'STRING', type: 'STRING', links: [2] }],
    },
    {
      id: 3,
      type: 'ComfySwitchNode',
      pos: [300, 100],
      size: [270, 80],
      flags: {},
      order: 2,
      mode: 0,
      properties: {},
      inputs: [
        { name: 'on_false', shape: 7, type: 'STRING', link: 1 },
        { name: 'on_true', shape: 7, type: 'STRING', link: 2 },
      ],
      outputs: [{ name: 'output', type: 'STRING', links: [3] }],
    },
    {
      id: 4,
      type: 'TestAnySink',
      pos: [650, 100],
      size: [210, 130],
      flags: {},
      order: 3,
      mode: 0,
      properties: {},
      inputs: [{ name: 'source', type: '*', link: 3 }],
      outputs: [],
    },
  ],
  links: [
    [1, 1, 0, 3, 0, 'STRING'],
    [2, 2, 0, 3, 1, 'STRING'],
    [3, 3, 0, 4, 0, 'STRING'],
  ],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
} satisfies WorkflowJSON04

const chainedSwitchWorkflow = {
  id: 'd74a40dc-2ee5-4af5-b3c6-6f294e426294',
  revision: 0,
  last_node_id: 3,
  last_link_id: 2,
  nodes: [
    {
      id: 1,
      type: 'TestStringSource',
      pos: [0, 0],
      size: [200, 100],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
      inputs: [],
      outputs: [{ name: 'STRING', type: 'STRING', links: [1] }],
    },
    {
      id: 2,
      type: 'ComfySwitchNode',
      pos: [600, 0],
      size: [270, 80],
      flags: {},
      order: 2,
      mode: 0,
      properties: {},
      inputs: [
        { name: 'on_false', shape: 7, type: 'STRING', link: 2 },
        { name: 'on_true', shape: 7, type: 'STRING', link: null },
      ],
      outputs: [{ name: 'output', type: 'STRING', links: null }],
    },
    {
      id: 3,
      type: 'ComfySwitchNode',
      pos: [300, 0],
      size: [270, 80],
      flags: {},
      order: 1,
      mode: 0,
      properties: {},
      inputs: [
        { name: 'on_false', shape: 7, type: 'STRING', link: 1 },
        { name: 'on_true', shape: 7, type: 'STRING', link: null },
      ],
      outputs: [{ name: 'output', type: 'STRING', links: [2] }],
    },
  ],
  links: [
    [1, 1, 0, 3, 0, 'STRING'],
    [2, 3, 0, 2, 0, 'STRING'],
  ],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
} satisfies WorkflowJSON04

async function registerSwitchNodeTypes() {
  await useLitegraphService().registerNodeDef('TestStringSource', {
    name: 'TestStringSource',
    display_name: 'String Source',
    category: 'test',
    python_module: 'test',
    description: 'String source',
    output: ['STRING'],
    output_is_list: [false],
    output_name: ['STRING'],
    output_node: false,
    input: { required: {} },
  })
  await useLitegraphService().registerNodeDef('ComfySwitchNode', {
    name: 'ComfySwitchNode',
    display_name: 'Switch',
    category: 'test',
    python_module: 'test',
    description: 'Switch',
    output: ['COMFY_MATCHTYPE_V3'],
    output_is_list: [false],
    output_name: ['output'],
    output_matchtypes: ['switch'],
    output_node: false,
    input: {
      required: {
        on_false: [
          'COMFY_MATCHTYPE_V3',
          { template: { allowed_types: '*', template_id: 'switch' } },
        ],
        on_true: [
          'COMFY_MATCHTYPE_V3',
          { template: { allowed_types: '*', template_id: 'switch' } },
        ],
      },
    },
  })
  await useLitegraphService().registerNodeDef('TestAnySink', {
    name: 'TestAnySink',
    display_name: 'Any Sink',
    category: 'test',
    python_module: 'test',
    description: 'Any sink',
    output: [],
    output_is_list: [],
    output_name: [],
    output_node: true,
    input: { required: { source: ['*', {}] } },
  })
}

describe('MatchType workflow load', () => {
  const loadedWorkflows: ComfyWorkflow[] = []

  beforeEach(async () => {
    vi.useFakeTimers()
    resetCanvasTrackerForTest()
    await registerSwitchNodeTypes()
  })

  afterEach(() => {
    const workflowStore = useWorkflowStore()
    for (const workflow of loadedWorkflows.splice(0)) {
      if (workflowStore.activeWorkflow?.path === workflow.path)
        workflowStore.activeWorkflow = null
      workflow.unload()
    }
    resetCanvasTrackerForTest()
  })

  async function loadWorkflowOnCanvas(workflowData: WorkflowJSON04) {
    const graph = new LGraph()
    graph.onConfigure = () => {
      triggerCallbackOnAllNodes(graph, 'onGraphConfigured')
      triggerCallbackOnAllNodes(graph, 'onAfterGraphConfigured')
    }
    Reflect.set(app, 'rootGraphInternal', graph)
    Reflect.set(useApp(), 'ui', {
      autoQueueEnabled: false,
      autoQueueMode: 'instant',
    })

    beginGraphLoad(graph)
    let configuredGraphData: ComfyWorkflowJSON
    try {
      withGraphConfiguring(() =>
        graph.configure(workflowData as ISerialisedGraph),
      )
      configuredGraphData = graph.serialize() as ComfyWorkflowJSON
    } finally {
      endGraphLoad(graph)
    }

    const workflowStore = useWorkflowStore()
    workflowStore.provideChangeTracker(ChangeTracker)
    const workflow = new ComfyWorkflow({
      path: `workflows/${workflowData.id}.json`,
      modified: 0,
      size: 0,
    })
    workflowStore.attachWorkflow(workflow)
    vi.mocked(api.getUserData).mockResolvedValue(
      new Response(JSON.stringify(configuredGraphData), { status: 200 }),
    )
    const loaded = await workflow.load()
    loadedWorkflows.push(loaded)
    loaded.adoptGraph(graph)
    workflowStore.activeWorkflow = loaded
    const tracker = loaded.changeTracker as ChangeTracker
    bindCanvasTracker(tracker)

    vi.advanceTimersToNextFrame()
    tracker.captureCanvasState()

    return { graph, loaded, tracker }
  }

  it('does not mark an unmodified workflow with a Switch node as modified after load', async () => {
    const { graph, loaded, tracker } =
      await loadWorkflowOnCanvas(switchWorkflow)

    const switchNode = graph.getNodeById(toNodeId(3))
    assert(switchNode)
    expect(switchNode.inputs.map((input) => input.type)).toEqual([
      'STRING',
      'STRING',
    ])
    expect(switchNode.outputs[0].type).toBe('STRING')
    expect(loaded.isModified).toBe(false)
    expect(tracker.undoQueue).toHaveLength(0)
  })

  it('resolves chained Switch nodes listed after their downstream nodes without marking the workflow modified', async () => {
    const { graph, loaded, tracker } = await loadWorkflowOnCanvas(
      chainedSwitchWorkflow,
    )

    const nodes = [
      graph.getNodeById(toNodeId(2)),
      graph.getNodeById(toNodeId(3)),
    ]
    expect(nodes.map((node) => node?.outputs[0].type)).toEqual([
      'STRING',
      'STRING',
    ])
    expect(loaded.isModified).toBe(false)
    expect(tracker.undoQueue).toHaveLength(0)
  })
})
