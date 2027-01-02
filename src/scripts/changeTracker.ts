import type { ExecutedWsMessage } from '@comfyorg/api-client/executionTypes'
import { toGroupId } from '@comfyorg/graph-model/groupId'
import { serializeNodeId, toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { useDebounceFn } from '@vueuse/core'
import _ from 'es-toolkit/compat'

import { assert } from '@/base/assert'
import { isGraphLoading } from '@/core/graph/graphLoadState'
import {
  observeGroupId,
  observeLinkId,
  observeNodeId,
  observeRerouteId,
} from '@/lib/litegraph/src/idAllocation'
import type { LGraphState } from '@/lib/litegraph/src/idAllocation'
import type { CanvasPointerEvent, LGraph } from '@/lib/litegraph/src/litegraph'
import { LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import {
  canCaptureCanvas,
  getCanvasTrackerOwner,
  isCanvasCaptureBlocked,
  resetCanvasTrackerForTest,
} from '@/platform/workflow/core/canvasTrackerOwnership'
import {
  cloneWorkflowState,
  stringifyWorkflowState,
} from '@/platform/workflow/core/utils/stringifyWorkflowState'
import {
  collectSubgraphDefinitions,
  parseFlattenableSubgraphDefinitions,
} from '@/platform/workflow/core/utils/workflowFlattening'
import type {
  ComfyWorkflow,
  WorkflowChangeTracker,
} from '@/platform/workflow/management/stores/comfyWorkflow'
import { reportWorkflowStateAnomaly } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { LAYER_EDITOR_DIALOG_KEY } from '@/renderer/extensions/layerEditor/layerEditorDialogKey'
import { usePromptPanelStore } from '@/renderer/extensions/textEditor/promptPanelStore'
import { TEXT_EDITOR_DIALOG_KEY } from '@/renderer/extensions/textEditor/textEditorDialogKey'
import { useApp } from '@/scripts/appInstance'
import { clipspace } from '@/scripts/clipspace'
import { travelFocusedNodeHistory } from '@/scripts/focusedNodeHistory'
import { isChangeCaptureSuppressed } from '@/services/changeCaptureSuppression'
import { useDialogStore } from '@/stores/dialogStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { useWidgetHistoryStore } from '@/stores/widgetHistoryStore'
import { isSelectOnly } from '@/utils/litegraphUtil'
import { isModalOpen } from '@/utils/modalUtil'
import { mergeNodeOutput } from '@/utils/nodeOutputUtil'

import { api } from './api'
import { emitGraphRestored, emitGraphStateCaptured } from './graphRestore'
import {
  collectNodeHistoryWidgets,
  nodeHistoryValuesChanged,
  withNodeHistoryValuesFrom,
} from './nodeHistoryWidgetValues'

function clone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj))
}

function reuseUnchangedStrings(snapshot: unknown, previous: unknown): void {
  if (Array.isArray(snapshot) && Array.isArray(previous)) {
    reuseArrayStrings(snapshot, previous)
    return
  }
  if (!isRecord(snapshot) || !isRecord(previous)) return

  for (const key of Object.keys(snapshot)) {
    if (!Object.hasOwn(previous, key)) continue
    const value = snapshot[key]
    const prior = previous[key]
    if (typeof value === 'string' && value === prior) {
      snapshot[key] = prior
    } else if (typeof value === 'object' && value !== null) {
      reuseUnchangedStrings(value, prior)
    }
  }
}

function reuseArrayStrings(snapshot: unknown[], previous: unknown[]): void {
  const length = Math.min(snapshot.length, previous.length)
  for (let i = 0; i < length; i++) {
    const value = snapshot[i]
    if (typeof value === 'string') {
      const prior = previous[i]
      if (value === prior) snapshot[i] = prior
    } else if (typeof value === 'object' && value !== null) {
      reuseUnchangedStrings(value, previous[i])
    }
  }
}

function withoutExecutionOrder(nodes: ComfyWorkflowJSON['nodes']) {
  return nodes.map((node) => _.omit(node, ['order']))
}

function withNormalizedNodeSizes(state: ComfyWorkflowJSON): ComfyWorkflowJSON {
  const comparable = clone(state)
  const subgraphs = collectSubgraphDefinitions(
    parseFlattenableSubgraphDefinitions(
      comparable.definitions?.subgraphs ?? [],
    ),
  )
  const nodes = [
    ...comparable.nodes,
    ...subgraphs.flatMap((subgraph) => subgraph.nodes),
  ]
  for (const node of nodes) {
    if ('size' in node) node.size = [0, 0]
  }
  return comparable
}

