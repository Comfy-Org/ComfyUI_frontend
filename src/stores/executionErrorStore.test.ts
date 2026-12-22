import {
  toOwningGraphId,
  toRootGraphId,
} from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import {
  createNodeExecutionId,
  createNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import { releaseRootGraph } from '@/core/graph/rootGraphRelease'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createBoundaryLinkedSubgraph,
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { app } from '@/scripts/app'
import { useDialogStore } from '@/stores/dialogStore'
import {
  nodeError,
  runtimeError,
  validationError,
} from '@/utils/__tests__/nodeErrorHelpers'

beforeEach(() => {
  const settings = useSettingStore().settingValues
  settings['Comfy.RightSidePanel.ShowErrorsTab'] = false
  settings['Comfy.ErrorSystem.ShowMissingNodes'] = true
  settings['Comfy.ErrorSystem.ShowMissingModels'] = true
  settings['Comfy.Workflow.ShowMissingMediaWarning'] = true
})

vi.mock(import('@/i18n'))

import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { createMissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/__fixtures__/promotedMedia'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'

import { useExecutionErrorStore } from './executionErrorStore'

function showAsAppRoot(rootGraph: LGraph) {
  vi.spyOn(app, 'rootGraphOrUndefined', 'get').mockReturnValue(rootGraph)
}

function openInBackgroundWorkflow(rootGraph: LGraph) {
  const workflowStore = useWorkflowStore()
  const workflow = workflowStore.createTemporary('background.json')
  workflow.adoptGraph(rootGraph)
  workflowStore.openWorkflowsInBackground({ right: [workflow.path] })
}

function rootIdOf(rootGraph: LGraph): RootGraphId {
  return toRootGraphId(rootGraph.id)
}

function createRoot() {
  const graph = createTestRootGraph()
  return { graph, id: rootIdOf(graph) }
}

function missingModel(nodeId = '1') {
  return {
    name: 'model.safetensors',
    nodeId: toNodeId(nodeId),
    nodeType: 'Loader',
    widgetName: 'ckpt',
    isMissing: true,
    isAssetSupported: false,
  }
}

function missingMedia(nodeId = '1') {
  return {
    name: 'photo.png',
    nodeId: toNodeId(nodeId),
    nodeType: 'LoadImage',
    widgetName: 'image',
    mediaType: 'image' as const,
    isMissing: true,
  }
}

type Store = ReturnType<typeof useExecutionErrorStore>

const promptFailure = {
  type: 'execution',
  message: 'prompt failed',
  details: '',
}

describe('executionErrorStore — node error operations', () => {
  describe('clearSimpleNodeErrors', () => {
    it('does nothing if the root graph has no node errors', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, null)

      store.clearSimpleNodeErrors(
        graph,
        createNodeExecutionId([toNodeId(123)]),
        'widgetName',
      )

      expect(store.nodeErrorsFor(id)).toBeNull()
    })

    it('clears entirely if there are only simple errors for the same slot', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [validationError('value_bigger_than_max', 'testSlot')],
          'TestNode',
        ),
      })

      store.clearSimpleNodeErrors(
        graph,
        createNodeExecutionId([toNodeId(123)]),
        'testSlot',
      )

      expect(store.nodeErrorsFor(id)).toBeNull()
    })

    it('clears only the specific slot errors, leaving other errors alone', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [
            validationError('value_bigger_than_max', 'testSlot'),
            validationError('required_input_missing', 'otherSlot'),
          ],
          'TestNode',
        ),
      })

      store.clearSimpleNodeErrors(
        graph,
        createNodeExecutionId([toNodeId(123)]),
        'testSlot',
      )

      const remaining = store.nodeErrorsFor(id)
      expect(remaining?.['123'].errors).toHaveLength(1)
      expect(remaining?.['123'].errors[0].extra_info?.input_name).toBe(
        'otherSlot',
      )
    })

    it('does nothing if executionId is not found in the node errors', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [validationError('value_bigger_than_max', 'testSlot')],
          'TestNode',
        ),
      })

      store.clearSimpleNodeErrors(
        graph,
        createNodeExecutionId([toNodeId(999)]),
        'testSlot',
      )

      expect(store.nodeErrorsFor(id)?.['123'].errors).toHaveLength(1)
    })

    it('preserves complex errors when slot has both simple and complex errors', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [
            validationError('value_bigger_than_max', 'testSlot'),
            validationError('exception_type', 'testSlot'),
          ],
          'TestNode',
        ),
      })

      store.clearSimpleNodeErrors(
        graph,
        createNodeExecutionId([toNodeId(123)]),
        'testSlot',
      )

      expect(store.nodeErrorsFor(id)?.['123'].errors).toHaveLength(2)
    })

    it('clears one node while preserving another in multi-node errors', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [validationError('value_bigger_than_max', 'steps')],
          'KSampler',
        ),
        '456': nodeError(
          [validationError('exception_type', 'model')],
          'LoadModel',
        ),
      })

      store.clearSimpleNodeErrors(
        graph,
        createNodeExecutionId([toNodeId(123)]),
        'steps',
      )

      expect(store.nodeErrorsFor(id)?.['123']).toBeUndefined()
      expect(store.nodeErrorsFor(id)?.['456'].errors).toHaveLength(1)
    })

    it('clears entire node when no slotName and all errors are simple', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [
            validationError('value_bigger_than_max', 'steps'),
            validationError('required_input_missing', 'model'),
          ],
          'TestNode',
        ),
      })

      store.clearSimpleNodeErrors(graph, createNodeExecutionId([toNodeId(123)]))

      expect(store.nodeErrorsFor(id)).toBeNull()
    })

    it('does not clear when no slotName and some errors are not simple', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [
            validationError('value_bigger_than_max', 'steps'),
            validationError('exception_type', 'model'),
          ],
          'TestNode',
        ),
      })

      store.clearSimpleNodeErrors(graph, createNodeExecutionId([toNodeId(123)]))

      expect(store.nodeErrorsFor(id)?.['123'].errors).toHaveLength(2)
    })

    it('does not clear if the error is not simple', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [validationError('exception_type', 'testSlot')],
          'TestNode',
        ),
      })

      store.clearSimpleNodeErrors(
        graph,
        createNodeExecutionId([toNodeId(123)]),
        'testSlot',
      )

      expect(store.nodeErrorsFor(id)?.['123'].errors).toHaveLength(1)
    })

    it('clears a lifted host slot error from the raw interior record', () => {
      const { rootGraph } = createBoundaryLinkedSubgraph()
      showAsAppRoot(rootGraph)
      const id = rootIdOf(rootGraph)

      const store = useExecutionErrorStore()
      store.recordNodeErrors(id, {
        '12:5': nodeError([
          validationError('required_input_missing', 'seed_input'),
        ]),
      })

      const diagnostics = store.diagnosticsFor(rootGraph)
      expect(diagnostics.surfacedNodeErrors).toHaveProperty('12')

      store.clearSimpleNodeErrors(
        rootGraph,
        createNodeExecutionId([toNodeId(12)]),
        'seed',
      )

      expect(store.nodeErrorsFor(id)).toBeNull()
      expect(diagnostics.surfacedNodeErrors).toBeNull()
    })

    it('does not clear lifted host slot errors when the raw error is not simple', () => {
      const { rootGraph } = createBoundaryLinkedSubgraph()
      showAsAppRoot(rootGraph)
      const id = rootIdOf(rootGraph)

      const store = useExecutionErrorStore()
      store.recordNodeErrors(id, {
        '12:5': nodeError([
          validationError(
            'custom_validation_failed',
            'seed_input',
            {},
            'Custom validation failed',
          ),
        ]),
      })

      expect(store.diagnosticsFor(rootGraph).surfacedNodeErrors).toHaveProperty(
        '12',
      )

      store.clearSimpleNodeErrors(
        rootGraph,
        createNodeExecutionId([toNodeId(12)]),
        'seed',
      )

      expect(store.nodeErrorsFor(id)).toHaveProperty('12:5')
      expect(store.nodeErrorsFor(id)?.['12:5'].errors).toHaveLength(1)
    })

    it('clears a nested lifted error fixed at an intermediate host level', () => {
      const rootGraph = createTestRootGraph()
      const outerSubgraph = createTestSubgraph({
        rootGraph,
        inputs: [{ name: 'seed', type: '*' }],
      })
      const outerHost = createTestSubgraphNode(outerSubgraph, { id: 1 })
      rootGraph.add(outerHost)

      const middleSubgraph = createTestSubgraph({
        rootGraph,
        inputs: [{ name: 'seed', type: '*' }],
      })
      const middleHost = createTestSubgraphNode(middleSubgraph, {
        id: 2,
        parentGraph: outerSubgraph,
      })
      outerSubgraph.add(middleHost)
      outerSubgraph.inputNode.slots[0].connect(middleHost.inputs[0], middleHost)

      const leaf = new LGraphNode('LeafNode')
      leaf.id = toNodeId(3)
      const leafInput = leaf.addInput('seed_input', '*')
      middleSubgraph.add(leaf)
      middleSubgraph.inputNode.slots[0].connect(leafInput, leaf)
      showAsAppRoot(rootGraph)
      const id = rootIdOf(rootGraph)

      const store = useExecutionErrorStore()
      store.recordNodeErrors(id, {
        '1:2:3': nodeError([
          validationError('required_input_missing', 'seed_input'),
        ]),
      })

      const diagnostics = store.diagnosticsFor(rootGraph)
      expect(diagnostics.surfacedNodeErrors).toHaveProperty('1')

      store.clearSimpleNodeErrors(
        rootGraph,
        createNodeExecutionId([toNodeId(1), toNodeId(2)]),
        'seed',
      )

      expect(
        store.nodeErrorsFor(id),
        'a fix at the intermediate host clears the raw interior error',
      ).toBeNull()
      expect(diagnostics.surfacedNodeErrors).toBeNull()
    })
  })

  describe('clearWidgetRelatedErrors', () => {
    it('clears error if value is valid (isValueStillOutOfRange is false)', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [validationError('value_bigger_than_max', 'testWidget')],
          'TestNode',
        ),
      })

      store.clearWidgetRelatedErrors({
        rootGraph: graph,
        executionId: createNodeExecutionId([toNodeId(123)]),
        errorInputName: 'testWidget',
        widgetName: 'testWidget',
        newValue: 5,
        bounds: { max: 10 },
      })

      expect(store.nodeErrorsFor(id)).toBeNull()
    })

    it('optimistically clears value_not_in_list error for string combo values', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [validationError('value_not_in_list', 'sampler')],
          'KSampler',
        ),
      })

      store.clearWidgetRelatedErrors({
        rootGraph: graph,
        executionId: createNodeExecutionId([toNodeId(123)]),
        errorInputName: 'sampler',
        widgetName: 'sampler',
        newValue: 'euler_a',
      })

      expect(store.nodeErrorsFor(id)).toBeNull()
    })

    it('does not clear error if value is still out of range', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError(
          [validationError('value_bigger_than_max', 'testWidget')],
          'TestNode',
        ),
      })

      store.clearWidgetRelatedErrors({
        rootGraph: graph,
        executionId: createNodeExecutionId([toNodeId(123)]),
        errorInputName: 'testWidget',
        widgetName: 'testWidget',
        newValue: 15,
        bounds: { max: 10 },
      })

      expect(store.nodeErrorsFor(id)).not.toBeNull()
      expect(store.nodeErrorsFor(id)?.['123'].errors).toHaveLength(1)
    })

    it('validates the base target against live widget bounds, not recorded ones', () => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      store.recordNodeErrors(id, {
        '123': nodeError([
          validationError('value_bigger_than_max', 'testWidget', {
            input_config: ['INT', { max: 100 }],
          }),
        ]),
      })

      store.clearWidgetRelatedErrors({
        rootGraph: graph,
        executionId: createNodeExecutionId([toNodeId(123)]),
        errorInputName: 'testWidget',
        widgetName: 'testWidget',
        newValue: 150,
        bounds: { max: 200 },
      })

      expect(
        store.nodeErrorsFor(id),
        'a value within the refreshed widget bounds clears despite stale recorded bounds',
      ).toBeNull()
    })

    it('does not clear lifted range errors until the host value is in range', () => {
      const { rootGraph } = createBoundaryLinkedSubgraph()
      showAsAppRoot(rootGraph)
      const id = rootIdOf(rootGraph)

      const store = useExecutionErrorStore()
      store.recordNodeErrors(id, {
        '12:5': nodeError([
          validationError(
            'value_bigger_than_max',
            'seed_input',
            {},
            'Too high',
          ),
        ]),
      })

      expect(store.diagnosticsFor(rootGraph).surfacedNodeErrors).toHaveProperty(
        '12',
      )

      store.clearWidgetRelatedErrors({
        rootGraph,
        executionId: createNodeExecutionId([toNodeId(12)]),
        errorInputName: 'seed',
        widgetName: 'seed',
        newValue: 200,
        bounds: { max: 100 },
      })

      expect(store.nodeErrorsFor(id)).toHaveProperty('12:5')
      expect(store.nodeErrorsFor(id)?.['12:5'].errors).toHaveLength(1)

      store.clearWidgetRelatedErrors({
        rootGraph,
        executionId: createNodeExecutionId([toNodeId(12)]),
        errorInputName: 'seed',
        widgetName: 'seed',
        newValue: 50,
        bounds: { max: 100 },
      })

      expect(store.nodeErrorsFor(id)).toBeNull()
    })

    it('clears fan-out lifted targets per their own recorded bounds', () => {
      const { rootGraph, subgraph } = createBoundaryLinkedSubgraph()
      const second = new LGraphNode('SecondInterior')
      second.id = toNodeId(7)
      const secondInput = second.addInput('other_input', '*')
      subgraph.add(second)
      subgraph.inputNode.slots[0].connect(secondInput, second)
      showAsAppRoot(rootGraph)
      const id = rootIdOf(rootGraph)

      const store = useExecutionErrorStore()
      store.recordNodeErrors(id, {
        '12:5': nodeError([
          validationError('value_bigger_than_max', 'seed_input', {
            input_config: ['INT', { max: 100 }],
          }),
        ]),
        '12:7': nodeError([
          validationError('value_bigger_than_max', 'other_input', {
            input_config: ['INT', { max: 50 }],
          }),
        ]),
      })

      expect(
        store.diagnosticsFor(rootGraph).surfacedNodeErrors?.['12'].errors,
      ).toHaveLength(2)

      store.clearWidgetRelatedErrors({
        rootGraph,
        executionId: createNodeExecutionId([toNodeId(12)]),
        errorInputName: 'seed',
        widgetName: 'seed',
        newValue: 75,
        bounds: { max: 100 },
      })

      expect(
        store.nodeErrorsFor(id)?.['12:5'],
        'the target whose max=100 is satisfied by 75 clears',
      ).toBeUndefined()
      expect(
        store.nodeErrorsFor(id)?.['12:7'].errors,
        'the target whose max=50 is still violated by 75 stays',
      ).toHaveLength(1)
    })
  })

  describe('surfacedNodeErrors', () => {
    it('derives boundary-lifted errors while preserving the raw record', () => {
      const { rootGraph, host } = createBoundaryLinkedSubgraph()
      showAsAppRoot(rootGraph)
      const id = rootIdOf(rootGraph)

      const store = useExecutionErrorStore()
      store.recordNodeErrors(id, {
        '12:5': nodeError([
          validationError('required_input_missing', 'seed_input'),
        ]),
      })

      const diagnostics = store.diagnosticsFor(rootGraph)
      const hostLocatorId = createNodeLocatorId(null, toNodeId(12))

      expect(store.nodeErrorsFor(id)).toHaveProperty('12:5')
      expect(diagnostics.surfacedNodeErrors).toHaveProperty('12')
      expect(
        diagnostics.surfacedNodeErrors?.['12'].errors[0].extra_info,
      ).toMatchObject({
        input_name: 'seed',
        source_execution_id: '12:5',
        source_input_name: 'seed_input',
      })
      expect(diagnostics.getNodeErrors(hostLocatorId)?.class_type).toBe(
        host.title,
      )
      expect(diagnostics.allErrorExecutionIds).toEqual(['12'])
      expect(diagnostics.errorNodeIdsIn(toOwningGraphId(rootGraph.id))).toEqual(
        new Set(['12']),
      )
    })
  })
})

