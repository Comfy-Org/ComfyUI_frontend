import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { markRaw, ref } from 'vue'

import {
  useWorkflowStore,
  ComfyWorkflow,
} from '@/platform/workflow/management/stores/workflowStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))

import type { BoundingBox } from '@comfyorg/graph-model/boundingBoxes'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeExecutionId,
  createNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { validateComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'

import type { Subgraph } from '@/lib/litegraph/src/LGraph'
import {
  LGraph,
  LGraphGroup,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import {
  createNestedSubgraphs,
  createTestRootGraph,
  createTestSubgraphData,
  createTestSubgraphNode,
  resetSubgraphFixtureState,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import { resetReportedWorkflowStateAnomaliesForTests } from '@/platform/workflow/management/stores/comfyWorkflow'
import { isBoundsObject } from '@/renderer/core/layout/utils/geometry'
import { usePromptPanelStore } from '@/renderer/extensions/textEditor/promptPanelStore'
import { TEXT_EDITOR_DIALOG_KEY } from '@/renderer/extensions/textEditor/textEditorDialogKey'
import { useBoundingBoxWidget } from '@/renderer/extensions/vueNodes/widgets/composables/useBoundingBoxWidget'
import { useDialogStore } from '@/stores/dialogStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useWidgetHistoryStore } from '@/stores/widgetHistoryStore'

const mockAssert = vi.hoisted(() => vi.fn())

vi.mock(import('@/base/assert'), () => ({
  assert: mockAssert,
}))

vi.mock(import('@/scripts/app'))

vi.mock(import('@/scripts/api'))

import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import {
  bindCanvasTracker,
  invalidateCanvasTracker,
} from '@/platform/workflow/core/canvasTrackerOwnership'
import { api } from '@/scripts/api'
import { app } from '@/scripts/app'
import { ChangeTracker } from '@/scripts/changeTracker'
import { onGraphRestored, onGraphStateCaptured } from '@/scripts/graphRestore'
import type { GraphRestore, GraphStateCapture } from '@/scripts/graphRestore'

let nodeIdCounter = 0
let workflowPathCounter = 0

function createState(nodeCount = 0): ComfyWorkflowJSON {
  const nodes: ComfyWorkflowJSON['nodes'] = Array.from(
    { length: nodeCount },
    () => ({
      id: ++nodeIdCounter,
      type: 'TestNode',
      pos: [0, 0],
      size: [100, 50],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
    }),
  )
  return {
    nodes,
    links: [],
    groups: [],
    extra: {},
    config: {},
    version: 0.4,
    last_node_id: nodeIdCounter,
    last_link_id: 0,
  }
}

function createTracker(initialState?: ComfyWorkflowJSON): ChangeTracker {
  const state = initialState ?? createState()
  const workflow = new ComfyWorkflow({
    path: `/test/workflow-${++workflowPathCounter}.json`,
    modified: 0,
    size: 0,
  })
  workflow.adoptGraph(app.rootGraph)
  const tracker = markRaw(new ChangeTracker(workflow, state))
  useWorkflowStore().activeWorkflow = fromPartial({
    changeTracker: tracker,
  })
  return tracker
}

function mockCanvasState(state: ComfyWorkflowJSON) {
  vi.spyOn(app.rootGraph, 'serialize').mockReturnValue(state as never)
}

function dispatchedEventNames() {
  return vi.mocked(api.dispatchCustomEvent).mock.calls.map(([event]) => event)
}

function expectAutoQueueGraphChangedNotDispatched() {
  expect(dispatchedEventNames()).not.toContain('autoQueueGraphChanged')
}

async function requireValidWorkflow(value: unknown) {
  const state = await validateComfyWorkflow(value, (error) => {
    throw new Error(error)
  })
  if (!state) throw new Error('invalid workflow fixture')
  return JSON.parse(JSON.stringify(state)) as ComfyWorkflowJSON
}

async function createSubgraphState(
  subgraphCount = 1,
): Promise<ComfyWorkflowJSON> {
  const rootGraph = createTestRootGraph()

  for (let index = 0; index < subgraphCount; index++) {
    const subgraph = rootGraph.createSubgraph(createTestSubgraphData())
    subgraph.addInput('input', '*')
    subgraph.addOutput('output', '*')
    const host = createTestSubgraphNode(subgraph, { id: 100 + index })
    rootGraph.add(host)
    const interior = new LGraphNode('InteriorNode', 'InteriorNode')
    interior.pos = [0, 0]
    interior.setSize([100, 50])
    interior.addWidget('number', 'value', 1 + index, () => undefined)
    const input = interior.addInput('input', '*')
    const output = interior.addOutput('output', '*')
    subgraph.add(interior)
    subgraph.inputNode.slots[0].connect(input, interior)
    subgraph.outputNode.slots[0].connect(output, interior)
  }

  return await requireValidWorkflow(rootGraph.serialize())
}

type ExportedSubgraphWithNodes = ExportedSubgraph &
  Required<Pick<ExportedSubgraph, 'nodes'>>

function isExportedSubgraph(
  value: unknown,
): value is ExportedSubgraphWithNodes {
  return (
    typeof value === 'object' &&
    value !== null &&
    'nodes' in value &&
    Array.isArray(value.nodes)
  )
}

function findSubgraphDefinition(
  state: ComfyWorkflowJSON | ExportedSubgraphWithNodes,
  id: string,
): ExportedSubgraphWithNodes | undefined {
  for (const subgraph of state.definitions?.subgraphs ?? []) {
    if (!isExportedSubgraph(subgraph)) continue
    if (subgraph.id === id) return subgraph
    const nested = findSubgraphDefinition(subgraph, id)
    if (nested) return nested
  }
}

function getSubgraphDefinition(state: ComfyWorkflowJSON, index = 0) {
  const subgraph = state.definitions?.subgraphs[index]
  if (!isExportedSubgraph(subgraph))
    throw new Error('subgraph definition missing')
  return subgraph
}

function omitOptionalSubgraphCollections(state: ComfyWorkflowJSON) {
  const subgraph = getSubgraphDefinition(state)
  if (!subgraph.nodes[0]) throw new Error('interior node missing')

  delete subgraph.links
  delete subgraph.nodes[0].inputs
  delete subgraph.nodes[0].outputs
}

describe('ChangeTracker', () => {
  beforeEach(() => {
    resetSubgraphFixtureState()
    nodeIdCounter = 0
    endGraphLoad(app.rootGraph)
    ChangeTracker.resetCheckStateWarningForTest()
    ChangeTracker.resetCanvasTrackerForTest()
    useWorkflowStore().activeWorkflow = null
    vi.mocked(useWorkflowStore().getWorkflowByPath).mockReturnValue(null)
    mockCanvasState(createState())
    useQueueSettingsStore().mode = 'change'
    app.ui.autoQueueEnabled = false
    app.ui.autoQueueMode = 'instant'
    vi.mocked(useSubgraphNavigationStore().exportState).mockReturnValue([])
    vi.mocked(useSubgraphNavigationStore().restoreState).mockImplementation(
      () => {},
    )
    app.rootGraph.subgraphs.clear()
    vi.mocked(app.loadGraphData).mockImplementation(async (state) => {
      const restored = await requireValidWorkflow(state)
      useWorkflowStore().activeWorkflow?.changeTracker.reset(restored)
      mockCanvasState(restored)
      return true
    })
  })

  describe('undoRedo', () => {
    it.for([
      {
        name: 'leaves textarea undo to the editor with auto-queue on change',
        focused: 'textarea',
        mode: 'change',
        repeat: false,
        prevented: false,
        undoCalls: 0,
      },
      {
        name: 'prevents native undo while a toolbar control has focus',
        focused: 'button',
        mode: 'disabled',
        repeat: false,
        prevented: true,
        undoCalls: 1,
      },
      {
        name: 'prevents a held undo without repeating it',
        focused: 'button',
        mode: 'disabled',
        repeat: true,
        prevented: true,
        undoCalls: 0,
      },
    ] as const)(
      '$name',
      async ({ focused, mode, repeat, prevented, undoCalls }) => {
        useQueueSettingsStore().mode = mode
        const tracker = createTracker()
        const undo = vi.spyOn(tracker, 'undo').mockResolvedValue()
        vi.spyOn(document, 'activeElement', 'get').mockReturnValue(
          document.createElement(focused),
        )
        const events = new EventTarget()
        vi.spyOn(window, 'addEventListener').mockImplementation(
          (type, listener, options) =>
            events.addEventListener(type, listener, options),
        )
        const frames: FrameRequestCallback[] = []
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
          frames.push(frame),
        )
        ChangeTracker.init()
        const event = new KeyboardEvent('keydown', {
          key: 'z',
          ctrlKey: true,
          repeat,
          cancelable: true,
        })

        events.dispatchEvent(event)
        await Promise.all(frames.map((frame) => frame(0)))

        expect(event.defaultPrevented).toBe(prevented)
        expect(undo).toHaveBeenCalledTimes(undoCalls)
      },
    )

    it('captures each native textarea undo with auto-queue on change while Ctrl stays held', () => {
      useQueueSettingsStore().mode = 'change'
      const tracker = createTracker(createState(1))
      vi.spyOn(document, 'activeElement', 'get').mockReturnValue(
        document.createElement('textarea'),
      )
      const events = new EventTarget()
      vi.spyOn(window, 'addEventListener').mockImplementation(
        (type, listener, options) =>
          events.addEventListener(type, listener, options),
      )
      vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
      ChangeTracker.init()
      const pressUndo = () => {
        events.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }),
        )
        events.dispatchEvent(
          new KeyboardEvent('keyup', { key: 'z', ctrlKey: true }),
        )
      }

      events.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }),
      )
      pressUndo()
      const secondUndo = createState(3)
      mockCanvasState(secondUndo)
      pressUndo()

      expect(tracker.activeState).toEqual(secondUndo)
    })

    it.for([
      {
        key: 'z',
        shiftKey: false,
        history: 'undo',
        selectOnly: false,
        calls: 1,
      },
      {
        key: 'z',
        shiftKey: false,
        history: 'undo',
        selectOnly: true,
        calls: 0,
      },
      { key: 'z', shiftKey: true, history: 'redo', selectOnly: true, calls: 0 },
      {
        key: 'y',
        shiftKey: false,
        history: 'redo',
        selectOnly: true,
        calls: 0,
      },
    ] as const)(
      'Ctrl+$key shift=$shiftKey with selectOnly=$selectOnly consumes the key and runs $history $calls times',
      async ({ key, shiftKey, history, selectOnly, calls }) => {
        const tracker = createTracker()
        const run = vi.spyOn(tracker, history).mockResolvedValue()
        app.canvas.selectOnly = selectOnly
        onTestFinished(() => {
          app.canvas.selectOnly = false
        })

        const handled = await tracker.undoRedo(
          new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey }),
        )

        expect(handled).toBe(true)
        expect(run).toHaveBeenCalledTimes(calls)
      },
    )

    it.for([
      { key: 'a', ctrlKey: true, shiftKey: false, altKey: false },
      { key: 'z', ctrlKey: false, shiftKey: false, altKey: false },
      { key: 'z', ctrlKey: true, shiftKey: false, altKey: true },
      { key: 'y', ctrlKey: true, shiftKey: true, altKey: false },
    ])(
      '$key ctrl=$ctrlKey shift=$shiftKey alt=$altKey is not a history shortcut',
      async ({ key, ctrlKey, shiftKey, altKey }) => {
        const tracker = createTracker()
        const undo = vi.spyOn(tracker, 'undo').mockResolvedValue()
        const redo = vi.spyOn(tracker, 'redo').mockResolvedValue()

        const handled = await tracker.undoRedo(
          new KeyboardEvent('keydown', { key, ctrlKey, shiftKey, altKey }),
        )

        expect(handled).toBeUndefined()
        expect(undo).not.toHaveBeenCalled()
        expect(redo).not.toHaveBeenCalled()
      },
    )

    it.for([
      { selectOnlyAtKeydown: true, selectOnlyAtFrame: false, undoCalls: 0 },
      { selectOnlyAtKeydown: false, selectOnlyAtFrame: true, undoCalls: 1 },
    ])(
      'Ctrl+Z with selectOnly=$selectOnlyAtKeydown at keydown and $selectOnlyAtFrame at the frame undoes $undoCalls times',
      async ({ selectOnlyAtKeydown, selectOnlyAtFrame, undoCalls }) => {
        const tracker = createTracker()
        const undo = vi.spyOn(tracker, 'undo').mockResolvedValue()
        const frames: FrameRequestCallback[] = []
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
          frames.push(frame),
        )
        const addEventListener = vi
          .spyOn(window, 'addEventListener')
          .mockImplementation(() => {})
        ChangeTracker.init()
        const keydown = addEventListener.mock.calls.find(
          ([type]) => type === 'keydown',
        )?.[1]
        assert(typeof keydown === 'function', 'keydown listener missing')
        onTestFinished(() => {
          app.canvas.selectOnly = false
        })

        app.canvas.selectOnly = selectOnlyAtKeydown
        keydown(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))
        app.canvas.selectOnly = selectOnlyAtFrame
        expect(frames).toHaveLength(1)
        await frames[0](0)

        expect(undo).toHaveBeenCalledTimes(undoCalls)
      },
    )

    describe('modifier release around history shortcuts', () => {
      let events: EventTarget
      let frames: FrameRequestCallback[]

      beforeEach(() => {
        events = new EventTarget()
        frames = []
        vi.spyOn(window, 'addEventListener').mockImplementation(
          (type, listener, options) =>
            events.addEventListener(type, listener, options),
        )
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
          frames.push(frame),
        )
        ChangeTracker.init()
      })

      it.for([
        { key: 'y', shiftKey: false, queue: 'redoQueue' },
        { key: 'z', shiftKey: true, queue: 'redoQueue' },
        { key: 'z', shiftKey: false, queue: 'undoQueue' },
      ] as const)(
        'Ctrl+$key shift=$shiftKey restores history when released before the next frame',
        async ({ key, shiftKey, queue }) => {
          const tracker = createTracker(createState(1))
          const target = createState(2)
          tracker[queue].push(target)
          mockCanvasState(createState(3))

          events.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }),
          )
          await Promise.all(frames.splice(0).map((frame) => frame(0)))
          events.dispatchEvent(
            new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey }),
          )
          events.dispatchEvent(
            new KeyboardEvent('keyup', { key, ctrlKey: true, shiftKey }),
          )
          events.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' }))
          await Promise.all(frames.splice(0).map((frame) => frame(0)))

          expect(tracker.activeState).toEqual(target)
        },
      )

      it('captures changes when a bare modifier is released within one frame', () => {
        const tracker = createTracker(createState(1))
        const changed = createState(2)
        mockCanvasState(changed)

        events.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }),
        )
        events.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' }))

        expect(tracker.activeState).toEqual(changed)
      })
    })

    describe('text editor session', () => {
      let events: EventTarget

      beforeEach(() => {
        events = new EventTarget()
        const documentEvents = new EventTarget()
        vi.spyOn(window, 'addEventListener').mockImplementation(
          (type, listener, options) =>
            events.addEventListener(type, listener, options),
        )
        vi.spyOn(document, 'addEventListener').mockImplementation(
          (type, listener, options) =>
            documentEvents.addEventListener(type, listener, options),
        )
        vi.spyOn(LiteGraph.LGraphCanvas.prototype, 'processMouseUp')
        vi.spyOn(LiteGraph.LGraphCanvas.prototype, 'prompt')
        vi.spyOn(LiteGraph.ContextMenu.prototype, 'close')
        ChangeTracker.init()
      })

      it('captures canvas changes on mouseup without the text editor', () => {
        const tracker = createTracker(createState(1))
        const changed = createState(2)
        mockCanvasState(changed)

        events.dispatchEvent(new MouseEvent('mouseup'))

        expect(tracker.activeState).toEqual(changed)
      })

      it('does not checkpoint mouseup while the text editor is open', () => {
        const initial = createState(1)
        const tracker = createTracker(initial)
        mockCanvasState(createState(2))
        useDialogStore().showDialog({
          key: TEXT_EDITOR_DIALOG_KEY,
          component: {},
        })

        events.dispatchEvent(new MouseEvent('mouseup'))

        expect(tracker.activeState).toEqual(initial)
      })

      it('does not checkpoint mouseup while the prompt panel editor is focused', () => {
        const initial = createState(1)
        const tracker = createTracker(initial)
        mockCanvasState(createState(2))
        usePromptPanelStore().isEditorFocused = true

        events.dispatchEvent(new MouseEvent('mouseup'))

        expect(tracker.activeState).toEqual(initial)
      })

      it('still records a queue-time change while the text editor is open', () => {
        const tracker = createTracker(createState(1))
        const changed = createState(2)
        mockCanvasState(changed)
        useDialogStore().showDialog({
          key: TEXT_EDITOR_DIALOG_KEY,
          component: {},
        })

        api.dispatchCustomEvent('promptQueued', { number: 1, batchCount: 1 })

        expect(tracker.activeState).toEqual(changed)
      })
    })

    it.for([
      { editor: 'INPUT', createElement: () => document.createElement('input') },
      {
        editor: 'TEXTAREA',
        createElement: () => document.createElement('textarea'),
      },
      {
        editor: 'contenteditable',
        createElement: () => {
          const element = document.createElement('div')
          Object.defineProperty(element, 'isContentEditable', { value: true })
          return element
        },
      },
    ])(
      'leaves $editor history to the editor without scanning modals',
      ({ createElement }) => {
        vi.spyOn(document, 'activeElement', 'get').mockReturnValue(
          createElement(),
        )
        useQueueSettingsStore().mode = 'disabled'
        const querySelectorAll = vi.spyOn(document, 'querySelectorAll')
        const frames: FrameRequestCallback[] = []
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
          frames.push(frame),
        )
        const addEventListener = vi
          .spyOn(window, 'addEventListener')
          .mockImplementation(() => {})
        ChangeTracker.init()
        const keydown = addEventListener.mock.calls.find(
          ([type]) => type === 'keydown',
        )?.[1]
        assert(typeof keydown === 'function', 'keydown listener missing')

        keydown(new KeyboardEvent('keydown', { key: 'a' }))

        expect(querySelectorAll).not.toHaveBeenCalled()
        expect(frames).toHaveLength(0)
      },
    )

    it('captures editor changes when store-backed auto-queue uses change mode', async () => {
      const editor = document.createElement('input')
      vi.spyOn(document, 'activeElement', 'get').mockReturnValue(editor)
      useQueueSettingsStore().mode = 'change'
      app.ui.autoQueueEnabled = false
      const tracker = createTracker(createState(1))
      mockCanvasState(createState(2))
      const frames: FrameRequestCallback[] = []
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
        frames.push(frame),
      )
      const addEventListener = vi
        .spyOn(window, 'addEventListener')
        .mockImplementation(() => {})
      ChangeTracker.init()
      const keydown = addEventListener.mock.calls.find(
        ([type]) => type === 'keydown',
      )?.[1]
      assert(typeof keydown === 'function', 'keydown listener missing')

      keydown(new KeyboardEvent('keydown', { key: 'a' }))
      expect(frames).toHaveLength(1)
      await frames[0](0)

      expect(dispatchedEventNames()).toContain('autoQueueGraphChanged')
      expect(tracker.activeState.nodes).toHaveLength(2)
    })
  })

  describe('markModified', () => {
    it('marks the workflow modified without reading the canvas or moving the undo point', () => {
      const initial = createState(1)
      const tracker = createTracker(initial)
      const workflow = useWorkflowStore().activeWorkflow
      assert.exists(workflow)
      vi.mocked(useWorkflowStore().getWorkflowByPath).mockReturnValue(workflow)

      tracker.markModified()

      expect(workflow.isModified).toBe(true)
      expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
        'graphChanged',
        initial,
      )
      expect(app.rootGraph.serialize).not.toHaveBeenCalled()
      expect(tracker.activeState).toEqual(initial)
      expect(tracker.undoQueue).toEqual([])
    })

    it('lets the next capture clear the flag when the edit came back to the saved state', () => {
      const initial = createState(1)
      const tracker = createTracker(initial)
      const workflow = useWorkflowStore().activeWorkflow
      assert.exists(workflow)
      vi.mocked(useWorkflowStore().getWorkflowByPath).mockReturnValue(workflow)
      mockCanvasState(structuredClone(initial))
      tracker.markModified()

      tracker.captureCanvasState()
      tracker.updateModified()

      expect(workflow.isModified).toBe(false)
      expect(tracker.undoQueue).toEqual([])
    })

    it.for([
      {
        name: 'its workflow is not the active one',
        block: () => {
          useWorkflowStore().activeWorkflow = null
        },
      },
      {
        name: 'a graph is loading',
        block: () => {
          beginGraphLoad(app.rootGraph)
        },
      },
    ])('leaves the workflow alone when $name', ({ block }) => {
      const tracker = createTracker(createState(1))
      const workflow = useWorkflowStore().activeWorkflow
      assert.exists(workflow)
      workflow.isModified = false
      vi.mocked(useWorkflowStore().getWorkflowByPath).mockReturnValue(workflow)
      block()

      tracker.markModified()

      expect(workflow.isModified).toBe(false)
      expect(api.dispatchCustomEvent).not.toHaveBeenCalledWith(
        'graphChanged',
        expect.anything(),
      )
    })
  })

  describe('unserializable state', () => {
    function cyclicState() {
      const state = createState(2)
      const node = state.nodes[0] as unknown as Record<string, unknown>
      node.mode = { 0: { graph: state } }
      return state
    }

    it('skips the debounced squash instead of throwing from its timer', async () => {
      const initial = createState(1)
      const tracker = createTracker(initial)
      mockCanvasState(cyclicState())

      const squash = tracker.squashState()
      await vi.advanceTimersByTimeAsync(50)

      await expect(squash).resolves.toBeUndefined()
      expect(tracker.activeState).toEqual(initial)
      expect(tracker.undoQueue).toEqual([])
    })

    it('still fails the save instead of saving the last captured state', () => {
      const tracker = createTracker(createState(1))
      mockCanvasState(cyclicState())

      expect(() => tracker.captureCanvasState()).toThrow(/circular/)
      expect(() => tracker.prepareForSave()).toThrow(/circular/)
    })
  })

  describe('captureCanvasState', () => {
    describe('guards', () => {
      it('is a no-op when the workflow owns no graph', () => {
        const tracker = createTracker()
        const original = tracker.activeState
        tracker.workflow.releaseGraph()

        tracker.captureCanvasState()

        expect(app.rootGraph.serialize).not.toHaveBeenCalled()
        expect(tracker.activeState).toBe(original)
      })

      it('snapshots the workflow graph even while another graph is on the canvas', () => {
        const tracker = createTracker(createState(1))
        const ownState = createState(2)
        const ownGraph = new LGraph()
        vi.spyOn(ownGraph, 'serialize').mockReturnValue(ownState as never)
        tracker.workflow.adoptGraph(ownGraph)
        mockCanvasState(createState(3))

        tracker.captureCanvasState()

        expect(app.rootGraph.serialize).not.toHaveBeenCalled()
        expect(tracker.activeState).toEqual(ownState)
        expect(tracker.undoQueue).toHaveLength(1)
      })

      it('is a no-op when changeCount > 0', () => {
        const tracker = createTracker()
        tracker.beforeChange()

        tracker.captureCanvasState()

        expect(app.rootGraph.serialize).not.toHaveBeenCalled()
      })

      it('is a no-op while the graph is loading', () => {
        const tracker = createTracker()
        beginGraphLoad(app.rootGraph)

        tracker.captureCanvasState()

        expect(app.rootGraph.serialize).not.toHaveBeenCalled()
      })

      it('is a no-op when _restoringState is true', () => {
        const tracker = createTracker()
        tracker._restoringState = true

        tracker.captureCanvasState()

        expect(app.rootGraph.serialize).not.toHaveBeenCalled()
      })

      it('is a no-op and calls assert when called on inactive tracker', () => {
        const tracker = createTracker()
        useWorkflowStore().activeWorkflow = fromPartial({
          changeTracker: {},
        })

        tracker.captureCanvasState()

        expect(app.rootGraph.serialize).not.toHaveBeenCalled()
        expect(mockAssert).toHaveBeenCalledWith(
          false,
          'ChangeTracker.captureCanvasState() called on inactive tracker',
        )
      })

      describe('canvas ownership', () => {
        it('does not copy the canvas graph into a workflow activated without a graph load', () => {
          const trackerA = createTracker(createState(2))
          bindCanvasTracker(trackerA)
          mockCanvasState(createState(2))

          const originalB = createState(0)
          const trackerB = createTracker(originalB)

          trackerB.captureCanvasState()

          expect(trackerB.activeState).toBe(originalB)
          expect(trackerB.activeState.nodes).toHaveLength(0)
          expect(mockAssert).toHaveBeenCalledWith(
            false,
            "ChangeTracker.captureCanvasState() called while another workflow's graph is on the canvas",
          )
        })

        it('does not persist the canvas graph via deactivate() into an unbound workflow', () => {
          const trackerA = createTracker(createState(2))
          bindCanvasTracker(trackerA)
          mockCanvasState(createState(2))

          const originalB = createState(0)
          const trackerB = createTracker(originalB)

          trackerB.deactivate()

          expect(trackerB.activeState).toBe(originalB)
          expect(app.rootGraph.serialize).not.toHaveBeenCalled()
          expect(mockAssert).not.toHaveBeenCalled()
        })

        it('captures the canvas once the tracker is bound to the canvas', () => {
          const trackerA = createTracker(createState(2))
          bindCanvasTracker(trackerA)

          const trackerB = createTracker(createState(0))
          bindCanvasTracker(trackerB)
          const canvasState = createState(3)
          mockCanvasState(canvasState)

          trackerB.captureCanvasState()

          expect(trackerB.activeState).toEqual(canvasState)
          expect(mockAssert).not.toHaveBeenCalled()
        })

        it('is permissive when no tracker has been bound to the canvas yet', () => {
          const tracker = createTracker(createState(0))
          const canvasState = createState(1)
          mockCanvasState(canvasState)

          tracker.captureCanvasState()

          expect(tracker.activeState).toEqual(canvasState)
        })

        it('silently skips capture while the canvas is being replaced', () => {
          const original = createState(0)
          const tracker = createTracker(original)
          invalidateCanvasTracker()
          mockCanvasState(createState(1))

          tracker.captureCanvasState()

          expect(tracker.activeState).toBe(original)
          expect(app.rootGraph.serialize).not.toHaveBeenCalled()
          expect(mockAssert).not.toHaveBeenCalled()
        })
      })
    })

    describe('state capture', () => {
      it('pushes to undoQueue, updates activeState, and calls updateModified', () => {
        const initial = createState(1)
        const tracker = createTracker(initial)
        const changed = createState(2)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(tracker.undoQueue).toHaveLength(1)
        expect(tracker.undoQueue[0]).toEqual(initial)
        expect(tracker.activeState).toEqual(changed)
        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'autoQueueGraphChanged',
        )
      })

      it.for(['disabled', 'instant-idle', 'instant-running'] as const)(
        'does not dispatch an auto-queue change in %s mode',
        (mode) => {
          useQueueSettingsStore().mode = mode
          const initial = createState(1)
          const changed = structuredClone(initial)
          changed.nodes[0].widgets_values = [2]
          const tracker = createTracker(initial)
          mockCanvasState(changed)

          tracker.captureCanvasState()

          expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
            'graphChanged',
            changed,
          )
          expectAutoQueueGraphChangedNotDispatched()
        },
      )

      it('does not dispatch an auto-queue change for legacy instant mode', () => {
        useQueueSettingsStore().mode = 'disabled'
        app.ui.autoQueueEnabled = true
        app.ui.autoQueueMode = 'instant'
        const initial = createState(1)
        const changed = structuredClone(initial)
        changed.nodes[0].widgets_values = [2]
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('dispatches auto-queue changes for legacy Run on change mode', () => {
        useQueueSettingsStore().mode = 'disabled'
        app.ui.autoQueueEnabled = true
        app.ui.autoQueueMode = 'change'
        const initial = createState(1)
        const changed = structuredClone(initial)
        changed.nodes[0].widgets_values = [2]
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'autoQueueGraphChanged',
        )
      })

      it('detects a change after a listener mutates the prior checkpoint', () => {
        const initial = createState(1)
        initial.nodes[0].widgets_values = [0]
        const canvasState = structuredClone(initial)
        canvasState.nodes[0].widgets_values = [1]
        const tracker = createTracker(initial)
        mockCanvasState(canvasState)
        vi.mocked(api.dispatchCustomEvent).mockImplementationOnce((event) => {
          if (event === 'graphChanged') {
            tracker.activeState.nodes[0].widgets_values = [2]
          }
          return true
        })

        tracker.captureCanvasState()
        vi.mocked(api.dispatchCustomEvent).mockClear()
        mockCanvasState(canvasState)
        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'autoQueueGraphChanged',
        )
      })

      it('decides execution relevance before graphChanged listeners run', () => {
        const initial = createState(1)
        initial.nodes[0].widgets_values = [1]
        const changed = structuredClone(initial)
        changed.nodes[0].widgets_values = [2]
        const tracker = createTracker(initial)
        mockCanvasState(changed)
        vi.mocked(api.dispatchCustomEvent).mockImplementation((event) => {
          if (event === 'graphChanged') {
            tracker.activeState.nodes[0].widgets_values = [1]
          }
          return true
        })

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'autoQueueGraphChanged',
        )
      })

      it('keeps mutable widget and property data isolated when consecutive edits reuse text', async () => {
        const initial = createState(1)
        initial.nodes[0].widgets_values = ['prompt', 'first']
        initial.nodes[0].properties = { metadata: { label: 'caption' } }
        const live = structuredClone(initial)
        const tracker = createTracker(structuredClone(initial))
        mockCanvasState(live)

        live.nodes[0].pos = [20, 40]
        tracker.captureCanvasState()
        const moved = structuredClone(live)

        live.nodes[0].widgets_values = ['prompt', 'second']
        tracker.captureCanvasState()
        live.nodes[0].properties.title = 'late'
        await vi.advanceTimersByTimeAsync(50)

        expect(tracker.activeState).toEqual(live)
        const active = tracker.activeState.nodes[0]
        assert(Array.isArray(active.widgets_values))
        active.widgets_values[0] = 'edited'
        const metadata = active.properties.metadata
        assert(metadata && typeof metadata === 'object' && 'label' in metadata)
        metadata.label = 'edited'

        expect(tracker.undoQueue).toEqual([initial, moved])
        expect(live.nodes[0].widgets_values).toEqual(['prompt', 'second'])
        expect(live.nodes[0].properties.metadata).toEqual({ label: 'caption' })
      })

      it('squashes late serialized updates into the captured state', async () => {
        const initial = createState(1)
        const changed = structuredClone(initial)
        changed.nodes[0].widgets_values = [2]
        const squashed = structuredClone(changed)
        squashed.nodes[0].widgets_values = [3]
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()
        mockCanvasState(squashed)
        await vi.advanceTimersByTimeAsync(50)

        expect(tracker.activeState).toEqual(squashed)
        expect(tracker.undoQueue).toEqual([initial])
        expect(dispatchedEventNames()).toEqual([
          'graphChanged',
          'autoQueueGraphChanged',
          'graphChanged',
          'autoQueueGraphChanged',
        ])
      })

      it('keeps a transaction undoable when an earlier debounce finishes mid-change', async () => {
        const initial = createState(1)
        const changed = structuredClone(initial)
        changed.nodes[0].pos = [10, 0]
        const transaction = structuredClone(changed)
        transaction.nodes[0].pos = [20, 0]
        const tracker = createTracker(initial)
        mockCanvasState(changed)
        tracker.captureCanvasState()

        tracker.beforeChange()
        mockCanvasState(transaction)
        await vi.advanceTimersByTimeAsync(50)
        tracker.afterChange()
        await tracker.undo()

        expect(tracker.activeState).toEqual(changed)
        expect(tracker.undoQueue).toEqual([initial])
        expect(tracker.redoQueue).toEqual([transaction])
      })

      it('does not squash after canvas ownership changes', async () => {
        const initial = createState(1)
        const changed = structuredClone(initial)
        changed.nodes[0].widgets_values = [2]
        const lateState = structuredClone(changed)
        lateState.nodes[0].widgets_values = [3]
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()
        mockCanvasState(lateState)
        bindCanvasTracker(createTracker())
        useWorkflowStore().activeWorkflow = fromPartial({
          changeTracker: tracker,
        })
        await vi.advanceTimersByTimeAsync(50)

        expect(tracker.activeState).toEqual(changed)
      })

      it('does not emit an execution change for a late layout-only update', async () => {
        const initial = createState(1)
        const changed = structuredClone(initial)
        changed.nodes[0].widgets_values = [2]
        const squashed = structuredClone(changed)
        squashed.nodes[0].pos = [40, 50]
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()
        vi.mocked(api.dispatchCustomEvent).mockClear()
        mockCanvasState(squashed)
        await vi.advanceTimersByTimeAsync(50)

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          squashed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it.for([
        {
          name: 'tracker becomes inactive',
          blockSquash: () => {
            useWorkflowStore().activeWorkflow = fromPartial({
              changeTracker: {},
            })
          },
        },
        {
          name: 'graph loading starts',
          blockSquash: () => {
            beginGraphLoad(app.rootGraph)
          },
        },
      ])(
        'does not squash when $name before the debounce finishes',
        async ({ blockSquash }) => {
          const initial = createState(1)
          const changed = structuredClone(initial)
          changed.nodes[0].widgets_values = [2]
          const lateState = structuredClone(changed)
          lateState.nodes[0].widgets_values = [3]
          const tracker = createTracker(initial)
          mockCanvasState(changed)

          tracker.captureCanvasState()
          mockCanvasState(lateState)
          blockSquash()
          await vi.advanceTimersByTimeAsync(50)

          expect(tracker.activeState).toEqual(changed)
        },
      )

      it('does not push when state is identical', () => {
        const state = createState()
        const tracker = createTracker(state)
        mockCanvasState(state)

        tracker.captureCanvasState()

        expect(tracker.undoQueue).toHaveLength(0)
      })

      it('does not push when only the recomputed node execution order differs', () => {
        const initial = createState(2)
        const tracker = createTracker(initial)
        const reordered = structuredClone(initial)
        reordered.nodes[0].order = 1
        reordered.nodes[1].order = 0
        mockCanvasState(reordered)

        tracker.captureCanvasState()

        expect(tracker.undoQueue).toHaveLength(0)
        expect(api.dispatchCustomEvent).not.toHaveBeenCalledWith(
          'graphChanged',
          expect.anything(),
        )
      })

      it.for([
        {
          name: 'node position',
          mutate: (state: ComfyWorkflowJSON) => {
            state.nodes[0].pos = [40, 50]
          },
        },
        {
          name: 'node size',
          mutate: (state: ComfyWorkflowJSON) => {
            state.nodes[0].size = [200, 100]
          },
        },
        {
          name: 'collapsed state',
          mutate: (state: ComfyWorkflowJSON) => {
            state.nodes[0].flags = { collapsed: true }
          },
        },
        {
          name: 'node title',
          mutate: (state: ComfyWorkflowJSON) => {
            state.nodes[0].title = 'Renamed node'
          },
        },
        {
          name: 'node colors',
          mutate: (state: ComfyWorkflowJSON) => {
            state.nodes[0].color = '#112233'
            state.nodes[0].bgcolor = '#445566'
            state.nodes[0].boxcolor = '#778899'
          },
        },
        {
          name: 'group layout',
          mutate: (state: ComfyWorkflowJSON) => {
            state.groups = [
              {
                title: 'Test Group',
                bounding: [0, 0, 400, 300],
              },
            ]
          },
        },
      ])('does not dispatch autoQueueGraphChanged for $name', ({ mutate }) => {
        const initial = createState(1)
        const tracker = createTracker(initial)
        const changed = structuredClone(initial)
        mutate(changed)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('does not dispatch a graph change for the canvas viewport', () => {
        const initial = createState(1)
        const tracker = createTracker(initial)
        const changed = structuredClone(initial)
        changed.extra = {
          ds: {
            scale: 2,
            offset: [40, 50],
          },
        }
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).not.toHaveBeenCalled()
      })

      it('ignores link metadata changes that preserve the connection', () => {
        const initial = createState(2)
        initial.links = [
          [1, initial.nodes[0].id, 0, initial.nodes[1].id, 0, '*'],
        ]
        const tracker = createTracker(initial)
        const changed = structuredClone(initial)
        changed.links = [
          [2, changed.nodes[0].id, 0, changed.nodes[1].id, 0, '*'],
        ]
        changed.reroutes = [{ id: 1, pos: [40, 50], linkIds: [2] }]
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('normalizes equivalent v0.4 and v1 links', async () => {
        const initial = createState(2)
        initial.links = [
          [1, initial.nodes[0].id, 1, initial.nodes[1].id, 2, '*'],
        ]
        Reflect.set(initial.links[0], 2, '1')
        Reflect.set(initial.links[0], 4, '2')
        const changed = await requireValidWorkflow({
          ...structuredClone(initial),
          version: 1,
          state: {
            lastGroupId: 0,
            lastNodeId: initial.last_node_id,
            lastLinkId: initial.last_link_id,
            lastRerouteId: 0,
          },
          links: [
            {
              id: 1,
              origin_id: initial.nodes[0].id,
              origin_slot: 1,
              target_id: initial.nodes[1].id,
              target_slot: 2,
              type: '*',
            },
          ],
        })
        changed.nodes[0].pos = [40, 50]
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('normalizes omitted v1 links and empty v0.4 links', async () => {
        const initial = await requireValidWorkflow({
          ...createState(1),
          version: 1,
          state: {
            lastGroupId: 0,
            lastNodeId: 1,
            lastLinkId: 0,
            lastRerouteId: 0,
          },
        })
        Reflect.deleteProperty(initial, 'links')
        const changed = createState(1)
        changed.nodes[0].id = initial.nodes[0].id
        changed.nodes[0].pos = [40, 50]
        changed.last_node_id = Number(initial.nodes[0].id)
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('normalizes string and numeric link slot indices', async () => {
        const base = createState(2)
        const initial = await requireValidWorkflow({
          ...base,
          version: 1,
          state: {
            lastGroupId: 0,
            lastNodeId: base.last_node_id,
            lastLinkId: 1,
            lastRerouteId: 0,
          },
          links: [
            {
              id: 1,
              origin_id: base.nodes[0].id,
              origin_slot: 1,
              target_id: base.nodes[1].id,
              target_slot: 2,
              type: '*',
            },
          ],
        })
        const initialLink = initial.links?.[0]
        assert.exists(initialLink, 'Expected a v1 object link')
        assert(!Array.isArray(initialLink), 'Expected a v1 object link')
        Object.assign(initialLink, {
          origin_slot: '1',
          target_slot: '2',
        })
        const changed = structuredClone(base)
        changed.links = [[1, base.nodes[0].id, 1, base.nodes[1].id, 2, '*']]
        changed.nodes[0].pos = [40, 50]
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('normalizes string and numeric node IDs', () => {
        const initial = createState(2)
        initial.links = [
          [1, initial.nodes[0].id, 0, initial.nodes[1].id, 0, '*'],
        ]
        const changed = structuredClone(initial)
        for (const node of initial.nodes) {
          node.id = String(node.id)
        }
        const initialLink = initial.links[0]
        initialLink[1] = String(initialLink[1])
        initialLink[3] = String(initialLink[3])
        changed.nodes[0].pos = [40, 50]
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('detects v1 link endpoint changes', async () => {
        const base = createState(2)
        const initial = await requireValidWorkflow({
          ...base,
          version: 1,
          state: {
            lastGroupId: 0,
            lastNodeId: base.last_node_id,
            lastLinkId: 1,
            lastRerouteId: 0,
          },
          links: [
            {
              id: 1,
              origin_id: base.nodes[0].id,
              origin_slot: 1,
              target_id: base.nodes[1].id,
              target_slot: 2,
              type: '*',
            },
          ],
        })
        const changed = structuredClone(initial)
        const changedLink = changed.links?.[0]
        assert.exists(changedLink, 'Expected a v1 object link')
        assert(!Array.isArray(changedLink), 'Expected a v1 object link')
        changedLink.target_slot = 3
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'autoQueueGraphChanged',
        )
      })

      it('ignores serialized input slot index drift', () => {
        const initial = createState(1)
        initial.nodes[0].inputs = [
          {
            name: 'input',
            type: '*',
            link: null,
            slot_index: 2,
          },
        ]
        const changed = structuredClone(initial)
        Reflect.deleteProperty(changed.nodes[0].inputs?.[0] ?? {}, 'slot_index')
        changed.nodes[0].pos = [40, 50]
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('ignores slot presentation metadata changes', () => {
        const initial = createState(1)
        initial.nodes[0].inputs = [
          {
            name: 'input',
            type: '*',
            link: null,
          },
        ]
        initial.nodes[0].outputs = [
          {
            name: 'output',
            type: '*',
            links: [],
          },
        ]
        const changed = structuredClone(initial)
        Object.assign(changed.nodes[0].inputs?.[0] ?? {}, {
          label: 'Input label',
          localized_name: 'Localized input',
          color_on: '#112233',
          color_off: '#445566',
        })
        Object.assign(changed.nodes[0].outputs?.[0] ?? {}, {
          label: 'Output label',
          localized_name: 'Localized output',
          color_on: '#778899',
          color_off: '#aabbcc',
        })
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('ignores link ordering changes', () => {
        const initial = createState(3)
        initial.links = [
          [1, initial.nodes[0].id, 0, initial.nodes[1].id, 0, '*'],
          [2, initial.nodes[1].id, 0, initial.nodes[2].id, 0, '*'],
        ]
        const changed = structuredClone(initial)
        assert.exists(changed.links, 'links missing')
        changed.links.reverse()
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(tracker.undoQueue).toHaveLength(0)
        expectAutoQueueGraphChangedNotDispatched()
      })

      it.for([
        {
          name: 'widget value',
          mutate: (state: ComfyWorkflowJSON) => {
            state.nodes[0].widgets_values = [2]
          },
        },
        {
          name: 'node mode',
          mutate: (state: ComfyWorkflowJSON) => {
            state.nodes[0].mode = 2
          },
        },
        {
          name: 'connection',
          mutate: (state: ComfyWorkflowJSON) => {
            state.links = [[1, state.nodes[0].id, 0, state.nodes[1].id, 0, '*']]
          },
        },
        {
          name: 'node addition',
          mutate: (state: ComfyWorkflowJSON) => {
            const addedNode = structuredClone(state.nodes[0])
            addedNode.id = 999
            state.nodes.push(addedNode)
          },
        },
        {
          name: 'node removal',
          mutate: (state: ComfyWorkflowJSON) => {
            state.nodes.pop()
          },
        },
      ])(
        'dispatches autoQueueGraphChanged for a $name change',
        ({ mutate }) => {
          const initial = createState(2)
          const tracker = createTracker(initial)
          const changed = structuredClone(initial)
          mutate(changed)
          mockCanvasState(changed)

          tracker.captureCanvasState()

          expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
            'autoQueueGraphChanged',
          )
        },
      )

      it('ignores layout changes inside a subgraph', async () => {
        const initial = await createSubgraphState()
        const tracker = createTracker(initial)
        const changed = structuredClone(initial)
        const interior = getSubgraphDefinition(changed).nodes[0]
        interior.pos = [40, 50]
        interior.size = [200, 100]
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('detects widget changes inside a subgraph', async () => {
        const initial = await createSubgraphState()
        const tracker = createTracker(initial)
        const changed = structuredClone(initial)
        const interior = getSubgraphDefinition(changed).nodes[0]
        interior.widgets_values = [2]
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'autoQueueGraphChanged',
        )
      })

      it('detects widget changes inside a nested subgraph', async () => {
        const nested = createNestedSubgraphs({
          depth: 2,
          nodesPerLevel: 1,
        })
        const leafNode = nested.leafSubgraph?.nodes[0]
        assert.exists(leafNode, 'nested leaf node missing')
        for (const subgraph of nested.subgraphs) {
          nested.rootGraph.subgraphs.set(subgraph.id, subgraph)
        }
        const initial = await requireValidWorkflow(nested.rootGraph.serialize())
        const leafId = nested.leafSubgraph?.id
        assert(leafId, 'nested leaf id missing')
        const rootDefinitions = initial.definitions?.subgraphs
        assert.exists(rootDefinitions, 'subgraph definitions missing')
        const leafIndex = rootDefinitions.findIndex(
          (subgraph) => subgraph.id === leafId,
        )
        const parent = rootDefinitions.find(
          (subgraph) => subgraph.id !== leafId,
        )
        assert(leafIndex !== -1, 'nested subgraph definitions missing')
        assert.exists(parent, 'nested subgraph definitions missing')
        const [leaf] = rootDefinitions.splice(leafIndex, 1)
        parent.definitions = { subgraphs: [leaf] }
        const initialLeaf = findSubgraphDefinition(initial, leafId)
        assert.exists(initialLeaf, 'nested leaf definition missing')
        const initialLeafNode = initialLeaf.nodes[0]
        initialLeafNode.widgets_values = [1]
        const tracker = createTracker(initial)

        const changed = structuredClone(initial)
        const changedLeaf = findSubgraphDefinition(changed, leafId)
        assert.exists(changedLeaf, 'nested leaf definition missing')
        const changedLeafNode = changedLeaf.nodes[0]
        changedLeafNode.widgets_values = [2]
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'autoQueueGraphChanged',
        )
      })

      it('detects data changes when optional subgraph collections are omitted', async () => {
        const initial = await createSubgraphState()
        const changed = structuredClone(initial)
        const interior = getSubgraphDefinition(changed).nodes[0]
        interior.widgets_values = [2]
        omitOptionalSubgraphCollections(initial)
        omitOptionalSubgraphCollections(changed)
        const tracker = createTracker(initial)
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'autoQueueGraphChanged',
        )
      })

      it('ignores subgraph presentation metadata changes', async () => {
        const initial = await createSubgraphState()
        const tracker = createTracker(initial)
        const changed = structuredClone(initial)
        const subgraph = getSubgraphDefinition(changed)
        subgraph.name = 'Renamed subgraph'
        subgraph.description = 'Updated description'
        subgraph.category = 'Updated category'
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('ignores subgraph boundary-node layout changes', async () => {
        const initial = await createSubgraphState()
        const tracker = createTracker(initial)
        const changed = structuredClone(initial)
        const subgraph = getSubgraphDefinition(changed)
        subgraph.inputNode.bounding = [10, 20, 30, 40]
        subgraph.inputNode.pinned = true
        subgraph.outputNode.bounding = [50, 60, 70, 80]
        subgraph.outputNode.pinned = true
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it('ignores subgraph definition order changes', async () => {
        const initial = await createSubgraphState(2)
        const tracker = createTracker(initial)
        const changed = structuredClone(initial)
        const subgraphs = changed.definitions?.subgraphs
        assert.exists(subgraphs, 'subgraph definitions missing')
        subgraphs.reverse()
        mockCanvasState(changed)

        tracker.captureCanvasState()

        expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
          'graphChanged',
          changed,
        )
        expectAutoQueueGraphChangedNotDispatched()
      })

      it.for(['Note', 'MarkdownNote'])(
        'ignores content changes to the %s node',
        (nodeType) => {
          const initial = createState(1)
          initial.nodes[0].type = nodeType
          initial.nodes[0].widgets_values = ['Initial content']
          const tracker = createTracker(initial)
          const changed = structuredClone(initial)
          changed.nodes[0].widgets_values = ['Updated content']
          mockCanvasState(changed)

          tracker.captureCanvasState()

          expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
            'graphChanged',
            changed,
          )
          expectAutoQueueGraphChangedNotDispatched()
        },
      )

      it('clears redoQueue on new change', () => {
        const tracker = createTracker(createState(1))
        tracker.redoQueue.push(createState(3))
        mockCanvasState(createState(2))

        tracker.captureCanvasState()

        expect(tracker.redoQueue).toHaveLength(0)
      })

      it('produces a single undo entry for a beforeChange/afterChange transaction', () => {
        const tracker = createTracker(createState(1))
        const intermediate = createState(2)
        const final = createState(3)

        tracker.beforeChange()
        mockCanvasState(intermediate)
        tracker.captureCanvasState()
        expect(tracker.undoQueue).toHaveLength(0)

        mockCanvasState(final)
        tracker.afterChange()

        expect(tracker.undoQueue).toHaveLength(1)
        expect(tracker.activeState).toEqual(final)
      })

      it('still captures a transaction after an unmatched afterChange', () => {
        const tracker = createTracker(createState(1))
        const final = createState(2)

        tracker.afterChange()
        tracker.beforeChange()
        mockCanvasState(final)
        tracker.afterChange()

        expect(tracker.activeState).toEqual(final)
      })

      it('announces the captured state and the state it pushed for undo', () => {
        const initial = createState(1)
        const tracker = createTracker(initial)
        const captures: GraphStateCapture[] = []
        onTestFinished(
          onGraphStateCaptured((capture) => captures.push(capture)),
        )
        mockCanvasState(createState(2))

        tracker.captureCanvasState()

        expect(captures).toHaveLength(1)
        expect(captures[0].workflow).toBe(tracker.workflow)
        expect(captures[0].state).toBe(tracker.activeState)
        expect(captures[0].previous).toBe(initial)
        expect(tracker.undoQueue.at(-1)).toBe(initial)
      })

      it('announces an unchanged capture with the active state as both states', () => {
        const tracker = createTracker(createState(1))
        const active = tracker.activeState
        const captures: GraphStateCapture[] = []
        onTestFinished(
          onGraphStateCaptured((capture) => captures.push(capture)),
        )
        mockCanvasState(structuredClone(active))

        tracker.captureCanvasState()

        expect(captures).toHaveLength(1)
        expect(captures[0].state).toBe(active)
        expect(captures[0].previous).toBe(active)
        expect(tracker.undoQueue).toHaveLength(0)
      })

      it('caps undoQueue at MAX_HISTORY', () => {
        const tracker = createTracker(createState(1))
        for (let i = 0; i < ChangeTracker.MAX_HISTORY; i++) {
          tracker.undoQueue.push(createState(1))
        }
        expect(tracker.undoQueue).toHaveLength(ChangeTracker.MAX_HISTORY)

        mockCanvasState(createState(2))
        tracker.captureCanvasState()

        expect(tracker.undoQueue).toHaveLength(ChangeTracker.MAX_HISTORY)
      })
    })
  })

  describe('repeated captures of the same graph', () => {
    function stateWithWidget(value: number, base = createState(1)) {
      const state = structuredClone(base)
      state.nodes[0].widgets_values = [value]
      return state
    }

    function captureUnchanged(tracker: ChangeTracker, times = 2) {
      const { activeState } = tracker
      const history = {
        undo: [...tracker.undoQueue],
        redo: [...tracker.redoQueue],
      }
      vi.mocked(api.dispatchCustomEvent).mockClear()

      for (let i = 0; i < times; i++)
        expect(tracker.captureCanvasState()).toBe(true)

      expect(tracker.activeState).toBe(activeState)
      expect(tracker.undoQueue).toEqual(history.undo)
      expect(tracker.redoQueue).toEqual(history.redo)
      expect(api.dispatchCustomEvent).not.toHaveBeenCalled()
    }

    it('reports success without history or events when nothing changed', () => {
      const tracker = createTracker(stateWithWidget(1))
      mockCanvasState(structuredClone(tracker.activeState))

      captureUnchanged(tracker, 3)
    })

    it('records a change that follows several unchanged captures', () => {
      const initial = stateWithWidget(1)
      const changed = stateWithWidget(2, initial)
      const tracker = createTracker(initial)
      mockCanvasState(structuredClone(initial))
      captureUnchanged(tracker, 3)

      mockCanvasState(changed)

      expect(tracker.captureCanvasState()).toBe(true)
      expect(tracker.activeState).toEqual(changed)
      expect(tracker.undoQueue).toEqual([initial])
      expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
        'graphChanged',
        changed,
      )
      captureUnchanged(tracker)
    })

    it('records both steps when a change is reverted by hand', () => {
      const initial = stateWithWidget(1)
      const changed = stateWithWidget(2, initial)
      const tracker = createTracker(initial)
      mockCanvasState(structuredClone(initial))
      captureUnchanged(tracker)

      mockCanvasState(changed)
      tracker.captureCanvasState()
      captureUnchanged(tracker)
      mockCanvasState(structuredClone(initial))
      tracker.captureCanvasState()

      expect(tracker.activeState).toEqual(initial)
      expect(tracker.undoQueue).toEqual([initial, changed])
      captureUnchanged(tracker)
    })

    it('keeps Redo through unchanged captures after Undo, and records an edit made after Redo', async () => {
      const initial = stateWithWidget(1)
      const changed = stateWithWidget(2, initial)
      const tracker = createTracker(initial)
      mockCanvasState(changed)
      tracker.captureCanvasState()
      captureUnchanged(tracker)

      await tracker.undo()
      captureUnchanged(tracker)
      expect(tracker.activeState).toEqual(initial)
      expect(tracker.redoQueue).toEqual([changed])

      await tracker.redo()
      captureUnchanged(tracker)
      expect(tracker.activeState).toEqual(changed)
      expect(tracker.undoQueue).toEqual([initial])

      mockCanvasState(structuredClone(initial))
      tracker.captureCanvasState()
      expect(tracker.activeState).toEqual(initial)
      expect(tracker.undoQueue).toEqual([initial, changed])
    })

    it('records the state Undo left when the graph returns to the undone edit', async () => {
      const initial = stateWithWidget(1)
      const changed = stateWithWidget(2, initial)
      const tracker = createTracker(initial)
      mockCanvasState(changed)
      tracker.captureCanvasState()
      captureUnchanged(tracker)
      await tracker.undo()

      mockCanvasState(structuredClone(changed))
      tracker.captureCanvasState()

      expect(tracker.activeState).toEqual(changed)
      expect(tracker.undoQueue).toEqual([initial])
      expect(tracker.redoQueue).toEqual([])
    })

    it('compares each tab with its own state after switching away and back', () => {
      const first = createTracker(stateWithWidget(1))
      const firstActive = useWorkflowStore().activeWorkflow
      mockCanvasState(structuredClone(first.activeState))
      captureUnchanged(first)
      first.deactivate()

      const second = createTracker(stateWithWidget(5))
      mockCanvasState(structuredClone(second.activeState))
      captureUnchanged(second)
      second.deactivate()

      useWorkflowStore().activeWorkflow = firstActive
      mockCanvasState(structuredClone(first.activeState))
      captureUnchanged(first)
      const before = first.activeState
      const edited = stateWithWidget(2, before)
      mockCanvasState(edited)
      first.captureCanvasState()

      expect(first.activeState).toEqual(edited)
      expect(first.undoQueue).toEqual([before])
      expect(second.undoQueue).toEqual([])
    })

    it.for([
      {
        name: 'reset() supplies another state',
        replace: (tracker: ChangeTracker, state: ComfyWorkflowJSON) =>
          tracker.reset(state),
      },
      {
        name: 'activeState is assigned from outside',
        replace: (tracker: ChangeTracker, state: ComfyWorkflowJSON) => {
          tracker.activeState = state
        },
      },
      {
        name: 'activeState is edited in place',
        replace: (tracker: ChangeTracker, state: ComfyWorkflowJSON) => {
          tracker.activeState.nodes = state.nodes
        },
      },
    ])('captures the unchanged graph again when $name', ({ replace }) => {
      const live = stateWithWidget(1)
      const replacement = stateWithWidget(9, live)
      const tracker = createTracker(structuredClone(live))
      mockCanvasState(live)
      captureUnchanged(tracker)

      replace(tracker, structuredClone(replacement))
      tracker.captureCanvasState()

      expect(tracker.activeState).toEqual(live)
      expect(tracker.undoQueue).toEqual([replacement])
      expect(api.dispatchCustomEvent).toHaveBeenCalledWith('graphChanged', live)
    })

    describe.for([
      {
        name: 'a circular reference',
        unencodable: () => {
          const value: Record<string, unknown> = {}
          value.self = value
          return value
        },
      },
      { name: 'a BigInt', unencodable: () => 1n },
    ])('with $name in activeState', ({ unencodable }) => {
      function trackerWith(live: ComfyWorkflowJSON) {
        const tracker = createTracker(structuredClone(live))
        mockCanvasState(live)
        return tracker
      }

      it('captures the graph again when the value is in compared data', () => {
        const live = stateWithWidget(1)
        const tracker = trackerWith(live)
        captureUnchanged(tracker)
        const edited = tracker.activeState
        edited.nodes[0].properties.broken = fromAny(unencodable())

        expect(tracker.captureCanvasState()).toBe(true)

        expect(tracker.activeState).toEqual(live)
        expect(tracker.undoQueue).toHaveLength(1)
        expect(tracker.undoQueue[0]).toBe(edited)
        captureUnchanged(tracker)
      })

      it('sees no change when the value is in ignored data, and still captures a later edit of activeState', () => {
        const live = stateWithWidget(1)
        const tracker = trackerWith(live)
        tracker.activeState.config = fromAny({ broken: unencodable() })
        captureUnchanged(tracker, 3)
        const edited = tracker.activeState
        edited.nodes[0].widgets_values = [9]

        expect(tracker.captureCanvasState()).toBe(true)

        expect(tracker.activeState).toEqual(live)
        expect(tracker.undoQueue).toHaveLength(1)
        expect(tracker.undoQueue[0]).toBe(edited)
      })
    })

    it('records a change that only an extension onSerialize hook exposes', () => {
      const graph = new LGraph()
      const node = new LGraphNode('extension node')
      graph.add(node)
      let extensionValue = 1
      node.onSerialize = (data) => {
        data.properties = { ...data.properties, extensionValue }
      }
      const tracker = createTracker()
      tracker.workflow.adoptGraph(graph)
      tracker.reset(fromAny(graph.serialize()))
      captureUnchanged(tracker)
      const before = tracker.activeState

      extensionValue = 2
      tracker.captureCanvasState()

      expect(tracker.undoQueue).toEqual([before])
      expect(tracker.activeState.nodes[0].properties).toMatchObject({
        extensionValue: 2,
      })
      captureUnchanged(tracker)
    })
  })

  describe('undo and redo', () => {
    function recordRestores(): GraphRestore[] {
      const restores: GraphRestore[] = []
      onTestFinished(onGraphRestored((restore) => restores.push(restore)))
      return restores
    }

    it.for(['undo', 'redo'] as const)(
      "announces the %s with its workflow's graph and the state before and after it",
      async (direction) => {
        const restored = createState(1)
        const changed = createState(2)
        const tracker = createTracker(changed)
        const history = { undo: tracker.undoQueue, redo: tracker.redoQueue }
        history[direction].push(restored)
        const restores = recordRestores()

        await tracker[direction]()

        expect(restores).toEqual([
          {
            workflow: tracker.workflow,
            graph: app.rootGraph,
            previous: changed,
            next: restored,
            entry: restored,
          },
        ])
        expect(restores[0].previous).toBe(changed)
        expect(restores[0].entry).toBe(restored)
      },
    )

    it('keeps the node and group ids it already issued after Undo removes their owners', async () => {
      const graph = app.rootGraph
      graph.clear()
      const emptyGraph = graph.serialize()
      const emptyState = await requireValidWorkflow(emptyGraph)
      graph.add(new LGraphNode('Removed by undo'))
      graph.add(new LGraphGroup('Removed by undo'))
      const tracker = createTracker(
        await requireValidWorkflow(graph.serialize()),
      )
      tracker.undoQueue.push(emptyState)
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        graph.configure(emptyGraph)
        tracker.reset(emptyState)
        mockCanvasState(emptyState)
        return true
      })

      await tracker.undo()
      const nextNode = new LGraphNode('Added after undo')
      graph.add(nextNode)
      const nextGroup = new LGraphGroup('Added after undo')
      graph.add(nextGroup)

      expect({ node: nextNode.id, group: nextGroup.id }).toEqual({
        node: '2',
        group: 2,
      })
    })

    it.for(['undo', 'redo'] as const)(
      'keeps the live root graph id when the %s state carries an older one',
      async (direction) => {
        const liveId = app.rootGraph.id
        const restored = {
          ...createState(1),
          id: '00000000-0000-4000-8000-0000000000f1',
        }
        const tracker = createTracker({ ...createState(2), id: restored.id })
        const history = { undo: tracker.undoQueue, redo: tracker.redoQueue }
        history[direction].push(restored)

        await tracker[direction]()

        expect(vi.mocked(app.loadGraphData).mock.lastCall?.[0]).toMatchObject({
          id: liveId,
          nodes: restored.nodes,
        })
      },
    )

    it.for(['undo', 'redo'] as const)(
      'keeps the live root graph id when the %s load resets the tracker to a migrated id',
      async (direction) => {
        // A hand-written (non-UUID) root id stays on the live graph, while the
        // reload resets the tracker through ensureWorkflowId, which swaps in a
        // fresh UUID.
        const liveId = app.rootGraph.id
        const tracker = createTracker({ ...createState(2), id: liveId })
        const history = { undo: tracker.undoQueue, redo: tracker.redoQueue }
        history[direction].push({ ...createState(1), id: liveId })
        vi.mocked(app.loadGraphData).mockImplementationOnce(
          async (graphData) => {
            const loaded = graphData as ComfyWorkflowJSON
            const migrated = {
              ...loaded,
              id: '00000000-0000-4000-8000-0000000000f2',
            }
            tracker.reset(migrated)
            mockCanvasState(loaded)
            return true
          },
        )
        const restores = recordRestores()

        await tracker[direction]()

        expect(tracker.activeState.id).toBe(liveId)
        expect(restores.map(({ next }) => next.id)).toEqual([liveId])
      },
    )

    it('announces no restore when the load restores nothing', async () => {
      const tracker = createTracker(createState(2))
      tracker.undoQueue.push(createState(1))
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => false)
      const restores = recordRestores()

      await tracker.undo()

      expect(restores).toEqual([])
    })

    it('announces a restore that finishes after another workflow became active, for its own workflow', async () => {
      const tracker = createTracker(createState(2))
      tracker.undoQueue.push(createState(1))
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        createTracker(createState(3))
        return true
      })
      const restores = recordRestores()

      await tracker.undo()

      expect(restores.map(({ workflow }) => workflow)).toEqual([
        tracker.workflow,
      ])
    })

    it('keeps Redo after Undo normalizes an interior node size', async () => {
      const initial = {
        ...(await createSubgraphState()),
        id: app.rootGraph.id,
      }
      const changed = structuredClone(initial)
      getSubgraphDefinition(changed).nodes[0].widgets_values = [2]
      const normalized = structuredClone(initial)
      getSubgraphDefinition(normalized).nodes[0].size = [100, 178]
      const tracker = createTracker(changed)
      tracker.undoQueue.push(initial)
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        tracker.reset(normalized)
        mockCanvasState(normalized)
        return true
      })

      await tracker.undo()
      tracker.captureCanvasState()

      expect(tracker.undoQueue).toEqual([])
      expect(tracker.redoQueue).toEqual([changed])
      expect(tracker.activeState).toEqual(normalized)
      await tracker.redo()
      expect(tracker.activeState).toEqual(changed)
      expect(tracker.undoQueue).toEqual([normalized])
      expect(tracker.redoQueue).toEqual([])
    })

    it('clears Redo for an intentional resize after normalized Undo', async () => {
      const initial = createState(1)
      const changed = structuredClone(initial)
      changed.nodes[0].widgets_values = [2]
      const normalized = structuredClone(initial)
      normalized.nodes[0].size = [100, 178]
      const tracker = createTracker(changed)
      tracker.undoQueue.push(initial)
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        tracker.reset(normalized)
        mockCanvasState(normalized)
        return true
      })
      await tracker.undo()
      const resized = structuredClone(normalized)
      resized.nodes[0].size = [350, 220]
      mockCanvasState(resized)

      tracker.captureCanvasState()

      expect(tracker.redoQueue).toEqual([])
      expect(tracker.undoQueue).toEqual([normalized])
      expect(tracker.activeState).toEqual(resized)
      await tracker.undo()
      expect(tracker.activeState).toEqual(normalized)
      await tracker.redo()
      expect(tracker.activeState).toEqual(resized)
    })

    it.for(['undo', 'redo'] as const)(
      'keeps the restored workflow snapshot when another graph is configured during %s',
      async (direction) => {
        const restored = createState(1)
        const changed = createState(2)
        const normalized = structuredClone(restored)
        normalized.nodes[0].size = [100, 178]
        const tracker = createTracker(changed)
        const history = { undo: tracker.undoQueue, redo: tracker.redoQueue }
        history[direction].push(restored)
        vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
          tracker.reset(normalized)
          mockCanvasState(createState(3))
          return true
        })

        await tracker[direction]()

        expect(tracker.activeState).toEqual(normalized)
        expect(tracker.initialState).toEqual(changed)
        expect(history[direction]).toEqual([])
      },
    )

    it('keeps the normalized snapshot if another workflow becomes active during Undo', async () => {
      const initial = createState(1)
      const tracker = createTracker(createState(2))
      tracker.undoQueue.push(initial)
      const normalized = structuredClone(initial)
      normalized.nodes[0].size = [100, 178]
      const otherState = createState(3)
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        tracker.reset(normalized)
        createTracker(otherState)
        mockCanvasState(otherState)
        return true
      })

      await tracker.undo()

      expect(tracker.activeState).toEqual(normalized)
      expect(
        useWorkflowStore().activeWorkflow?.changeTracker.activeState,
      ).toEqual(otherState)
    })

    it('keeps Redo reachable when a load rejects after committing the normalized Undo state', async () => {
      const saved = createState(1)
      saved.nodes[0].widgets_values = [1]
      const changed = structuredClone(saved)
      changed.nodes[0].widgets_values = [2]
      const normalized = structuredClone(saved)
      normalized.nodes[0].size = [100, 178]
      const tracker = createTracker(saved)
      tracker.activeState = changed
      tracker.undoQueue.push(saved)
      const workflow = useWorkflowStore().activeWorkflow
      assert.exists(workflow)
      workflow.isModified = true
      vi.mocked(useWorkflowStore().getWorkflowByPath).mockReturnValue(workflow)
      const error = new Error('Post-load asset scan rejected')
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        tracker.reset(normalized)
        mockCanvasState(normalized)
        throw error
      })

      await expect(tracker.undo()).rejects.toThrow(error)

      expect(tracker.activeState).toEqual(normalized)
      expect(tracker.initialState).toEqual(normalized)
      expect(tracker.undoQueue).toEqual([])
      expect(tracker.redoQueue).toEqual([changed])
      expect(workflow.isModified).toBe(false)
      expect(tracker._restoringState).toBe(false)
      await tracker.redo()
      expect(tracker.activeState).toEqual(changed)
      expect(workflow.isModified).toBe(true)
    })

    it('retains the Undo target when a same-workflow reload updates the tracker instead', async () => {
      const saved = createState(1)
      saved.nodes[0].widgets_values = [1]
      const current = structuredClone(saved)
      current.nodes[0].widgets_values = [2]
      const reloaded = structuredClone(current)
      reloaded.nodes[0].size = [100, 178]
      const tracker = createTracker(saved)
      tracker.activeState = current
      tracker.undoQueue.push(saved)
      const workflow = useWorkflowStore().activeWorkflow
      assert.exists(workflow)
      workflow.isModified = true
      vi.mocked(useWorkflowStore().getWorkflowByPath).mockReturnValue(workflow)
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        tracker.reset(reloaded)
        mockCanvasState(reloaded)
        return undefined
      })

      await tracker.undo()

      expect(tracker.activeState).toEqual(reloaded)
      expect(tracker.initialState).toEqual(saved)
      expect(tracker.undoQueue).toEqual([saved])
      expect(tracker.redoQueue).toEqual([])
      expect(workflow.isModified).toBe(true)
      expect(tracker._restoringState).toBe(false)
    })

    it('keeps Redo when a late load error follows normalization of an interior node size', async () => {
      const saved = {
        ...(await createSubgraphState()),
        id: app.rootGraph.id,
      }
      const changed = structuredClone(saved)
      getSubgraphDefinition(changed).nodes[0].widgets_values = [2]
      const normalized = structuredClone(saved)
      getSubgraphDefinition(normalized).nodes[0].size = [100, 178]
      const tracker = createTracker(saved)
      tracker.activeState = changed
      tracker.undoQueue.push(saved)
      const error = new Error('Post-load asset scan rejected')
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        tracker.reset(normalized)
        mockCanvasState(normalized)
        throw error
      })

      await expect(tracker.undo()).rejects.toThrow(error)

      expect(tracker.activeState).toEqual(normalized)
      expect(tracker.initialState).toEqual(normalized)
      expect(tracker.undoQueue).toEqual([])
      expect(tracker.redoQueue).toEqual([changed])
      expect(tracker._restoringState).toBe(false)
    })

    it('retains the Undo target when an unrelated same-workflow reload precedes a late error', async () => {
      const saved = createState(1)
      saved.nodes[0].widgets_values = [1]
      const current = structuredClone(saved)
      current.nodes[0].widgets_values = [2]
      const reloaded = structuredClone(current)
      reloaded.nodes[0].size = [100, 178]
      const tracker = createTracker(saved)
      tracker.activeState = current
      tracker.undoQueue.push(saved)
      const workflow = useWorkflowStore().activeWorkflow
      assert.exists(workflow)
      workflow.isModified = true
      vi.mocked(useWorkflowStore().getWorkflowByPath).mockReturnValue(workflow)
      const error = new Error('Superseded Undo asset scan rejected')
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        tracker.reset(reloaded)
        mockCanvasState(reloaded)
        throw error
      })

      await expect(tracker.undo()).rejects.toThrow(error)

      expect(tracker.activeState).toEqual(reloaded)
      expect(tracker.initialState).toEqual(saved)
      expect(tracker.undoQueue).toEqual([saved])
      expect(tracker.redoQueue).toEqual([])
      expect(workflow.isModified).toBe(true)
      expect(tracker._restoringState).toBe(false)
    })

    it('retains a resize Undo target when an unrelated reload changes only the node size', async () => {
      const saved = createState(1)
      const current = structuredClone(saved)
      current.nodes[0].size = [400, 220]
      const reloaded = structuredClone(current)
      reloaded.nodes[0].size = [400, 260]
      const tracker = createTracker(saved)
      tracker.activeState = current
      tracker.undoQueue.push(saved)
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        tracker.reset(reloaded)
        mockCanvasState(reloaded)
        return undefined
      })

      await tracker.undo()

      expect(tracker.activeState).toEqual(reloaded)
      expect(tracker.initialState).toEqual(saved)
      expect(tracker.undoQueue).toEqual([saved])
      expect(tracker.redoQueue).toEqual([])
      expect(tracker._restoringState).toBe(false)
    })

    it.for([
      { direction: 'undo', reverse: 'redo', start: 3, end: 1 },
      { direction: 'redo', reverse: 'undo', start: 1, end: 3 },
    ] as const)(
      'applies both overlapping $direction requests',
      async ({ direction, reverse, start, end }) => {
        vi.useFakeTimers()
        onTestFinished(() => {
          vi.useRealTimers()
        })
        const current = createState(start)
        const intermediate = createState(2)
        const final = createState(end)
        const tracker = createTracker(current)
        const history = { undo: tracker.undoQueue, redo: tracker.redoQueue }
        history[direction].push(final, intermediate)
        const loadGraphData = vi
          .mocked(app.loadGraphData)
          .getMockImplementation()
        assert.exists(loadGraphData)
        vi.mocked(app.loadGraphData).mockImplementationOnce(async (...args) => {
          await new Promise<void>((resolve) => setTimeout(resolve, 5))
          return loadGraphData(...args)
        })

        const requests = Promise.all([
          tracker[direction](),
          tracker[direction](),
        ])
        await vi.advanceTimersByTimeAsync(5)
        await requests

        expect(tracker.activeState).toEqual(final)
        expect(history[direction]).toEqual([])
        expect(history[reverse]).toEqual([current, intermediate])
        expect(tracker._restoringState).toBe(false)
      },
    )

    it.for([
      { first: 'undo', second: 'redo' },
      { first: 'redo', second: 'undo' },
    ] as const)(
      'applies overlapping $first then $second requests in order',
      async ({ first, second }) => {
        vi.useFakeTimers()
        onTestFinished(() => {
          vi.useRealTimers()
        })
        const current = createState(3)
        const previous = createState(2)
        const tracker = createTracker(current)
        const history = { undo: tracker.undoQueue, redo: tracker.redoQueue }
        history[first].push(previous)
        const loadGraphData = vi
          .mocked(app.loadGraphData)
          .getMockImplementation()
        assert.exists(loadGraphData)
        vi.mocked(app.loadGraphData).mockImplementationOnce(async (...args) => {
          await new Promise<void>((resolve) => setTimeout(resolve, 5))
          return loadGraphData(...args)
        })

        const requests = Promise.all([tracker[first](), tracker[second]()])
        await vi.advanceTimersByTimeAsync(5)
        await requests

        expect(tracker.activeState).toEqual(current)
        expect(history[first]).toEqual([previous])
        expect(history[second]).toEqual([])
        expect(tracker._restoringState).toBe(false)
      },
    )

    it.for([false, undefined])(
      'processes a queued Undo after the pending restore returns %s',
      async (result) => {
        vi.useFakeTimers()
        onTestFinished(() => {
          vi.useRealTimers()
        })
        const earlier = createState(1)
        const previous = createState(2)
        const current = createState(3)
        const tracker = createTracker(current)
        tracker.undoQueue.push(earlier, previous)
        vi.mocked(app.loadGraphData).mockImplementationOnce(
          () => new Promise((resolve) => setTimeout(() => resolve(result), 5)),
        )

        const requests = Promise.all([tracker.undo(), tracker.undo()])
        await vi.advanceTimersByTimeAsync(0)
        expect(tracker.activeState).toEqual(current)
        expect(tracker.undoQueue).toEqual([earlier])
        expect(tracker.redoQueue).toEqual([])
        await vi.advanceTimersByTimeAsync(5)
        await requests

        expect(tracker.activeState).toEqual(previous)
        expect(tracker.undoQueue).toEqual([earlier])
        expect(tracker.redoQueue).toEqual([current])
        expect(tracker._restoringState).toBe(false)
      },
    )

    it.for([
      { direction: 'undo', reverse: 'redo' },
      { direction: 'redo', reverse: 'undo' },
    ] as const)(
      'processes a queued $direction after the pending restore rejects',
      async ({ direction, reverse }) => {
        const current = createState(3)
        const previous = createState(2)
        const tracker = createTracker(current)
        const history = { undo: tracker.undoQueue, redo: tracker.redoQueue }
        history[direction].push(previous)
        const error = new Error('Workflow load rejected')
        vi.mocked(app.loadGraphData).mockRejectedValueOnce(error)

        const results = await Promise.allSettled([
          tracker[direction](),
          tracker[direction](),
        ])

        expect(results).toEqual([
          { status: 'rejected', reason: error },
          { status: 'fulfilled', value: undefined },
        ])
        expect(tracker.activeState).toEqual(previous)
        expect(history[direction]).toEqual([])
        expect(history[reverse]).toEqual([current])
        expect(tracker._restoringState).toBe(false)
      },
    )

    it('serializes distinct workflow requests after a pending Undo', async () => {
      vi.useFakeTimers()
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const earlier = createState(1)
      const previous = createState(2)
      const current = createState(3)
      const firstSelection = createState(4)
      const secondSelection = createState(5)
      const firstSource = [firstSelection]
      const secondSource = [secondSelection]
      const tracker = createTracker(current)
      tracker.undoQueue.push(earlier, previous)
      let releasePending!: () => void
      const pending = new Promise<void>((resolve) => {
        releasePending = resolve
      })
      vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
        await pending
        tracker.reset(previous)
        mockCanvasState(previous)
        return true
      })

      const undo = tracker.undo()
      let selectionFinished = false
      const firstRequest = tracker
        .updateState(firstSource, tracker.undoQueue)
        .then(() => {
          selectionFinished = true
        })
      const secondRequest = tracker.updateState(secondSource, tracker.undoQueue)
      try {
        await vi.advanceTimersByTimeAsync(0)
        expect(selectionFinished).toBe(false)
      } finally {
        releasePending()
        await Promise.all([undo, firstRequest, secondRequest])
      }

      expect(tracker.activeState).toEqual(secondSelection)
      expect(tracker.undoQueue).toEqual([earlier, previous, firstSelection])
      expect(tracker.redoQueue).toEqual([current])
      expect(firstSource).toEqual([])
      expect(secondSource).toEqual([])
    })

    it.for([false, undefined])(
      'preserves state and history when restoration returns %s',
      async (result) => {
        const initial = createState(1)
        const current = createState(2)
        const tracker = createTracker(current)
        tracker.undoQueue.push(initial)
        vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
          expect(tracker.activeState).toEqual(current)
          mockCanvasState(createState(3))
          return result
        })

        await tracker.undo()

        expect(tracker.activeState).toEqual(current)
        expect(tracker.undoQueue).toEqual([initial])
        expect(tracker.redoQueue).toEqual([])
        expect(api.dispatchCustomEvent).not.toHaveBeenCalled()
        expect(tracker._restoringState).toBe(false)
      },
    )

    it('preserves state and history when restoration rejects', async () => {
      const initial = createState(1)
      const current = createState(2)
      const tracker = createTracker(current)
      tracker.undoQueue.push(initial)
      const error = new Error('Workflow load rejected')
      vi.mocked(app.loadGraphData).mockRejectedValueOnce(error)

      await expect(tracker.undo()).rejects.toThrow(error)

      expect(tracker.activeState).toEqual(current)
      expect(tracker.undoQueue).toEqual([initial])
      expect(tracker.redoQueue).toEqual([])
      expect(api.dispatchCustomEvent).not.toHaveBeenCalled()
      expect(tracker._restoringState).toBe(false)
    })

    it.for([
      {
        direction: 'undo',
        reverse: 'redo',
        restoresSaved: true,
        restoredValue: 1,
        modified: false,
      },
      {
        direction: 'redo',
        reverse: 'undo',
        restoresSaved: true,
        restoredValue: 1,
        modified: false,
      },
      {
        direction: 'undo',
        reverse: 'redo',
        restoresSaved: false,
        restoredValue: 3,
        modified: true,
      },
    ] as const)(
      'tracks unsaved changes after $direction normalizes a node (saved target: $restoresSaved)',
      async ({ direction, reverse, restoredValue, modified }) => {
        const saved = createState(1)
        saved.nodes[0].widgets_values = [1]
        const current = structuredClone(saved)
        current.nodes[0].widgets_values = [2]
        const restored = structuredClone(saved)
        restored.nodes[0].widgets_values = [restoredValue]
        const normalized = structuredClone(restored)
        normalized.nodes[0].size = [100, 178]
        const tracker = createTracker(saved)
        tracker.activeState = current
        const workflow = useWorkflowStore().activeWorkflow
        assert.exists(workflow)
        vi.mocked(useWorkflowStore().getWorkflowByPath).mockReturnValue(
          workflow,
        )
        const history = { undo: tracker.undoQueue, redo: tracker.redoQueue }
        history[direction].push(restored)
        vi.mocked(app.loadGraphData).mockImplementationOnce(async () => {
          tracker.reset(normalized)
          mockCanvasState(normalized)
          return true
        })

        await tracker[direction]()
        tracker.captureCanvasState()

        expect(workflow.isModified).toBe(modified)
        expect(tracker.activeState).toEqual(normalized)
        expect(history[direction]).toEqual([])
        expect(history[reverse]).toEqual([current])
        await tracker[reverse]()
        expect(tracker.activeState).toEqual(current)
        expect(workflow.isModified).toBe(true)
      },
    )

    it('dispatches autoQueueGraphChanged for a data change in both directions', async () => {
      const initial = createState(1)
      const changed = structuredClone(initial)
      changed.nodes[0].widgets_values = [2]
      const tracker = createTracker(changed)
      tracker.undoQueue.push(initial)

      await tracker.undo()

      expect(app.loadGraphData).toHaveBeenCalled()
      expect(tracker.activeState).toEqual(initial)
      expect(tracker.redoQueue).toEqual([changed])
      expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
        'autoQueueGraphChanged',
      )

      vi.mocked(api.dispatchCustomEvent).mockClear()
      await tracker.redo()

      expect(tracker.activeState).toEqual(changed)
      expect(tracker.undoQueue).toEqual([initial])
      expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
        'autoQueueGraphChanged',
      )
    })

    it('does not dispatch autoQueueGraphChanged for layout-only undo or redo', async () => {
      const initial = createState(1)
      const changed = structuredClone(initial)
      changed.nodes[0].size = [200, 100]
      const tracker = createTracker(changed)
      tracker.undoQueue.push(initial)

      await tracker.undo()

      expect(tracker.activeState).toEqual(initial)
      expectAutoQueueGraphChangedNotDispatched()

      vi.mocked(api.dispatchCustomEvent).mockClear()
      await tracker.redo()

      expect(tracker.activeState).toEqual(changed)
      expectAutoQueueGraphChangedNotDispatched()
    })
  })

  describe('graphEqual', () => {
    beforeEach(() => {
      resetReportedWorkflowStateAnomaliesForTests()
    })

    it.for([
      ['first', null, createState(), { hasFirst: false, hasSecond: true }],
      [
        'second',
        createState(),
        undefined,
        { hasFirst: true, hasSecond: false },
      ],
    ] as const)(
      'reports and returns false when the %s state is missing',
      ([, a, b, context]) => {
        expect(ChangeTracker.graphEqual(a, b)).toBe(false)

        expect(mockAssert).toHaveBeenCalledWith(
          false,
          'ChangeTracker.graphEqual() called with a missing state',
          { method: 'ChangeTracker.graphEqual', ...context },
        )
      },
    )

    it('reports once and returns false when a state has no nodes array', () => {
      const state = createState(1)
      // Truncated JSON can arrive without a nodes array at runtime.
      const withoutNodes = Object.assign(structuredClone(state), {
        nodes: undefined as never,
      })

      expect(ChangeTracker.graphEqual(state, withoutNodes)).toBe(false)
      expect(ChangeTracker.graphEqual(withoutNodes, state)).toBe(false)
      expect(mockAssert).toHaveBeenCalledTimes(1)
      expect(mockAssert).toHaveBeenCalledWith(
        false,
        'ChangeTracker.graphEqual() called with a state missing its nodes',
        {
          method: 'ChangeTracker.graphEqual:nodes',
          firstHasNodes: true,
          secondHasNodes: false,
        },
      )
    })

    it('does not report when both states are present', () => {
      const state = createState(1)

      expect(ChangeTracker.graphEqual(state, structuredClone(state))).toBe(true)
      expect(ChangeTracker.graphEqual(state, createState(2))).toBe(false)

      expect(mockAssert).not.toHaveBeenCalled()
    })

    it('ignores the id counters a subgraph definition carries, as it ignores the root ones', async () => {
      const state = await createSubgraphState()
      const raised = structuredClone(state)
      const { state: counters } = getSubgraphDefinition(raised)
      counters.lastNodeId += 10
      counters.lastLinkId += 10

      expect(ChangeTracker.graphEqual(state, raised)).toBe(true)
    })

    it('ignores link insertion order in the root and subgraphs without ignoring changed endpoints', async () => {
      const state = await createSubgraphState()
      state.links = [
        [1, 1, 0, 2, 0, 'CLIP'],
        [2, 1, 1, 2, 1, 'MODEL'],
      ]
      const reordered = structuredClone(state)
      reordered.links?.reverse()
      const subgraph = getSubgraphDefinition(reordered)
      subgraph.links?.reverse()

      expect(ChangeTracker.graphEqual(state, reordered)).toBe(true)

      const link = subgraph.links?.[0]
      if (!link) throw new Error('Expected a subgraph link')
      link.origin_slot += 1
      expect(ChangeTracker.graphEqual(state, reordered)).toBe(false)
    })
  })

  describe('updateModified', () => {
    beforeEach(() => {
      resetReportedWorkflowStateAnomaliesForTests()
    })

    function storeWorkflowFor(tracker: ChangeTracker) {
      const workflow = fromPartial<ComfyWorkflow>({
        path: tracker.workflow.path,
        isLoaded: false,
        isPersisted: true,
        isTemporary: false,
        changeTracker: null,
        initialState: null,
        activeState: null,
        originalContent: null,
        isModified: false,
      })
      vi.mocked(useWorkflowStore().getWorkflowByPath).mockReturnValue(workflow)
      return workflow
    }

    it('marks the workflow modified when its state differs from the initial state', () => {
      const tracker = createTracker(createState(1))
      const workflow = storeWorkflowFor(tracker)
      tracker.activeState = createState(2)

      tracker.updateModified()

      expect(workflow.isModified).toBe(true)
      expect(mockAssert).not.toHaveBeenCalled()
    })

    it('leaves isModified alone and reports when the tracker has no initial state', () => {
      const tracker = createTracker(createState(1))
      const workflow = storeWorkflowFor(tracker)
      tracker.initialState = fromAny<ComfyWorkflowJSON, null>(null)

      expect(() => tracker.updateModified()).not.toThrow()

      expect(workflow.isModified).toBe(false)
      expect(mockAssert).toHaveBeenCalledWith(
        false,
        'ChangeTracker has no initial state',
        {
          method: 'ChangeTracker.updateModified',
          isLoaded: false,
          hasChangeTracker: false,
          hasInitialState: false,
          hasActiveState: false,
          isPersisted: true,
          isTemporary: false,
          originalContentKind: 'unavailable',
          isActive: true,
        },
      )
    })
  })

  describe('deactivate', () => {
    it('captures canvas state then stores viewport/outputs', () => {
      const tracker = createTracker(createState(1))
      const changed = createState(2)
      mockCanvasState(changed)

      tracker.deactivate()

      expect(tracker.activeState).toEqual(changed)
      expect(useNodeOutputStore().snapshotOutputs).toHaveBeenCalled()
      expect(useSubgraphNavigationStore().exportState).toHaveBeenCalled()
    })

    it('skips captureCanvasState but still calls store during undo/redo', () => {
      const tracker = createTracker(createState(1))
      tracker._restoringState = true

      tracker.deactivate()

      expect(app.rootGraph.serialize).not.toHaveBeenCalled()
      expect(useNodeOutputStore().snapshotOutputs).toHaveBeenCalled()
    })

    it('records whether the user left the workflow with no nodes', () => {
      const tracker = createTracker(createState(1))
      const nodes = vi.spyOn(app.rootGraph, 'nodes', 'get')
      onTestFinished(() => nodes.mockRestore())

      nodes.mockReturnValue([])
      tracker.deactivate()
      expect(tracker.leftEmpty).toBe(true)

      nodes.mockReturnValue([new LGraphNode('Note')])
      tracker.deactivate()
      expect(tracker.leftEmpty).toBe(false)
    })

    it('is a full no-op and calls assert when called on inactive tracker', () => {
      const tracker = createTracker()
      useWorkflowStore().activeWorkflow = fromPartial({
        changeTracker: {},
      })

      tracker.deactivate()

      expect(app.rootGraph.serialize).not.toHaveBeenCalled()
      expect(useNodeOutputStore().snapshotOutputs).not.toHaveBeenCalled()
      expect(mockAssert).toHaveBeenCalledWith(
        false,
        'ChangeTracker.deactivate() called on inactive tracker',
      )
    })
  })

  describe('restore', () => {
    function deactivateWithNavigation(navigation: string[]) {
      const tracker = createTracker(createState(1))
      vi.mocked(useSubgraphNavigationStore().exportState).mockReturnValue(
        navigation,
      )
      tracker.deactivate()
      return tracker
    }

    it('reopens the deepest subgraph the undone state still contains', () => {
      const survivor = fromPartial<Subgraph>({ id: 'outer', nodes: [] })
      app.rootGraph.subgraphs.set('outer', survivor)
      const tracker = deactivateWithNavigation(['outer', 'inner', 'innermost'])
      let restoredNavigation: string[] | undefined
      vi.mocked(useSubgraphNavigationStore().restoreState).mockImplementation(
        (navigation) => {
          restoredNavigation = [...navigation]
        },
      )

      tracker.restore()

      expect(restoredNavigation).toEqual(['outer'])
      expect(app.canvas.setGraph).toHaveBeenCalledWith(survivor)
    })

    it('reopens the deepest of multiple surviving ancestors', () => {
      const outer = fromPartial<Subgraph>({ id: 'outer', nodes: [] })
      const inner = fromPartial<Subgraph>({ id: 'inner', nodes: [] })
      app.rootGraph.subgraphs.set('outer', outer)
      app.rootGraph.subgraphs.set('inner', inner)
      const tracker = deactivateWithNavigation(['outer', 'inner', 'innermost'])
      let restoredNavigation: string[] | undefined
      vi.mocked(useSubgraphNavigationStore().restoreState).mockImplementation(
        (navigation) => {
          restoredNavigation = [...navigation]
        },
      )

      tracker.restore()

      expect(restoredNavigation).toEqual(['outer', 'inner'])
      expect(app.canvas.setGraph).toHaveBeenCalledWith(inner)
    })

    it('does not bring back a viewport stored while the graph still awaited its camera restore', () => {
      const tracker = createTracker(createState(1))
      app.canvas.ds.scale = 2
      app.canvas.ds.offset = [40, 50]
      vi.mocked(app.hasPendingCamera).mockReturnValue(true)
      tracker.deactivate()
      app.canvas.ds.scale = 1
      app.canvas.ds.offset = [0, 0]

      tracker.restore()

      expect(app.canvas.ds.scale).toBe(1)
      expect([...app.canvas.ds.offset]).toEqual([0, 0])
    })

    it('returns to the root graph when the undone state removed every ancestor', () => {
      const tracker = deactivateWithNavigation(['outer', 'inner'])
      let restoredNavigation: string[] | undefined
      vi.mocked(useSubgraphNavigationStore().restoreState).mockImplementation(
        (navigation) => {
          restoredNavigation = [...navigation]
        },
      )

      tracker.restore()

      expect(restoredNavigation).toEqual([])
      expect(app.canvas.setGraph).toHaveBeenCalledWith(app.rootGraph)
    })

    it('shows each subgraph instance its own output from a job that finished in a background tab', () => {
      const rootGraph = createTestRootGraph()
      const subgraph = rootGraph.createSubgraph(createTestSubgraphData())
      const interior = new LGraphNode('InteriorNode')
      interior.id = toNodeId(10)
      subgraph.add(interior)
      const [first, second] = [5, 6].map((id) => {
        const host = createTestSubgraphNode(subgraph, { id })
        rootGraph.add(host)
        return host
      })
      Object.assign(app, { rootGraph })
      const background = createTracker()
      background.workflow.changeTracker = background
      const foregroundGraph = createTestRootGraph()
      const foregroundSubgraph = foregroundGraph.createSubgraph(
        createTestSubgraphData(),
      )
      const foregroundInterior = new LGraphNode('ForegroundInterior')
      foregroundInterior.id = toNodeId(10)
      foregroundSubgraph.add(foregroundInterior)
      foregroundGraph.add(createTestSubgraphNode(foregroundSubgraph, { id: 5 }))
      Object.assign(app, { rootGraph: foregroundGraph })
      createTracker()
      const executionStore = useExecutionStore()
      useWorkflowStore().attachWorkflow(background.workflow, 0)
      executionStore.registerJobOwner('job-a', background.workflow)
      vi.spyOn(executionStore, 'focusedJobFor').mockReturnValue('job-a')
      vi.spyOn(window, 'addEventListener').mockImplementation(() => {})
      vi.spyOn(document, 'addEventListener').mockImplementation(() => {})
      ChangeTracker.init()
      const imageFor = (filename: string) => ({
        images: [{ filename, subfolder: '', type: 'output' as const }],
      })
      api.dispatchCustomEvent('executed', {
        prompt_id: 'job-a',
        node: '5:10',
        display_node: '5:10',
        output: imageFor('five.png'),
      })
      api.dispatchCustomEvent('executed', {
        prompt_id: 'job-a',
        node: '6:10',
        display_node: '6:10',
        output: imageFor('six.png'),
      })

      Object.assign(app, { rootGraph })
      useWorkflowStore().activeWorkflow = fromPartial({
        changeTracker: background,
      })
      background.restore()

      const locator = createNodeLocatorId(subgraph.id, interior.id)
      const store = useNodeOutputStore()
      const outputsOf = (host: LGraphNode) =>
        store.getInstanceOutputs(
          locator,
          createNodeExecutionId([host.id, interior.id]),
        ).outputs
      expect(outputsOf(first)).toEqual(imageFor('five.png'))
      expect(outputsOf(second)).toEqual(imageFor('six.png'))
    })

    it('clears a text preview when a background job reports its node cached without output', () => {
      const rootGraph = createTestRootGraph()
      const node = new LGraphNode('PreviewAny')
      node.id = toNodeId(3)
      node.comfyClass = 'PreviewAny'
      rootGraph.add(node)
      Object.assign(app, { rootGraph })
      const background = createTracker()
      background.workflow.changeTracker = background
      const foregroundGraph = createTestRootGraph()
      const foregroundNode = new LGraphNode('SaveImage')
      foregroundNode.id = toNodeId(3)
      foregroundNode.comfyClass = 'SaveImage'
      foregroundGraph.add(foregroundNode)
      Object.assign(app, { rootGraph: foregroundGraph })
      createTracker()
      const executionStore = useExecutionStore()
      useWorkflowStore().attachWorkflow(background.workflow, 0)
      executionStore.registerJobOwner('job-a', background.workflow)
      vi.spyOn(executionStore, 'focusedJobFor').mockReturnValue('job-a')
      vi.spyOn(window, 'addEventListener').mockImplementation(() => {})
      vi.spyOn(document, 'addEventListener').mockImplementation(() => {})
      ChangeTracker.init()
      api.dispatchCustomEvent('executed', {
        prompt_id: 'job-a',
        node: '3',
        display_node: '3',
        output: { text: ['earlier'] },
      })
      api.dispatchCustomEvent('executed', {
        prompt_id: 'job-a',
        node: '3',
        display_node: '3',
        output: null,
      })

      Object.assign(app, { rootGraph })
      useWorkflowStore().activeWorkflow = fromPartial({
        changeTracker: background,
      })
      background.restore()

      expect(
        useNodeOutputStore().nodeOutputs[createNodeLocatorId(null, node.id)],
      ).toEqual({})
    })
  })

  describe('prepareForSave', () => {
    it('captures canvas state when tracker is active', () => {
      const tracker = createTracker(createState(1))
      const changed = createState(2)
      mockCanvasState(changed)

      tracker.prepareForSave()

      expect(tracker.activeState).toEqual(changed)
    })

    it('is a no-op when tracker is inactive', () => {
      const tracker = createTracker()
      const original = tracker.activeState
      useWorkflowStore().activeWorkflow = fromPartial({
        changeTracker: {},
      })

      tracker.prepareForSave()

      expect(app.rootGraph.serialize).not.toHaveBeenCalled()
      expect(tracker.activeState).toBe(original)
    })

    it('does not capture when the active tracker does not own the canvas', () => {
      const trackerA = createTracker(createState(2))
      bindCanvasTracker(trackerA)
      mockCanvasState(createState(2))

      const originalB = createState(0)
      const trackerB = createTracker(originalB)

      trackerB.prepareForSave()

      expect(trackerB.activeState).toBe(originalB)
      expect(app.rootGraph.serialize).not.toHaveBeenCalled()
      expect(mockAssert).not.toHaveBeenCalled()
    })
  })

  describe('checkState (deprecated)', () => {
    it('captures each state and warns once across repeated calls', () => {
      const tracker = createTracker(createState(1))
      const firstChanged = createState(2)
      mockCanvasState(firstChanged)

      tracker.checkState()

      expect(tracker.activeState).toEqual(firstChanged)

      const secondChanged = createState(3)
      mockCanvasState(secondChanged)
      tracker.checkState()

      expect(tracker.activeState).toEqual(secondChanged)
      expect(
        vi
          .mocked(console.warn)
          .mock.calls.filter(
            ([message]) =>
              message ===
              'checkState() is deprecated — use captureCanvasState() instead.',
          ),
      ).toHaveLength(1)
    })
  })

  describe('node-history widgets', () => {
    const addedNodes: LGraphNode[] = []

    afterEach(() => {
      for (const node of addedNodes.splice(0)) app.rootGraph.remove(node)
    })

    const regionA = { x: 0, y: 0, width: 64, height: 64 }
    const regionB = { x: 32, y: 32, width: 128, height: 128 }

    function addBoundingBoxesNode() {
      const node = new LGraphNode('CreateBoundingBoxes')
      node.id = toNodeId(7)
      node.addWidget('number', 'width', 512, null)
      node.addWidget('boundingboxes', 'bboxes', [], null)
      const nodes = vi.spyOn(app.rootGraph, 'nodes', 'get')
      nodes.mockReturnValue([node])
      onTestFinished(() => nodes.mockRestore())
      return { id: node.id, removeFromGraph: () => nodes.mockReturnValue([]) }
    }

    function recordNodeHistory(nodeId: LGraphNode['id']) {
      const scope = {
        rootGraphId: app.rootGraph.id,
        widgetId: widgetId(app.rootGraph.id, nodeId, 'bboxes'),
      }
      useWidgetHistoryStore().record(scope, [])
      return () => useWidgetHistoryStore().canUndo(scope)
    }

    function stateWith(
      nodeId: LGraphNode['id'],
      values: { width: number; bboxes: unknown[] },
      pos: [number, number] = [0, 0],
    ): ComfyWorkflowJSON {
      const state = createState()
      state.nodes = [
        {
          id: nodeId,
          type: 'CreateBoundingBoxes',
          pos,
          size: [100, 50],
          flags: {},
          order: 0,
          mode: 0,
          inputs: [],
          outputs: [],
          properties: {},
          widgets_values: [values.width, values.bboxes],
          widgets_values_named: { ...values },
        },
      ]
      return state
    }

    function loadedState(): unknown {
      return vi.mocked(app.loadGraphData).mock.calls.at(-1)?.[0]
    }

    function addImageCropNode() {
      const node = new LGraphNode('ImageCropV2')
      node.id = toNodeId(8)
      node.serialize_widgets = true
      app.rootGraph.add(node)
      addedNodes.push(node)
      vi.mocked(app.rootGraph.serialize).mockRestore()
      const crop = useBoundingBoxWidget()(node, {
        type: 'BOUNDING_BOX',
        name: 'crop_region',
        component: 'ImageCrop',
      })
      const field = (name: string) => {
        const widget = node.widgets?.find((w) => w.name === name)
        if (!widget) throw new Error(`missing widget ${name}`)
        return widget
      }
      const cropBounds = () => {
        if (!isBoundsObject(crop.value)) throw new Error('crop is not bounds')
        return crop.value
      }
      return { crop, cropBounds, field }
    }

    function inVueNodesMode(enabled: boolean) {
      const previous = LiteGraph.vueNodesMode
      LiteGraph.vueNodesMode = enabled
      onTestFinished(() => {
        LiteGraph.vueNodesMode = previous
      })
    }

    async function serializedGraph() {
      return requireValidWorkflow(app.rootGraph.serialize())
    }

    it('keeps an image crop edit and its widget undo out of graph history in Vue nodes mode', async () => {
      inVueNodesMode(true)
      const { crop, cropBounds, field } = addImageCropNode()
      const tracker = createTracker(await serializedGraph())
      const editCrop = (x: number) => {
        crop.value = { ...cropBounds(), x }
        crop.callback?.(crop.value)
        tracker.captureCanvasState()
      }

      editCrop(25)
      expect(field('x').value).toBe(25)
      editCrop(0)

      expect(tracker.undoQueue).toEqual([])
    })

    it('records a graph undo step for a crop field edited on the classic canvas', async () => {
      inVueNodesMode(false)
      const { cropBounds, field } = addImageCropNode()
      const tracker = createTracker(await serializedGraph())

      field('x').callback?.(25)
      tracker.captureCanvasState()

      expect(cropBounds().x).toBe(25)
      expect(tracker.undoQueue).toHaveLength(1)
    })

    it('records no graph undo step for a node-history value edit', () => {
      const { id } = addBoundingBoxesNode()
      const initial = stateWith(id, { width: 512, bboxes: [] })
      const edited = stateWith(id, { width: 512, bboxes: [regionA] })
      const tracker = createTracker(initial)
      mockCanvasState(edited)

      tracker.captureCanvasState()

      expect(tracker.undoQueue).toEqual([])
      expect(tracker.activeState).toEqual(edited)
      expect(api.dispatchCustomEvent).toHaveBeenCalledWith(
        'graphChanged',
        edited,
      )
    })

    it('keeps the live node-history value when undoing another change', async () => {
      const { id } = addBoundingBoxesNode()
      const initial = stateWith(id, { width: 512, bboxes: [] })
      const moved = stateWith(id, { width: 512, bboxes: [] }, [50, 50])
      const movedAndEdited = stateWith(
        id,
        { width: 512, bboxes: [regionA] },
        [50, 50],
      )
      const tracker = createTracker(initial)
      mockCanvasState(moved)
      tracker.captureCanvasState()
      mockCanvasState(movedAndEdited)
      tracker.captureCanvasState()

      await tracker.undo()

      expect(loadedState()).toEqual(
        stateWith(id, { width: 512, bboxes: [regionA] }),
      )
      expect(tracker.redoQueue).toEqual([movedAndEdited])
    })

    it('preserves live values and prunes only the restored background workflow histories', async () => {
      const { id } = addBoundingBoxesNode()
      const visibleHistory = recordNodeHistory(id)
      const visible = stateWith(id, { width: 512, bboxes: [regionB] })
      const activeTracker = createTracker(visible)
      mockCanvasState(visible)
      const graph = new LGraph()
      const node = new LGraphNode('CreateBoundingBoxes')
      node.id = id
      node.serialize_widgets = true
      node.pos = [50, 50]
      const backgroundRegion = {
        ...regionA,
        metadata: { type: 'obj', text: '', desc: '', palette: [] },
      } satisfies BoundingBox
      node.addWidget('number', 'width', 512, null)
      node.addWidget('boundingboxes', 'bboxes', [backgroundRegion], null)
      graph.add(node)
      const staleId = '00000000-0000-4000-8000-0000000000f2'
      const initial = {
        ...stateWith(id, { width: 512, bboxes: [] }),
        id: staleId,
      }
      const current = {
        ...stateWith(id, { width: 512, bboxes: [backgroundRegion] }, [50, 50]),
        id: staleId,
      }
      const tracker = new ChangeTracker(
        fromPartial({ path: '/test/background.json', graph }),
        current,
      )
      tracker.undoQueue.push(initial)
      const liveScope = {
        rootGraphId: graph.id,
        widgetId: widgetId(graph.id, id, 'bboxes'),
      }
      const removedScope = {
        rootGraphId: graph.id,
        widgetId: widgetId(graph.id, toNodeId(99), 'bboxes'),
      }
      const histories = useWidgetHistoryStore()
      histories.record(liveScope, [])
      histories.record(removedScope, [])
      vi.mocked(app.loadGraphData).mockImplementationOnce(async (state) => {
        assert.exists(state)
        tracker.reset(state)
        return true
      })
      vi.mocked(api.dispatchCustomEvent).mockClear()

      await tracker.undo()

      expect(dispatchedEventNames()).not.toContain('graphChanged')
      expectAutoQueueGraphChangedNotDispatched()
      expect(tracker.activeState).toEqual({
        ...stateWith(id, { width: 512, bboxes: [backgroundRegion] }),
        id: graph.id,
      })
      expect([
        histories.canUndo(liveScope),
        histories.canUndo(removedScope),
        visibleHistory(),
      ]).toEqual([true, false, true])
      expect(activeTracker.activeState).toEqual(visible)
    })

    it('forgets the node history of a deleted node', () => {
      const { id, removeFromGraph } = addBoundingBoxesNode()
      const hasHistory = recordNodeHistory(id)
      const tracker = createTracker(stateWith(id, { width: 512, bboxes: [] }))
      removeFromGraph()
      mockCanvasState(createState())

      tracker.captureCanvasState()

      expect(hasHistory()).toBe(false)
    })

    it('keeps the node history when graph undo reloads the node', async () => {
      const { id } = addBoundingBoxesNode()
      const hasHistory = recordNodeHistory(id)
      const tracker = createTracker(stateWith(id, { width: 512, bboxes: [] }))
      mockCanvasState(stateWith(id, { width: 512, bboxes: [] }, [50, 50]))
      tracker.captureCanvasState()

      await tracker.undo()

      expect(tracker.redoQueue).toHaveLength(1)
      expect(hasHistory()).toBe(true)
    })

    it('keeps graph redo through a node-history edit and redoes with the live value', async () => {
      const { id } = addBoundingBoxesNode()
      const initial = stateWith(id, { width: 512, bboxes: [] })
      const moved = stateWith(id, { width: 512, bboxes: [] }, [50, 50])
      const tracker = createTracker(initial)
      mockCanvasState(moved)
      tracker.captureCanvasState()
      await tracker.undo()
      mockCanvasState(stateWith(id, { width: 512, bboxes: [regionA] }))

      tracker.captureCanvasState()
      await tracker.redo()

      expect(loadedState()).toEqual(
        stateWith(id, { width: 512, bboxes: [regionA] }, [50, 50]),
      )
    })

    it('restores the node-history value together with its node widgets', async () => {
      const { id } = addBoundingBoxesNode()
      const initial = stateWith(id, { width: 512, bboxes: [regionA] })
      const resized = stateWith(id, { width: 1024, bboxes: [regionB] })
      const tracker = createTracker(initial)
      mockCanvasState(resized)
      tracker.captureCanvasState()

      await tracker.undo()

      expect(loadedState()).toEqual(initial)
    })
  })

  describe('keyboard shortcuts', () => {
    function createRekaDialog() {
      const dialog = document.createElement('div')
      dialog.setAttribute('role', 'dialog')
      dialog.setAttribute('data-state', 'open')
      return dialog
    }

    function createNativeDialog() {
      const dialog = document.createElement('dialog')
      dialog.setAttribute('open', '')
      return dialog
    }

    function createLegacyComfyModal() {
      const modal = document.createElement('div')
      modal.className = 'comfy-modal'
      modal.style.display = 'flex'
      return modal
    }

    it.for<[string, () => HTMLElement]>([
      ['a reka dialog', createRekaDialog],
      ['a native dialog', createNativeDialog],
      ['a legacy comfy modal', createLegacyComfyModal],
    ])('does not undo while %s is open', async ([, createModal]) => {
      const previousState = createState(1)
      const currentState = createState(2)
      const tracker = createTracker(currentState)
      tracker.undoQueue.push(previousState)
      const modal = createModal()
      document.body.appendChild(modal)

      try {
        ChangeTracker.init()
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }),
        )
        await vi.runAllTimersAsync()

        expect(app.loadGraphData).not.toHaveBeenCalled()
        expect(tracker.activeState).toEqual(currentState)
        expect(tracker.undoQueue).toEqual([previousState])
      } finally {
        document.body.removeChild(modal)
      }
    })

    it('undoes the widget step of the focused node and leaves graph history alone', async () => {
      const previousState = createState(1)
      const currentState = createState(2)
      const tracker = createTracker(currentState)
      tracker.undoQueue.push(previousState)
      const graphId = app.canvas.graph?.id
      assert(graphId, 'canvas graph missing')
      const scope = {
        rootGraphId: app.rootGraph.id,
        widgetId: widgetId(graphId, toNodeId(7), 'mask'),
      }
      const store = useWidgetHistoryStore()
      const travel = vi.fn()
      onTestFinished(
        store.registerTraveler({
          scope: () => scope,
          canTravel: () => store.canUndo(scope),
          travel,
        }),
      )
      store.record(scope, 'before')
      const node = document.createElement('div')
      node.dataset.nodeId = '7'
      node.tabIndex = 0
      document.body.append(node)
      onTestFinished(() => node.remove())
      node.focus()

      ChangeTracker.init()
      const event = new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        cancelable: true,
      })
      window.dispatchEvent(event)
      await vi.runAllTimersAsync()

      expect(event.defaultPrevented).toBe(true)
      expect(travel).toHaveBeenCalledWith('undo')
      expect(app.loadGraphData).not.toHaveBeenCalled()
      expect(tracker.undoQueue).toEqual([previousState])
    })
  })
})