function matchesRestoredTarget(
  actual: ComfyWorkflowJSON,
  target: ComfyWorkflowJSON,
  previous: ComfyWorkflowJSON,
): boolean {
  if (ChangeTracker.graphEqual(actual, target)) return true
  const comparableTarget = withNormalizedNodeSizes(target)
  return (
    ChangeTracker.graphEqual(
      withNormalizedNodeSizes(actual),
      comparableTarget,
    ) &&
    !ChangeTracker.graphEqual(
      comparableTarget,
      withNormalizedNodeSizes(previous),
    )
  )
}

type NodeHistoryWidgets = ReturnType<typeof collectNodeHistoryWidgets>

function differsOnlyInNodeHistoryWidgets(
  previous: ComfyWorkflowJSON,
  current: ComfyWorkflowJSON,
  widgets: NodeHistoryWidgets,
): boolean {
  const { rootGraph } = useApp()
  return (
    widgets.size > 0 &&
    nodeHistoryValuesChanged(previous, current, widgets, rootGraph.id) &&
    ChangeTracker.graphEqual(
      withNodeHistoryValuesFrom(previous, current, widgets, rootGraph.id),
      current,
    )
  )
}

function keepingLiveNodeHistoryValues(
  target: ComfyWorkflowJSON,
  rootGraph: LGraph | null,
): ComfyWorkflowJSON {
  if (!rootGraph) return target
  const widgets = collectNodeHistoryWidgets(rootGraph)
  if (!widgets.size) return target
  const live = clone(rootGraph.serialize()) as ComfyWorkflowJSON
  return withNodeHistoryValuesFrom(target, live, widgets, rootGraph.id)
}

function keepingLiveRootGraphId(
  target: ComfyWorkflowJSON,
  rootGraph: LGraph | null,
): ComfyWorkflowJSON {
  const liveId = rootGraph?.id
  if (!liveId || !target.id || target.id === liveId) return target
  return { ...target, id: liveId }
}

function keepIssuedIds(graph: LGraph | null, issued: LGraphState | null) {
  if (!graph || !issued) return
  const { state } = graph
  observeNodeId(state, toNodeId(issued.lastNodeId))
  observeLinkId(state, issued.lastLinkId)
  observeGroupId(state, toGroupId(issued.lastGroupId))
  observeRerouteId(state, issued.lastRerouteId)
}

function comparableSubgraphDefinitions(
  definitions:
    | Partial<NonNullable<ComfyWorkflowJSON['definitions']>>
    | undefined,
) {
  return (
    definitions && {
      ...definitions,
      subgraphs: definitions.subgraphs?.map((subgraph) => {
        const comparable = _.omit(subgraph, ['state'])
        const links = 'links' in subgraph ? subgraph.links : undefined
        return Array.isArray(links)
          ? { ...comparable, links: [...links].sort((a, b) => a.id - b.id) }
          : comparable
      }),
    }
  )
}

function forgetRemovedNodeHistories(
  rootGraph: LGraph | null,
  widgets = rootGraph && collectNodeHistoryWidgets(rootGraph),
): void {
  if (rootGraph && widgets)
    useWidgetHistoryStore().retainLive(rootGraph.id, widgets)
}

function isActiveTracker(tracker: ChangeTracker): boolean {
  return useWorkflowStore().activeWorkflow?.changeTracker === tracker
}

export function historyShortcut(e: KeyboardEvent): 'undo' | 'redo' | undefined {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return
  const key = e.key.toUpperCase()
  if (key === 'Y' && !e.shiftKey) return 'redo'
  if (key === 'Z') return e.shiftKey ? 'redo' : 'undo'
}

function isEditingText(element: Element | null): boolean {
  return (
    element?.tagName === 'INPUT' ||
    element?.tagName === 'TEXTAREA' ||
    (element instanceof HTMLElement && element.isContentEditable)
  )
}

function isAutoQueueOnChange(): boolean {
  const { ui } = useApp()
  return (
    useQueueSettingsStore().mode === 'change' ||
    (ui.autoQueueEnabled && ui.autoQueueMode === 'change')
  )
}

const nonExecutionGraphProperties = new Set([
  'id',
  'revision',
  'last_node_id',
  'last_link_id',
  'state',
  'groups',
  'config',
  'extra',
  'version',
  'models',
  'reroutes',
  'floatingLinks',
  'subgraphs',
  'definitions',
  'name',
  'description',
  'category',
  'essentials_category',
])

const nonExecutionNodeProperties = new Set([
  'pos',
  'size',
  // Node flags, including skip_repeated_outputs, only affect the editor.
  'flags',
  'order',
  'color',
  'bgcolor',
  'boxcolor',
  'shape',
  'showAdvanced',
  'title',
])