describe.for([
  {
    kind: 'models',
    surface: (
      store: Store,
      id: RootGraphId,
      empty: boolean,
      options?: { silent?: boolean },
    ) => store.surfaceMissingModels(id, empty ? [] : [missingModel()], options),
  },
  {
    kind: 'media',
    surface: (
      store: Store,
      id: RootGraphId,
      empty: boolean,
      options?: { silent?: boolean },
    ) => store.surfaceMissingMedia(id, empty ? [] : [missingMedia()], options),
  },
])('surfaceMissing $kind — silent option', ({ surface }) => {
  beforeEach(() => {
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true
  })

  it.for([
    { label: 'silent is not specified', options: undefined, opens: true },
    { label: 'silent is false', options: { silent: false }, opens: true },
    { label: 'silent is true', options: { silent: true }, opens: false },
  ])(
    'opens the graph error overlay: $opens when $label',
    ({ options, opens }) => {
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      useCanvasStore().currentGraph = graph

      surface(store, id, false, options)

      expect(useErrorOverlayStore().isErrorOverlayOpenFor(id)).toBe(opens)
    },
  )

  it('does NOT open error overlay for empty candidates even without silent', () => {
    const store = useExecutionErrorStore()
    const { graph, id } = createRoot()
    useCanvasStore().currentGraph = graph

    surface(store, id, true)

    expect(useErrorOverlayStore().isErrorOverlayOpenFor(id)).toBe(false)
  })

  it('keeps a silent scan in Issues after the overlay becomes warning-only', () => {
    const store = useExecutionErrorStore()
    const { graph, id } = createRoot()
    useCanvasStore().currentGraph = graph
    store.recordNodeWarning('job', '2', 'Using fallback')
    store.showNodeWarningsOfJob(id, 'job')
    store.recordNodeErrors(id, {
      '1': nodeError([validationError('required_input_missing', 'input')]),
    })
    useErrorOverlayStore().showErrorOverlay(id)
    expect(store.isErrorOverlayOpenFor(id)).toBe(true)

    store.clearSimpleNodeErrors(graph, createNodeExecutionId([toNodeId(1)]))
    expect(store.isErrorOverlayOpenFor(id)).toBe(false)

    surface(store, id, false, { silent: true })

    expect(store.diagnosticsFor(graph).hasNonWarningIssue).toBe(true)
    expect(store.isErrorOverlayOpenFor(id)).toBe(false)
  })
})

