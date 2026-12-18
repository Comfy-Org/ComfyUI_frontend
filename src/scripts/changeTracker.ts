import { shallowReactive } from 'vue'
import { useDebounceFn } from '@vueuse/core'
import _ from 'es-toolkit/compat'

import { assert } from '@/base/assert'
import { LAYER_EDITOR_DIALOG_KEY } from '@/renderer/extensions/layerEditor/layerEditorDialogKey'
import { TEXT_EDITOR_DIALOG_KEY } from '@/renderer/extensions/textEditor/textEditorDialogKey'
import type { CanvasPointerEvent, LGraph } from '@/lib/litegraph/src/litegraph'
import { LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  observeGroupId,
  observeLinkId,
  observeNodeId,
  observeRerouteId
} from '@/lib/litegraph/src/idAllocation'
import type { LGraphState } from '@/lib/litegraph/src/idAllocation'
import type {
  ComfyWorkflow,
  WorkflowChangeTracker
} from '@/platform/workflow/management/stores/comfyWorkflow'
import { reportWorkflowStateAnomaly } from '@/platform/workflow/management/stores/comfyWorkflow'
import { cloneWorkflowState } from '@/platform/workflow/core/utils/stringifyWorkflowState'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { isChangeCaptureSuppressed } from '@/services/changeCaptureSuppression'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import {
  collectSubgraphDefinitions,
  parseFlattenableSubgraphDefinitions
} from '@/platform/workflow/core/utils/workflowFlattening'
import type { ExecutedWsMessage } from '@comfyorg/api-client/executionTypes'
import {
  canCaptureCanvas,
  isCanvasCaptureBlocked,
  isCanvasOwner,
  resetCanvasTrackerForTest
} from '@/platform/workflow/core/canvasTrackerOwnership'
import { useDialogStore } from '@/stores/dialogStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { usePromptPanelStore } from '@/renderer/extensions/textEditor/promptPanelStore'
import { useWidgetHistoryStore } from '@/stores/widgetHistoryStore'
import { serializeNodeId, toNodeId } from '@comfyorg/graph-model/nodeId'
import { toGroupId } from '@comfyorg/graph-model/groupId'
import { isSelectOnly } from '@/utils/litegraphUtil'
import { isModalOpen } from '@/utils/modalUtil'
import { mergeNodeOutput } from '@/utils/nodeOutputUtil'

import { api } from './api'
import { emitGraphCommit } from '@/core/graph/graphCommit'
import type { GraphCommitSource } from '@/core/graph/graphCommit'
import { isApplyingRemoteChange } from '@/lib/litegraph/src/graphIntents'
import { emitGraphRestored } from './graphRestore'
import {
  collectNodeHistoryWidgets,
  nodeHistoryValuesChanged,
  withNodeHistoryValuesFrom
} from './nodeHistoryWidgetValues'
import { useApp } from '@/scripts/appInstance'
import { isGraphLoading } from '@/core/graph/graphLoadState'
import { clipspace } from '@/scripts/clipspace'
import { travelFocusedNodeHistory } from '@/scripts/focusedNodeHistory'

function clone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj))
}

function withoutExecutionOrder(nodes: ComfyWorkflowJSON['nodes']) {
  return nodes.map((node) => _.omit(node, ['order']))
}

function withNormalizedNodeSizes(state: ComfyWorkflowJSON): ComfyWorkflowJSON {
  const comparable = clone(state)
  const subgraphs = collectSubgraphDefinitions(
    parseFlattenableSubgraphDefinitions(comparable.definitions?.subgraphs ?? [])
  )
  const nodes = [
    ...comparable.nodes,
    ...subgraphs.flatMap((subgraph) => subgraph.nodes)
  ]
  for (const node of nodes) {
    if ('size' in node) node.size = [0, 0]
  }
  return comparable
}

function isReloadOf(loaded: ComfyWorkflowJSON, held: ComfyWorkflowJSON) {
  return ChangeTracker.graphEqual(
    withNormalizedNodeSizes(loaded),
    withNormalizedNodeSizes(held)
  )
}