const nonExecutionSlotProperties = new Set([
  'localized_name',
  'label',
  'shape',
  'color_off',
  'color_on',
  'pos',
  'link',
  'links',
  'linkIds',
  'slot_index',
])

const nonExecutionBoundaryNodeProperties = new Set(['bounding', 'pinned'])
const nonExecutableNodeTypes = new Set(['Note', 'MarkdownNote'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null
}

function omitProperties(
  record: Record<string, unknown>,
  properties: ReadonlySet<string>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => !properties.has(key)),
  )
}

function getExecutionSlotState(value: unknown): unknown {
  const slot = asRecord(value)
  return slot ? omitProperties(slot, nonExecutionSlotProperties) : value
}

function getExecutionNodeState(value: unknown): unknown {
  const node = asRecord(value)
  if (!node) return value

  const executionNode = omitProperties(node, nonExecutionNodeProperties)
  if ('id' in node) {
    executionNode.id = normalizeNodeId(node.id)
  }
  if (Array.isArray(node.inputs)) {
    executionNode.inputs = node.inputs.map(getExecutionSlotState)
  }
  if (Array.isArray(node.outputs)) {
    executionNode.outputs = node.outputs.map(getExecutionSlotState)
  }
  return executionNode
}

function getExecutionBoundaryNodeState(value: unknown): unknown {
  const node = asRecord(value)
  if (!node) return value

  const executionNode = omitProperties(node, nonExecutionBoundaryNodeProperties)
  if ('id' in node) {
    executionNode.id = normalizeNodeId(node.id)
  }
  return executionNode
}

function getExecutionLinkState(value: unknown): unknown {
  if (Array.isArray(value)) {
    return [
      normalizeNodeId(value[1]),
      normalizeSlotIndex(value[2]),
      normalizeNodeId(value[3]),
      normalizeSlotIndex(value[4]),
    ]
  }

  const link = asRecord(value)
  if (!link) return value
  return [
    normalizeNodeId(link.origin_id),
    normalizeSlotIndex(link.origin_slot),
    normalizeNodeId(link.target_id),
    normalizeSlotIndex(link.target_slot),
  ]
}

function normalizeNodeId(value: unknown): unknown {
  return typeof value === 'number' || typeof value === 'string'
    ? serializeNodeId(value)
    : value
}

function normalizeSlotIndex(value: unknown): unknown {
  if (typeof value !== 'string') return value

  const index = parseInt(value)
  return Number.isNaN(index) ? value : index
}

function isExecutableNodeState(value: unknown): boolean {
  const node = asRecord(value)
  return (
    !node ||
    typeof node.type !== 'string' ||
    !nonExecutableNodeTypes.has(node.type)
  )
}

function getExecutionDefinitionsState(value: unknown): unknown {
  const definitions = asRecord(value)
  if (!definitions || !Array.isArray(definitions.subgraphs)) return value

  return {
    ...definitions,
    subgraphs: _.sortBy(
      definitions.subgraphs,
      (subgraph) => asRecord(subgraph)?.id,
    ).map(getExecutionGraphState),
  }
}

function getExecutionGraphState(value: unknown): unknown {
  const graph = asRecord(value)
  if (!graph) return value

  const executionGraph = omitProperties(graph, nonExecutionGraphProperties)
  if (Array.isArray(graph.nodes)) {
    executionGraph.nodes = _.sortBy(
      graph.nodes.filter(isExecutableNodeState).map(getExecutionNodeState),
      (node) => asRecord(node)?.id,
    )
  }
  if (Array.isArray(graph.links)) {
    executionGraph.links = _.sortBy(
      graph.links.map(getExecutionLinkState),
      (link) => JSON.stringify(link),
    )
  } else if (!('links' in graph)) {
    executionGraph.links = []
  }
  if (Array.isArray(graph.inputs)) {
    executionGraph.inputs = graph.inputs.map(getExecutionSlotState)
  }
  if (Array.isArray(graph.outputs)) {
    executionGraph.outputs = graph.outputs.map(getExecutionSlotState)
  }
  if ('inputNode' in graph) {
    executionGraph.inputNode = getExecutionBoundaryNodeState(graph.inputNode)
  }
  if ('outputNode' in graph) {
    executionGraph.outputNode = getExecutionBoundaryNodeState(graph.outputNode)
  }
  if ('definitions' in graph) {
    executionGraph.definitions = getExecutionDefinitionsState(graph.definitions)
  }
  return executionGraph
}

const reportedInactiveCalls = new Set<string>()

function reportInactiveTrackerCall(method: string, workflowPath: string) {
  const key = `${method}:${workflowPath}`
  if (reportedInactiveCalls.has(key)) return
  reportedInactiveCalls.add(key)
  assert(false, `ChangeTracker.${method}() called on inactive tracker`)
}