describe('per-kind visibility', () => {
  it.for([
    {
      kind: 'models',
      settingId: 'Comfy.ErrorSystem.ShowMissingModels',
      surface: (store: Store, id: RootGraphId) =>
        store.surfaceMissingModels(id, [missingModel()]),
      rawCount: (id: RootGraphId) =>
        useMissingModelStore().missingModelCandidatesFor(id)?.length,
    },
    {
      kind: 'media',
      settingId: 'Comfy.Workflow.ShowMissingMediaWarning',
      surface: (store: Store, id: RootGraphId) =>
        store.surfaceMissingMedia(id, [missingMedia()]),
      rawCount: (id: RootGraphId) =>
        useMissingMediaStore().missingMediaCandidatesFor(id)?.length,
    },
  ] as const)(
    'restores missing $kind visibility without rescanning',
    async ({ settingId, surface, rawCount }) => {
      useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
        true
      useSettingStore().settingValues[settingId] = false
      const store = useExecutionErrorStore()
      const { graph, id } = createRoot()
      const diagnostics = store.diagnosticsFor(graph)

      surface(store, id)

      expect(rawCount(id)).toBe(1)
      expect(useErrorOverlayStore().isErrorOverlayOpenFor(id)).toBe(false)
      expect(diagnostics.hasMissingError).toBe(false)

      useSettingStore().settingValues[settingId] = true
      await nextTick()

      expect(rawCount(id)).toBe(1)
      expect(diagnostics.hasMissingError).toBe(true)
    },
  )
})

describe('surfaceNodeErrors', () => {
  const nodeErrors = {
    '9': nodeError(
      [validationError('required_input_missing', 'images')],
      'SaveImage',
    ),
  }

  beforeEach(() => {
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true
  })

  it('records the errors and opens the overlay for the run graph', () => {
    const store = useExecutionErrorStore()
    const { graph, id } = createRoot()
    useCanvasStore().currentGraph = graph

    store.surfaceNodeErrors(id, nodeErrors, 'job-1')

    expect(store.nodeErrorsFor(id)).toEqual(nodeErrors)
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(id)).toBe(true)
  })
})

describe('background root graphs', () => {
  const nodeErrors = {
    '9': nodeError([validationError('required_input_missing', 'images')]),
  }

  it.for([
    {
      label: 'surfaceNodeErrors',
      surface: (store: Store, id: RootGraphId) =>
        store.surfaceNodeErrors(id, nodeErrors, 'job-b'),
    },
    {
      label: 'surfaceMissingModels',
      surface: (store: Store, id: RootGraphId) =>
        store.surfaceMissingModels(id, [missingModel()]),
    },
    {
      label: 'surfaceMissingMedia',
      surface: (store: Store, id: RootGraphId) =>
        store.surfaceMissingMedia(id, [missingMedia()]),
    },
  ])(
    "$label for a background graph keeps the viewed graph's overlay",
    ({ surface }) => {
      useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
        true
      const store = useExecutionErrorStore()
      const viewed = createRoot()
      const background = createRoot()
      useCanvasStore().currentGraph = viewed.graph
      useErrorOverlayStore().showErrorOverlay(viewed.id)

      surface(store, background.id)

      expect(useErrorOverlayStore().isErrorOverlayOpenFor(viewed.id)).toBe(true)
      expect(useErrorOverlayStore().isErrorOverlayOpenFor(background.id)).toBe(
        false,
      )
    },
  )
})

describe('recordNodeErrors', () => {
  it.for([
    { label: 'an empty error record', record: {} },
    { label: 'a null error record', record: null },
  ])('normalizes $label to null', ({ record }) => {
    const store = useExecutionErrorStore()
    const { id } = createRoot()

    store.recordNodeErrors(id, record)

    expect(store.nodeErrorsFor(id)).toBeNull()
  })
})

describe('recordSubmissionNodeErrors', () => {
  const errors = {
    '1': nodeError([validationError('required_input_missing', 'model')]),
  }

  it.for([
    { label: 'the same job', jobId: 'job-1', kept: true },
    { label: 'a different job', jobId: 'job-2', kept: false },
    { label: 'no job', jobId: undefined, kept: false },
  ])(
    'an empty acceptance for $label keeps recorded errors: $kept',
    ({ jobId, kept }) => {
      const store = useExecutionErrorStore()
      const { id } = createRoot()
      store.recordNodeErrors(id, errors, 'job-1')

      store.recordSubmissionNodeErrors(id, {}, jobId)

      expect(store.nodeErrorsFor(id)).toEqual(kept ? errors : null)
    },
  )

  it("an empty acceptance keeps errors of the job that replaced an earlier job's", () => {
    const store = useExecutionErrorStore()
    const { id } = createRoot()
    const later = {
      '2': nodeError([validationError('required_input_missing', 'cfg')]),
    }
    store.recordNodeErrors(id, errors, 'job-1')
    store.recordNodeErrors(id, later, 'job-2')

    store.recordSubmissionNodeErrors(id, {}, 'job-2')

    expect(store.nodeErrorsFor(id)).toEqual(later)
  })
})

