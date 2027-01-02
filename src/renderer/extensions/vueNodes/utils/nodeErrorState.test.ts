import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick } from 'vue'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import {
  createBoundaryLinkedSubgraph,
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { GraphDiagnostics } from '@/platform/execution/diagnostics/graphDiagnostics'
import { useSettingStore } from '@/platform/settings/settingStore'
import { createMissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/__fixtures__/promotedMedia'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { app } from '@/scripts/app'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import {
  nodeError,
  runtimeError,
  validationError,
} from '@/utils/__tests__/nodeErrorHelpers'

import { getNodeErrorSeverity, needsOnlyMissingInput } from './nodeErrorState'

describe('Vue node error severity', () => {
  let rootGraph: LGraph
  let rootId: RootGraphId
  let diagnostics: GraphDiagnostics
  let node: LGraphNode

  beforeEach(() => {
    rootGraph = createTestRootGraph()
    rootId = toRootGraphId(rootGraph.id)
    diagnostics = useExecutionErrorStore().diagnosticsFor(rootGraph)
    node = new LGraphNode('Loader')
    node.id = toNodeId(1)
    rootGraph.add(node)
    vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(rootGraph)
    vi.spyOn(app, 'rootGraph', 'get').mockReturnValue(rootGraph)
    vi.spyOn(app, 'isGraphReady', 'get').mockReturnValue(true)
    const settings = useSettingStore().settingValues
    settings['Comfy.RightSidePanel.ShowErrorsTab'] = false
    settings['Comfy.ErrorSystem.ShowMissingNodes'] = true
    settings['Comfy.ErrorSystem.ShowMissingModels'] = true
    settings['Comfy.Workflow.ShowMissingMediaWarning'] = true
  })

  it.for([
    {
      kind: 'node',
      seed: () =>
        useMissingNodesErrorStore().setMissingNodeTypes(rootId, [
          { type: 'MissingNode', nodeId: 1 },
        ]),
    },
    {
      kind: 'model',
      seed: () =>
        useMissingModelStore().setMissingModels(rootId, [
          {
            nodeId: createNodeExecutionId([1]),
            nodeType: 'Loader',
            widgetName: 'ckpt_name',
            name: 'missing.safetensors',
            directory: 'checkpoints',
            isAssetSupported: false,
            isMissing: true,
          },
        ]),
    },
    {
      kind: 'media',
      seed: () =>
        useMissingMediaStore().setMissingMedia(rootId, [
          createMissingMediaCandidate([toNodeId(1)], { isMissing: true }),
        ]),
    },
  ])('shows a missing $kind as a warning', ({ seed }) => {
    seed()
    expect(getNodeErrorSeverity(node._state, diagnostics, node)).toBe('missing')
  })

  describe('needs only a missing input', () => {
    function missInput() {
      useMissingMediaStore().setMissingMedia(rootId, [
        createMissingMediaCandidate([toNodeId(1)], { isMissing: true }),
      ])
    }

    function missModel() {
      useMissingModelStore().setMissingModels(rootId, [
        {
          nodeId: createNodeExecutionId([1]),
          nodeType: 'Loader',
          widgetName: 'ckpt_name',
          name: 'missing.safetensors',
          directory: 'checkpoints',
          isAssetSupported: false,
          isMissing: true,
        },
      ])
    }

    it.for([
      { name: 'no issue', seed: () => {}, expected: false },
      { name: 'a missing input', seed: missInput, expected: true },
      { name: 'a missing model', seed: missModel, expected: false },
      {
        name: 'a missing input and a missing model',
        seed: () => {
          missInput()
          missModel()
        },
        expected: false,
      },
      {
        name: 'a missing input and a blocking error',
        seed: () => {
          missInput()
          useExecutionErrorStore().recordNodeErrors(rootId, {
            '1': nodeError([
              validationError('required_input_missing', 'positive'),
            ]),
          })
        },
        expected: false,
      },
    ])('is $expected with $name', ({ seed, expected }) => {
      seed()
      expect(needsOnlyMissingInput(node._state, diagnostics, node)).toBe(
        expected,
      )
    })
  })

  it('flags only the node in the root graph that recorded the error', () => {
    const otherRoot = createTestRootGraph()
    const otherNode = new LGraphNode('Loader')
    otherNode.id = toNodeId(1)
    otherRoot.add(otherNode)
    useExecutionErrorStore().recordNodeErrors(rootId, {
      '1': nodeError([validationError('required_input_missing', 'positive')]),
    })

    expect([
      getNodeErrorSeverity(node._state, diagnostics, node),
      getNodeErrorSeverity(
        otherNode._state,
        useExecutionErrorStore().diagnosticsFor(otherRoot),
        otherNode,
      ),
    ]).toEqual(['error', 'none'])
  })

  it('keeps an absorbed model error amber, prioritizes unrelated errors, and clears after resolution', async () => {
    const models = useMissingModelStore()
    const errors = useExecutionErrorStore()
    const candidate = {
      nodeId: createNodeExecutionId([1]),
      nodeType: 'Loader',
      widgetName: 'ckpt_name',
      name: 'missing.safetensors',
      directory: 'checkpoints',
      isAssetSupported: false,
      isMissing: true,
    }
    models.setMissingModels(rootId, [candidate])
    const absorbed = validationError('value_not_in_list', 'ckpt_name')
    errors.recordNodeErrors(rootId, { '1': nodeError([absorbed]) })
    const severity = computed(() =>
      getNodeErrorSeverity(node._state, diagnostics, node),
    )
    expect(severity.value).toBe('missing')

    errors.recordNodeErrors(rootId, {
      '1': nodeError([absorbed]),
      '2': nodeError([validationError('required_input_missing', 'positive')]),
    })
    expect(severity.value).toBe('missing')

    errors.recordNodeErrors(rootId, {
      '1': nodeError([
        absorbed,
        validationError('required_input_missing', 'positive'),
      ]),
    })
    expect(severity.value).toBe('error')

    errors.recordNodeErrors(rootId, { '1': nodeError([absorbed]) })
    expect(severity.value).toBe('missing')
    models.setMissingModels(rootId, [])
    await nextTick()
    expect(severity.value).toBe('none')
  })

  it.for([
    { name: 'unverified', isMissing: undefined, visible: true },
    { name: 'hidden', isMissing: true, visible: false },
  ])(
    'does not absorb a backend error with an $name candidate',
    ({ isMissing, visible }) => {
      useSettingStore().settingValues['Comfy.ErrorSystem.ShowMissingModels'] =
        visible
      useMissingModelStore().setMissingModels(rootId, [
        {
          nodeId: createNodeExecutionId([1]),
          nodeType: 'Loader',
          widgetName: 'ckpt_name',
          name: 'missing.safetensors',
          directory: 'checkpoints',
          isAssetSupported: false,
          isMissing,
        },
      ])
      useExecutionErrorStore().recordNodeErrors(rootId, {
        '1': nodeError([validationError('value_not_in_list', 'ckpt_name')]),
      })
      expect(getNodeErrorSeverity(node._state, diagnostics, node)).toBe('error')
    },
  )

  it('aggregates nested errors into their ancestors without marking sibling containers', () => {
    const subgraph = createTestSubgraph({ rootGraph })
    const host = createTestSubgraphNode(subgraph, { id: 10 })
    rootGraph.add(host)
    const nested = createTestSubgraph({ rootGraph })
    const nestedHost = createTestSubgraphNode(nested, {
      parentGraph: subgraph,
      id: 20,
    })
    subgraph.add(nestedHost)
    const other = createTestSubgraphNode(createTestSubgraph({ rootGraph }), {
      id: 100,
    })
    rootGraph.add(other)
    useMissingNodesErrorStore().setMissingNodeTypes(rootId, [
      { type: 'MissingNode', nodeId: '10:20:30' },
    ])
    expect(getNodeErrorSeverity(host._state, diagnostics, host)).toBe('missing')
    useExecutionErrorStore().recordNodeErrors(rootId, {
      '10:20:30': nodeError([
        validationError('required_input_missing', 'positive'),
      ]),
    })
    expect([
      getNodeErrorSeverity(host._state, diagnostics, host),
      getNodeErrorSeverity(nestedHost._state, diagnostics, nestedHost),
      getNodeErrorSeverity(other._state, diagnostics, other),
    ]).toEqual(['error', 'error', 'none'])
  })

  it('marks a warned node and its host as warnings, below errors', () => {
    const subgraph = createTestSubgraph({ rootGraph })
    const host = createTestSubgraphNode(subgraph, { id: 10 })
    rootGraph.add(host)
    const errors = useExecutionErrorStore()
    errors.recordNodeWarning('job-1', '1', 'Falling back to CPU')
    errors.recordNodeWarning('job-1', '10:30', 'Low VRAM')
    errors.showNodeWarningsOfJob(rootId, 'job-1')

    expect([
      getNodeErrorSeverity(node._state, diagnostics, node),
      getNodeErrorSeverity(host._state, diagnostics, host),
    ]).toEqual(['warning', 'warning'])

    errors.recordExecutionError(rootId, runtimeError('1'))
    expect(getNodeErrorSeverity(node._state, diagnostics, node)).toBe('error')
  })

  it('keeps a lifted media validation error absorbed at its host', () => {
    const { host, interior } = createBoundaryLinkedSubgraph({
      rootGraph,
      hostId: 12,
      interiorId: 5,
      inputName: 'image',
      boundaryName: 'renamed_image',
    })
    useMissingMediaStore().setMissingMedia(rootId, [
      createMissingMediaCandidate([toNodeId(12), toNodeId(5)], {
        isMissing: true,
      }),
    ])
    const errors = useExecutionErrorStore()
    errors.recordNodeErrors(rootId, {
      '12:5': nodeError([validationError('value_not_in_list', 'image')]),
    })
    expect(getNodeErrorSeverity(host._state, diagnostics, host)).toBe('missing')
    errors.recordExecutionError(rootId, runtimeError('12:5'))
    expect(getNodeErrorSeverity(host._state, diagnostics, host)).toBe('error')
    expect(getNodeErrorSeverity(interior._state, diagnostics, interior)).toBe(
      'error',
    )
    expect(getNodeErrorSeverity(node._state, diagnostics, node)).toBe('none')
  })
})