const reportedCanvasMismatchCalls = new Set<string>()

/**
 * How the tracker bound to the canvas relates to `tracker`, so a mismatch
 * report shows which path left the canvas bound to the wrong tracker. Only
 * booleans: workflow paths are user content.
 */
function describeCanvasMismatch(
  tracker: ChangeTracker,
): Record<string, unknown> {
  const owner = getCanvasTrackerOwner()
  if (!(owner instanceof ChangeTracker)) return { ownerIsTracker: false }
  const ownerWorkflow = owner.workflow
  const workflowStore = useWorkflowStore()
  const canvasGraph = useApp().rootGraphOrUndefined
  return {
    ownerIsTracker: true,
    ownerSameWorkflow: ownerWorkflow === tracker.workflow,
    ownerSamePath: ownerWorkflow.path === tracker.workflow.path,
    ownerIsWorkflowsCurrentTracker: ownerWorkflow.changeTracker === owner,
    ownerWorkflowOpen: workflowStore.isOpen(ownerWorkflow),
    ownerWorkflowLoaded: ownerWorkflow.isLoaded,
    ownerWorkflowTemporary: ownerWorkflow.isTemporary,
    activeWorkflowTemporary: tracker.workflow.isTemporary,
    canvasShowsOwnerGraph:
      canvasGraph !== undefined && canvasGraph === ownerWorkflow.graph,
    canvasShowsActiveGraph:
      canvasGraph !== undefined && canvasGraph === tracker.workflow.graph,
  }
}

function reportCanvasMismatchCall(method: string, tracker: ChangeTracker) {
  const key = `${method}:${tracker.workflow.path}`
  if (reportedCanvasMismatchCalls.has(key)) return
  reportedCanvasMismatchCalls.add(key)
  assert(
    false,
    `ChangeTracker.${method}() called while another workflow's graph is on the canvas`,
    describeCanvasMismatch(tracker),
  )
}

export class ChangeTracker implements WorkflowChangeTracker {
  static MAX_HISTORY = 50

  static resetCanvasTrackerForTest() {
    resetCanvasTrackerForTest()
    reportedCanvasMismatchCalls.clear()
    ChangeTracker.lastEqualJson = undefined
  }

  /**
   * The active state of the workflow.
   */
  activeState: ComfyWorkflowJSON
  undoQueue: ComfyWorkflowJSON[] = []
  redoQueue: ComfyWorkflowJSON[] = []
  changeCount: number = 0
  /**
   * Whether the redo/undo restoring is in progress.
   */
  _restoringState: boolean = false
  private static lastEqualJson?: { canvas: string; active: string }
  private restoreChain?: Promise<void>
  private preview?: { interrupt: () => void; rollback: () => void }

  /** Whether a workflow load is configuring this tracker's graph. */
  get isLoadingGraph(): boolean {
    return isGraphLoading(this.workflow.graph)
  }

  ds?: { scale: number; offset: [number, number] }
  /** Whether the graph had no nodes when this tracker last stored its view. */
  leftEmpty = false
  nodeOutputs?: Partial<Record<string, ExecutedWsMessage['output']>>

  private subgraphState?: {
    navigation: string[]
  }

  constructor(
    /**
     * The workflow that this change tracker is tracking
     */
    public workflow: ComfyWorkflow,
    /**
     * The initial state of the workflow
     */
    public initialState: ComfyWorkflowJSON,
  ) {
    this.activeState = initialState
  }

  /**
   * Save the current state as the initial state.
   */
  reset(state?: ComfyWorkflowJSON) {
    if (state) this.activeState = clone(state)
    if (this._restoringState) return

    this.initialState = clone(this.activeState)
  }

  store() {
    const app = useApp()
    const { ds } = app.canvas
    const graph = this.workflow.graph
    this.ds =
      graph && app.hasPendingCamera(graph)
        ? undefined
        : { scale: ds.scale, offset: [ds.offset[0], ds.offset[1]] }
    this.leftEmpty = graph ? graph.nodes.length === 0 : false
    this.nodeOutputs = useNodeOutputStore().snapshotOutputs()
    const navigation = useSubgraphNavigationStore().exportState()
    // Always store the navigation state, even if empty (root level)
    this.subgraphState = { navigation }
  }