describe('submission refusal outlives earlier jobs', () => {
  const jobSubmittedAt = 100

  it.for([
    {
      label: 'clearExecutionStartErrors',
      clear: (store: Store, id: RootGraphId, submittedAt: number) =>
        store.clearExecutionStartErrors(id, submittedAt),
    },
    {
      label: 'clearPromptError',
      clear: (store: Store, id: RootGraphId, submittedAt: number) =>
        store.clearPromptError(id, submittedAt),
    },
  ])('$label keeps a refusal recorded after the job', ({ clear }) => {
    vi.spyOn(performance, 'now').mockReturnValue(jobSubmittedAt + 100)
    const store = useExecutionErrorStore()
    const { id } = createRoot()
    store.recordSubmissionRefusal(id, promptFailure)

    clear(store, id, jobSubmittedAt)
    expect(store.promptErrorFor(id)).toEqual(promptFailure)

    clear(store, id, jobSubmittedAt + 200)
    expect(
      store.promptErrorFor(id),
      'a job submitted after the refusal clears it',
    ).toBeNull()
  })

  it('clears a prompt error not recorded as a refusal', () => {
    vi.spyOn(performance, 'now').mockReturnValue(jobSubmittedAt + 100)
    const store = useExecutionErrorStore()
    const { id } = createRoot()
    store.recordPromptError(id, promptFailure)

    store.clearPromptError(id, jobSubmittedAt)

    expect(store.promptErrorFor(id)).toBeNull()
  })

  it('keeps the overlay open while the refusal survives an execution start', () => {
    vi.spyOn(performance, 'now').mockReturnValue(jobSubmittedAt + 100)
    const store = useExecutionErrorStore()
    const { id } = createRoot()
    store.recordExecutionError(id, runtimeError('1'))
    store.recordSubmissionRefusal(id, promptFailure)
    useErrorOverlayStore().showErrorOverlay(id)

    store.clearExecutionStartErrors(id, jobSubmittedAt)

    expect(store.executionErrorFor(id)).toBeNull()
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(id)).toBe(true)
  })
})

describe('hasMissingError', () => {
  it.for([
    {
      type: 'nodes',
      seedMissingError: (id: RootGraphId) => {
        useMissingNodesErrorStore().setMissingNodeTypes(id, [
          { type: 'TestNode', hint: '' },
        ])
      },
    },
    {
      type: 'models',
      seedMissingError: (id: RootGraphId) => {
        useMissingModelStore().setMissingModels(id, [missingModel()])
      },
    },
    {
      type: 'media',
      seedMissingError: (id: RootGraphId) => {
        useMissingMediaStore().setMissingMedia(id, [missingMedia()])
      },
    },
  ])('includes missing $type', ({ seedMissingError }) => {
    const executionErrorStore = useExecutionErrorStore()
    const { graph, id } = createRoot()
    const diagnostics = executionErrorStore.diagnosticsFor(graph)

    expect(diagnostics.hasMissingError).toBe(false)

    seedMissingError(id)

    expect(diagnostics.hasMissingError).toBe(true)
  })

  it('returns false when only node validation errors exist', () => {
    const executionErrorStore = useExecutionErrorStore()
    const { graph, id } = createRoot()
    executionErrorStore.recordNodeErrors(id, {
      '1': nodeError([validationError('required_input_missing', 'input')]),
    })

    expect(executionErrorStore.diagnosticsFor(graph).hasMissingError).toBe(
      false,
    )
  })
})

it('opens the runtime error dialog with details when the Issues tab is disabled', () => {
  useExecutionErrorStore()
  const { graph, id } = createRoot()
  useCanvasStore().currentGraph = graph
  useErrorOverlayStore().showExecutionError(id, {
    prompt_id: 'test',
    timestamp: 0,
    node_id: '1',
    node_type: 'KSampler',
    executed: [],
    exception_message: 'Not enough memory',
    exception_type: 'RuntimeError',
    traceback: ['first frame', 'second frame'],
  })

  expect(useErrorOverlayStore().isErrorOverlayOpenFor(id)).toBe(false)
  expect(useDialogStore().dialogStack).toEqual([
    expect.objectContaining({
      key: 'global-execution-error',
      visible: true,
      contentProps: {
        errorSources: [
          {
            kind: 'execution',
            nodeDisplayName: 'KSampler',
            error: expect.objectContaining({
              exception_type: 'RuntimeError',
              exception_message: 'Not enough memory',
            }),
          },
        ],
        error: {
          exceptionType: 'RuntimeError',
          exceptionMessage: 'Not enough memory',
          nodeId: '1',
          nodeType: 'KSampler',
          traceback: 'first frame\nsecond frame',
          reportType: 'graphExecutionError',
        },
      },
    }),
  ])
})

describe('diagnostics of a graph the app does not show', () => {
  it('resolves the execution error locator from the graph it is given', () => {
    const store = useExecutionErrorStore()
    const { graph, id } = createRoot()
    store.recordExecutionError(id, runtimeError('7'))

    const diagnostics = store.diagnosticsFor(graph)

    expect(diagnostics.executionErrorNodeLocatorId).toBe(
      createNodeLocatorId(null, toNodeId(7)),
    )
    expect(diagnostics.errorNodeIdsIn(toOwningGraphId(graph.id))).toEqual(
      new Set(),
    )
    expect(console.error).not.toHaveBeenCalled()
  })
})

describe('clearRunErrors', () => {
  it('resets run errors and closes the overlay, leaving missing resources', () => {
    const executionErrorStore = useExecutionErrorStore()
    const missingNodesStore = useMissingNodesErrorStore()
    const { graph, id } = createRoot()
    executionErrorStore.recordExecutionError(id, runtimeError('1'))
    executionErrorStore.recordPromptError(id, {
      type: 'execution',
      message: 'fail',
      details: '',
    })
    executionErrorStore.recordNodeErrors(id, {
      '1': nodeError([validationError('required_input_missing', 'x')], 'Test'),
    })
    missingNodesStore.setMissingNodeTypes(id, [
      { type: 'MissingNode', hint: '' },
    ])
    useErrorOverlayStore().showErrorOverlay(id)

    executionErrorStore.clearRunErrors(id)

    expect(executionErrorStore.executionErrorFor(id)).toBeNull()
    expect(executionErrorStore.promptErrorFor(id)).toBeNull()
    expect(executionErrorStore.nodeErrorsFor(id)).toBeNull()
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(id)).toBe(false)
    expect(missingNodesStore.missingNodesErrorFor(id)?.nodeTypes).toEqual([
      { type: 'MissingNode', hint: '' },
    ])
    expect(executionErrorStore.diagnosticsFor(graph).hasAnyError).toBe(true)
  })

  it('reports no error once the last recorded error is cleared', () => {
    const store = useExecutionErrorStore()
    const { graph, id } = createRoot()
    store.recordPromptError(id, promptFailure)
    expect(store.promptErrorFor(id)).toEqual(promptFailure)

    store.clearPromptError(id)

    expect(store.promptErrorFor(id)).toBeNull()
    expect(store.diagnosticsFor(graph).hasAnyError).toBe(false)
  })
})