function matchesRestoredTarget(
  actual: ComfyWorkflowJSON,
  target: ComfyWorkflowJSON,
  previous: ComfyWorkflowJSON
): boolean {
  if (ChangeTracker.graphEqual(actual, target)) return true
  const comparableTarget = withNormalizedNodeSizes(target)
  return (
    ChangeTracker.graphEqual(
      withNormalizedNodeSizes(actual),
      comparableTarget
    ) &&
    !ChangeTracker.graphEqual(
      comparableTarget,
      withNormalizedNodeSizes(previous)
    )
  )
}

type NodeHistoryWidgets = ReturnType<typeof collectNodeHistoryWidgets>

function differsOnlyInNodeHistoryWidgets(
  previous: ComfyWorkflowJSON,
  current: ComfyWorkflowJSON,
  widgets: NodeHistoryWidgets
): boolean {
  const { rootGraph } = useApp()
  return (
    widgets.size > 0 &&
    nodeHistoryValuesChanged(previous, current, widgets, rootGraph.id) &&
    ChangeTracker.graphEqual(
      withNodeHistoryValuesFrom(previous, current, widgets, rootGraph.id),
      current
    )
  )
}

function keepingLiveNodeHistoryValues(
  target: ComfyWorkflowJSON,
  rootGraph: LGraph | null
): ComfyWorkflowJSON {
  if (!rootGraph) return target
  const widgets = collectNodeHistoryWidgets(rootGraph)
  if (!widgets.size) return target
  const live = clone(rootGraph.serialize()) as ComfyWorkflowJSON
  return withNodeHistoryValuesFrom(target, live, widgets, rootGraph.id)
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
    | undefined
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
      })
    }
  )
}

function forgetRemovedNodeHistories(
  rootGraph: LGraph | null,
  widgets = rootGraph && collectNodeHistoryWidgets(rootGraph)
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
  'essentials_category'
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
  'title'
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
  'slot_index'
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
  properties: ReadonlySet<string>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => !properties.has(key))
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
      normalizeSlotIndex(value[4])
    ]
  }

  const link = asRecord(value)
  if (!link) return value
  return [
    normalizeNodeId(link.origin_id),
    normalizeSlotIndex(link.origin_slot),
    normalizeNodeId(link.target_id),
    normalizeSlotIndex(link.target_slot)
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
      (subgraph) => asRecord(subgraph)?.id
    ).map(getExecutionGraphState)
  }
}