  /**
   * Freeze this tracker's state before the workflow goes inactive.
   * Always calls store() to preserve viewport/outputs. Calls
   * captureCanvasState() only when not in undo/redo (to avoid
   * corrupting undo history with intermediate graph state).
   *
   * PRECONDITION: must be called while this workflow is still the active one
   * (before the activeWorkflow pointer is moved). If called after the pointer
   * has already moved, this is a no-op to avoid freezing wrong viewport data.
   *
   * @internal Not part of the public extension API.
   */
  deactivate() {
    if (!isActiveTracker(this)) {
      reportInactiveTrackerCall('deactivate', this.workflow.path)
      return
    }
    this.preview?.interrupt()
    if (!this._restoringState && canCaptureCanvas(this)) {
      this.captureCanvasState()
    }
    this.store()
  }

  /**
   * Ensure activeState is up-to-date for persistence.
   * Active workflow: flushes canvas → activeState.
   * Inactive workflow: no-op (activeState was frozen by deactivate()).
   *
   * @internal Not part of the public extension API.
   */
  prepareForSave(): boolean {
    if (isActiveTracker(this) && canCaptureCanvas(this)) {
      this.preview?.interrupt()
      return this.captureCanvasState()
    }
    return false
  }

  restore() {
    const app = useApp()
    if (this.ds) {
      app.canvas.ds.scale = this.ds.scale
      app.canvas.ds.offset = this.ds.offset
    }
    if (this.nodeOutputs) {
      useNodeOutputStore().restoreOutputs(this.nodeOutputs)
    }
    const executionStore = useExecutionStore()
    executionStore.showJobOutputs(executionStore.focusedJobFor(this.workflow))
    if (this.subgraphState) {
      const { navigation } = this.subgraphState
      const firstInvalidIndex = navigation.findIndex(
        (id) => !app.rootGraph.subgraphs.has(id),
      )
      if (firstInvalidIndex !== -1) navigation.splice(firstInvalidIndex)
      useSubgraphNavigationStore().restoreState(navigation)

      const activeId = navigation.at(-1)
      if (activeId) {
        // Navigate to the saved subgraph
        const subgraph = app.rootGraph.subgraphs.get(activeId)
        if (subgraph) {
          app.canvas.setGraph(subgraph)
        }
      } else {
        // Empty navigation array means root level
        app.canvas.setGraph(app.rootGraph)
      }
    }
  }

  updateModified(previousState?: ComfyWorkflowJSON) {
    const workflow = useWorkflowStore().getWorkflowByPath(this.workflow.path)
    if (workflow) {
      // Declared non-null, but a tracker can still lack it at runtime.
      const initialState = this.initialState as ComfyWorkflowJSON | null
      if (initialState) {
        workflow.isModified = !ChangeTracker.graphEqual(
          initialState,
          this.activeState,
        )
      } else {
        reportWorkflowStateAnomaly(
          'ChangeTracker has no initial state',
          'ChangeTracker.updateModified',
          workflow,
          { isActive: isActiveTracker(this) },
        )
      }
    }

    if (!isActiveTracker(this)) return

    const autoQueueGraphChanged =
      !!previousState &&
      isAutoQueueOnChange() &&
      !_.isEqual(
        getExecutionGraphState(previousState),
        getExecutionGraphState(this.activeState),
      )

    api.dispatchCustomEvent('graphChanged', this.activeState)
    if (autoQueueGraphChanged) {
      api.dispatchCustomEvent('autoQueueGraphChanged')
    }
  }

  /**
   * Snapshot the workflow's own graph into activeState and push undo.
   *
   * @returns whether activeState now reflects the live graph; false when the
   * capture was skipped (open change transaction, restore, loading, ...).
   */
  captureCanvasState(): boolean {
    const graph = this.workflow.graph
    const isUndoRedoing = this._restoringState
    const isInsideChangeTransaction = this.changeCount > 0
    if (
      !graph ||
      this.preview ||
      isInsideChangeTransaction ||
      isUndoRedoing ||
      this.isLoadingGraph ||
      isChangeCaptureSuppressed()
    )
      return false

    if (!isActiveTracker(this)) {
      reportInactiveTrackerCall('captureCanvasState', this.workflow.path)
      return false
    }
    if (isCanvasCaptureBlocked()) return false
    if (!canCaptureCanvas(this)) {
      reportCanvasMismatchCall('captureCanvasState', this)
      return false
    }

    const canvasJson = JSON.stringify(graph.serialize())
    if (this.isKnownEqualTo(canvasJson)) {
      this.announceCapture(this.activeState, this.activeState)
      return true
    }

    const currentState = JSON.parse(canvasJson) as ComfyWorkflowJSON
    if (ChangeTracker.graphEqual(this.activeState, currentState)) {
      const active = this.activeStateJson()
      ChangeTracker.lastEqualJson =
        active === undefined ? undefined : { canvas: canvasJson, active }
      this.announceCapture(this.activeState, this.activeState)
    } else {
      const previousState = this.activeState
      const nodeHistoryWidgets = collectNodeHistoryWidgets(graph)
      if (
        !differsOnlyInNodeHistoryWidgets(
          previousState,
          currentState,
          nodeHistoryWidgets,
        )
      ) {
        this.undoQueue.push(previousState)
        if (this.undoQueue.length > ChangeTracker.MAX_HISTORY) {
          this.undoQueue.shift()
        }
        this.redoQueue.length = 0
      }

      this.commitCanvasSnapshot(currentState)
      ChangeTracker.lastEqualJson = { canvas: canvasJson, active: canvasJson }
      forgetRemovedNodeHistories(graph, nodeHistoryWidgets)
      void this.squashState()
    }
    return true
  }