describe('node warnings', () => {
  let executionErrorStore: ReturnType<typeof useExecutionErrorStore>

  beforeEach(() => {
    executionErrorStore = useExecutionErrorStore()
  })

  it('shows every warning of the job the workflow shows', () => {
    const { graph, id } = createRoot()
    executionErrorStore.recordNodeWarning('job-1', '1', 'Falling back to CPU')
    executionErrorStore.recordNodeWarning('job-2', '2', 'Low VRAM')
    executionErrorStore.recordNodeWarning('job-2', '2', 'Slow sampler')

    expect(executionErrorStore.nodeWarningsFor(id)).toBeNull()

    executionErrorStore.showNodeWarningsOfJob(id, 'job-2')

    expect(executionErrorStore.nodeWarningsFor(id)).toEqual({
      '2': ['Low VRAM', 'Slow sampler'],
    })
    expect(executionErrorStore.diagnosticsFor(graph).hasAnyError).toBe(true)
    expect(executionErrorStore.diagnosticsFor(graph).hasNonWarningIssue).toBe(
      false,
    )
  })

  it('shows warnings only on the root whose job produced them', () => {
    const a = createRoot()
    const b = createRoot()
    executionErrorStore.recordNodeWarning('job-1', '1', 'Falling back to CPU')

    executionErrorStore.showNodeWarningsOfJob(a.id, 'job-1')

    expect(executionErrorStore.nodeWarningsFor(b.id)).toBeNull()
    expect(executionErrorStore.diagnosticsFor(b.graph).hasAnyError).toBe(false)
  })

  it('keeps warnings when run errors are cleared for a new run', () => {
    const { id } = createRoot()
    executionErrorStore.recordNodeWarning('job-1', '1', 'Falling back to CPU')
    executionErrorStore.showNodeWarningsOfJob(id, 'job-1')

    executionErrorStore.clearRunErrors(id, { keepNodeWarnings: true })

    expect(executionErrorStore.nodeWarningsFor(id)).toEqual({
      '1': ['Falling back to CPU'],
    })
  })

  it('hides an open overlay while only warnings remain and shows it for a later error', () => {
    const { id } = createRoot()
    const promptError = {
      type: 'prompt_no_outputs',
      message: 'No outputs',
      details: '',
    }
    executionErrorStore.recordNodeWarning('job-1', '1', 'Falling back to CPU')
    executionErrorStore.showNodeWarningsOfJob(id, 'job-1')
    executionErrorStore.recordPromptError(id, promptError)
    useErrorOverlayStore().showErrorOverlay(id)

    expect(executionErrorStore.isErrorOverlayOpenFor(id)).toBe(true)

    executionErrorStore.clearPromptError(id)

    expect(executionErrorStore.isErrorOverlayOpenFor(id)).toBe(false)

    executionErrorStore.recordPromptError(id, promptError)

    expect(executionErrorStore.isErrorOverlayOpenFor(id)).toBe(true)
  })

  it('drops warnings when the root graph is released', () => {
    const { id } = createRoot()
    executionErrorStore.recordNodeWarning('job-1', '1', 'Falling back to CPU')
    executionErrorStore.showNodeWarningsOfJob(id, 'job-1')

    releaseRootGraph(id)

    expect(executionErrorStore.nodeWarningsFor(id)).toBeNull()
  })

  it('keeps warnings out of the error execution ids', () => {
    const { graph, id } = createRoot()
    executionErrorStore.recordNodeWarning('job-1', '1', 'Falling back to CPU')
    executionErrorStore.showNodeWarningsOfJob(id, 'job-1')

    expect(
      executionErrorStore.diagnosticsFor(graph).allErrorExecutionIds,
    ).toEqual([])
  })

  it("removes a node's warnings and those inside it", () => {
    const { id } = createRoot()
    executionErrorStore.recordNodeWarning('job-1', '5', 'Outer')
    executionErrorStore.recordNodeWarning('job-1', '5:2', 'Inner')
    executionErrorStore.recordNodeWarning('job-1', '50', 'Sibling')
    executionErrorStore.showNodeWarningsOfJob(id, 'job-1')

    executionErrorStore.removeNodeWarnings(id, '5')

    expect(executionErrorStore.nodeWarningsFor(id)).toEqual({
      '50': ['Sibling'],
    })
  })

  it('prunes warnings of finished jobs no workflow shows', () => {
    const { id } = createRoot()
    executionErrorStore.recordNodeWarning('job-shown', '1', 'Shown')
    executionErrorStore.recordNodeWarning('job-running', '1', 'Running')
    executionErrorStore.recordNodeWarning('job-finished', '1', 'Finished')
    executionErrorStore.showNodeWarningsOfJob(id, 'job-shown')

    executionErrorStore.pruneNodeWarnings((jobId) => jobId === 'job-running')

    executionErrorStore.showNodeWarningsOfJob(id, 'job-running')
    expect(executionErrorStore.nodeWarningsFor(id)).toEqual({
      '1': ['Running'],
    })
    executionErrorStore.showNodeWarningsOfJob(id, 'job-finished')
    expect(executionErrorStore.nodeWarningsFor(id)).toBeNull()
  })
})

describe('added-node error scan coordination', () => {
  it('keeps overlapping scans isolated by graph until every scan finishes', () => {
    const store = useExecutionErrorStore()
    const graphA = createTestRootGraph()
    const graphB = createTestRootGraph()
    const executionId = createNodeExecutionId([toNodeId(1)])

    const finishFirst = store.beginAddedNodeErrorScan(graphA, executionId)
    const finishSecond = store.beginAddedNodeErrorScan(graphA, executionId)
    const finishOtherGraph = store.beginAddedNodeErrorScan(graphB, executionId)

    expect(store.hasPendingAddedNodeErrorScan(graphA, executionId)).toBe(true)
    expect(store.hasPendingAddedNodeErrorScan(graphB, executionId)).toBe(true)

    finishFirst()
    finishFirst()
    expect(store.hasPendingAddedNodeErrorScan(graphA, executionId)).toBe(true)

    finishSecond()
    expect(store.hasPendingAddedNodeErrorScan(graphA, executionId)).toBe(false)
    expect(store.hasPendingAddedNodeErrorScan(graphB, executionId)).toBe(true)

    finishOtherGraph()
    expect(store.hasPendingAddedNodeErrorScan(graphB, executionId)).toBe(false)
  })
})

describe('hasMissingModelOnNode', () => {
  it.for([
    { label: 'the node has a missing model', nodeId: 5, expected: true },
    {
      label: 'another node has the missing model',
      nodeId: 99,
      expected: false,
    },
  ])('returns $expected when $label', ({ nodeId, expected }) => {
    const store = useExecutionErrorStore()
    const { graph, id } = createRoot()
    useMissingModelStore().setMissingModels(id, [missingModel('5')])

    expect(
      store
        .diagnosticsFor(graph)
        .hasMissingModelOnNode(createNodeLocatorId(null, toNodeId(nodeId))),
    ).toBe(expected)
  })

  it('returns false when no models are missing', () => {
    const store = useExecutionErrorStore()
    const { graph } = createRoot()

    expect(
      store
        .diagnosticsFor(graph)
        .hasMissingModelOnNode(createNodeLocatorId(null, toNodeId(1))),
    ).toBe(false)
  })

  it('compares subgraph locators against missing model execution IDs', () => {
    const { rootGraph, subgraph } = createBoundaryLinkedSubgraph()
    const store = useExecutionErrorStore()
    useMissingModelStore().setMissingModels(rootIdOf(rootGraph), [
      missingModel('12:5'),
    ])
    const diagnostics = store.diagnosticsFor(rootGraph)

    expect(
      diagnostics.hasMissingModelOnNode(
        createNodeLocatorId(subgraph.id, toNodeId(5)),
      ),
    ).toBe(true)
    expect(
      diagnostics.hasMissingModelOnNode(createNodeLocatorId(null, toNodeId(5))),
    ).toBe(false)
  })
})