function getExecutionGraphState(value: unknown): unknown {
  const graph = asRecord(value)
  if (!graph) return value

  const executionGraph = omitProperties(graph, nonExecutionGraphProperties)
  if (Array.isArray(graph.nodes)) {
    executionGraph.nodes = _.sortBy(
      graph.nodes.filter(isExecutableNodeState).map(getExecutionNodeState),
      (node) => asRecord(node)?.id
    )
  }
  if (Array.isArray(graph.links)) {
    executionGraph.links = _.sortBy(
      graph.links.map(getExecutionLinkState),
      (link) => JSON.stringify(link)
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

/** How long after an undo or redo, at most, what packs change joins the restored state instead of being an undo step; showing the tab ends it sooner. */
export const RESTORE_SETTLING_MS = 1000

const reportedInactiveCalls = new Set<string>()

function reportInactiveTrackerCall(method: string, workflowPath: string) {
  const key = `${method}:${workflowPath}`
  if (reportedInactiveCalls.has(key)) return
  reportedInactiveCalls.add(key)
  assert(false, `ChangeTracker.${method}() called on inactive tracker`)
}

const reportedCanvasMismatchCalls = new Set<string>()

function reportCanvasMismatchCall(method: string, workflowPath: string) {
  const key = `${method}:${workflowPath}`
  if (reportedCanvasMismatchCalls.has(key)) return
  reportedCanvasMismatchCalls.add(key)
  assert(
    false,
    `ChangeTracker.${method}() called while another workflow's graph is on the canvas`
  )
}

export class ChangeTracker implements WorkflowChangeTracker {
  static MAX_HISTORY = 50

  static resetCanvasTrackerForTest() {
    resetCanvasTrackerForTest()
    reportedCanvasMismatchCalls.clear()
  }

  /**
   * The active state of the workflow.
   */
  activeState: ComfyWorkflowJSON
  undoQueue: ComfyWorkflowJSON[] = []
  redoQueue: ComfyWorkflowJSON[] = []
  changeCount: number = 0
  private readonly activity = shallowReactive<{
    change?: { includesRemote: boolean }
    restoring: boolean
    preview?: { interrupt: () => void; rollback: () => void }
  }>({ restoring: false })

  get transaction() {
    return this.activity.change
  }

  /**
   * Whether the redo/undo restoring is in progress.
   */
  get _restoringState() {
    return this.activity.restoring
  }

  set _restoringState(value: boolean) {
    this.activity.restoring = value
  }

  private restoreChain?: Promise<void>
  private settlingRestore = false
  private settlingTimer?: ReturnType<typeof setTimeout>
  private loadHooks?: { userActed: boolean }
  private userActedInRestore = false
  private configuredInRestore?: ComfyWorkflowJSON
  private readonly statesAcrossALoad = new WeakSet<ComfyWorkflowJSON>()

  private version = 1
  private committed: ComfyWorkflowJSON
  private delivering?: GraphCommitSource
  private refreshingLayout = false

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
    public initialState: ComfyWorkflowJSON
  ) {
    this.activeState = initialState
    this.committed = clone(initialState)
  }

  /** Saves the current state, or the state a load gave, as the initial state.
   * A replacement load outside history restore makes the next undo or redo across its boundary a load too. */
  reset(state?: ComfyWorkflowJSON) {
    if (state && !this._restoringState) this.markLoadBoundary(state)
    if (!this._restoringState) this.endSettling()
    this.adopt(state)
    if (this._restoringState && state)
      this.configuredInRestore = this.activeState
  }

  /**
   * The user acted: from now on a change is an undo step again, not part of the state the last undo or redo restored.
   *
   * @internal Not part of the public extension API.
   */
  userActed() {
    if (this.loadHooks && !this.loadHooks.userActed) {
      this.loadHooks.userActed = true
      this.takeLoadedGraph()
    }
    if (this._restoringState) this.userActedInRestore = true
    this.endSettling()
  }

  private beginSettling() {
    this.endSettling()
    this.settlingRestore = true
    this.settlingTimer = setTimeout(
      () => this.endSettling(),
      RESTORE_SETTLING_MS
    )
  }

  private endSettling() {
    clearTimeout(this.settlingTimer)
    this.settlingTimer = undefined
    this.settlingRestore = false
  }

  /**
   * A load's `afterLoadGraph` hooks start; until {@link endLoadHooks}, the user's first input takes the graph as the loaded state.
   *
   * @internal Not part of the public extension API.
   */
  beginLoadHooks() {
    this.loadHooks = { userActed: false }
  }

  /** @internal Not part of the public extension API. */
  endLoadHooks() {
    this.loadHooks = undefined
  }

  /** @internal */
  adoptLoadedGraph(hooksRan: boolean) {
    if (this.loadHooks?.userActed) this.captureCanvasState()
    else if (hooksRan) this.takeLoadedGraph()
  }

  private takeLoadedGraph() {
    const { graph } = this.workflow
    if (!graph || !isActiveTracker(this) || !isCanvasOwner(this)) return
    const loadedWasSaved = ChangeTracker.graphEqual(
      this.activeState,
      this.initialState
    )
    this.commitState(clone(graph.serialize() as ComfyWorkflowJSON))
    if (this._restoringState) return
    if (loadedWasSaved) this.initialState = clone(this.activeState)
    else this.updateModifiedFlag()
  }

  private adopt(state?: ComfyWorkflowJSON) {
    if (state) this.commitState(clone(state))
    if (this._restoringState) return

    this.initialState = clone(this.activeState)
  }

  private markLoadBoundary(loaded: ComfyWorkflowJSON) {
    const adjacent = [this.undoQueue.at(-1), this.redoQueue.at(-1)].filter(
      (state) => state !== undefined
    )
    if (!adjacent.length || isReloadOf(loaded, this.activeState)) return
    for (const state of adjacent) this.statesAcrossALoad.add(state)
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
    this.activity.preview?.interrupt()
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
  prepareForSave() {
    if (isActiveTracker(this) && canCaptureCanvas(this)) {
      this.activity.preview?.interrupt()
      this.captureCanvasState()
    }
  }

  restore() {
    this.endSettling()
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
        (id) => !app.rootGraph.subgraphs.has(id)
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
    this.updateModifiedFlag()
    if (!isActiveTracker(this)) return

    const autoQueueGraphChanged =
      !!previousState &&
      isAutoQueueOnChange() &&
      !_.isEqual(
        getExecutionGraphState(previousState),
        getExecutionGraphState(this.activeState)
      )

    api.dispatchCustomEvent('graphChanged', this.activeState)
    if (autoQueueGraphChanged) {
      api.dispatchCustomEvent('autoQueueGraphChanged')
    }
  }

  private updateModifiedFlag() {
    const workflow = useWorkflowStore().getWorkflowByPath(this.workflow.path)
    if (!workflow) return
    // Declared non-null, but a tracker can still lack it at runtime.
    const initialState = this.initialState as ComfyWorkflowJSON | null
    if (initialState) {
      workflow.isModified = !ChangeTracker.graphEqual(
        initialState,
        this.activeState
      )
    } else {
      reportWorkflowStateAnomaly(
        'ChangeTracker has no initial state',
        'ChangeTracker.updateModified',
        workflow,
        { isActive: isActiveTracker(this) }
      )
    }
  }

  /** Snapshot the workflow's own graph into activeState and push undo. */
  captureCanvasState() {
    const graph = this.workflow.graph
    const isUndoRedoing = this._restoringState
    const isInsideChangeTransaction = this.changeCount > 0
    if (
      !graph ||
      this.activity.preview ||
      isInsideChangeTransaction ||
      isUndoRedoing ||
      this.isLoadingGraph ||
      isChangeCaptureSuppressed()
    )
      return

    if (!isActiveTracker(this)) {
      reportInactiveTrackerCall('captureCanvasState', this.workflow.path)
      return
    }
    if (isCanvasCaptureBlocked()) return
    if (!canCaptureCanvas(this)) {
      reportCanvasMismatchCall('captureCanvasState', this.workflow.path)
      return
    }

    const currentState = clone(graph.serialize()) as ComfyWorkflowJSON
    if (ChangeTracker.graphEqual(this.activeState, currentState)) return
    if (this.refreshingLayout) {
      this.commitState(currentState)
      this.committed = currentState
      return
    }
    const remote = isApplyingRemoteChange() || this.transaction?.includesRemote
    if (
      !remote &&
      (this.settlingRestore || (this.delivering && this.delivering !== 'local'))
    ) {
      this.takeIntoRestoredState(currentState)
      return
    }
    this.recordCanvasChange(graph, currentState, remote ? 'remote' : 'local')
  }

  private recordCanvasChange(
    graph: LGraph,
    currentState: ComfyWorkflowJSON,
    source: 'remote' | 'local'
  ) {
    const previousState = this.activeState
    const nodeHistoryWidgets = collectNodeHistoryWidgets(graph)
    if (
      !this.delivering &&
      !differsOnlyInNodeHistoryWidgets(
        previousState,
        currentState,
        nodeHistoryWidgets
      )
    ) {
      this.undoQueue.push(previousState)
      if (this.undoQueue.length > ChangeTracker.MAX_HISTORY) {
        this.undoQueue.shift()
      }
      this.redoQueue.length = 0
    }

    this.commitState(currentState)
    this.updateModified(previousState)
    forgetRemovedNodeHistories(graph, nodeHistoryWidgets)
    void this.squashState()
    this.commit(source)
  }

  private takeIntoRestoredState(state: ComfyWorkflowJSON) {
    if (ChangeTracker.graphEqual(this.activeState, this.initialState))
      this.initialState = clone(state)
    this.commitState(state)
    this.updateModified()
    this.commit(this.delivering ?? 'local')
  }

  private commitState(next: ComfyWorkflowJSON) {
    this.activeState = next
  }

  private commit(source: GraphCommitSource) {
    const previous = this.committed
    this.committed = this.activeState
    this.version++
    const outer = this.delivering
    this.delivering = source
    try {
      emitGraphCommit({
        workflow: this.workflow,
        previous,
        next: this.activeState,
        source,
        version: this.version
      })
    } finally {
      this.delivering = outer
    }
  }

  /**
   * The load's own commit, after the tracker took the loaded graph: no undo step, and the modified mark stays.
   *
   * @internal Not part of the public extension API.
   */
  commitLoad() {
    this.commit('load')
  }

  squashState = useDebounceFn(() => {
    const graph = this.workflow.graph
    if (
      !graph ||
      !isActiveTracker(this) ||
      this.activity.preview ||
      this.changeCount > 0 ||
      this.isLoadingGraph ||
      isChangeCaptureSuppressed() ||
      !canCaptureCanvas(this)
    )
      return

    const currentState = cloneWorkflowState(
      graph.serialize() as ComfyWorkflowJSON,
      'change_tracker_squash'
    )
    if (!currentState) return
    if (ChangeTracker.graphEqual(this.activeState, currentState)) return

    const previousState = this.activeState
    this.commitState(currentState)
    this.updateModified(previousState)
    this.commit('local')
  }, 50)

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
        'checkState() is deprecated — use captureCanvasState() instead.'
      )
    }
    this.captureCanvasState()
  }

  private static _checkStateWarned = false

  static resetCheckStateWarningForTest() {
    ChangeTracker._checkStateWarned = false
  }

  get hasPreview() {
    return this.activity.preview !== undefined
  }

  beginPreview(interrupt: () => void, rollback = interrupt): () => void {
    this.activity.preview?.interrupt()
    this.captureCanvasState()
    const preview = { interrupt, rollback }
    this.activity.preview = preview
    return () => {
      if (this.activity.preview !== preview) return
      this.activity.preview = undefined
      if (isActiveTracker(this)) this.captureCanvasState()
    }
  }

  async updateState(source: ComfyWorkflowJSON[], target: ComfyWorkflowJSON[]) {
    const fromOwnHistory =
      source === this.undoQueue || source === this.redoQueue
    const restore = async () => {
      if (this._restoringState) return
      this.endSettling()
      this.activity.preview?.rollback()
      const prevState = source.pop()
      if (prevState) {
        const restoresHistory = this.restoresHistory(fromOwnHistory, prevState)
        const previousState = this.activeState
        const targetState = keepingLiveNodeHistoryValues(
          prevState,
          this.workflow.graph
        )
        const restoresSavedState = ChangeTracker.graphEqual(
          targetState,
          this.initialState
        )
        const issuedIds = this.workflow.graph && {
          ...this.workflow.graph.state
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
              restoreHistory: restoresHistory
            }
          )
          restored = result !== false && result !== undefined
        } finally {
          this._restoringState = false
          this.settleRestore(restored, {
            source,
            target,
            prevState,
            previousState,
            targetState,
            restoresHistory,
            restoresSavedState,
            issuedIds,
            direction:
              source === this.redoQueue
                ? 'redo'
                : source === this.undoQueue
                  ? 'undo'
                  : 'local'
          })
        }
      }
    }
    this.restoreChain = (this.restoreChain ?? Promise.resolve()).then(
      restore,
      restore
    )
    return this.restoreChain
  }

  private settleRestore(
    loaded: boolean,
    step: {
      source: ComfyWorkflowJSON[]
      target: ComfyWorkflowJSON[]
      prevState: ComfyWorkflowJSON
      previousState: ComfyWorkflowJSON
      targetState: ComfyWorkflowJSON
      restoresHistory: boolean
      restoresSavedState: boolean
      issuedIds: LGraphState | null
      direction: GraphCommitSource
    }
  ) {
    const userActed = this.userActedInRestore
    this.userActedInRestore = false
    const configured = this.configuredInRestore
    this.configuredInRestore = undefined
    const { previousState } = step
    const restored =
      loaded ||
      (!ChangeTracker.graphEqual(this.activeState, previousState) &&
        matchesRestoredTarget(
          this.activeState,
          step.targetState,
          previousState
        ))
    if (!restored) {
      step.source.push(step.prevState)
      return
    }
    this.pushRestored(step.target, previousState, step.restoresHistory)
    if (step.restoresSavedState) this.initialState = clone(this.activeState)
    if (!userActed) this.beginSettling()
    keepIssuedIds(this.workflow.graph, step.issuedIds)
    this.finishRestore(
      previousState,
      configured ?? this.activeState,
      step.direction
    )
    if (userActed) this.captureCanvasState()
  }

  private finishRestore(
    previousState: ComfyWorkflowJSON,
    restoredState: ComfyWorkflowJSON,
    direction: GraphCommitSource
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
        next: restoredState
      })
    this.commit(direction)
  }

  private restoresHistory(fromOwnHistory: boolean, state: ComfyWorkflowJSON) {
    return fromOwnHistory && !this.statesAcrossALoad.has(state)
  }

  private pushRestored(
    target: ComfyWorkflowJSON[],
    state: ComfyWorkflowJSON,
    restoredHistory: boolean
  ) {
    target.push(state)
    if (!restoredHistory) this.statesAcrossALoad.add(state)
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
    if (!this.changeCount) this.activity.change = { includesRemote: false }
    this.changeCount++
  }

  afterChange() {
    if (this.changeCount === 0) return
    if (--this.changeCount) {
      if (this.transaction && isApplyingRemoteChange())
        this.transaction.includesRemote = true
      return
    }
    try {
      this.captureCanvasState()
    } finally {
      this.activity.change = undefined
    }
  }

  /** Nested edits share one undo step. A local layout response may join only its matching remote checkpoint. */
  runTransaction<T>(fn: () => T): T
  runTransaction<T>(
    fn: () => T,
    options: { remoteLayoutVersion: number }
  ): T | undefined
  runTransaction<T>(
    fn: () => T,
    options?: { remoteLayoutVersion: number }
  ): T | undefined {
    if (!options) return this.runChange(fn)
    if (
      options.remoteLayoutVersion !== this.version ||
      this.transaction ||
      this.hasPreview ||
      this._restoringState ||
      this.isLoadingGraph ||
      !isActiveTracker(this)
    )
      return
    this.refreshingLayout = true
    try {
      return this.runChange(fn)
    } finally {
      this.refreshingLayout = false
    }
  }

  private runChange<T>(fn: () => T): T {
    this.beforeChange()
    try {
      return fn()
    } finally {
      this.afterChange()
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
        tracker.activity.preview?.rollback()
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

    const userActed = () => getCurrentChangeTracker()?.userActed()
    window.addEventListener('pointerdown', userActed, true)
    window.addEventListener('drop', userActed, true)
    window.addEventListener('wheel', userActed, true)

    window.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        userActed()
        const shortcut = historyShortcut(e)
        if (shortcut) onHistoryShortcut(e, shortcut)
        else onEditKey(e)
      },
      true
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
      event: CanvasPointerEvent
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
      const workflow = executionStore.queuedJobs[detail.prompt_id]?.workflow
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
    b: ComfyWorkflowJSON | null | undefined
  ) {
    if (!a || !b) {
      reportWorkflowStateAnomaly(
        'ChangeTracker.graphEqual() called with a missing state',
        'ChangeTracker.graphEqual',
        undefined,
        { hasFirst: !!a, hasSecond: !!b }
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
          secondHasNodes: Array.isArray(b.nodes)
        }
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
        }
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
      second: NonNullable<ComfyWorkflowJSON['links']>[number]
    ) => linkId(first) - linkId(second)
    if (
      !_.isEqual(a.links, b.links) &&
      !_.isEqual(
        a.links && [...a.links].sort(byLinkId),
        b.links && [...b.links].sort(byLinkId)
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
      comparableSubgraphDefinitions(b.definitions)
    )
  }
}