  private activeStateJson(): string | undefined {
    return stringifyWorkflowState(
      this.activeState,
      'change_tracker_active_state',
    )
  }

  private isKnownEqualTo(canvasJson: string): boolean {
    const known = ChangeTracker.lastEqualJson
    return (
      known?.canvas === canvasJson && known.active === this.activeStateJson()
    )
  }

  squashState = useDebounceFn(() => {
    const graph = this.workflow.graph
    if (
      !graph ||
      !isActiveTracker(this) ||
      this.preview ||
      this.changeCount > 0 ||
      this.isLoadingGraph ||
      isChangeCaptureSuppressed() ||
      !canCaptureCanvas(this)
    )
      return

    const currentState = cloneWorkflowState(
      graph.serialize() as ComfyWorkflowJSON,
      'change_tracker_squash',
    )
    if (!currentState) return
    if (ChangeTracker.graphEqual(this.activeState, currentState)) return
    this.commitCanvasSnapshot(currentState)
  }, 50)

  private commitCanvasSnapshot(currentState: ComfyWorkflowJSON) {
    const previousState = this.activeState
    reuseUnchangedStrings(currentState, previousState)
    this.activeState = currentState
    this.announceCapture(currentState, previousState)
    this.updateModified(previousState)
  }

  private announceCapture(
    state: ComfyWorkflowJSON,
    previous: ComfyWorkflowJSON,
  ) {
    const { workflow } = this
    if (workflow.graph)
      emitGraphStateCaptured({
        workflow,
        graph: workflow.graph,
        state,
        previous,
      })
  }

  /**
   * Marks the workflow modified and sends graphChanged with the committed
   * state, without adding undo history or reading the canvas.
   */
  markModified() {
    if (!isActiveTracker(this) || this.isLoadingGraph) return

    const workflow = useWorkflowStore().getWorkflowByPath(this.workflow.path)
    if (workflow) workflow.isModified = true
    api.dispatchCustomEvent('graphChanged', this.activeState)
  }

  /** @deprecated Use {@link captureCanvasState} instead. */
  checkState() {
    if (!ChangeTracker._checkStateWarned) {
      ChangeTracker._checkStateWarned = true
      console.warn(
        'checkState() is deprecated — use captureCanvasState() instead.',
      )
    }
    this.captureCanvasState()
  }

  private static _checkStateWarned = false

  static resetCheckStateWarningForTest() {
    ChangeTracker._checkStateWarned = false
  }

  get hasPreview() {
    return this.preview !== undefined
  }

  beginPreview(interrupt: () => void, rollback = interrupt): () => void {
    this.preview?.interrupt()
    this.captureCanvasState()
    const preview = { interrupt, rollback }
    this.preview = preview
    return () => {
      if (this.preview !== preview) return
      this.preview = undefined
      if (isActiveTracker(this)) this.captureCanvasState()
    }
  }

  async updateState(source: ComfyWorkflowJSON[], target: ComfyWorkflowJSON[]) {
    const restore = async () => {
      if (this._restoringState) return
      this.preview?.rollback()
      const prevState = source.pop()
      if (prevState) {
        const previousState = this.activeState
        const targetState = keepingLiveRootGraphId(
          keepingLiveNodeHistoryValues(prevState, this.workflow.graph),
          this.workflow.graph,
        )
        const restoresSavedState = ChangeTracker.graphEqual(
          targetState,
          this.initialState,
        )
        const issuedIds = this.workflow.graph && {
          ...this.workflow.graph.state,
        }
        let restored = false
        this._restoringState = true
        try {
          const result = await useApp().loadGraphData(
            targetState,
            false,
            false,
            this.workflow,
            {
              checkForRerouteMigration: false,
              silentAssetErrors: true,
              restoreHistory: true,
            },
          )
          restored = result !== false && result !== undefined
        } finally {
          this._restoringState = false
          restored ||=
            !ChangeTracker.graphEqual(this.activeState, previousState) &&
            matchesRestoredTarget(this.activeState, targetState, previousState)
          if (restored) {
            this.activeState = keepingLiveRootGraphId(
              this.activeState,
              this.workflow.graph,
            )
            target.push(previousState)
            if (restoresSavedState) this.initialState = clone(this.activeState)
          } else {
            source.push(prevState)
          }
          if (restored) {
            keepIssuedIds(this.workflow.graph, issuedIds)
            this.finishRestore(previousState, prevState)
          }
        }
      }
    }
    this.restoreChain = (this.restoreChain ?? Promise.resolve()).then(
      restore,
      restore,
    )
    return this.restoreChain
  }