describe('absorbed-error retirement on candidate resolution', () => {
  const execId = createNodeExecutionId([toNodeId(1)])

  function absorbedModelCandidate() {
    return {
      nodeId: execId,
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      isAssetSupported: false,
      name: 'model.safetensors',
      directory: 'checkpoints',
      isMissing: true,
    }
  }

  const absorbedError = () =>
    validationError('value_not_in_list', 'ckpt_name', {
      received_value: 'model.safetensors',
    })
  const blockingError = () =>
    validationError('required_input_missing', 'positive')

  it('retires an absorbed validation error when its candidate resolves', async () => {
    const store = useExecutionErrorStore()
    const modelStore = useMissingModelStore()
    const { id } = createRoot()
    modelStore.setMissingModels(id, [absorbedModelCandidate()])
    store.recordNodeErrors(id, {
      '1': nodeError([absorbedError(), blockingError()]),
    })
    await nextTick()

    modelStore.setMissingModels(id, [])
    await nextTick()

    expect(store.nodeErrorsFor(id)?.['1'].errors).toEqual([blockingError()])
  })

  it('retires an absorbed error that a merge kept while its candidate was unverified', async () => {
    const store = useExecutionErrorStore()
    const modelStore = useMissingModelStore()
    const { id } = createRoot()
    modelStore.setMissingModels(id, [absorbedModelCandidate()])
    store.recordNodeErrors(id, {
      '1': nodeError([absorbedError(), blockingError()]),
    })
    await nextTick()
    modelStore.setMissingModels(id, [
      { ...absorbedModelCandidate(), isMissing: undefined },
    ])
    await nextTick()
    store.mergeNodeErrors(id, { '5': nodeError([blockingError()]) })

    modelStore.setMissingModels(id, [])
    await nextTick()

    expect(store.nodeErrorsFor(id)?.['1'].errors).toEqual([blockingError()])
  })

  it('drops the node entry entirely when only absorbed errors remain', async () => {
    const store = useExecutionErrorStore()
    const modelStore = useMissingModelStore()
    const { id } = createRoot()
    modelStore.setMissingModels(id, [absorbedModelCandidate()])
    store.recordNodeErrors(id, { '1': nodeError([absorbedError()]) })
    await nextTick()

    modelStore.removeMissingModelsByNodeId(id, execId)
    await nextTick()

    expect(store.nodeErrorsFor(id)).toBeNull()
  })

  it('keeps absorbed errors when a rescan rebuilds equivalent candidates', async () => {
    const store = useExecutionErrorStore()
    const modelStore = useMissingModelStore()
    const { id } = createRoot()
    modelStore.setMissingModels(id, [absorbedModelCandidate()])
    store.recordNodeErrors(id, { '1': nodeError([absorbedError()]) })
    await nextTick()

    modelStore.setMissingModels(id, [])
    modelStore.setMissingModels(id, [absorbedModelCandidate()])
    await nextTick()

    expect(store.nodeErrorsFor(id)?.['1'].errors).toEqual([absorbedError()])
  })

  it('retires resolved absorbed errors once a reloading graph settles', async () => {
    const store = useExecutionErrorStore()
    const modelStore = useMissingModelStore()
    const { graph: rootGraph, id } = createRoot()
    showAsAppRoot(rootGraph)
    modelStore.setMissingModels(id, [absorbedModelCandidate()])
    store.recordNodeErrors(id, {
      '1': nodeError([absorbedError(), blockingError()]),
    })
    await nextTick()

    beginGraphLoad(rootGraph)
    try {
      modelStore.setMissingModels(id, [])
      await nextTick()
      expect(store.nodeErrorsFor(id)?.['1'].errors).toEqual([
        absorbedError(),
        blockingError(),
      ])
    } finally {
      endGraphLoad(rootGraph)
    }
    store.retireResolvedMissingResourceErrors(id, { models: [], media: [] })

    expect(store.nodeErrorsFor(id)?.['1'].errors).toEqual([blockingError()])
  })

  it('keeps previously absorbed errors while verification is inconclusive', () => {
    const store = useExecutionErrorStore()
    const modelStore = useMissingModelStore()
    const { id } = createRoot()
    modelStore.setMissingModels(id, [absorbedModelCandidate()])
    store.recordNodeErrors(id, { '1': nodeError([absorbedError()]) })

    store.retireResolvedMissingResourceErrors(id, {
      models: [{ ...absorbedModelCandidate(), isMissing: undefined }],
      media: [],
    })
    expect(store.nodeErrorsFor(id)?.['1'].errors).toEqual([absorbedError()])

    store.retireResolvedMissingResourceErrors(id, {
      models: [{ ...absorbedModelCandidate(), isMissing: false }],
      media: [],
    })
    expect(store.nodeErrorsFor(id)).toBeNull()
  })

  it.for(['present', 'removed'] as const)(
    'retires both resource errors after unknown verification becomes %s',
    async (outcome) => {
      const store = useExecutionErrorStore()
      const modelStore = useMissingModelStore()
      const mediaStore = useMissingMediaStore()
      const { id } = createRoot()
      const model = absorbedModelCandidate()
      const media = createMissingMediaCandidate([toNodeId(1)], {
        name: 'portrait.png',
      })
      const errors = [
        absorbedError(),
        validationError('value_not_in_list', 'image', {
          received_value: 'portrait.png',
        }),
        blockingError(),
      ]
      modelStore.setMissingModels(id, [model])
      mediaStore.setMissingMedia(id, [media])
      store.recordNodeErrors(id, { '1': nodeError(errors) })
      await nextTick()
      expect(store.nodeErrorsFor(id)?.['1'].errors).toEqual(errors)

      modelStore.setMissingModels(id, [{ ...model, isMissing: undefined }])
      mediaStore.setMissingMedia(id, [{ ...media, isMissing: undefined }])
      await nextTick()
      expect(store.nodeErrorsFor(id)?.['1'].errors).toEqual(errors)

      modelStore.setMissingModels(
        id,
        outcome === 'present' ? [{ ...model, isMissing: false }] : [],
      )
      mediaStore.setMissingMedia(
        id,
        outcome === 'present' ? [{ ...media, isMissing: false }] : [],
      )
      await nextTick()

      expect(store.nodeErrorsFor(id)?.['1'].errors).toEqual([blockingError()])
    },
  )

  it.for([
    { verified: { models: [] }, remainingInput: 'image' },
    { verified: { media: [] }, remainingInput: 'ckpt_name' },
  ])(
    'preserves unverified $remainingInput errors when the other resource resolves',
    ({ verified, remainingInput }) => {
      const store = useExecutionErrorStore()
      const { id } = createRoot()
      useMissingModelStore().setMissingModels(id, [absorbedModelCandidate()])
      useMissingMediaStore().setMissingMedia(id, [
        createMissingMediaCandidate([toNodeId(1)], { name: 'portrait.png' }),
      ])
      store.recordNodeErrors(id, {
        '1': nodeError([
          absorbedError(),
          validationError('value_not_in_list', 'image', {
            received_value: 'portrait.png',
          }),
          blockingError(),
        ]),
      })

      store.retireResolvedMissingResourceErrors(id, verified)

      expect(
        store
          .nodeErrorsFor(id)
          ?.['1'].errors.map((error) => error.extra_info?.input_name),
      ).toEqual([remainingInput, 'positive'])
    },
  )

  it("retirement for one root graph does not touch another root graph's absorbed errors", () => {
    const store = useExecutionErrorStore()
    const a = createRoot()
    const b = createRoot()
    useMissingModelStore().setMissingModels(a.id, [absorbedModelCandidate()])
    store.recordNodeErrors(a.id, { '1': nodeError([absorbedError()]) })

    store.retireResolvedMissingResourceErrors(b.id, { models: [], media: [] })

    expect(store.nodeErrorsFor(a.id)?.['1'].errors).toEqual([absorbedError()])
    expect(store.nodeErrorsFor(b.id)).toBeNull()
  })

  it('keeps absorbed errors when candidates reset during a graph load', async () => {
    const store = useExecutionErrorStore()
    const modelStore = useMissingModelStore()
    const { graph: rootGraph, id } = createRoot()
    showAsAppRoot(rootGraph)
    modelStore.setMissingModels(id, [absorbedModelCandidate()])
    store.recordNodeErrors(id, { '1': nodeError([absorbedError()]) })
    await nextTick()

    beginGraphLoad(rootGraph)
    try {
      modelStore.setMissingModels(id, [])
      await nextTick()

      expect(store.nodeErrorsFor(id)?.['1'].errors).toEqual([absorbedError()])
    } finally {
      endGraphLoad(rootGraph)
    }
  })

  it.for([
    { owner: 'the app', makeLive: showAsAppRoot },
    { owner: 'a background workflow', makeLive: openInBackgroundWorkflow },
  ])(
    'retires a promoted media combo error stored under the host id of a root owned by $owner',
    async ({ makeLive }) => {
      const { rootGraph } = createBoundaryLinkedSubgraph()
      makeLive(rootGraph)
      const id = rootIdOf(rootGraph)

      const store = useExecutionErrorStore()
      const mediaStore = useMissingMediaStore()
      mediaStore.setMissingMedia(id, [
        {
          nodeId: '12',
          nodeType: 'LoadImage',
          widgetName: 'seed',
          mediaType: 'image',
          name: 'portrait.png',
          isMissing: true,
        },
      ])
      store.recordNodeErrors(id, {
        '12:5': nodeError([
          validationError('value_not_in_list', 'seed_input', {
            received_value: 'portrait.png',
          }),
        ]),
      })
      await nextTick()

      mediaStore.removeMissingMediaByNodeId(
        id,
        createNodeExecutionId([toNodeId(12)]),
      )
      await nextTick()

      expect(store.nodeErrorsFor(id)).toBeNull()
    },
  )

  it('retires a promoted media error stored under the host id', async () => {
    const { rootGraph } = createBoundaryLinkedSubgraph()
    showAsAppRoot(rootGraph)
    const id = rootIdOf(rootGraph)

    const store = useExecutionErrorStore()
    const mediaStore = useMissingMediaStore()
    mediaStore.setMissingMedia(id, [
      {
        nodeId: '12',
        nodeType: 'LoadImage',
        widgetName: 'seed',
        promotedSources: [
          {
            executionId: createNodeExecutionId([toNodeId(12), toNodeId(5)]),
            widgetName: 'seed_input',
          },
        ],
        mediaType: 'image',
        name: 'portrait.png',
        isMissing: true,
      },
    ])
    store.recordNodeErrors(id, {
      '12:5': nodeError([
        validationError(
          'custom_validation_failed',
          'seed_input',
          { received_value: 'portrait.png' },
          'Invalid image file',
        ),
      ]),
    })
    await nextTick()

    mediaStore.removeMissingMediaByNodeId(
      id,
      createNodeExecutionId([toNodeId(12)]),
    )
    await nextTick()

    expect(store.nodeErrorsFor(id)).toBeNull()
  })

  it('retires media-absorbed errors when the node leaves tracking', async () => {
    const store = useExecutionErrorStore()
    const mediaStore = useMissingMediaStore()
    const { id } = createRoot()
    mediaStore.setMissingMedia(id, [
      {
        nodeId: execId,
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image',
        name: 'portrait.png',
        isMissing: true,
      },
    ])
    store.recordNodeErrors(id, {
      '1': nodeError([
        validationError(
          'custom_validation_failed',
          'image',
          { received_value: 'portrait.png' },
          'Invalid image file',
        ),
      ]),
    })
    await nextTick()

    mediaStore.removeMissingMediaByNodeId(id, execId)
    await nextTick()

    expect(store.nodeErrorsFor(id)).toBeNull()
  })
})

