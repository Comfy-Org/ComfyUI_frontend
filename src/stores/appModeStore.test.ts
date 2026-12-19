import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { nextTick, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import {
  LGraphNode as LGraphNodeClass,
  SubgraphNode
} from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type {
  InputWidgetConfig,
  LoadedComfyWorkflow
} from '@/platform/workflow/management/stores/comfyWorkflow'
import { ComfyWorkflow as ComfyWorkflowClass } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { app } from '@/scripts/app'
import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import {
  createMockChangeTracker,
  createNodeState
} from '@/utils/__tests__/litegraphTestUtils'
import { resolveNode } from '@/utils/litegraphUtil'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: {
    get rootGraph() {
      return undefined
    },
    get rootGraphOrUndefined() {
      return this.rootGraph
    },
    get isGraphReady() {
      return Boolean(this.rootGraph)
    }
  }
}))

vi.mock(import('@/utils/litegraphUtil'), { spy: true })

import { useAppModeStore } from './appModeStore'

const mockResolveNode = vi.mocked(resolveNode)

function createBuilderWorkflow(
  activeMode: string = 'builder:inputs'
): LoadedComfyWorkflow {
  const workflow = new ComfyWorkflowClass({
    path: 'workflows/test.json',
    modified: Date.now(),
    size: 100
  })
  workflow.changeTracker = createMockChangeTracker()
  workflow.content = '{}'
  workflow.originalContent = '{}'
  workflow.activeMode = activeMode as LoadedComfyWorkflow['activeMode']
  return workflow as LoadedComfyWorkflow
}

function createWorkflowWithLinearData(
  activeMode: string,
  inputs: NonNullable<
    NonNullable<ComfyWorkflowJSON['extra']>['linearData']
  >['inputs'],
  outputs: SerializedNodeId[]
): LoadedComfyWorkflow {
  const workflow = createBuilderWorkflow(activeMode)
  workflow.changeTracker.activeState.extra = { linearData: { inputs, outputs } }
  return workflow
}

const rootGraphId = '11111111-1111-4111-8111-111111111111'
const entityPrompt = `${rootGraphId}:1:prompt` as WidgetId
const entitySeed = `${rootGraphId}:1:seed` as WidgetId
const entitySteps = `${rootGraphId}:1:steps` as WidgetId