  private finishRestore(
    previousState: ComfyWorkflowJSON,
    entry: ComfyWorkflowJSON,
  ) {
    const { workflow } = this
    const { graph } = workflow
    this.updateModified(previousState)
    forgetRemovedNodeHistories(graph)
    if (graph)
      emitGraphRestored({
        workflow,
        graph,
        previous: previousState,
        next: this.activeState,
        entry,
      })
  }

  async undo() {
    await this.updateState(this.undoQueue, this.redoQueue)
  }

  async redo() {
    await this.updateState(this.redoQueue, this.undoQueue)
  }

  async undoRedo(e: KeyboardEvent, selectOnly = isSelectOnly(useApp().canvas)) {
    const shortcut = historyShortcut(e)
    if (!shortcut) return
    if (!selectOnly) {
      await (shortcut === 'redo' ? this.redo() : this.undo())
    }
    return true
  }

  beforeChange() {
    this.changeCount++
  }

  afterChange() {
    if (this.changeCount === 0) return
    if (!--this.changeCount) {
      this.captureCanvasState()
    }
  }

  static init() {
    useWorkflowStore().provideChangeTracker(ChangeTracker)
    const getCurrentChangeTracker = () =>
      useWorkflowStore().activeWorkflow?.changeTracker
    const captureState = () => getCurrentChangeTracker()?.captureCanvasState()
    const dialogStore = useDialogStore()

    let keyIgnored = false
    const keyOwnedElsewhere = () =>
      !!clipspace.maskEditorIsOpened?.() ||
      isModalOpen(dialogStore.dialogStack.length) ||
      useDialogStore().isDialogOpen(LAYER_EDITOR_DIALOG_KEY)

    function onHistoryShortcut(e: KeyboardEvent, shortcut: 'undo' | 'redo') {
      if (isEditingText(document.activeElement)) {
        if (isAutoQueueOnChange() && !keyOwnedElsewhere()) keyIgnored = true
        return
      }
      if (keyOwnedElsewhere()) return
      e.preventDefault()
      if (e.repeat || travelFocusedNodeHistory(shortcut)) return
      keyIgnored = false
      const tracker = getCurrentChangeTracker()
      const selectOnly = isSelectOnly(useApp().canvas)
      if (!selectOnly && tracker instanceof ChangeTracker) {
        tracker.preview?.rollback()
      }
      requestAnimationFrame(async () => {
        if (tracker && tracker === getCurrentChangeTracker()) {
          await tracker.undoRedo(e, selectOnly)
        }
      })
    }

    function onEditKey(e: KeyboardEvent) {
      if (e.repeat) return
      const activeEl = document.activeElement
      if (isEditingText(activeEl) && !isAutoQueueOnChange()) return
      if (keyOwnedElsewhere()) return
      keyIgnored = ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)
      if (keyIgnored) return
      requestAnimationFrame(() => {
        const changeTracker = getCurrentChangeTracker()
        if (!changeTracker) return
        if (ChangeTracker.bindInput(isAutoQueueOnChange() ? null : activeEl))
          return
        changeTracker.captureCanvasState()
      })
    }