describe('graph-addressed diagnostics', () => {
  const sharedNodeErrors = (inputName: string) => ({
    '1': nodeError(
      [validationError('value_bigger_than_max', inputName, {}, 'Too big', '')],
      'KSampler',
    ),
  })

  it('keeps two root graphs isolated even when their node execution ids collide', () => {
    const store = useExecutionErrorStore()
    const a = createRoot()
    const b = createRoot()
    const errorsA = sharedNodeErrors('steps')
    const errorsB = sharedNodeErrors('cfg')

    store.recordNodeErrors(a.id, errorsA)
    store.recordNodeErrors(b.id, errorsB)
    store.recordExecutionError(b.id, {
      ...runtimeError('1'),
      prompt_id: 'graph-b-run',
    })
    store.recordPromptError(b.id, promptFailure)
    expect(store.nodeErrorsFor(a.id)).toEqual(errorsA)
    expect(store.nodeErrorsFor(b.id)).toEqual(errorsB)

    store.clearSimpleNodeErrors(
      a.graph,
      createNodeExecutionId([toNodeId(1)]),
      'steps',
    )
    expect(store.nodeErrorsFor(a.id)).toBeNull()
    expect(store.nodeErrorsFor(b.id)).toEqual(errorsB)

    store.recordNodeErrors(a.id, errorsA)
    store.clearRunErrors(a.id)
    expect(store.nodeErrorsFor(a.id)).toBeNull()
    expect(store.nodeErrorsFor(b.id)).toEqual(errorsB)
    expect(store.executionErrorFor(b.id)?.prompt_id).toBe('graph-b-run')
    expect(store.promptErrorFor(b.id)).toEqual(promptFailure)
  })

  it('reports the overlay open for the graph it was opened for only', () => {
    useExecutionErrorStore()
    const a = createRoot()
    const b = createRoot()

    useErrorOverlayStore().showErrorOverlay(a.id)

    expect(useErrorOverlayStore().isErrorOverlayOpenFor(a.id)).toBe(true)
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(b.id)).toBe(false)
  })

  it('releasing a root graph drops only its diagnostics and closes its overlay', () => {
    const store = useExecutionErrorStore()
    const modelStore = useMissingModelStore()
    const mediaStore = useMissingMediaStore()
    const nodesStore = useMissingNodesErrorStore()
    const a = createRoot()
    const b = createRoot()
    for (const { id } of [a, b]) {
      store.recordNodeErrors(id, sharedNodeErrors('steps'))
      store.recordExecutionError(id, runtimeError('1'))
      store.recordPromptError(id, promptFailure)
      modelStore.setMissingModels(id, [missingModel()])
      mediaStore.setMissingMedia(id, [missingMedia()])
      nodesStore.setMissingNodeTypes(id, [{ type: 'GoneNode', hint: '' }])
    }
    useErrorOverlayStore().showErrorOverlay(a.id)

    releaseRootGraph(a.id)

    expect(store.nodeErrorsFor(a.id)).toBeNull()
    expect(store.executionErrorFor(a.id)).toBeNull()
    expect(store.promptErrorFor(a.id)).toBeNull()
    expect(modelStore.missingModelCandidatesFor(a.id)).toBeNull()
    expect(mediaStore.missingMediaCandidatesFor(a.id)).toBeNull()
    expect(nodesStore.missingNodesErrorFor(a.id)).toBeNull()
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(a.id)).toBe(false)

    expect(store.nodeErrorsFor(b.id)).toEqual(sharedNodeErrors('steps'))
    expect(store.executionErrorFor(b.id)).not.toBeNull()
    expect(store.promptErrorFor(b.id)).toEqual(promptFailure)
    expect(modelStore.missingModelCandidatesFor(b.id)).toHaveLength(1)
    expect(mediaStore.missingMediaCandidatesFor(b.id)).toHaveLength(1)
    expect(nodesStore.missingNodesErrorFor(b.id)?.nodeTypes).toHaveLength(1)
  })

  it("releasing a root graph stops only that graph's legacy flag sync", async () => {
    const store = useExecutionErrorStore()
    const a = createRoot()
    const b = createRoot()
    const nodeA = new LGraphNode('KSampler')
    const nodeB = new LGraphNode('KSampler')
    a.graph.add(nodeA)
    b.graph.add(nodeB)
    store.syncLegacyErrorFlags(a.graph)
    store.syncLegacyErrorFlags(b.graph)

    releaseRootGraph(a.id)
    store.recordNodeErrors(a.id, {
      [String(nodeA.id)]: nodeError([
        validationError('required_input_missing', 'x'),
      ]),
    })
    store.recordNodeErrors(b.id, {
      [String(nodeB.id)]: nodeError([
        validationError('required_input_missing', 'x'),
      ]),
    })
    await nextTick()

    expect(nodeA.has_errors).toBeFalsy()
    expect(nodeB.has_errors).toBe(true)
  })

  it("releasing a root graph leaves another graph's overlay open", () => {
    useExecutionErrorStore()
    const a = createRoot()
    const b = createRoot()
    useErrorOverlayStore().showErrorOverlay(b.id)

    releaseRootGraph(a.id)

    expect(useErrorOverlayStore().isErrorOverlayOpenFor(b.id)).toBe(true)
  })

  it("follows the graph's current id when the same graph object is rekeyed", () => {
    const store = useExecutionErrorStore()
    const graph = new LGraph()
    const firstId = toRootGraphId('11111111-1111-4111-8111-111111111111')
    const secondId = toRootGraphId('22222222-2222-4222-8222-222222222222')
    const firstErrors = sharedNodeErrors('steps')
    const secondErrors = sharedNodeErrors('cfg')
    store.recordNodeErrors(firstId, firstErrors)
    store.recordNodeErrors(secondId, secondErrors)

    graph.id = firstId
    const diagnostics = store.diagnosticsFor(graph)
    expect(diagnostics.rootGraphId).toBe(firstId)
    expect(diagnostics.nodeErrors).toEqual(firstErrors)

    graph.id = secondId

    expect(store.diagnosticsFor(graph)).toBe(diagnostics)
    expect(diagnostics.rootGraphId).toBe(secondId)
    expect(diagnostics.nodeErrors).toEqual(secondErrors)
    expect(diagnostics.surfacedNodeErrors).toEqual(secondErrors)
  })

  it('lists error and missing-resource nodes by the graph that owns them', () => {
    const { rootGraph, subgraph } = createBoundaryLinkedSubgraph()
    const unlinkedInterior = new LGraphNode('UnlinkedInterior')
    unlinkedInterior.id = toNodeId(7)
    unlinkedInterior.addInput('value', 'INT')
    subgraph.add(unlinkedInterior)
    const rootNode = new LGraphNode('RootNode')
    rootNode.id = toNodeId(3)
    rootNode.addInput('value', 'INT')
    rootGraph.add(rootNode)
    showAsAppRoot(rootGraph)
    const id = rootIdOf(rootGraph)

    const store = useExecutionErrorStore()
    store.recordNodeErrors(id, {
      '3': nodeError([validationError('required_input_missing', 'value')]),
      '12:7': nodeError([validationError('required_input_missing', 'value')]),
    })
    useMissingModelStore().setMissingModels(id, [missingModel('12:7')])

    const diagnostics = store.diagnosticsFor(rootGraph)
    const rootScope = toOwningGraphId(rootGraph.id)
    const subgraphScope = toOwningGraphId(subgraph.id)

    expect(diagnostics.errorNodeIdsIn(subgraphScope)).toEqual(new Set(['7']))
    expect(diagnostics.errorNodeIdsIn(rootScope)).toEqual(new Set(['3']))
    expect(diagnostics.missingResourceNodeIdsIn(subgraphScope)).toEqual(
      new Set(['7']),
    )
    expect(diagnostics.missingResourceNodeIdsIn(rootScope)).toEqual(
      new Set(['12']),
    )
  })
})