describe('appModeStore', () => {
  let workflowStore: ReturnType<typeof useWorkflowStore>
  let store: ReturnType<typeof useAppModeStore>

  function nodeWithWidgets(id: number, widgetNames: string[]) {
    const node = new LGraphNodeClass('Test Node')
    node.id = toNodeId(id)
    app.rootGraph.add(node)
    for (const name of widgetNames) {
      node.addWidget('string', name, '', () => undefined)
    }
    return node
  }

  function createBuilderWorkflowWithOutputs(
    activeMode: string
  ): LoadedComfyWorkflow {
    mockResolveNode.mockReturnValue(nodeWithWidgets(1, []))
    return createWorkflowWithLinearData(activeMode, [], [toNodeId(1)])
  }

  beforeEach(() => {
    const testGraph = createTestRootGraph(rootGraphId)
    vi.spyOn(app, 'rootGraph', 'get').mockReturnValue(testGraph)
    mockResolveNode.mockReturnValue(undefined)
    vi.spyOn(api, 'storeSetting').mockResolvedValue(new Response())
    vi.mocked(useCanvasStore().getCanvas).mockReturnValue(
      fromPartial({ read_only: false })
    )
    nodeWithWidgets(1000, [])
    workflowStore = useWorkflowStore()
    store = useAppModeStore()
    return () => {
      endGraphLoad(testGraph)
      testGraph.clear()
    }
  })

  describe('enterBuilder', () => {
    it('navigates to builder:arrange when in app mode with outputs', () => {
      workflowStore.activeWorkflow = createBuilderWorkflowWithOutputs('app')

      store.enterBuilder()

      expect(workflowStore.activeWorkflow.activeMode).toBe('builder:arrange')
    })

    it('navigates to builder:inputs when in app mode without outputs', () => {
      workflowStore.activeWorkflow = createBuilderWorkflow('app')

      store.enterBuilder()

      expect(workflowStore.activeWorkflow.activeMode).toBe('builder:inputs')
    })

    it('navigates to builder:inputs when in graph mode with outputs', () => {
      workflowStore.activeWorkflow = createBuilderWorkflow('graph')
      store.selectedOutputs.push(toNodeId(1))

      store.enterBuilder()

      expect(workflowStore.activeWorkflow.activeMode).toBe('builder:inputs')
    })

    it('navigates to builder:inputs when in graph mode without outputs', () => {
      workflowStore.activeWorkflow = createBuilderWorkflow('graph')

      store.enterBuilder()

      expect(workflowStore.activeWorkflow.activeMode).toBe('builder:inputs')
    })

    it('prunes selections from workflow state on entry', () => {
      const node1 = nodeWithWidgets(1, ['seed'])
      mockResolveNode.mockImplementation((id) =>
        id === toNodeId(1) ? node1 : undefined
      )
      workflowStore.activeWorkflow = createWorkflowWithLinearData(
        'graph',
        [
          [1, 'seed'],
          [99, 'steps']
        ],
        [toNodeId(1), toNodeId(99)]
      )
      store.selectedInputs = [[42, 'prompt']]
      store.selectedOutputs = [toNodeId(42)]

      store.enterBuilder()

      expect(store.selectedInputs).toEqual([[entitySeed, 'seed']])
      expect(store.selectedOutputs).toEqual([toNodeId(1)])
    })
  })

  describe('exitBuilder', () => {
    it('prunes selections from workflow state on exit', () => {
      const node1 = nodeWithWidgets(1, ['seed'])
      mockResolveNode.mockImplementation((id) =>
        id === toNodeId(1) ? node1 : undefined
      )
      workflowStore.activeWorkflow = createWorkflowWithLinearData(
        'builder:inputs',
        [
          [1, 'seed'],
          [99, 'steps']
        ],
        [toNodeId(1), toNodeId(99)]
      )
      store.selectedInputs = [[42, 'prompt']]
      store.selectedOutputs = [toNodeId(42)]

      store.exitBuilder()

      expect(store.selectedInputs).toEqual([[entitySeed, 'seed']])
      expect(store.selectedOutputs).toEqual([toNodeId(1)])
      expect(workflowStore.activeWorkflow.activeMode).toBe('graph')
    })
  })

  describe('loadSelections pruning', () => {
    it('migrates legacy node-id inputs to entity-id form and drops missing ones', () => {
      nodeWithWidgets(1, ['prompt'])

      store.loadSelections({
        inputs: [
          [1, 'prompt'],
          [99, 'width']
        ]
      })

      expect(store.selectedInputs).toEqual([[entityPrompt, 'prompt']])
    })

    it('preserves config through pruning', () => {
      nodeWithWidgets(1, ['prompt'])

      store.loadSelections({
        inputs: [[1, 'prompt', { height: 150 }]]
      })

      expect(store.selectedInputs).toEqual([
        [entityPrompt, 'prompt', { height: 150 }]
      ])
    })

    it('passes through entries already in canonical entity-id form', () => {
      nodeWithWidgets(1, ['prompt'])

      store.loadSelections({
        inputs: [[entityPrompt, 'prompt']]
      })

      expect(store.selectedInputs).toEqual([[entityPrompt, 'prompt']])
    })

    it('re-keys entity ids saved under another graph id to the current graph', () => {
      nodeWithWidgets(1, ['prompt'])
      const copiedFrom = '22222222-2222-4222-8222-222222222222'

      store.loadSelections({
        inputs: [[`${copiedFrom}:1:prompt` as WidgetId, 'prompt']]
      })

      expect(store.selectedInputs).toEqual([[entityPrompt, 'prompt']])
    })

    it('merges two saved ids that resolve to the same widget into the first entry', () => {
      nodeWithWidgets(1, ['prompt', 'seed'])
      const copiedFrom = '22222222-2222-4222-8222-222222222222'

      store.loadSelections({
        inputs: [
          [
            `${copiedFrom}:1:prompt` as WidgetId,
            'prompt',
            { height: 150, description: 'old' }
          ],
          [entitySeed, 'seed'],
          [entityPrompt, 'prompt', { description: 'new' }],
          [`${copiedFrom}:1:seed` as WidgetId, 'seed']
        ]
      })

      expect(store.selectedInputs).toEqual([
        [entityPrompt, 'prompt', { height: 150, description: 'new' }],
        [entitySeed, 'seed']
      ])
    })

    it('drops legacy entries whose widget no longer exists', () => {
      nodeWithWidgets(1, ['prompt'])

      store.loadSelections({
        inputs: [
          [1, 'prompt'],
          [1, 'deleted_widget']
        ]
      })

      expect(store.selectedInputs).toEqual([[entityPrompt, 'prompt']])
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('dropping legacy selectedInput tuple'),
        expect.objectContaining({ widgetName: 'deleted_widget' })
      )
    })

    it('removes outputs referencing deleted nodes on load', () => {
      nodeWithWidgets(1, [])
      mockResolveNode.mockRestore()

      store.loadSelections({ outputs: [toNodeId(1), toNodeId(99)] })

      expect(store.selectedOutputs).toEqual([toNodeId(1)])
    })

    it('reloads selections on configured event', async () => {
      for (const node of app.rootGraph.nodes) app.rootGraph.remove(node)
      mockResolveNode.mockReturnValue(undefined)
      const inputs: [number, string][] = [[1, 'seed']]
      workflowStore.activeWorkflow = createWorkflowWithLinearData(
        'app',
        inputs,
        [1]
      )
      store.loadSelections({ inputs })
      await nextTick()

      expect(store.selectedInputs).toEqual([])
      expect(store.selectedOutputs).toEqual([])

      const node1 = nodeWithWidgets(1, ['seed'])
      mockResolveNode.mockImplementation((id) =>
        id === toNodeId(1) ? node1 : undefined
      )
      ;(app.rootGraph.events as EventTarget).dispatchEvent(
        new Event('configured')
      )
      await nextTick()

      expect(store.selectedInputs).toEqual([[entitySeed, 'seed']])
      expect(store.selectedOutputs).toEqual([toNodeId(1)])
    })

    it('hasOutputs is false when all output nodes are deleted', () => {
      mockResolveNode.mockReturnValue(undefined)

      store.loadSelections({ outputs: [10, 20] })

      expect(store.selectedOutputs).toEqual([])
      expect(store.hasOutputs).toBe(false)
    })
  })

  describe('loadSelections edge cases', () => {
    it('clears existing selections on undefined or empty data', () => {
      store.selectedInputs = [[1, 'seed']]
      store.selectedOutputs = [toNodeId(1)]

      store.loadSelections(undefined)

      expect(store.selectedInputs).toEqual([])
      expect(store.selectedOutputs).toEqual([])

      store.selectedInputs = [[1, 'seed']]
      store.selectedOutputs = [toNodeId(1)]

      store.loadSelections({})

      expect(store.selectedInputs).toEqual([])
      expect(store.selectedOutputs).toEqual([])
    })
  })

  describe('pruneLinearData', () => {
    it('returns empty selections for undefined data', () => {
      expect(store.pruneLinearData(undefined)).toEqual({
        inputs: [],
        outputs: []
      })
    })

    it('does not prune when rootGraph is empty', () => {
      const originalRootGraph = app.rootGraph
      Object.defineProperty(app, 'rootGraph', { value: null, writable: true })

      try {
        expect(
          store.pruneLinearData({
            inputs: [[1, 'seed']],
            outputs: [toNodeId(1)]
          })
        ).toEqual({
          inputs: [[1, 'seed']],
          outputs: [toNodeId(1)]
        })
      } finally {
        Object.defineProperty(app, 'rootGraph', {
          value: originalRootGraph,
          writable: true
        })
      }
    })

    it('resolves mixed int/string node ids to the same node', () => {
      nodeWithWidgets(3, ['file'])
      const node5 = nodeWithWidgets(5, [
        'upscaler_model',
        'upscaler_resolution',
        'upscaler_creativity'
      ])
      mockResolveNode.mockImplementation((id) =>
        id === toNodeId(5) ? node5 : undefined
      )

      const result = store.pruneLinearData({
        inputs: [
          [3, 'file'],
          [5, 'upscaler_model'],
          [5, 'upscaler_resolution'],
          ['5', 'upscaler_creativity']
        ],
        outputs: [5, '5']
      })

      expect(result.inputs).toEqual([
        [`${rootGraphId}:3:file`, 'file'],
        [`${rootGraphId}:5:upscaler_model`, 'upscaler_model'],
        [`${rootGraphId}:5:upscaler_resolution`, 'upscaler_resolution'],
        [`${rootGraphId}:5:upscaler_creativity`, 'upscaler_creativity']
      ])
      expect(result.outputs).toEqual([toNodeId(5), toNodeId(5)])
    })
  })

  describe('loadSelections app-config warning', () => {
    it('warns when non-empty linearData resolves to nothing', () => {
      nodeWithWidgets(1, ['seed'])
      mockResolveNode.mockReturnValue(undefined)

      store.loadSelections({ inputs: [[99, 'gone']], outputs: [99] })

      expect(store.selectedInputs).toEqual([])
      expect(store.selectedOutputs).toEqual([])
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('app config could not be interpreted'),
        expect.anything()
      )
    })

    it('does not warn when the config resolves', () => {
      const node1 = nodeWithWidgets(1, ['seed'])
      mockResolveNode.mockImplementation((id) =>
        id === toNodeId(1) ? node1 : undefined
      )

      store.loadSelections({ inputs: [[1, 'seed']], outputs: [toNodeId(1)] })

      expect(console.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('app config could not be interpreted'),
        expect.anything()
      )
    })

    it('does not warn when only inputs resolve (partial resolution is success)', () => {
      const node1 = nodeWithWidgets(1, ['seed'])
      mockResolveNode.mockImplementation((id) =>
        id === toNodeId(1) ? node1 : undefined
      )

      store.loadSelections({ inputs: [[1, 'seed']], outputs: [99] })

      expect(store.selectedInputs.length).toBeGreaterThan(0)
      expect(store.selectedOutputs).toEqual([])
      expect(console.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('app config could not be interpreted'),
        expect.anything()
      )
    })

    it('does not warn when only outputs resolve (partial resolution is success)', () => {
      const node1 = nodeWithWidgets(1, ['seed'])
      mockResolveNode.mockImplementation((id) =>
        id === toNodeId(1) ? node1 : undefined
      )

      store.loadSelections({ inputs: [[99, 'gone']], outputs: [1] })

      expect(store.selectedInputs).toEqual([])
      expect(store.selectedOutputs.length).toBeGreaterThan(0)
      expect(console.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('app config could not be interpreted'),
        expect.anything()
      )
    })

    it('does not warn for empty config', () => {
      nodeWithWidgets(1, ['seed'])

      store.loadSelections({})

      expect(console.warn).not.toHaveBeenCalled()
    })

    it('does not warn while a graph is still loading', () => {
      beginGraphLoad(app.rootGraph)
      nodeWithWidgets(1, ['seed'])
      mockResolveNode.mockReturnValue(undefined)

      store.loadSelections({ inputs: [[99, 'gone']], outputs: [99] })

      expect(console.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('app config could not be interpreted'),
        expect.anything()
      )
    })

    it('does not warn when the graph has no nodes', () => {
      app.rootGraph.clear()
      mockResolveNode.mockReturnValue(undefined)

      store.loadSelections({ inputs: [[99, 'gone']], outputs: [99] })

      expect(console.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('app config could not be interpreted'),
        expect.anything()
      )
    })
  })

  describe('pruneLinearData during graph loading', () => {
    it('still upgrades legacy inputs but defers output pruning while the graph is loading', () => {
      nodeWithWidgets(1, ['seed'])
      beginGraphLoad(app.rootGraph)

      store.loadSelections({
        inputs: [
          [1, 'seed'],
          [999, 'steps']
        ],
        outputs: [1, 999]
      })

      expect(store.selectedInputs).toEqual([[entitySeed, 'seed']])
      expect(store.selectedOutputs).toEqual([toNodeId(1), toNodeId(999)])
    })

    it('prunes entries for deleted nodes when not loading', () => {
      const node1 = nodeWithWidgets(1, ['seed'])
      mockResolveNode.mockImplementation((id) =>
        id === toNodeId(1) ? node1 : undefined
      )

      store.loadSelections({
        inputs: [
          [1, 'seed'],
          [999, 'steps']
        ],
        outputs: [1, 999]
      })

      expect(store.selectedInputs).toEqual([[entitySeed, 'seed']])
      expect(store.selectedOutputs).toEqual([toNodeId(1)])
    })
  })

  describe('resetSelectedToWorkflow fallback', () => {
    function setupNodeWithSeedAndSteps() {
      const node1 = nodeWithWidgets(1, ['seed', 'steps'])
      mockResolveNode.mockImplementation((id) =>
        id === toNodeId(1) ? node1 : undefined
      )
    }

    it('falls back to initialState when activeState has no linearData', () => {
      setupNodeWithSeedAndSteps()
      const workflow = createBuilderWorkflow('app')
      workflow.changeTracker.activeState.extra = {}
      workflow.changeTracker.initialState = {
        ...workflow.changeTracker.activeState,
        extra: {
          linearData: { inputs: [[1, 'seed']], outputs: [toNodeId(1)] }
        }
      }
      workflowStore.activeWorkflow = workflow

      store.resetSelectedToWorkflow()

      expect(store.selectedInputs).toEqual([[entitySeed, 'seed']])
      expect(store.selectedOutputs).toEqual([toNodeId(1)])
    })

    it('prefers activeState linearData when available', () => {
      setupNodeWithSeedAndSteps()
      const workflow = createBuilderWorkflow('app')
      workflow.changeTracker.activeState.extra = {
        linearData: { inputs: [[1, 'steps']], outputs: [toNodeId(1)] }
      }
      workflow.changeTracker.initialState = {
        ...workflow.changeTracker.activeState,
        extra: {
          linearData: { inputs: [[1, 'seed']], outputs: [toNodeId(1)] }
        }
      }
      workflowStore.activeWorkflow = workflow

      store.resetSelectedToWorkflow()

      expect(store.selectedInputs).toEqual([[entitySteps, 'steps']])
      expect(store.selectedOutputs).toEqual([toNodeId(1)])
    })
  })

  describe('linearData sync watcher', () => {
    it('writes linearData to rootGraph.extra when in builder mode', async () => {
      workflowStore.activeWorkflow = createBuilderWorkflow()
      await nextTick()

      store.selectedOutputs.push(toNodeId(1))
      await nextTick()

      expect(app.rootGraph.extra.linearData).toEqual({
        inputs: [],
        outputs: [toNodeId(1)]
      })
    })

    it('writes structured-cloneable linearData, not reactive proxies', async () => {
      workflowStore.activeWorkflow = createBuilderWorkflow()
      await nextTick()

      store.selectedInputs.push([entitySeed, 'seed', { height: 120 }])
      store.selectedOutputs.push(toNodeId(1))
      await nextTick()

      const linearData = app.rootGraph.extra.linearData
      expect(linearData).toEqual({
        inputs: [[entitySeed, 'seed', { height: 120 }]],
        outputs: [toNodeId(1)]
      })
      expect(() => structuredClone(linearData)).not.toThrow()
    })

    it('writes structured-cloneable linearData when a config nests a proxy', async () => {
      workflowStore.activeWorkflow = createBuilderWorkflow()
      await nextTick()

      const config: InputWidgetConfig & { layout: { order: number[] } } = {
        height: 120,
        layout: reactive({ order: [1, 2] })
      }
      store.selectedInputs.push([entitySeed, 'seed', config])
      await nextTick()

      const linearData = app.rootGraph.extra.linearData
      expect(linearData).toEqual({
        inputs: [
          [entitySeed, 'seed', { height: 120, layout: { order: [1, 2] } }]
        ],
        outputs: []
      })
      expect(() => structuredClone(linearData)).not.toThrow()
    })

    it('omits an undefined input config instead of writing null', async () => {
      workflowStore.activeWorkflow = createBuilderWorkflow()
      await nextTick()

      store.selectedInputs.push([entitySeed, 'seed', undefined])
      await nextTick()

      expect(app.rootGraph.extra.linearData).toStrictEqual({
        inputs: [[entitySeed, 'seed']],
        outputs: []
      })
    })

    it('does not write linearData when not in builder mode', async () => {
      workflowStore.activeWorkflow = createBuilderWorkflow('graph')
      await nextTick()

      store.selectedOutputs.push(toNodeId(1))
      await nextTick()

      expect(app.rootGraph.extra.linearData).toBeUndefined()
    })

    it('does not write when rootGraph is null', async () => {
      workflowStore.activeWorkflow = createBuilderWorkflow()
      await nextTick()

      const originalRootGraph = app.rootGraph
      const dataBefore = JSON.parse(
        JSON.stringify(originalRootGraph.extra.linearData)
      )
      Object.defineProperty(app, 'rootGraph', { value: null, writable: true })

      try {
        store.selectedOutputs.push(toNodeId(1))
        await nextTick()
      } finally {
        Object.defineProperty(app, 'rootGraph', {
          value: originalRootGraph,
          writable: true
        })
      }

      expect(originalRootGraph.extra.linearData).toEqual(dataBefore)
    })

    it('calls captureCanvasState when input is selected', async () => {
      const workflow = createBuilderWorkflow()
      workflowStore.activeWorkflow = workflow
      await nextTick()
      vi.mocked(workflow.changeTracker.captureCanvasState).mockClear()

      store.selectedInputs.push([42, 'prompt'])
      await nextTick()

      expect(workflow.changeTracker.captureCanvasState).toHaveBeenCalled()
    })

    it('calls captureCanvasState when input is deselected', async () => {
      const workflow = createBuilderWorkflow()
      workflowStore.activeWorkflow = workflow
      store.selectedInputs.push([42, 'prompt'])
      await nextTick()
      vi.mocked(workflow.changeTracker.captureCanvasState).mockClear()

      store.selectedInputs.splice(0, 1)
      await nextTick()

      expect(workflow.changeTracker.captureCanvasState).toHaveBeenCalled()
    })

    it('reflects input changes in linearData', async () => {
      workflowStore.activeWorkflow = createBuilderWorkflow()
      await nextTick()

      store.selectedInputs.push([42, 'prompt'])
      await nextTick()

      expect(app.rootGraph.extra.linearData).toEqual({
        inputs: [[42, 'prompt']],
        outputs: []
      })
    })
  })

  describe('updateInputConfig', () => {
    const entity = 'g:1:prompt' as WidgetId
    const otherEntity = 'g:99:prompt' as WidgetId
    const widget: IBaseWidget = {
      widgetId: entity,
      name: 'prompt',
      type: 'string',
      options: {},
      y: 0
    }
    const otherWidget: IBaseWidget = { ...widget, widgetId: otherEntity }

    it('sets config on an existing input', () => {
      store.selectedInputs.push([entity, 'prompt'])

      store.updateInputConfig(widget, { height: 200 })

      expect(store.selectedInputs[0][2]).toEqual({ height: 200 })
    })

    it('is a no-op when entry is not found', () => {
      store.selectedInputs.push([entity, 'prompt'])

      store.updateInputConfig(otherWidget, { height: 200 })

      expect(store.selectedInputs[0][2]).toBeUndefined()
    })

    it('is a no-op when the widget has no widgetId', () => {
      store.selectedInputs.push([entity, 'prompt'])

      store.updateInputConfig(
        { ...widget, widgetId: undefined },
        { height: 200 }
      )

      expect(store.selectedInputs[0][2]).toBeUndefined()
    })

    it('merges existing config with new values', () => {
      const existingConfig: InputWidgetConfig & { width: number } = {
        height: 120,
        width: 240
      }
      store.selectedInputs.push([entity, 'prompt', existingConfig])

      store.updateInputConfig(widget, { height: 300 })

      expect(store.selectedInputs[0][2]).toEqual({ height: 300, width: 240 })
    })

    it('triggers linearData sync watcher', async () => {
      workflowStore.activeWorkflow = createBuilderWorkflow()
      store.selectedInputs.push([entity, 'prompt'])
      await nextTick()

      store.updateInputConfig(widget, { height: 300 })
      await nextTick()

      expect(app.rootGraph.extra.linearData).toEqual({
        inputs: [[entity, 'prompt', { height: 300 }]],
        outputs: []
      })
    })
  })

  describe('removeSelectedInput', () => {
    it('removes the matching input entry only', () => {
      const promptEntity = 'g:1:prompt' as WidgetId
      const stepsEntity = 'g:2:steps' as WidgetId
      const stepsWidget: IBaseWidget = {
        widgetId: stepsEntity,
        name: 'steps',
        type: 'number',
        value: 20,
        options: {},
        y: 0
      }
      store.selectedInputs.push([promptEntity, 'prompt'])
      store.selectedInputs.push([stepsEntity, 'steps'])

      store.removeSelectedInput(stepsWidget)

      expect(store.selectedInputs).toEqual([[promptEntity, 'prompt']])
    })
  })

  describe('autoEnableVueNodes', () => {
    it('enables Vue nodes when entering select mode with them disabled', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      workflowStore.activeWorkflow = createBuilderWorkflow('graph')

      store.enterBuilder()
      await nextTick()

      expect(useSettingStore().setInBackground).toHaveBeenCalledWith(
        'Comfy.VueNodes.Enabled',
        true
      )
    })

    it('does not enable Vue nodes when already enabled', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
      workflowStore.activeWorkflow = createBuilderWorkflow('graph')

      store.enterBuilder()
      await nextTick()

      expect(useSettingStore().setInBackground).not.toHaveBeenCalledWith(
        'Comfy.VueNodes.Enabled',
        expect.anything()
      )
    })

    it('shows popup when Vue nodes are switched on and not dismissed', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      useSettingStore().settingValues[
        'Comfy.AppBuilder.VueNodeSwitchDismissed'
      ] = false
      workflowStore.activeWorkflow = createBuilderWorkflow('graph')

      store.enterBuilder()
      await nextTick()

      expect(store.showVueNodeSwitchPopup).toBe(true)
    })

    it('does not show popup when previously dismissed', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      useSettingStore().settingValues[
        'Comfy.AppBuilder.VueNodeSwitchDismissed'
      ] = true
      workflowStore.activeWorkflow = createBuilderWorkflow('graph')

      store.enterBuilder()
      await nextTick()

      expect(store.showVueNodeSwitchPopup).toBe(false)
    })

    it('does not enable Vue nodes when entering builder:arrange', async () => {
      useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = false
      workflowStore.activeWorkflow = createBuilderWorkflowWithOutputs('app')

      store.enterBuilder()
      await nextTick()

      expect(workflowStore.activeWorkflow.activeMode).toBe('builder:arrange')
      expect(useSettingStore().setInBackground).not.toHaveBeenCalledWith(
        'Comfy.VueNodes.Enabled',
        expect.anything()
      )
    })
  })

  describe('displayViewMode', () => {
    const rafQueue = new Map<number, FrameRequestCallback>()
    let nextHandle: number

    const advanceFrame = () => {
      const callbacks = [...rafQueue.values()]
      rafQueue.clear()
      for (const cb of callbacks) cb(0)
    }

    beforeEach(() => {
      rafQueue.clear()
      nextHandle = 0
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        const handle = ++nextHandle
        rafQueue.set(handle, cb)
        return handle
      })
      vi.stubGlobal('cancelAnimationFrame', (handle: number) => {
        rafQueue.delete(handle)
      })
    })

    it('lags the view mode by two frames so the toggle can animate the switch', async () => {
      workflowStore.activeWorkflow = createBuilderWorkflow('graph')
      await nextTick()
      expect(store.displayViewMode).toBe('graph')

      workflowStore.activeWorkflow.activeMode = 'app'
      await nextTick()

      // The real mode has flipped, but the displayed mode still lags so a toggle
      // that mounts now renders the old order before animating to the new one.
      expect(store.viewMode).toBe('app')
      expect(store.displayViewMode).toBe('graph')

      // First frame only schedules the second; the displayed mode must not move.
      advanceFrame()
      expect(store.displayViewMode).toBe('graph')

      // The second frame is the one that flips the displayed mode.
      advanceFrame()
      expect(store.displayViewMode).toBe('app')
    })

    it('cancels a stale frame chain so a rapid toggle has no transient flash', async () => {
      workflowStore.activeWorkflow = createBuilderWorkflow('graph')
      workflowStore.activeWorkflow.activeMode = 'app'
      await nextTick()
      advanceFrame()

      workflowStore.activeWorkflow.activeMode = 'graph'
      await nextTick()

      // The pending second frame from the first toggle is canceled, so it can
      // no longer flip the displayed mode to 'app' before settling on 'graph'.
      advanceFrame()
      expect(store.displayViewMode).toBe('graph')

      advanceFrame()
      expect(store.displayViewMode).toBe('graph')
    })
  })

  describe('legacy selectedInput tuple migration', () => {
    const rootGraphId = '11111111-1111-4111-8111-111111111111'

    it('migrates legacy `(sourceNodeId, sourceWidgetName)` to the host promoted widget entity id', () => {
      const subgraphInputName = 'Prompt'
      const sourceWidgetName = 'text'

      const subgraph = createTestSubgraph({
        rootGraph: app.rootGraph,
        inputs: [{ name: subgraphInputName, type: 'STRING' }]
      })
      const interior = new LGraphNodeClass('Interior')
      const interiorInput = interior.addInput(subgraphInputName, 'STRING')
      interior.addWidget('string', sourceWidgetName, '', () => undefined)
      interiorInput.widget = { name: sourceWidgetName }
      subgraph.add(interior)
      subgraph.inputNode.slots[0].connect(interiorInput, interior)

      const host = createTestSubgraphNode(subgraph, { id: 5 })
      const rootGraph = app.rootGraph
      rootGraph.add(host)
      host._internalConfigureAfterSlots()

      const promotedEntityId = widgetId(
        rootGraph.id,
        host.id,
        subgraphInputName
      )

      expect(rootGraph.getNodeById(interior.id)).toBeNull()

      const result = store.pruneLinearData({
        inputs: [[interior.id, sourceWidgetName, { height: 120 }]],
        outputs: []
      })

      expect(result.inputs).toEqual([
        [promotedEntityId, subgraphInputName, { height: 120 }]
      ])
    })

    it('keeps a direct root-node widget when its id and name collide with a promoted source', () => {
      const hostId = 5
      const sourceNodeId = 42
      const sourceWidgetName = 'text'
      const rootEntityId =
        `${rootGraphId}:${sourceNodeId}:${sourceWidgetName}` as WidgetId
      const rootNode = nodeWithWidgets(sourceNodeId, [sourceWidgetName])
      const hostWidget = {
        name: 'Prompt',
        sourceNodeId: String(sourceNodeId),
        sourceWidgetName,
        widgetId: `${rootGraphId}:${hostId}:Prompt` as WidgetId
      }
      const hostState = createNodeState({ id: toNodeId(hostId) })
      const hostNode = Object.assign(Object.create(SubgraphNode.prototype), {
        _state: hostState,
        _inputs: [{ name: 'Prompt', _widget: hostWidget }],
        widgets: [hostWidget],
        isSubgraphNode: () => true
      }) as SubgraphNode

      vi.spyOn(app.rootGraph, 'nodes', 'get').mockReturnValue([
        rootNode,
        hostNode
      ])
      vi.spyOn(app.rootGraph, 'getNodeById').mockImplementation(
        (id: SerializedNodeId | null | undefined) =>
          id == sourceNodeId ? rootNode : id == hostId ? hostNode : null
      )

      const result = store.pruneLinearData({
        inputs: [[sourceNodeId, sourceWidgetName, { height: 120 }]],
        outputs: []
      })

      expect(result.inputs).toEqual([
        [rootEntityId, sourceWidgetName, { height: 120 }]
      ])
    })

    it('warns and drops a tuple whose target widget no longer resolves', () => {
      app.rootGraph.clear()

      const result = store.pruneLinearData({
        inputs: [[42, 'widget-name', { height: 42 }]],
        outputs: []
      })

      expect(result.inputs).toEqual([])
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('legacy selectedInput tuple'),
        expect.objectContaining({
          storedId: 42,
          widgetName: 'widget-name'
        })
      )
    })

    it('migrates legacy `hostLocator:subgraphInputName` tuples to entity-id form', () => {
      const hostId = 5
      const hostLocator = `${rootGraphId}:${hostId}`
      const promotedEntityId =
        `${rootGraphId}:${hostId}:subgraph_input_name` as WidgetId
      const hostNode = fromAny<LGraphNode, unknown>({
        id: hostId,
        isSubgraphNode: () => true,
        widgets: [{ name: 'subgraph_input_name', widgetId: promotedEntityId }]
      })
      vi.spyOn(app.rootGraph, 'nodes', 'get').mockReturnValue([hostNode])
      vi.spyOn(app.rootGraph, 'getNodeById').mockImplementation(
        (id: SerializedNodeId | null | undefined) =>
          id == hostId ? hostNode : null
      )

      const result = store.pruneLinearData({
        inputs: [[hostLocator, 'subgraph_input_name']],
        outputs: []
      })

      expect(result.inputs).toEqual([[promotedEntityId, 'subgraph_input_name']])
      expect(console.warn).not.toHaveBeenCalled()
    })
  })
})