    window.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        const shortcut = historyShortcut(e)
        if (shortcut) onHistoryShortcut(e, shortcut)
        else onEditKey(e)
      },
      true,
    )

    window.addEventListener('keyup', () => {
      if (keyIgnored) {
        keyIgnored = false
        captureState()
      }
    })

    const isExpandedTextEditorOpen = () =>
      dialogStore.isDialogOpen(TEXT_EDITOR_DIALOG_KEY) ||
      usePromptPanelStore().isEditorFocused

    window.addEventListener('mouseup', () => {
      if (isExpandedTextEditorOpen()) return
      captureState()
    })

    api.addEventListener('promptQueued', () => {
      captureState()
    })

    api.addEventListener('graphCleared', () => {
      captureState()
    })

    const processMouseUp = LGraphCanvas.prototype.processMouseUp
    LGraphCanvas.prototype.processMouseUp = function (e) {
      const v = processMouseUp.apply(this, [e])
      captureState()
      return v
    }

    const prompt = LGraphCanvas.prototype.prompt
    LGraphCanvas.prototype.prompt = function (
      title: string,
      value: string | number,
      callback: (v: string) => void,
      event: CanvasPointerEvent,
    ) {
      const extendedCallback = (v: string) => {
        callback(v)
        captureState()
      }
      return prompt.apply(this, [title, value, extendedCallback, event])
    }

    const close = LiteGraph.ContextMenu.prototype.close
    LiteGraph.ContextMenu.prototype.close = function (e: MouseEvent) {
      const v = close.apply(this, [e])
      captureState()
      return v
    }

    document.addEventListener('litegraph:canvas', (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail.subType === 'before-change') {
        getCurrentChangeTracker()?.beforeChange()
      } else if (detail.subType === 'after-change') {
        getCurrentChangeTracker()?.afterChange()
      }
    })

    api.addEventListener('executed', (e: CustomEvent<ExecutedWsMessage>) => {
      const detail = e.detail
      const executionStore = useExecutionStore()
      const workflow = executionStore.openWorkflowForJob(detail.prompt_id)
      const changeTracker = workflow?.changeTracker
      if (!changeTracker) return
      if (executionStore.focusedJobFor(workflow) !== detail.prompt_id) return
      changeTracker.nodeOutputs ??= {}
      const nodeOutputs = changeTracker.nodeOutputs
      const output = nodeOutputs[detail.node]
      nodeOutputs[detail.node] =
        detail.merge && output
          ? mergeNodeOutput(output, detail.output)
          : detail.output
    })
  }

  static bindInput(activeEl: Element | null): boolean {
    if (
      !activeEl ||
      activeEl.tagName === 'CANVAS' ||
      activeEl.tagName === 'BODY'
    ) {
      return false
    }

    for (const evt of ['change', 'input', 'blur']) {
      const htmlElement = activeEl as HTMLElement
      if (`on${evt}` in htmlElement) {
        const listener = () => {
          useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
          htmlElement.removeEventListener(evt, listener)
        }
        htmlElement.addEventListener(evt, listener)
        return true
      }
    }
    return false
  }

  static graphEqual(
    a: ComfyWorkflowJSON | null | undefined,
    b: ComfyWorkflowJSON | null | undefined,
  ) {
    if (!a || !b) {
      reportWorkflowStateAnomaly(
        'ChangeTracker.graphEqual() called with a missing state',
        'ChangeTracker.graphEqual',
        undefined,
        { hasFirst: !!a, hasSecond: !!b },
      )
      return false
    }
    if (a === b) return true
    // A state without a nodes array (truncated or hand-edited JSON) cannot
    // equal another state.
    if (!Array.isArray(a.nodes) || !Array.isArray(b.nodes)) {
      reportWorkflowStateAnomaly(
        'ChangeTracker.graphEqual() called with a state missing its nodes',
        'ChangeTracker.graphEqual:nodes',
        undefined,
        {
          firstHasNodes: Array.isArray(a.nodes),
          secondHasNodes: Array.isArray(b.nodes),
        },
      )
      return false
    }

    // Compare nodes ignoring array position and execution order
    if (
      !_.isEqualWith(
        withoutExecutionOrder(a.nodes),
        withoutExecutionOrder(b.nodes),
        (arrA, arrB) => {
          if (Array.isArray(arrA) && Array.isArray(arrB)) {
            return _.isEqual(new Set(arrA), new Set(arrB))
          }
        },
      )
    ) {
      return false
    }

    // Compare extra properties ignoring ds
    if (
      !_.isEqual(_.omit(a.extra ?? {}, ['ds']), _.omit(b.extra ?? {}, ['ds']))
    )
      return false

    const linkId = (link: NonNullable<ComfyWorkflowJSON['links']>[number]) =>
      Array.isArray(link) ? link[0] : link.id
    const byLinkId = (
      first: NonNullable<ComfyWorkflowJSON['links']>[number],
      second: NonNullable<ComfyWorkflowJSON['links']>[number],
    ) => linkId(first) - linkId(second)
    if (
      !_.isEqual(a.links, b.links) &&
      !_.isEqual(
        a.links && [...a.links].sort(byLinkId),
        b.links && [...b.links].sort(byLinkId),
      )
    )
      return false

    for (const key of ['floatingLinks', 'reroutes', 'groups', 'subgraphs']) {
      if (!_.isEqual(a[key], b[key])) {
        return false
      }
    }

    return _.isEqual(
      comparableSubgraphDefinitions(a.definitions),
      comparableSubgraphDefinitions(b.definitions),
    )
  }
}