describe('node error lookups', () => {
  let store: ReturnType<typeof useExecutionErrorStore>
  let rootGraph: LGraph
  let rootGraphId: RootGraphId

  beforeEach(() => {
    store = useExecutionErrorStore()
    rootGraph = new LGraph()
    rootGraphId = toRootGraphId(rootGraph.id)
  })

  describe('getNodeErrors', () => {
    it('should return undefined when no errors exist', () => {
      const result = store
        .diagnosticsFor(rootGraph)
        .getNodeErrors(createNodeLocatorId(null, toNodeId(123)))
      expect(result).toBeUndefined()
    })

    it('should return node error by locator ID for root graph node', () => {
      store.recordNodeErrors(rootGraphId, {
        '123': {
          errors: [
            {
              type: 'validation_error',
              message: 'Invalid input',
              details: 'Width must be positive',
              extra_info: { input_name: 'width' },
            },
          ],
          class_type: 'TestNode',
          dependent_outputs: [],
        },
      })

      const result = store
        .diagnosticsFor(rootGraph)
        .getNodeErrors(createNodeLocatorId(null, toNodeId(123)))
      expect(result).toBeDefined()
      expect(result?.errors).toHaveLength(1)
      expect(result?.errors[0].message).toBe('Invalid input')
    })

    it('should return node error by locator ID for subgraph node', () => {
      const subgraph = createTestSubgraph({ rootGraph })
      const innerNode = new LGraphNode('Inner')
      subgraph.add(innerNode)
      rootGraph.add(createTestSubgraphNode(subgraph, { id: 123 }))

      store.recordNodeErrors(rootGraphId, {
        [`123:${innerNode.id}`]: {
          errors: [
            {
              type: 'validation_error',
              message: 'Invalid subgraph input',
              details: 'Missing required input',
              extra_info: { input_name: 'image' },
            },
          ],
          class_type: 'SubgraphNode',
          dependent_outputs: [],
        },
      })

      const locatorId = createNodeLocatorId(subgraph.id, innerNode.id)
      const result = store.diagnosticsFor(rootGraph).getNodeErrors(locatorId)
      expect(result).toBeDefined()
      expect(result?.errors[0].message).toBe('Invalid subgraph input')
    })
  })

  describe('slotHasError', () => {
    it('should return false when node has no errors', () => {
      const result = store
        .diagnosticsFor(rootGraph)
        .slotHasError(createNodeLocatorId(null, toNodeId(123)), 'width')
      expect(result).toBe(false)
    })

    it('should return false when node has errors but slot is not mentioned', () => {
      store.recordNodeErrors(rootGraphId, {
        '123': {
          errors: [
            {
              type: 'validation_error',
              message: 'Invalid input',
              details: 'Width must be positive',
              extra_info: { input_name: 'width' },
            },
          ],
          class_type: 'TestNode',
          dependent_outputs: [],
        },
      })

      const result = store
        .diagnosticsFor(rootGraph)
        .slotHasError(createNodeLocatorId(null, toNodeId(123)), 'height')
      expect(result).toBe(false)
    })

    it('should return true when slot has error', () => {
      store.recordNodeErrors(rootGraphId, {
        '123': {
          errors: [
            {
              type: 'validation_error',
              message: 'Invalid input',
              details: 'Width must be positive',
              extra_info: { input_name: 'width' },
            },
          ],
          class_type: 'TestNode',
          dependent_outputs: [],
        },
      })

      const result = store
        .diagnosticsFor(rootGraph)
        .slotHasError(createNodeLocatorId(null, toNodeId(123)), 'width')
      expect(result).toBe(true)
    })

    it('should return true when multiple errors exist for the same slot', () => {
      store.recordNodeErrors(rootGraphId, {
        '123': {
          errors: [
            {
              type: 'validation_error',
              message: 'Invalid input',
              details: 'Width must be positive',
              extra_info: { input_name: 'width' },
            },
            {
              type: 'validation_error',
              message: 'Invalid range',
              details: 'Width must be less than 1000',
              extra_info: { input_name: 'width' },
            },
          ],
          class_type: 'TestNode',
          dependent_outputs: [],
        },
      })

      const result = store
        .diagnosticsFor(rootGraph)
        .slotHasError(createNodeLocatorId(null, toNodeId(123)), 'width')
      expect(result).toBe(true)
    })

    it('should handle errors without extra_info', () => {
      store.recordNodeErrors(rootGraphId, {
        '123': {
          errors: [
            {
              type: 'validation_error',
              message: 'General error',
              details: 'Something went wrong',
            },
          ],
          class_type: 'TestNode',
          dependent_outputs: [],
        },
      })

      const result = store
        .diagnosticsFor(rootGraph)
        .slotHasError(createNodeLocatorId(null, toNodeId(123)), 'width')
      expect(result).toBe(false)
    })
  })
})
