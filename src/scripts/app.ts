import type { ComfyApi } from '@comfyorg/api-client/ComfyApi'
import type {
  ExecutionErrorWsMessage,
  NodeExecutionOutput,
} from '@comfyorg/api-client/executionTypes'
import type { NodeError } from '@comfyorg/api-client/types'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId, SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import {
  getAncestorExecutionIds,
  tryNormalizeNodeExecutionId,
} from '@comfyorg/graph-model/nodeIdentification'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { isWidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget, TWidgetValue } from '@comfyorg/graph-model/widgets'
import type {
  ComfyApiWorkflow,
  ComfyWorkflowJSON,
  WorkflowJSON04,
} from '@comfyorg/graph-model/workflowSchema'
import {
  zClipboardItems,
  zNodePackMetadata,
} from '@comfyorg/graph-model/workflowSchema'
import {
  isComboInputSpecV1,
  isComboInputSpecV2,
} from '@comfyorg/object-info-parser'
import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  DroppedFileKind,
  NodeAddSource,
  WorkflowOpenSource,
} from '@comfyorg/telemetry/types'
import { SUPPORTED_MESH_EXTENSIONS } from '@comfyorg/viewport3d/load3d/constants'
import { useEventListener } from '@vueuse/core'
import _ from 'es-toolkit/compat'
import { reactive, unref, shallowRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import { useCanvasPositionConversion } from '@/composables/element/useCanvasPositionConversion'
import { insertItems } from '@/core/graph/clipboard/graphTransfer'
import { deserializeAndCreate } from '@/core/graph/clipboard/vintageClipboard'
import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import { resolveDynamicInputSpec } from '@/core/graph/widgets/dynamicInputSpec'
import { restoreDynamicGroupInputs } from '@/core/graph/widgets/restoreDynamicGroupInputs'
import { syncPromotedComboHostOptions } from '@/core/graph/widgets/syncPromotedComboHostOptions'
import Load3dUtils from '@/extensions/core/load3d/Load3dUtils'
import { setBackendNodeText, st, t } from '@/i18n'
import { withGraphIntentSource } from '@/lib/litegraph/src/graphIntents'
import { createMutationView } from '@/lib/litegraph/src/infrastructure/createMutationView'
import {
  inputAsSerializable,
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import type {
  GraphAddOptions,
  LGraphGroup,
  ISerialisedGraph,
  Vector2,
} from '@/lib/litegraph/src/litegraph'
import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'
import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'
import {
  extractFilesFromDragEvent,
  isUriOnlyDrop,
} from '@/platform/assets/integration/assetDrop'
import { useAccountPreconditionDialog } from '@/platform/billing/subscription/composables/useAccountPreconditionDialog'
import {
  bootstrapTracer,
  countWorkflowNodes,
} from '@/platform/bootstrap/bootstrapTracer'
import type { WorkflowLoadContext } from '@/platform/bootstrap/bootstrapTracer'
import { launchYielding } from '@/platform/bootstrap/yieldToBrowser'
import { isSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { blockForSignUp } from '@/platform/cloud/signedOutPreview/signUpGate'
import {
  graphsAwaitingNodeTypes,
  markOpenGraphsAwaitingNodeTypes,
} from '@/platform/customNodes/lateLoading/lateNodeTypes'
import { isCloud } from '@/platform/distribution/types'
import {
  isGraphLoadHookOrigin,
  useExtensionService,
} from '@/platform/extensions/services/extensionService'
import {
  createMissingNode,
  loadSerializedNode,
} from '@/platform/extensions/services/loadSerialisedNode'
import {
  isGraphConfiguring,
  withGraphConfiguring,
} from '@/platform/extensions/services/withGraphConfiguring'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { convertRerouteNodesOnLoad } from '@/platform/graphRepair/rerouteNodeRepair'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useKeybindingService } from '@/platform/keybindings/keybindingService'
import { useJobModelDownloadStore } from '@/platform/queue/stores/jobModelDownloadStore'
import { QueueSubmission } from '@/platform/queue/submission/queueSubmission'
import { useSettingStore } from '@/platform/settings/settingStore'
import { installNodeAddedTelemetry } from '@/platform/telemetry/nodeAdded/installNodeAddedTelemetry'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import { groupMissingNodesByPack } from '@/platform/telemetry/utils/groupMissingNodesByPack'
import { normalizeSearchAttribution } from '@/platform/telemetry/utils/searchAttribution'
import {
  buildSubgraphExecutionPaths,
  collectSubgraphDefinitions,
  parseFlattenableSubgraphDefinitions,
} from '@/platform/workflow/core/utils/workflowFlattening'
import type { FlattenableWorkflowNode } from '@/platform/workflow/core/utils/workflowFlattening'
import {
  getDefaultWorkflow,
  initDefaultWorkflow,
} from '@/platform/workflow/management/services/defaultWorkflowService'
import { presentRootGraph } from '@/platform/workflow/management/services/presentRootGraph'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { disposeRootGraph } from '@/platform/workflow/management/stores/comfyWorkflow'
import {
  ComfyWorkflow,
  useWorkflowStore,
} from '@/platform/workflow/management/stores/workflowStore'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { updatePendingWarnings } from '@/platform/workflow/management/utils/pendingWarnings'
import { useWorkflowValidation } from '@/platform/workflow/validation/composables/useWorkflowValidation'
import { resolveAccountPrecondition } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { runMissingMediaPipeline } from '@/platform/workflowErrors/missingMedia/missingMediaPipeline'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import {
  refreshMissingModelPipeline,
  runMissingModelPipeline,
} from '@/platform/workflowErrors/missingModel/missingModelPipeline'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type {
  MissingModelCandidate,
  MissingModelPipelineResult,
} from '@/platform/workflowErrors/missingModel/types'
import { getCnrIdFromProperties } from '@/platform/workflowErrors/nodeReplacement/cnrIdUtil'
import { useDeprecatedNodesStore } from '@/platform/workflowErrors/nodeReplacement/deprecatedNodesStore'
import {
  missingNodeReplacementFields,
  refreshMissingNodeReplacements,
} from '@/platform/workflowErrors/nodeReplacement/missingNodeScan'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { normalizeCameraState } from '@/renderer/core/canvas/cameraState'
import {
  applyViewport,
  measureViewportFromElement,
} from '@/renderer/core/canvas/canvasViewport'
import { createCanvasInteractionMode } from '@/renderer/core/canvas/interaction/canvasInteractionMode'
import { selectedCanvasNodes } from '@/renderer/core/canvas/litegraph/selectionAdapter'
import { useCanvasResize } from '@/renderer/core/canvas/useCanvasResize'
import { useCanvasScheduler } from '@/renderer/core/canvas/useCanvasScheduler'
import {
  pasteAudioNode,
  pasteAudioNodes,
  pasteImageNode,
  pasteImageNodes,
  pasteVideoNode,
  pasteVideoNodes,
} from '@/renderer/core/clipboard/mediaClipboard'
import { ensureCorrectLayoutScale } from '@/renderer/extensions/vueNodes/layout/ensureCorrectLayoutScale'
import { markAltDropUsed, showAltDropHint } from '@/scripts/altDropHint'
import { registerApp } from '@/scripts/appRegistry'
import {
  clipspace,
  copyToClipspace,
  pasteFromClipspace,
} from '@/scripts/clipspace'
import type { Clipspace } from '@/scripts/clipspace'
import { ComponentWidgetImpl, DOMWidgetImpl } from '@/scripts/domWidget'
import { isApiWorkflow } from '@/scripts/metadata/apiWorkflow'
import { getWorkflowDataFromFile } from '@/scripts/metadata/parser'
import {
  registerDomWidgets,
  unregisterDomWidgets,
} from '@/scripts/rootGraphDomWidgets'
import { beginChangeCaptureSuppression } from '@/services/changeCaptureSuppression'
import { useDialogService } from '@/services/dialogService'
import {
  isGraphLoadFailurePresented,
  markGraphLoadFailurePresented,
} from '@/services/graphLoadFailure'
import { applyLegacyGraphPatches } from '@/services/legacyGraphPatchCompat'
import { useLitegraphService } from '@/services/litegraphService'
import { useSubgraphService } from '@/services/subgraphService'
import { useDomWidgetStore } from '@/stores/domWidgetStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useJobPreviewStore } from '@/stores/jobPreviewStore'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'
import { SYSTEM_NODE_DEFS, useNodeDefStore } from '@/stores/nodeDefStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { isRootGraphIdHeld } from '@/stores/rekeyGraphId'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { useWidgetStore } from '@/stores/widgetStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type {
  ComfyApp as IComfyApp,
  ComfyExtension,
  ComfyWidgetConstructor,
  CustomComfyWidgetConstructor,
  LoadGraphDataOptions,
  NodeDefsFetch,
  QueuePromptOptions,
} from '@/types/comfy'
import type { BaseDOMWidget } from '@/types/domWidget'
import type { ExtensionManager } from '@/types/extensionTypes'
import { createNode } from '@/utils/createNode'
import {
  hasAudioType,
  hasImageType,
  hasVideoType,
  isMediaFile,
} from '@/utils/eventUtils'
import { graphToPrompt, unwrapExportedWidgetValue } from '@/utils/executionUtil'
import { generateUUID, normalizeI18nKey } from '@/utils/formatUtil'
import {
  forEachNode,
  getNodeByExecutionId,
  isAncestorPathActive,
  triggerCallbackOnAllNodes,
} from '@/utils/graphTraversalUtil'
import { parseJsonWithNonFinite } from '@/utils/jsonUtil'
import { isImageNode, isSelectOnly, isVideoNode } from '@/utils/litegraphUtil'
import { anyItemOverlapsRect } from '@/utils/mathUtil'
import {
  findLegacyRerouteNodes,
  migrateLegacyRerouteNodes,
  noNativeReroutes,
} from '@/utils/migration/migrateReroute'
import {
  createSharedObjectUrl,
  releaseSharedObjectUrl,
} from '@/utils/objectUrlUtil'
import { warnAboutSlowHasSelectors } from '@/utils/slowHasSelectorUtil'
import { stripUnsafeNodeNameCharacters } from '@/utils/stripUnsafeNodeNameCharacters'
import { ensureNonZeroUuid } from '@/utils/uuid'

import { api } from './api'
import { importA1111 } from './pnginfo'
import type { ComfyUI } from './ui'
import type { ComfyAppMenu } from './ui/menu/index'
import { clone } from './utils'

export { ANIM_PREVIEW_WIDGET } from '@/core/graph/subgraph/preview/mediaPreviewName'

function isMeshModelFile(file: File): boolean {
  const name = file.name.toLowerCase()
  return SUPPORTED_MESH_EXTENSIONS.has(name.slice(name.lastIndexOf('.')))
}

const dropActivationCollector = Symbol('dropActivationCollector')

interface GraphActivationOptions {
  initiator?: 'user'
  newWorkflow?: boolean
  [dropActivationCollector]?: (workflow: ComfyWorkflow) => void
}

interface HandleFileOptions extends GraphActivationOptions {
  deferWarnings?: boolean
  onNodeCreated?: (node: LGraphNode) => void
  /** Alt/Option was held when the file was dropped. */
  altHeld?: boolean
}

function droppedFileKind(file: File): DroppedFileKind {
  if (hasImageType(file)) return 'image'
  if (hasVideoType(file)) return 'video'
  if (hasAudioType(file)) return 'audio'
  if (file.type === 'application/json' || /\.json$/i.test(file.name))
    return 'json'
  return 'other'
}

function reportActiveWorkflowIfCurrent(
  workflow: ComfyWorkflow | null | undefined,
) {
  if (!workflow) return
  const workflowStore = useWorkflowStore()
  if (workflowStore.isActive(workflow)) {
    workflowStore.reportUserActivation(workflow)
  }
}

function reportUserGraphActivation(
  workflow: ComfyWorkflow | null | undefined,
  options?: GraphActivationOptions,
) {
  if (!workflow) return
  const collect = options?.[dropActivationCollector]
  if (collect) {
    collect(workflow)
    return
  }
  if (options?.initiator === 'user') {
    reportActiveWorkflowIfCurrent(workflow)
  }
}

type GraphLoadResult =
  | {
      loaded: LoadedComfyWorkflow | boolean | undefined
      failed?: never
      surfaceWarnings?: () => Promise<void>
    }
  | { loaded: false; failed: true; surfaceWarnings?: never }

function describeWorkflowLoad(
  { loaded, failed }: GraphLoadResult,
  targetGraph: LGraph | null,
): WorkflowLoadContext {
  if (failed || loaded === undefined) return { outcome: 'failed' }
  if (loaded === false) return { outcome: 'skipped' }
  const graph = loaded instanceof ComfyWorkflow ? loaded.graph : targetGraph
  if (!graph) return { outcome: 'loaded' }
  return { outcome: 'loaded', node_count: countWorkflowNodes(graph) }
}

type GraphSearchAttributionInput = Pick<
  LoadGraphDataOptions,
  'searchId' | 'searchSessionId' | 'templateName'
>

function buildGraphSearchAttribution(options: GraphSearchAttributionInput) {
  const normalizedSearch = normalizeSearchAttribution({
    searchId: options.searchId,
    searchSessionId: options.searchSessionId,
  })
  const { templateName } = options
  if (normalizedSearch.searchId === undefined && templateName === undefined) {
    return undefined
  }
  return {
    ...normalizedSearch,
    ...(templateName !== undefined && { templateName }),
  }
}

function forwardActivationOptions(options?: GraphActivationOptions) {
  const collect = options?.[dropActivationCollector]
  return {
    ...(options?.initiator && { initiator: options.initiator }),
    ...(options?.newWorkflow && { newWorkflow: true }),
    ...(collect && { [dropActivationCollector]: collect }),
  }
}

export function sanitizeNodeName(string: string) {
  return stripUnsafeNodeNameCharacters(string)
}

function sanitizeMissingPlaceholder(live: LGraphNode, original: string): void {
  const serial = live.last_serialization
  if (!serial || live.constructor !== LGraphNode) return
  const sanitized = sanitizeNodeName(original)
  if (live.type !== sanitized) live.type = sanitized
  if (
    !serial.title &&
    (live.title === '' || live.title === live.constructor.title)
  )
    live.title = original
}

function sanitizeMissingPlaceholders(
  graph: LGraph,
  missingOriginals?: ReadonlySet<string>,
): void {
  for (const owner of [graph, ...graph.subgraphs.values()]) {
    for (const live of owner.nodes) {
      const serial = live.last_serialization
      if (!serial || live.constructor !== LGraphNode) continue
      if (typeof serial.type !== 'string') continue
      if (missingOriginals && !missingOriginals.has(serial.type)) continue
      sanitizeMissingPlaceholder(live, serial.type)
    }
  }
}

function configureWithSanitizedMissingPlaceholders(
  missingOriginals: ReadonlySet<string> | undefined,
  configure: () => void,
): void {
  if (missingOriginals?.size === 0) {
    configure()
    return
  }
  function isMissingPlaceholder(
    node: unknown,
  ): node is LGraphNode & { last_serialization: { type: string } } {
    if (!(node instanceof LGraphNode) || node.constructor !== LGraphNode)
      return false
    const serial = node.last_serialization
    return (
      !!serial &&
      typeof serial.type === 'string' &&
      (!missingOriginals || missingOriginals.has(serial.type))
    )
  }
  const originalAdd = LGraph.prototype.add
  function wrappedAdd(
    this: LGraph,
    node: LGraphNode | LGraphGroup | null,
    skipComputeOrderOrOptions?: boolean | GraphAddOptions,
  ): LGraphNode | null | undefined {
    if (isMissingPlaceholder(node))
      sanitizeMissingPlaceholder(node, node.last_serialization.type)
    return Reflect.apply(originalAdd, this, [node, skipComputeOrderOrOptions])
  }
  const originalConfigure = LGraphNode.prototype.configure
  function wrappedConfigure(
    this: LGraphNode,
    info: Parameters<LGraphNode['configure']>[0],
  ): ReturnType<LGraphNode['configure']> {
    const missing = isMissingPlaceholder(this)
    if (missing) sanitizeMissingPlaceholder(this, this.last_serialization.type)
    try {
      return originalConfigure.call(this, info)
    } finally {
      if (missing && isMissingPlaceholder(this))
        sanitizeMissingPlaceholder(this, this.last_serialization.type)
    }
  }
  LGraph.prototype.add = wrappedAdd
  LGraphNode.prototype.configure = wrappedConfigure
  try {
    configure()
  } finally {
    if (LGraph.prototype.add === wrappedAdd) LGraph.prototype.add = originalAdd
    if (LGraphNode.prototype.configure === wrappedConfigure)
      LGraphNode.prototype.configure = originalConfigure
  }
}

function configureGraphBeforeCallbacks(
  graph: LGraph,
  configure: () => void,
  beforeCallbacks: () => void,
): void {
  const hasOwnOnConfigure = Object.hasOwn(graph, 'onConfigure')
  const originalOnConfigure = graph.onConfigure
  let ranBeforeCallbacks = false
  function restoreOnConfigure(): void {
    if (graph.onConfigure !== wrappedOnConfigure) return
    if (hasOwnOnConfigure) graph.onConfigure = originalOnConfigure
    else delete graph.onConfigure
  }
  function runBeforeCallbacks(): void {
    if (ranBeforeCallbacks) return
    ranBeforeCallbacks = true
    beforeCallbacks()
  }
  function wrappedOnConfigure(
    this: LGraph,
    ...args: Parameters<NonNullable<LGraph['onConfigure']>>
  ): ReturnType<NonNullable<LGraph['onConfigure']>> {
    restoreOnConfigure()
    runBeforeCallbacks()
    return originalOnConfigure?.apply(this, args)
  }
  graph.onConfigure = wrappedOnConfigure
  try {
    configure()
  } finally {
    restoreOnConfigure()
    runBeforeCallbacks()
  }
}

function isOwnedByWorkflow(graph: LGraph): boolean {
  return useWorkflowStore().workflows.some(
    (workflow) => workflow.graph === graph,
  )
}

function createNodeOutputsMutationView(
  outputs: Partial<Record<string, NodeExecutionOutput>>,
  commit: (id: string, output: NodeExecutionOutput | undefined) => void,
): Partial<Record<string, NodeExecutionOutput>> {
  const views = new WeakMap<object, Map<string, object>>()
  const wrapNestedValue = (id: string, value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value
    const existing = views.get(value)?.get(id)
    if (existing) return existing
    const view = createMutationView(value, {
      commit: () => commit(id, outputs[id]),
      mapValue: (_property, nestedValue) => wrapNestedValue(id, nestedValue),
    })
    const viewsById = views.get(value) ?? new Map<string, object>()
    viewsById.set(id, view)
    views.set(value, viewsById)
    return view
  }
  return new Proxy(outputs, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (typeof value === 'function') return value.bind(target)
      return wrapNestedValue(String(property), value)
    },
    set(target, property, value) {
      const previous = Reflect.get(target, property, target)
      const updated = Reflect.set(target, property, value, target)
      if (updated && previous !== value) {
        commit(String(property), value as NodeExecutionOutput)
      }
      return updated
    },
    deleteProperty(target, property) {
      const existed = Reflect.has(target, property)
      const deleted = Reflect.deleteProperty(target, property)
      if (deleted && existed) commit(String(property), undefined)
      return deleted
    },
  })
}

function toNodeDefs(response: unknown): Record<string, ComfyNodeDefV1> {
  const translateNodeDef = (def: ComfyNodeDefV1): ComfyNodeDefV1 => {
    return {
      ...def,
      category: (typeof def.category === 'string' ? def.category : '')
        .split('/')
        .map((category: string) =>
          st(`nodeCategories.${normalizeI18nKey(category)}`, category),
        )
        .join('/'),
    }
  }

  const isNodeDef = (value: unknown): value is ComfyNodeDefV1 =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { name?: unknown }).name === 'string'

  const entries =
    typeof response === 'object' &&
    response !== null &&
    !Array.isArray(response)
      ? Object.entries(response)
      : []
  const defs: Record<string, ComfyNodeDefV1> = Object.fromEntries(
    entries.filter((entry): entry is [string, ComfyNodeDefV1] =>
      isNodeDef(entry[1]),
    ),
  )
  setBackendNodeText(Object.values(defs))
  return _.mapValues(defs, (def) => translateNodeDef(def))
}

function isHeldByAnotherLiveRoot(id: unknown, graph: LGraph): boolean {
  return typeof id === 'string' && id !== graph.id && isRootGraphIdHeld(id)
}

function subgraphId({ id }: { id: string }) {
  return id
}

export class ComfyApp implements IComfyApp {
  private readonly queueSubmission = new QueueSubmission(this)

  /**
   * Content Clipboard, kept as statics for custom-node compatibility.
   * State lives in `@/scripts/clipspace`.
   */
  static get clipspace(): Clipspace | null {
    return clipspace.current
  }
  static set clipspace(value: Clipspace | null) {
    clipspace.current = value
  }
  static get clipspace_invalidate_handler(): (() => void) | null {
    return clipspace.invalidateHandler
  }
  static set clipspace_invalidate_handler(value: (() => void) | null) {
    clipspace.invalidateHandler = value
  }
  static get clipspace_return_node(): LGraphNode | null {
    return clipspace.returnNode
  }
  static set clipspace_return_node(value: LGraphNode | null) {
    clipspace.returnNode = value
  }
  static open_maskeditor: (() => void) | null = null
  static get maskeditor_is_opended(): (() => boolean) | null {
    return clipspace.maskEditorIsOpened
  }
  static set maskeditor_is_opended(value: (() => boolean) | null) {
    clipspace.maskEditorIsOpened = value
  }
  static copyToClipspace = copyToClipspace
  static pasteFromClipspace = pasteFromClipspace

  vueAppReady: boolean
  api: ComfyApi
  ui!: ComfyUI
  extensionManager!: ExtensionManager
  private readonly nodeOutputsData: Partial<
    Record<string, NodeExecutionOutput>
  > = {}
  private readonly _nodeOutputs = createNodeOutputsMutationView(
    this.nodeOutputsData,
    (id, output) => {
      if (!this.vueAppReady) return
      const store = useNodeOutputStore()
      if (output === undefined) store.removeOutputFromLegacy(id)
      else store.setOutputFromLegacy(id, output)
    },
  )
  nodePreviewImages: Partial<Record<string, string[]>>

  private readonly rootGraphRef = shallowRef<LGraph | undefined>(undefined)

  private get rootGraphInternal(): LGraph | undefined {
    return this.rootGraphRef.value
  }

  private set rootGraphInternal(graph: LGraph | undefined) {
    this.rootGraphRef.value = graph
  }

  /** @deprecated Use {@link rootGraph} instead */
  get graph() {
    return this.rootGraphInternal!
  }

  get rootGraph(): LGraph {
    if (!this.rootGraphInternal) {
      console.error('ComfyApp graph accessed before initialization')
    }
    return this.rootGraphInternal!
  }

  get rootGraphOrUndefined(): LGraph | undefined {
    return this.rootGraphInternal
  }

  /**
   * Whether the root graph has been initialized. Safe to check without
   * triggering error logs, and reactive, so it can be watched.
   */
  get isGraphReady(): boolean {
    return !!this.rootGraphInternal
  }

  private canvasInternal: LGraphCanvas | undefined

  /** The canvas, once {@link setup} has created it. Accessing it earlier is a bug. */
  get canvas(): LGraphCanvas {
    return this.canvasInternal!
  }

  set canvas(value: LGraphCanvas) {
    this.canvasInternal = value
  }

  /** Same as {@link canvas}, but `undefined` before {@link setup} creates it. */
  get canvasOrUndefined(): LGraphCanvas | undefined {
    return this.canvasInternal
  }

  dragOverNode: Pick<LGraphNode, 'onDragDrop' | 'id'> | null = null
  readonly canvasElRef = shallowRef<HTMLCanvasElement>()
  get canvasEl() {
    // TODO: Fix possibly undefined reference
    return unref(this.canvasElRef)!
  }

  private graphLoadQueue: Promise<void> = Promise.resolve()
  private fileLoadDiscoveryQueue: Promise<void> = Promise.resolve()
  private readonly pendingCameras = new WeakMap<
    LGraph,
    { workflow: string | null | ComfyWorkflow; fit: () => void }
  >()
  get configuringGraph() {
    return isGraphConfiguring()
  }
  ctx!: CanvasRenderingContext2D
  bodyTop!: HTMLElement
  bodyLeft!: HTMLElement
  bodyRight!: HTMLElement
  bodyBottom!: HTMLElement
  canvasContainer!: HTMLElement
  menu!: ComfyAppMenu
  // Set by Comfy.Clipspace extension
  openClipspace: () => void = () => {}

  private positionConversion?: {
    clientPosToCanvasPos: (pos: Vector2) => Vector2
    canvasPosToClientPos: (pos: Vector2) => Vector2
  }

  /**
   * The node errors from the previous execution.
   * @deprecated Use app.extensionManager.lastNodeErrors instead
   */
  get lastNodeErrors(): Record<string, NodeError> | null {
    const executionErrorStore = useExecutionErrorStore()
    const rootGraphId = executionErrorStore.viewedDiagnostics?.rootGraphId
    return rootGraphId ? executionErrorStore.nodeErrorsFor(rootGraphId) : null
  }

  /**
   * The error from the previous execution.
   * @deprecated Use app.extensionManager.lastExecutionError instead
   */
  get lastExecutionError(): ExecutionErrorWsMessage | null {
    const executionErrorStore = useExecutionErrorStore()
    const rootGraphId = executionErrorStore.viewedDiagnostics?.rootGraphId
    return rootGraphId
      ? executionErrorStore.executionErrorFor(rootGraphId)
      : null
  }

  /**
   * @deprecated Use useExecutionStore().executingNodeId instead
   * TODO: Update to support multiple executing nodes. This getter returns only the first executing node.
   * Consider updating consumers to handle multiple nodes or use executingNodeIds array.
   */
  get runningNodeId(): SerializedNodeId | null {
    return useExecutionStore().executingNodeId
  }

  /**
   * @deprecated Use useWorkspaceStore().shiftDown instead
   */
  get shiftDown(): boolean {
    return useWorkspaceStore().shiftDown
  }

  /**
   * @deprecated Use useWidgetStore().widgets instead
   */
  get widgets(): Record<
    string,
    ComfyWidgetConstructor | CustomComfyWidgetConstructor
  > {
    const widgetStore = useWidgetStore()
    return Object.assign(
      Object.fromEntries(widgetStore.widgets.entries()),
      widgetStore.coreWidgets,
    )
  }

  /**
   * @deprecated storageLocation is always 'server' since
   * https://github.com/comfyanonymous/ComfyUI/commit/53c8a99e6c00b5e20425100f6680cd9ea2652218
   */
  get storageLocation() {
    return 'server'
  }

  /**
   * @deprecated storage migration is no longer needed.
   */
  get isNewUserSession() {
    return false
  }

  /**
   * @deprecated Use useExtensionStore().extensions instead
   */
  get extensions(): ComfyExtension[] {
    return useExtensionStore().extensions
  }

  /**
   * The progress on the current executing node, if the node reports any.
   * @deprecated Use useExecutionStore().executingNodeProgress instead
   */
  get progress() {
    return useExecutionStore()._executingNodeProgress
  }

  /**
   * @deprecated Use {@link isImageNode} from @/utils/litegraphUtil instead
   */
  static isImageNode(node: LGraphNode) {
    return isImageNode(node)
  }

  /**
   * Resets the canvas view to the default
   * @deprecated Use {@link useLitegraphService().resetView} instead
   */
  resetView() {
    useLitegraphService().resetView()
  }

  constructor() {
    this.vueAppReady = false
    this.api = api
    this.nodeOutputs = {}
    this.nodePreviewImages = {}
  }

  get nodeOutputs() {
    return this._nodeOutputs
  }

  set nodeOutputs(value) {
    if (value !== this._nodeOutputs) {
      for (const key of Object.keys(this.nodeOutputsData))
        delete this.nodeOutputsData[key]
      Object.assign(this.nodeOutputsData, value)
    }
    if (this.vueAppReady) {
      useNodeOutputStore().replaceOutputsFromLegacy(this.nodeOutputsData)
      useExtensionService().invokeExtensions('onNodeOutputsUpdated', value)
    }
  }

  /**
   * If the user has specified a preferred format to receive preview images in,
   * this function will return that format as a url query param.
   * If the node's outputs are not images, this param should not be used, as it will
   * force the server to load the output file as an image.
   */
  getPreviewFormatParam() {
    const preview_format = useSettingStore().get('Comfy.PreviewFormat')
    if (preview_format) return `&preview=${preview_format}`
    else return ''
  }

  getRandParam() {
    if (isCloud) return ''
    return '&rand=' + Math.random()
  }

  static onClipspaceEditorSave() {
    if (clipspace.returnNode) {
      ComfyApp.pasteFromClipspace(clipspace.returnNode)
    }
  }

  static onClipspaceEditorClosed() {
    clipspace.returnNode = null
  }

  /**
   * Adds a handler allowing drag+drop of files onto the window to load workflows
   */
  private addDropHandler() {
    // Get prompt from dropped PNG or json
    useEventListener(document, 'drop', async (event: DragEvent) => {
      try {
        // Skip if already handled (e.g. file drop onto publish dialog tiles)
        if (event.defaultPrevented) return

        event.preventDefault()
        event.stopPropagation()

        // graph_mouse is only updated on mousemove, so when files are dragged
        // in from another window the canvas-space cursor is stale. Sync it
        // from the drop event so nodes created below land at the cursor.
        const canvas: LGraphCanvas = this.canvas
        canvas.adjustMouseEvent(event)
        canvas.graph_mouse[0] = event.canvasX
        canvas.graph_mouse[1] = event.canvasY

        const n = this.dragOverNode
        this.dragOverNode = null
        if (isSelectOnly(canvas)) return
        // Node handles file drop, we dont use the built in onDropFile handler as its buggy
        // If you drag multiple files it will call it multiple times with the same file
        if (await n?.onDragDrop?.(event)) return

        const files = await extractFilesFromDragEvent(event)
        if (files.length === 0) {
          if (event.dataTransfer?.types.includes(MIME_ASSET_INFO)) {
            reportError(new Error('Dropped asset card yielded no file'), {
              surface: 'graph',
              errorType: 'asset_drop_load_failure',
            })
            useToast().warning(t('toastMessages.assetDropFailed'))
          }
          return
        }

        const workspace = useWorkspaceStore()
        let activatedByDrop: ComfyWorkflow | undefined
        try {
          workspace.spinner = true
          const imageFiles = files.filter(hasImageType)
          const audioFiles = files.filter(hasAudioType)
          const videoFiles = files.filter(hasVideoType)
          const totalMedia =
            imageFiles.length + audioFiles.length + videoFiles.length
          const hasMultipleMedia = totalMedia > 1
          const dropAsMedia = event.altKey && totalMedia > 0

          const createdNodes: LGraphNode[] = []
          const handleFileOptions: HandleFileOptions = {
            deferWarnings: true,
            altHeld: event.altKey,
            onNodeCreated: (node: LGraphNode) => createdNodes.push(node),
            [dropActivationCollector]: (workflow: ComfyWorkflow) => {
              activatedByDrop = workflow
            },
          }

          if (hasMultipleMedia || dropAsMedia) {
            const nodeSource: NodeAddSource = dropAsMedia
              ? 'file_drop_alt'
              : 'file_drop'
            for (const file of files.filter((f) => !isMediaFile(f))) {
              await this.handleFile(file, 'file_drop', handleFileOptions)
            }
            if (imageFiles.length > 0) {
              await this.handleFileList(imageFiles, nodeSource)
            }
            if (audioFiles.length > 0) {
              await this.handleAudioFileList(audioFiles, nodeSource)
            }
            if (videoFiles.length > 0) {
              await this.handleVideoFileList(videoFiles, nodeSource)
            }
          } else {
            for (const file of files) {
              await this.handleFile(file, 'file_drop', handleFileOptions)
            }
          }

          this.positionNodes(createdNodes)
          if (dropAsMedia) {
            markAltDropUsed()
          } else if (
            activatedByDrop &&
            files.length === 1 &&
            totalMedia === 1
          ) {
            showAltDropHint()
          }
        } finally {
          workspace.spinner = false
          reportActiveWorkflowIfCurrent(activatedByDrop)
        }
        if (activatedByDrop && useWorkflowStore().isActive(activatedByDrop)) {
          useWorkflowService().showPendingWarnings(undefined, {
            opening: 'brought_in',
          })
        }
      } catch (error: unknown) {
        if (isGraphLoadFailurePresented(error)) return
        useToast().warning(
          t('toastMessages.dropFileError', {
            error: getErrorMessage(error) ?? t('g.unknownError'),
          }),
        )
      }
    })

    // Always clear over node on drag leave
    useEventListener(this.canvasElRef, 'dragleave', async () => {
      if (!this.dragOverNode) return
      this.dragOverNode = null
      this.canvas.setDirty(false, true)
    })

    useEventListener(document, 'dragover', (e) => e.preventDefault())
    // Add handler for dropping onto a specific node
    useEventListener(
      this.canvasElRef,
      'dragover',
      (event: DragEvent) => {
        const canvas: LGraphCanvas = this.canvas
        canvas.adjustMouseEvent(event)
        const node = canvas.graph?.getNodeOnPos(event.canvasX, event.canvasY)

        if (!node?.onDragOver?.(event)) {
          this.dragOverNode = null
          return
        }

        this.dragOverNode = node

        // dragover event is fired very frequently, run this on an animation frame
        requestAnimationFrame(() => {
          this.canvas.setDirty(false, true)
        })
      },
      false,
    )
  }

  /**
   * Handle keypress
   */
  private addProcessKeyHandler() {
    const origProcessKey = LGraphCanvas.prototype.processKey
    LGraphCanvas.prototype.processKey = function (e: KeyboardEvent) {
      if (!this.graph) return

      if (e.target instanceof Element && e.target.localName == 'input') {
        return
      }

      if (useKeybindingService().executeCanvasKeybinding(e)) {
        this.graph.change()
        return
      }

      // Fall through to Litegraph defaults
      return origProcessKey.apply(this, [e])
    }
  }

  /**
   * Handles updates from the API socket
   */
  private addApiUpdateHandlers() {
    api.addEventListener('status', ({ detail }) => {
      this.ui.setStatus(detail)
    })

    api.addEventListener('progress', () => {
      this.canvas.setDirty(true, false)
    })

    api.addEventListener('execution_cached', ({ detail }) => {
      runImageOutput.recordCachedNodes(detail.prompt_id, detail.nodes)
    })

    api.addEventListener('executing', () => {
      this.canvas.setDirty(true, false)
    })

    api.addEventListener('execution_success', ({ detail }) => {
      runImageOutput.observeExecutionCompleted(detail.prompt_id)
    })

    api.addEventListener('execution_interrupted', ({ detail }) => {
      runImageOutput.observeFailure(detail.prompt_id, 'cancelled')
    })

    api.addEventListener('executed', ({ detail }) => {
      runImageOutput.recordOutput(detail.prompt_id, detail.node, detail.output)
      const executionStore = useExecutionStore()
      const isActive = executionStore.rememberStampAndCheckOutputOwner(
        detail.prompt_id,
        detail.workflow_id,
      )
      const workflow = executionStore.queuedJobs[detail.prompt_id]?.workflow
      const graph = workflow ? workflow.graph : isActive ? this.rootGraph : null
      const executionId = tryNormalizeNodeExecutionId(
        detail.display_node || detail.node,
      )
      if (!executionId) return

      if (!isActive) return
      useNodeOutputStore().setNodeOutputsByExecutionId(
        executionId,
        detail.output,
        { merge: detail.merge },
      )

      if (!graph) return
      const node = getNodeByExecutionId(graph, executionId)
      if (node && node.onExecuted) {
        node.onExecuted(detail.output)
      }
    })

    api.addEventListener('execution_start', ({ detail }) => {
      const executionStore = useExecutionStore()
      const isActive = executionStore.rememberStampAndCheckActiveWorkflow(
        detail.prompt_id,
        detail.workflow_id,
      )
      const workflow = executionStore.queuedJobs[detail.prompt_id]?.workflow
      const graph = workflow ? workflow.graph : isActive ? this.rootGraph : null
      if (graph) triggerCallbackOnAllNodes(graph, 'onExecutionStart')
    })

    api.addEventListener('execution_error', ({ detail }) => {
      runImageOutput.observeFailure(detail.prompt_id, 'execution_failed')
      const precondition = resolveAccountPrecondition({
        exceptionType: detail.exception_type,
        exceptionMessage: detail.exception_message,
      })
      if (precondition) {
        void useAccountPreconditionDialog().open(precondition, {
          nodeType: detail.node_type,
          runRefused: true,
        })
      }
      this.canvas.draw(true, true)
    })

    api.addEventListener('b_preview_with_metadata', ({ detail }) => {
      const { blob, displayNodeId, jobId, workflowId } = detail
      const { setNodePreviewsByExecutionId, revokePreviewsByExecutionId } =
        useNodeOutputStore()
      const displayNodeExecutionId = tryNormalizeNodeExecutionId(displayNodeId)
      if (!displayNodeExecutionId) return
      const blobUrl = createSharedObjectUrl(blob)
      useJobPreviewStore().setPreviewUrl(jobId, blobUrl, displayNodeId)
      if (
        !useExecutionStore().rememberStampAndCheckOutputOwner(jobId, workflowId)
      ) {
        releaseSharedObjectUrl(blobUrl)
        return
      }
      revokePreviewsByExecutionId(displayNodeExecutionId)
      for (const executionId of getAncestorExecutionIds(
        displayNodeExecutionId,
      )) {
        setNodePreviewsByExecutionId(executionId, [blobUrl])
      }
      releaseSharedObjectUrl(blobUrl)
    })

    api.addEventListener('feature_flags', async () => {
      await useNodeReplacementStore().load()
      useDeprecatedNodesStore().rescan(this.rootGraphOrUndefined)
      refreshMissingNodeReplacements()
    })

    useJobModelDownloadStore()

    void api.init()
  }

  private addConfigureHandler() {
    const configure = LGraph.prototype.configure
    LGraph.prototype.configure = function (...args) {
      return withGraphConfiguring(() => configure.apply(this, args))
    }
  }

  private addAfterConfigureHandler(graph: LGraph) {
    const { onConfigure } = graph
    graph.onConfigure = function (...args) {
      // Fire callbacks before the onConfigure, this is used by widget inputs to setup the config
      triggerCallbackOnAllNodes(this, 'onGraphConfigured')

      const r = onConfigure?.apply(this, args)

      // Fire after onConfigure, used by primitives to generate widget using input nodes config
      triggerCallbackOnAllNodes(this, 'onAfterGraphConfigured')

      return r
    }
  }

  /** Create a root graph wired with the app's per-graph lifecycle hooks. */
  createRootGraph(): LGraph {
    const graph = new LGraph()
    graph.events.addEventListener('subgraph-created', (e) => {
      try {
        const { subgraph, data } = e.detail
        useSubgraphService().registerNewSubgraph(subgraph, data)
      } catch (err) {
        console.error('Failed to register subgraph', err)
        useToast().error(t('toastMessages.failedToRegisterSubgraph'), {
          description: getErrorMessage(err) ?? t('g.unknownError'),
        })
      }
    })
    this.addAfterConfigureHandler(graph)
    installNodeAddedTelemetry(graph)
    applyLegacyGraphPatches(this, graph)
    return graph
  }

  activateRootGraph(graph: LGraph): void {
    const previous = this.rootGraphInternal
    if (previous === graph) {
      this.canvas.setGraph(graph)
      return
    }
    for (const subgraph of graph.subgraphs.values()) {
      useSubgraphService().registerNewSubgraph(
        subgraph,
        subgraph.asSerialisable(),
      )
    }
    if (previous) unregisterDomWidgets(previous)
    this.emptyWorkflowReturn?.dispose()
    this.rootGraphInternal = graph
    registerDomWidgets(graph)
    this.canvas.setGraph(graph)
    this.scheduleCameraRestore(graph)
    if (previous && !isOwnedByWorkflow(previous)) disposeRootGraph(previous)
  }

  /** Whether `graph` still waits for the camera restore of its last load to run on a visible canvas. */
  hasPendingCamera(graph: LGraph): boolean {
    return this.pendingCameras.has(graph)
  }

  private scheduleCameraRestore(graph: LGraph): void {
    const pending = this.pendingCameras.get(graph)
    if (!pending) return
    useCanvasScheduler().schedule({
      key: 'graph-load-camera',
      element: this.canvasEl,
      isCurrent: () =>
        this.rootGraphInternal === graph &&
        this.pendingCameras.get(graph) === pending,
      run: () => {
        const viewport = measureViewportFromElement(this.canvasEl)
        applyViewport(
          viewport,
          this.canvasEl,
          this.canvas.bgcanvas,
          this.canvas,
        )
        pending.fit()
        this.canvas.draw(true, true)
        this.pendingCameras.delete(graph)
      },
    })
  }

  private cancelPendingCamera(graph: LGraph): void {
    useCanvasScheduler().cancel('graph-load-camera')
    this.pendingCameras.delete(graph)
  }

  private scheduleImportFit(graph: LGraph): void {
    if (!useSettingStore().get('Comfy.EnableWorkflowViewRestore')) return
    this.pendingCameras.set(graph, {
      workflow: null,
      fit: () => this.fitViewUnlessGraphInView(graph),
    })
    this.scheduleCameraRestore(graph)
  }

  private emptyWorkflowReturn?: { dispose: () => void }

  /** Frames the first nodes to reach a tab left empty, unless the camera moves. */
  frameNodesArrivingInEmptyWorkflow(graph: LGraph): void {
    this.emptyWorkflowReturn?.dispose()
    const { ds } = this.canvas
    const scale = ds.scale
    const [x, y] = ds.offset
    const cameraMoved = () =>
      ds.scale !== scale || ds.offset[0] !== x || ds.offset[1] !== y
    const isCurrent = () =>
      this.emptyWorkflowReturn === armed &&
      this.rootGraphInternal === graph &&
      this.canvas.graph === graph
    const frame = () =>
      useCanvasScheduler().schedule({
        key: 'empty-workflow-return-camera',
        element: this.canvasEl,
        isCurrent,
        run: () => {
          armed.dispose()
          if (cameraMoved()) return
          this.fitViewUnlessGraphInView(graph)
          this.canvas.setDirty(true, true)
        },
      })
    const onNodeAdded = () => {
      if (!isCurrent()) return armed.dispose()
      requestAnimationFrame(frame)
    }
    const armed = {
      dispose: () => {
        graph.events.removeEventListener('node:added', onNodeAdded)
        if (this.emptyWorkflowReturn === armed)
          this.emptyWorkflowReturn = undefined
      },
    }
    this.emptyWorkflowReturn = armed
    graph.events.addEventListener('node:added', onNodeAdded)
    if (graph.nodes.length > 0) requestAnimationFrame(frame)
  }

  private fitViewUnlessGraphInView(graph: LGraph): void {
    const { ds } = this.canvas
    const [x, y, width, height] = visibleCanvasViewport(this.canvas)
    const [left, top] = ds.convertCanvasToOffset([x, y])
    if (
      width &&
      height &&
      !anyItemOverlapsRect(graph._nodes, [
        left,
        top,
        width / ds.scale,
        height / ds.scale,
      ])
    ) {
      useLitegraphService().fitView()
    }
  }

  private rootGraphForLoad(
    workflow: ComfyWorkflow | null,
    clean: boolean,
  ): LGraph {
    if (workflow?.graph) return workflow.graph
    const current = this.rootGraph
    if (!clean) return current
    return isOwnedByWorkflow(current) ? this.createRootGraph() : current
  }

  private canvasResize?: { canvas: HTMLCanvasElement; stop?: () => void }

  /** Stops re-measuring `canvas`, unless a later setup already replaced it. */
  disposeCanvasResize(canvas: HTMLCanvasElement) {
    if (this.canvasResize?.canvas !== canvas) return
    this.canvasResize.stop?.()
    this.canvasResize = undefined
  }

  /**
   * Set up the app on the page
   */
  async setup(canvasEl: HTMLCanvasElement) {
    this.bodyTop = document.getElementById('comfyui-body-top')!
    this.bodyLeft = document.getElementById('comfyui-body-left')!
    this.bodyRight = document.getElementById('comfyui-body-right')!
    this.bodyBottom = document.getElementById('comfyui-body-bottom')!
    this.canvasContainer = document.getElementById('graph-canvas-container')!

    this.canvasResize?.stop?.()
    const owner = { canvas: canvasEl }
    this.canvasResize = owner
    this.canvasElRef.value = canvasEl

    const defaultWorkflowReady = isSignedOutPreview()
      ? undefined
      : initDefaultWorkflow()

    await bootstrapTracer.settle('bootstrap/sync-workflows', () =>
      useWorkspaceStore().workflow.syncWorkflows(),
    )

    if (this.canvasResize !== owner) return

    this.addProcessKeyHandler()
    this.addConfigureHandler()
    this.addApiUpdateHandlers()

    const graph = this.createRootGraph()
    this.rootGraphInternal = graph
    const interactionMode = createCanvasInteractionMode()
    this.canvas = new LGraphCanvas(canvasEl, graph, { interactionMode })
    useCommandStore().setInteractionMode(interactionMode)
    this.canvas.state = reactive(this.canvas.state)

    this.ctx = canvasEl.getContext('2d')!

    LiteGraph.alt_drag_do_clone_nodes = true
    LiteGraph.macGesturesRequireMac = false

    this.canvas.canvas.addEventListener<'litegraph:set-graph'>(
      'litegraph:set-graph',
      (e) => {
        const { newGraph } = e.detail

        const widgetStore = useDomWidgetStore()

        const activeWidgets: Record<string, BaseDOMWidget> = Object.fromEntries(
          newGraph.nodes
            .flatMap((node) => node.widgets ?? [])
            .filter(
              (w) =>
                w instanceof DOMWidgetImpl || w instanceof ComponentWidgetImpl,
            )
            .map((w) => [w.id, w]),
        )

        for (const [
          widgetId,
          widgetState,
        ] of widgetStore.widgetStates.entries()) {
          if (widgetId in activeWidgets) {
            widgetState.active = true
            widgetState.widget = activeWidgets[widgetId]
          } else {
            widgetState.active = false
          }
        }
      },
    )

    this.canvas.canvas.addEventListener<'litegraph:set-graph'>(
      'litegraph:set-graph',
      (e) => {
        const { newGraph, oldGraph } = e.detail
        if (oldGraph) {
          ensureCorrectLayoutScale(
            newGraph.extra.workflowRendererVersion,
            newGraph,
          )
        }
      },
    )

    if (this.canvasResize !== owner) return
    this.canvasResize.stop = useCanvasResize(this.canvasElRef, (el) =>
      this.resizeCanvas(el),
    )

    await useSettingStore().activateExtensionSettingCallbacks()

    await bootstrapTracer.settle('bootstrap/extensions-init', () =>
      useExtensionService().invokeExtensionsAsync('init'),
    )

    await this.registerNodes()

    this.addDropHandler()

    await bootstrapTracer.settle('bootstrap/extensions-setup', () =>
      useExtensionService().invokeExtensionsAsync('setup'),
    )
    warnAboutSlowHasSelectors()

    await defaultWorkflowReady

    this.positionConversion = useCanvasPositionConversion(
      this.canvasContainer,
      this.canvas,
    )
  }

  private resizeCanvas(canvas: HTMLCanvasElement) {
    const viewport = measureViewportFromElement(canvas)
    applyViewport(viewport, canvas, this.canvas.bgcanvas, this.canvas)
    useCanvasScheduler().flush()
    this.canvas.draw(true, true)
  }

  private updateVueAppNodeDefs(defs: Record<string, ComfyNodeDefV1>) {
    const frontendOnlyDefs: Record<string, ComfyNodeDefV1> = {}
    for (const [name, node] of Object.entries(
      LiteGraph.registered_node_types,
    )) {
      if (name in defs || name in SYSTEM_NODE_DEFS || node.skip_list) {
        continue
      }

      frontendOnlyDefs[name] = {
        name,
        display_name: name,
        category: node.category || '__frontend_only__',
        input: { required: {}, optional: {} },
        output: [],
        output_name: [],
        output_is_list: [],
        output_node: false,
        python_module: 'custom_nodes.frontend_only',
        description: node.description ?? `Frontend only node for ${name}`,
      }
    }

    const allNodeDefs = {
      ...frontendOnlyDefs,
      ...defs,
      ...SYSTEM_NODE_DEFS,
    }

    const nodeDefStore = useNodeDefStore()
    const nodeDefArray: ComfyNodeDefV1[] = Object.values(allNodeDefs)
    useExtensionService().invokeExtensions(
      'beforeRegisterVueAppNodeDefs',
      nodeDefArray,
    )
    nodeDefStore.updateNodeDefs(nodeDefArray)
    for (const [name, nodeType] of Object.entries(
      LiteGraph.registered_node_types,
    )) {
      if (name in SYSTEM_NODE_DEFS) {
        const nodeDef = nodeDefStore.nodeDefsByName[name]
        nodeType.nodeData ??= nodeDef
        nodeType.nodeData.isCoreNode ??= nodeDef.isCoreNode
      }
    }
    useModelToNodeStore().registerDefaults()
  }

  async getNodeDefs(): Promise<Record<string, ComfyNodeDefV1>> {
    return toNodeDefs(await api.getNodeDefs())
  }

  /** Fetches the node definitions, or the HTTP status when the server refused, instead of reading the refusal as definitions. */
  async fetchNodeDefs(): Promise<NodeDefsFetch> {
    const response = await api.fetchNodeDefs()
    if (!response.ok) return { ok: false, status: response.status }
    return { ok: true, defs: toNodeDefs(await response.json()) }
  }

  /**
   * Registers nodes with the graph
   */
  async registerNodes() {
    const defs = await bootstrapTracer.settle('bootstrap/object-info', () =>
      this.getNodeDefs(),
    )

    await bootstrapTracer.settle('bootstrap/extensions', async () => {
      await this.registerNodesFromDefs(defs)
      await useExtensionService().invokeExtensionsAsync('registerCustomNodes')
    })
    if (this.vueAppReady) {
      const phase = bootstrapTracer.startPhase('bootstrap/vue-node-defs')
      try {
        this.updateVueAppNodeDefs(defs)
      } finally {
        phase.stop()
      }
    }
  }

  async registerNodeDef(nodeId: string, nodeDef: ComfyNodeDefV1) {
    return await useLitegraphService().registerNodeDef(nodeId, nodeDef)
  }

  async registerNodesFromDefs(defs: Record<string, ComfyNodeDefV1>) {
    await useExtensionService().invokeExtensionsAsync('addCustomNodeDefs', defs)
    await launchYielding(Object.keys(defs), (nodeId) =>
      this.registerNodeDef(nodeId, defs[nodeId]),
    )
  }

  loadTemplateData(templateData: {
    templates?: { name?: string; data?: string }[]
  }): void {
    if (!templateData.templates) return

    for (const template of templateData.templates) {
      if (!template.data) continue

      const data = parseJsonWithNonFinite<{ reroutes?: unknown }>(template.data)
      if (!data.reroutes) {
        deserializeAndCreate(template.data, this.canvas)
      } else {
        const parsed = zClipboardItems.safeParse(data)
        if (!parsed.success) {
          reportError(parsed.error, {
            errorType: 'failure_parsing_node_template',
            surface: 'graph',
          })
          continue
        }
        insertItems(this.canvas, parsed.data)
      }

      let maxY: number | undefined
      for (const node of selectedCanvasNodes(this.canvas)) {
        const nodeBottom = node.pos[1] + node.size[1]
        if (maxY === undefined || nodeBottom > maxY) maxY = nodeBottom
      }
      if (maxY !== undefined) this.canvas.graph_mouse[1] = maxY + 50
    }
  }

  private showMissingNodesError(
    missingNodeTypes: MissingNodeType[],
    options?: { deferWarnings?: boolean },
  ) {
    const activeWorkflow = useWorkspaceStore().workflow.activeWorkflow
    updatePendingWarnings(activeWorkflow, { missingNodeTypes })
    if (!options?.deferWarnings) {
      useWorkflowService().showPendingWarnings(activeWorkflow)
    }
  }

  private async reportGraphLoadFailure(
    error: unknown,
    options: { notifyExtensions?: boolean } = {},
  ): Promise<Error> {
    const { notifyExtensions = true } = options
    const failure = markGraphLoadFailurePresented(error)
    useDialogService().showErrorDialog(failure, {
      title: t('errorDialog.loadWorkflowTitle'),
      reportType: 'loadWorkflowError',
    })
    console.error(failure)
    if (notifyExtensions)
      await useExtensionService().invokeExtensionsAsync(
        'onGraphLoadError',
        failure,
      )
    return failure
  }

  /** Run `operation` after every earlier graph load or root graph switch has settled. */
  enqueueGraphLoad<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.graphLoadQueue.then(operation)
    this.graphLoadQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  async loadGraphData(
    graphData?: ComfyWorkflowJSON,
    clean: boolean = true,
    restore_view: boolean = true,
    workflow: string | null | ComfyWorkflow = null,
    options: LoadGraphDataOptions & GraphActivationOptions = {},
  ): Promise<LoadedComfyWorkflow | boolean | undefined> {
    return useMissingModelStore().whileWorkflowLoads(async () => {
      const { loaded, surfaceWarnings } = await this.enqueueGraphLoad(() =>
        bootstrapTracer.traceWorkflowVital(
          'workflow_load',
          () =>
            this.loadGraphDataNow(
              graphData,
              clean,
              restore_view,
              workflow,
              options,
            ),
          (result) =>
            describeWorkflowLoad(
              result,
              workflow instanceof ComfyWorkflow
                ? workflow.graph
                : this.rootGraph,
            ),
        ),
      )
      if (loaded === false && clean && !(workflow instanceof ComfyWorkflow))
        await useWorkflowService().restoreRetainedWorkflow()
      await surfaceWarnings?.()
      if (loaded && typeof loaded !== 'boolean')
        reportUserGraphActivation(loaded, options)
      return loaded
    })
  }

  private async enqueueImport<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await this.enqueueGraphLoad(operation)
    } catch (error) {
      await useWorkflowService().restoreRetainedWorkflow()
      throw error
    }
  }

  private async loadGraphDataNow(
    graphData: ComfyWorkflowJSON | undefined,
    clean: boolean,
    restore_view: boolean,
    workflow: string | null | ComfyWorkflow,
    options: LoadGraphDataOptions & GraphActivationOptions,
  ): Promise<GraphLoadResult> {
    if (options.isCurrent?.() === false || options.isReady?.() === false)
      return { loaded: false }
    if (!clean && workflow instanceof ComfyWorkflow && !workflow.graph) {
      return { loaded: false }
    }
    if (!this.isGraphReady) {
      await useExtensionService().invokeExtensionsAsync(
        'onGraphLoadError',
        new Error(
          'A workflow load was requested before the app finished starting',
        ),
      )
      return { loaded: false }
    }

    const {
      checkForRerouteMigration = false,
      openSource,
      shareId,
      searchId,
      searchSessionId,
      templateName,
      fileDrop,
      deferWarnings = false,
      opening,
      skipAssetScans = false,
      silentAssetErrors = false,
      workflowNavigationId,
      isCurrent,
      isReady,
      resolveGraphData,
    } = options
    const backgroundRestore =
      !clean &&
      workflow instanceof ComfyWorkflow &&
      workflow.graph !== this.rootGraph
    if (!backgroundRestore) {
      await useExtensionService().invokeExtensionsAsync('beforeLoadGraph')
    }

    if (!clean && workflow instanceof ComfyWorkflow && !workflow.graph) {
      await useExtensionService().invokeExtensionsAsync(
        'onGraphLoadError',
        new Error('The workflow graph was released while preparing the load'),
      )
      return { loaded: false }
    }
    const skipUnreadyLoad = async () => {
      await useExtensionService().invokeExtensionsAsync(
        'onGraphLoadError',
        new DOMException('Workflow load was replaced', 'AbortError'),
      )
      void useSubgraphNavigationStore().updateHash(
        'workflow-load',
        workflowNavigationId,
      )
      return { loaded: false }
    }
    if (isReady?.() === false) return skipUnreadyLoad()
    const targetWorkflow = workflow instanceof ComfyWorkflow ? workflow : null
    const graph = this.rootGraphForLoad(targetWorkflow, clean)
    const configureContext = {
      graph,
      workflow: targetWorkflow,
      restoreHistory: options.restoreHistory === true,
    }
    const contentsBeforeReload =
      clean && targetWorkflow?.graph === graph ? graph.serialize() : undefined
    const restoreContentsBeforeReload = () => {
      if (!contentsBeforeReload) return
      try {
        withGraphIntentSource('load', () =>
          configureWithSanitizedMissingPlaceholders(undefined, () =>
            configureGraphBeforeCallbacks(
              graph,
              () => graph.configure(contentsBeforeReload),
              () => sanitizeMissingPlaceholders(graph),
            ),
          ),
        )
      } catch (error) {
        reportError(error, {
          surface: 'graph',
          errorType: 'failure_restoring_graph_after_reload',
        })
      }
    }
    const missingOriginals = new Set<string>()
    try {
      beginGraphLoad(graph)
      let reset_invalid_values = false
      const missingNodeTypes: MissingNodeType[] = []
      try {
        if (resolveGraphData) {
          const resolved = resolveGraphData()
          if (!resolved) {
            endGraphLoad(graph)
            return await skipUnreadyLoad()
          }
          graphData = resolved
        }
        if (!backgroundRestore) {
          const replaceCanvas = useWorkflowService().beforeLoadNewGraph(clean)
          replaceCanvas()
        }
        if (!skipAssetScans && (clean || graph === this.rootGraph)) {
          const scannedRootGraphId = toRootGraphId(graph.id)
          useMissingModelStore().clearMissingModels(scannedRootGraphId)
          useMissingMediaStore().clearMissingMedia(scannedRootGraphId)
        }
        if (clean) {
          presentRootGraph(this, graph)
          withGraphIntentSource('load', () =>
            this.cleanRootGraph({
              keepRunErrors: true,
              keepResourceVerdicts: skipAssetScans,
            }),
          )
        }

        if (
          !graphData ||
          typeof graphData !== 'object' ||
          Array.isArray(graphData)
        ) {
          graphData = getDefaultWorkflow()
          reset_invalid_values = true
        }

        graphData = clone(graphData)

        if (useSettingStore().get('Comfy.Validation.Workflows')) {
          const { graphData: validatedGraphData } =
            await useWorkflowValidation().validateWorkflow(graphData)

          graphData = validatedGraphData ?? graphData
        }
        if (
          checkForRerouteMigration &&
          !useSettingStore().get('LiteGraph.Reroute.PreferLinkReroutes') &&
          graphData.version === 0.4 &&
          findLegacyRerouteNodes(graphData).length &&
          noNativeReroutes(graphData)
        ) {
          const toast = useToast()
          const migrationToastId = toast.warning(
            t('toastMessages.migrateToLitegraphReroute'),
            {
              action: {
                label: t('g.migrate'),
                onClick: async () => {
                  await this.loadGraphData(
                    migrateLegacyRerouteNodes(
                      this.rootGraph.serialize() as unknown as WorkflowJSON04,
                    ),
                    false,
                    false,
                    useWorkflowStore().activeWorkflow,
                  )
                  toast.dismiss(migrationToastId)
                },
              },
            },
          )
        }

        const subgraphLoadData = graphData
        configureWithSanitizedMissingPlaceholders(undefined, () =>
          useSubgraphService().loadSubgraphs(subgraphLoadData, graph),
        )

        await useExtensionService().invokeExtensionsAsync(
          'beforeConfigureGraph',
          graphData,
          missingNodeTypes,
          configureContext,
        )

        const nodeReplacementStore = useNodeReplacementStore()
        await nodeReplacementStore.load()

        const subgraphDefs = collectSubgraphDefinitions(
          parseFlattenableSubgraphDefinitions(
            graphData.definitions?.subgraphs ?? [],
          ),
        )
        const ownSubgraphIds = new Set(subgraphDefs.map(subgraphId))
        function isMissingType(type: string): boolean {
          if (!(type in LiteGraph.registered_node_types)) return true
          return (
            LiteGraph.registered_node_types[type].prototype instanceof
              SubgraphNode && !ownSubgraphIds.has(type)
          )
        }

        const collectMissingNodes = (
          nodes: readonly FlattenableWorkflowNode[],
          pathPrefix: string = '',
          displayName: string = '',
        ) => {
          if (!Array.isArray(nodes)) {
            console.warn(
              'Workflow nodes data is missing or invalid, skipping node processing',
              { nodes, pathPrefix },
            )
            return
          }
          for (const n of nodes) {
            const originalType = n.type
            if (isMissingType(originalType)) {
              const isMuted =
                n.mode === LGraphEventMode.NEVER ||
                n.mode === LGraphEventMode.BYPASS
              if (!isMuted) {
                const cnrId = getCnrIdFromProperties(n.properties)
                const executionId = pathPrefix
                  ? `${pathPrefix}:${n.id}`
                  : String(n.id)

                missingNodeTypes.push({
                  type: originalType,
                  nodeId: executionId,
                  cnrId,
                  ...(displayName && {
                    hint: t('g.inSubgraph', { name: displayName }),
                  }),
                  ...missingNodeReplacementFields(originalType, n),
                })
              }

              missingOriginals.add(originalType)
            }
          }
        }

        collectMissingNodes(graphData.nodes)
        const subgraphContainerIdMap = buildSubgraphExecutionPaths(
          graphData.nodes,
          subgraphDefs,
        )
        for (const subgraph of subgraphDefs) {
          const paths = subgraphContainerIdMap.get(subgraph.id) ?? []
          for (const pathPrefix of paths) {
            collectMissingNodes(
              subgraph.nodes,
              pathPrefix,
              subgraph.name || subgraph.id,
            )
          }
        }
      } catch (error) {
        restoreContentsBeforeReload()
        try {
          if (clean) graphsAwaitingNodeTypes.add(graph)
          await this.reportGraphLoadFailure(error)
        } finally {
          endGraphLoad(graph)
        }
        void useSubgraphNavigationStore().updateHash(
          'workflow-load',
          workflowNavigationId,
        )
        return { loaded: false, failed: true }
      }

      const cancelReplacedLoad = () =>
        useExtensionService().invokeExtensionsAsync(
          'onGraphLoadError',
          new DOMException('Workflow load was replaced', 'AbortError'),
        )
      if (isCurrent?.() === false) {
        restoreContentsBeforeReload()
        endGraphLoad(graph)
        await cancelReplacedLoad()
        void useSubgraphNavigationStore().updateHash(
          'workflow-load',
          workflowNavigationId,
        )
        return { loaded: false }
      }

      const workflowCameraState = graphData.extra?.ds
      const fitView = () => {
        const savedCameraState = normalizeCameraState(workflowCameraState, {
          minScale: this.canvas.ds.min_scale,
          maxScale: this.canvas.ds.max_scale,
        })
        if (
          restore_view &&
          useSettingStore().get('Comfy.EnableWorkflowViewRestore')
        ) {
          if (openSource === 'template' || openSource === 'launcher_search') {
            useLitegraphService().fitView()
          } else if (savedCameraState) {
            this.canvas.ds.offset = savedCameraState.offset
            this.canvas.ds.scale = savedCameraState.scale
            this.fitViewUnlessGraphInView(graph)
          } else {
            useLitegraphService().fitView()
          }
        }
      }

      let activatedWorkflow: LoadedComfyWorkflow | undefined
      const awaitedNodeTypes = graphsAwaitingNodeTypes.delete(graph)
      let loadSucceeded = false
      try {
        if (
          !clean &&
          workflow instanceof ComfyWorkflow &&
          workflow.graph !== graph
        ) {
          await useExtensionService().invokeExtensionsAsync(
            'onGraphLoadError',
            new Error(
              'The workflow graph was released while preparing the load',
            ),
          )
          return { loaded: false }
        }
        try {
          const graphToConfigure = (
            contentsBeforeReload && isHeldByAnotherLiveRoot(graphData.id, graph)
              ? { ...graphData, id: contentsBeforeReload.id }
              : graphData
          ) as ISerialisedGraph
          configureWithSanitizedMissingPlaceholders(missingOriginals, () =>
            configureGraphBeforeCallbacks(
              graph,
              () =>
                graph.configure(graphToConfigure, undefined, {
                  preserveMountedNodeSizes: options.restoreHistory,
                }),
              () => sanitizeMissingPlaceholders(graph, missingOriginals),
            ),
          )

          const originalMainGraphRenderer = graph.extra.workflowRendererVersion

          ensureCorrectLayoutScale(originalMainGraphRenderer, graph)

          for (const subgraph of graph.subgraphs.values()) {
            ensureCorrectLayoutScale(
              subgraph.extra.workflowRendererVersion ||
                originalMainGraphRenderer,
              subgraph,
            )
          }

          const preservesPendingCamera =
            !restore_view &&
            workflow !== null &&
            workflow === this.pendingCameras.get(graph)?.workflow
          if (!backgroundRestore && !preservesPendingCamera) {
            useCanvasScheduler().cancel('graph-load-camera')
            this.pendingCameras.delete(graph)
            if (restore_view) {
              this.pendingCameras.set(graph, { workflow, fit: fitView })
              this.scheduleCameraRestore(graph)
            }
          }
        } catch (error) {
          restoreContentsBeforeReload()
          if (clean) graphsAwaitingNodeTypes.add(graph)
          await this.reportGraphLoadFailure(error)
          return { loaded: false, failed: true }
        }
        const snapTo = LiteGraph.alwaysSnapToGrid
          ? graph.getSnapToGridSize()
          : 0
        withGraphIntentSource('load', () =>
          forEachNode(graph, (node) => {
            loadSerializedNode(
              graph,
              { configuredNode: node },
              {
                resetInvalidValues: reset_invalid_values,
                snapTo,
              },
            )
          }),
        )

        await withGraphIntentSource('load', () =>
          useExtensionService().invokeExtensionsAsync(
            'afterConfigureGraph',
            missingNodeTypes,
            configureContext,
          ),
        )
        if (
          !options.restoreHistory &&
          useSettingStore().get('LiteGraph.Reroute.PreferLinkReroutes')
        )
          withGraphIntentSource('load', () => convertRerouteNodesOnLoad(graph))
        if (isCurrent?.() === false) {
          await cancelReplacedLoad()
          return { loaded: false }
        }
        const configuredGraphData =
          graph.serialize() as unknown as ComfyWorkflowJSON

        if (
          !clean &&
          workflow instanceof ComfyWorkflow &&
          graph !== this.rootGraph
        ) {
          workflow.changeTracker?.reset(configuredGraphData)
          loadSucceeded = true
          return { loaded: true }
        }

        const effectiveShareId =
          shareId ??
          (workflow instanceof ComfyWorkflow ? workflow.shareId : undefined)
        const normalizedSearch = normalizeSearchAttribution({
          searchId,
          searchSessionId,
        })
        const existingWorkflow =
          workflow instanceof ComfyWorkflow ? workflow : undefined
        const hasFreshSearch = normalizedSearch.searchId !== undefined
        const effectiveSearchId = hasFreshSearch
          ? normalizedSearch.searchId
          : existingWorkflow?.searchId
        const effectiveSearchSessionId = hasFreshSearch
          ? normalizedSearch.searchSessionId
          : effectiveSearchId
            ? existingWorkflow?.searchSessionId
            : undefined
        const telemetryPayload = {
          missing_node_count: missingNodeTypes.length,
          missing_node_types: missingNodeTypes.map((node) =>
            typeof node === 'string' ? node : node.type,
          ),
          missing_node_packs: groupMissingNodesByPack(missingNodeTypes),
          open_source:
            openSource ??
            (normalizedSearch.searchId ? 'launcher_search' : 'unknown'),
          ...(effectiveShareId ? { share_id: effectiveShareId } : {}),
          ...(effectiveSearchId ? { search_id: effectiveSearchId } : {}),
          ...(effectiveSearchSessionId
            ? { search_session_id: effectiveSearchSessionId }
            : {}),
          ...(fileDrop
            ? { file_kind: fileDrop.fileKind, alt_held: fileDrop.altHeld }
            : {}),
        }
        useTelemetry()?.trackWorkflowOpened(telemetryPayload)
        useTelemetry()?.trackWorkflowImported(telemetryPayload)
        const searchAttribution = buildGraphSearchAttribution({
          searchId: normalizedSearch.searchId,
          searchSessionId: normalizedSearch.searchSessionId,
          templateName,
        })
        try {
          options.beforeActivate?.()
          await useWorkflowService().afterLoadNewGraph({
            value: workflow,
            workflowData: configuredGraphData,
            graph,
            shareId: effectiveShareId,
            newWorkflow: options.newWorkflow,
            searchAttribution,
          })
        } catch (error) {
          if (this.rootGraph === graph) throw error
          await useExtensionService().invokeExtensionsAsync(
            'onGraphLoadError',
            error,
          )
          return { loaded: undefined }
        }
        await useExtensionService().invokeExtensionsAsync('afterLoadGraph')
        endGraphLoad(graph)
        activatedWorkflow = useWorkflowStore().activeWorkflow ?? undefined
        if (activatedWorkflow?.graph === graph)
          options.onActivated?.(activatedWorkflow)

        const activeMissingNodeTypes = missingNodeTypes.filter(
          (n) =>
            typeof n === 'string' ||
            n.nodeId == null ||
            isAncestorPathActive(graph, String(n.nodeId)),
        )

        const loadedGraphData = graphData
        const scanAssets = async () => {
          const errorStore = useExecutionErrorStore()
          const scannedRootGraphId = toRootGraphId(graph.id)
          let models: MissingModelCandidate[] | undefined
          let media: MissingMediaCandidate[] | undefined
          const reconcile = () => {
            if (!models && !media) return
            errorStore.retireResolvedMissingResourceErrors(scannedRootGraphId, {
              models,
              media,
            })
          }
          await runMissingModelPipeline({
            graph,
            graphData: loadedGraphData,
            missingModelStore: useMissingModelStore(),
            missingNodeTypes: activeMissingNodeTypes,
            silent: silentAssetErrors,
            replacementMode: options.restoreHistory ? 'Never' : undefined,
            onVerified: (candidates) => {
              models = candidates
              reconcile()
            },
          })
          await runMissingMediaPipeline({
            rootGraph: graph,
            silent: silentAssetErrors,
            onVerified: (candidates) => {
              media = candidates
              reconcile()
            },
          })
        }
        const surfaceWarnings = async () => {
          if (this.rootGraph !== graph) return
          if (!skipAssetScans) await scanAssets()
          if (deferWarnings || this.rootGraph !== graph) return
          useWorkflowService().showPendingWarnings(undefined, {
            silent: silentAssetErrors,
            opening: opening ?? 'brought_in',
          })
        }

        requestAnimationFrame(() => {
          this.canvas.setDirty(true, true)
        })
        loadSucceeded = true
        return { loaded: activatedWorkflow ?? true, surfaceWarnings }
      } catch (error) {
        restoreContentsBeforeReload()
        if (clean) graphsAwaitingNodeTypes.add(graph)
        throw error
      } finally {
        if (awaitedNodeTypes && !loadSucceeded)
          graphsAwaitingNodeTypes.add(graph)
        void useSubgraphNavigationStore().updateHash(
          'workflow-load',
          workflowNavigationId,
        )
        endGraphLoad(graph)
        useExecutionErrorStore().retireResolvedMissingNodePromptError(
          toRootGraphId(graph.id),
        )
      }
    } finally {
      sanitizeMissingPlaceholders(graph, missingOriginals)
      if (graph !== this.rootGraph) {
        for (const subgraph of this.rootGraph.subgraphs.values()) {
          useSubgraphService().registerNewSubgraph(
            subgraph,
            subgraph.asSerialisable(),
          )
        }
      }
    }
  }

  async refreshMissingModels(
    options: { silent?: boolean; reloadDefs?: boolean } = {},
  ): Promise<MissingModelPipelineResult> {
    return refreshMissingModelPipeline({
      resolveGraph: () => this.rootGraph,
      reloadNodeDefs:
        options.reloadDefs === false
          ? undefined
          : async () => {
              await this.reloadNodeDefs()
            },
      missingModelStore: useMissingModelStore(),
      silent: options.silent ?? true,
    })
  }

  async graphToPrompt(graph = this.rootGraph) {
    return graphToPrompt(graph, {
      sortNodes: useSettingStore().get('Comfy.Workflow.SortNodeIdOnSave'),
    })
  }

  async queuePrompt(
    number: number,
    batchCount?: number,
    options?: QueuePromptOptions,
  ): Promise<boolean>
  async queuePrompt(
    number: number,
    batchCount: number,
    queueNodeIds: NodeExecutionId[],
  ): Promise<boolean>
  async queuePrompt(
    number: number,
    batchCount: number = 1,
    optionsOrQueueNodeIds: QueuePromptOptions | NodeExecutionId[] = {},
  ): Promise<boolean> {
    if (blockForSignUp()) return false
    return this.queueSubmission.queuePrompt(
      number,
      batchCount,
      optionsOrQueueNodeIds,
    )
  }

  showErrorOnFileLoad(file: File) {
    useToast().warning(
      t('toastMessages.fileLoadError', { fileName: file.name }),
    )
  }

  /**
   * Loads workflow data from the specified file
   * @param {File} file
   */
  async handleFile(
    file: File,
    openSource?: WorkflowOpenSource,
    options?: HandleFileOptions,
  ) {
    const fromGraphLoadHook = isGraphLoadHookOrigin(options)
    const previousDiscovery = this.fileLoadDiscoveryQueue
    let releaseDiscovery!: () => void
    this.fileLoadDiscoveryQueue = new Promise<void>((resolve) => {
      releaseDiscovery = resolve
    })
    let workflowData: Awaited<ReturnType<typeof getWorkflowDataFromFile>>
    try {
      workflowData = await getWorkflowDataFromFile(file)
    } catch (error) {
      await previousDiscovery
      releaseDiscovery()
      throw error
    }
    await previousDiscovery
    try {
      return this.handleParsedFile(
        file,
        openSource,
        options,
        workflowData,
        fromGraphLoadHook,
      )
    } finally {
      releaseDiscovery()
    }
  }

  private async handleParsedFile(
    file: File,
    openSource: WorkflowOpenSource | undefined,
    options: HandleFileOptions | undefined,
    workflowData: Awaited<ReturnType<typeof getWorkflowDataFromFile>>,
    fromGraphLoadHook: boolean,
  ) {
    const uriOnlyDrop = openSource === 'file_drop' && isUriOnlyDrop(file)
    const extension = uriOnlyDrop
      ? /\.(?:json|png|avif|webp|mp3|ogg|opus|flac|webm|mkv|mp4|mov|m4v|svg|glb|latent|safetensors)$/i
      : /\.\w+$/
    const fileName = file.name.replace(extension, '')
    const { workflow, prompt, parameters, templates } = workflowData ?? {}
    const activationOptions = forwardActivationOptions(options)
    if (uriOnlyDrop) activationOptions.newWorkflow = true

    if (fromGraphLoadHook && Boolean(workflow || prompt || parameters))
      return false

    if (!(workflow || prompt || parameters || templates)) {
      const nodeSource: NodeAddSource | undefined =
        openSource !== 'file_drop'
          ? undefined
          : options?.altHeld
            ? 'file_drop_alt'
            : 'file_drop'
      const mediaNodeTypes: Record<string, [string, typeof pasteImageNode]> = {
        image: ['LoadImage', pasteImageNode],
        audio: ['LoadAudio', pasteAudioNode],
        video: ['LoadVideo', pasteVideoNode],
      }

      const mediaType = Object.keys(mediaNodeTypes).find((t) =>
        file.type.startsWith(t),
      )
      if (mediaType) {
        const [nodeType, pasteFn] = mediaNodeTypes[mediaType]
        const transfer = new DataTransfer()
        transfer.items.add(file)
        const node = await createNode(this.canvas, nodeType, nodeSource)
        await pasteFn(this.canvas, transfer.items, node)
        if (node) options?.onNodeCreated?.(node)
        return
      }

      if (isMeshModelFile(file)) {
        const node = await this.handleMeshFile(file, nodeSource)
        if (node) options?.onNodeCreated?.(node)
        return
      }

      this.showErrorOnFileLoad(file)
      return
    }

    if (
      templates &&
      typeof templates === 'object' &&
      Array.isArray(templates)
    ) {
      this.loadTemplateData({
        templates: templates as { name?: string; data?: string }[],
      })
    }

    // Check workflow first - it should take priority over parameters
    // when both are present (e.g., in ComfyUI-generated PNGs)
    if (workflow) {
      try {
        const workflowObj: unknown =
          typeof workflow === 'string'
            ? parseJsonWithNonFinite(workflow)
            : workflow

        // Only load workflow if parsing succeeded AND validation passed
        if (
          workflowObj &&
          typeof workflowObj === 'object' &&
          !Array.isArray(workflowObj)
        ) {
          const graphData = workflowObj as ComfyWorkflowJSON
          if (uriOnlyDrop) {
            const previousId = graphData.id
            graphData.id = generateUUID()
            const inputs = graphData.extra?.linearData?.inputs
            if (previousId && Array.isArray(inputs)) {
              const rootPrefix = `${previousId}:`
              for (const input of inputs) {
                if (!Array.isArray(input)) continue
                const id = input[0]
                if (isWidgetId(id) && id.startsWith(rootPrefix)) {
                  input[0] = `${graphData.id}:${id.slice(rootPrefix.length)}`
                }
              }
            }
          }
          const outcome = await this.loadGraphData(
            graphData,
            true,
            true,
            fileName,
            {
              openSource,
              ...(openSource === 'file_drop' && {
                fileDrop: {
                  fileKind: droppedFileKind(file),
                  altHeld: options?.altHeld === true,
                },
              }),
              deferWarnings: options?.deferWarnings,
              ...activationOptions,
            },
          )
          return outcome === false ? false : undefined
        } else {
          console.error(
            'Invalid workflow structure, trying parameters fallback',
          )
        }
      } catch (err) {
        console.error('Failed to parse workflow:', err)
        // Fall through to check parameters as fallback
      }
    }

    if (prompt) {
      try {
        const promptObj =
          typeof prompt === 'string'
            ? parseJsonWithNonFinite<ComfyApiWorkflow>(prompt)
            : prompt
        if (this.isApiJson(promptObj)) {
          try {
            const outcome = await this.loadApiJson(promptObj, fileName, {
              deferWarnings: options?.deferWarnings,
              ...activationOptions,
            })
            return outcome === false ? false : undefined
          } catch (err) {
            reportError(err, {
              surface: 'graph',
              errorType: 'api_prompt_load_failure',
            })
            if (!isGraphLoadFailurePresented(err))
              this.showErrorOnFileLoad(file)
          }
          return
        }
      } catch (err) {
        console.error('Failed to parse prompt:', err)
      }
      // Fall through to parameters as a last resort
    }

    // Use parameters strictly as the final fallback
    if (parameters && typeof parameters === 'string') {
      return await this.enqueueImport(async () => {
        const lifecycle = { started: false }
        let releaseCaptureSuppression: (() => void) | undefined
        let graph = this.rootGraph
        try {
          const outcome = await importA1111(graph, parameters, async () => {
            try {
              await useExtensionService().invokeExtensionsAsync(
                'beforeLoadGraph',
              )
              lifecycle.started = true
              const replaceCanvas =
                useWorkflowService().beforeLoadNewGraph(false)
              replaceCanvas()
            } finally {
              if (!isOwnedByWorkflow(graph))
                useMissingNodesErrorStore().setMissingNodeTypes(
                  toRootGraphId(graph.id),
                  [],
                )
            }
            releaseCaptureSuppression = beginChangeCaptureSuppression()
            graph = this.rootGraphForLoad(null, true)
            this.activateRootGraph(graph)
            return graph
          })
          switch (outcome) {
            case 'core-nodes-unavailable':
              useToast().warning(t('toastMessages.a1111CoreNodesUnavailable'))
              return
            case 'not-a1111':
              this.showErrorOnFileLoad(file)
              return
            case 'imported-without-embeddings':
              useToast().warning(t('g.warning'), {
                description: t('toastMessages.a1111EmbeddingsUnavailable'),
              })
              break
            case 'imported':
              break
            default: {
              const unexpectedOutcome: never = outcome
              throw new Error(
                `Unhandled A1111 import outcome: ${unexpectedOutcome}`,
              )
            }
          }
          this.cancelPendingCamera(graph)
          await withGraphIntentSource('load', () =>
            useExtensionService().invokeExtensionsAsync(
              'afterConfigureGraph',
              [],
              { graph, workflow: null },
            ),
          )
          await useWorkflowService().afterLoadNewGraph({
            value: fileName,
            workflowData: graph.serialize() as unknown as ComfyWorkflowJSON,
            graph,
            newWorkflow: activationOptions.newWorkflow,
          })
          const activatedWorkflow = useWorkflowStore().activeWorkflow
          this.scheduleImportFit(graph)
          await useExtensionService().invokeExtensionsAsync('afterLoadGraph')
          reportUserGraphActivation(activatedWorkflow, options)
          return
        } catch (error) {
          if (!lifecycle.started) throw error
          throw await this.reportGraphLoadFailure(error)
        } finally {
          releaseCaptureSuppression?.()
        }
      })
    }

    this.showErrorOnFileLoad(file)
  }

  /**
   * Uploads a mesh model file and creates a Load3DAdvanced node displaying it
   * @param {File} file
   */
  private async handleMeshFile(
    file: File,
    source?: NodeAddSource,
  ): Promise<LGraphNode | null> {
    const uploadedPath = await Load3dUtils.uploadFile(file, '3d')
    if (!uploadedPath) return null

    const node = await createNode(this.canvas, 'Load3DAdvanced', source)
    if (!node) return null

    const modelWidget = node.widgets?.find((w) => w.name === 'model_file')
    if (!modelWidget) return node

    const values = (modelWidget.options as { values?: string[] } | undefined)
      ?.values
    if (values && !values.includes(uploadedPath)) {
      values.push(uploadedPath)
    }
    modelWidget.value = uploadedPath
    return node
  }

  /**
   * Loads multiple files, connects to a batch node, and selects them
   * @param {FileList} fileList
   */
  async handleFileList(fileList: File[], source?: NodeAddSource) {
    if (fileList.length === 0) return
    if (!fileList[0].type.startsWith('image')) return

    const imageNodes = await pasteImageNodes(this.canvas, fileList, source)
    if (imageNodes.length === 0) return

    if (imageNodes.length > 1) {
      // Not a dropped file: leave the batch node out of file_drop counts.
      const batchImagesNode = await createNode(this.canvas, 'BatchImagesNode')
      if (!batchImagesNode) return

      this.positionBatchNodes(imageNodes, batchImagesNode)
      this.canvas.selectItems([...imageNodes, batchImagesNode])

      imageNodes.forEach((imageNode, index) => {
        imageNode.connect(0, batchImagesNode, index)
      })
    } else {
      this.canvas.selectItems(imageNodes)
    }
  }

  async handleAudioFileList(fileList: File[], source?: NodeAddSource) {
    const audioNodes = await pasteAudioNodes(this.canvas, fileList, source)
    if (audioNodes.length === 0) return

    this.positionNodes(audioNodes)
    this.canvas.selectItems(audioNodes)
  }

  async handleVideoFileList(fileList: File[], source?: NodeAddSource) {
    const videoNodes = await pasteVideoNodes(this.canvas, fileList, source)
    if (videoNodes.length === 0) return

    this.positionNodes(videoNodes)
    this.canvas.selectItems(videoNodes)
  }

  /**
   * Positions batched nodes in drag and drop
   * @param nodes
   * @param batchNode
   */
  positionNodes(nodes: LGraphNode[]): void {
    if (nodes.length <= 1) return

    const [x, y] = nodes[0].getBounding()
    const nodeHeight = 150

    nodes.forEach((node, index) => {
      if (index > 0) {
        node.pos = [x, y + nodeHeight * index + 25 * (index + 1)]
      }
    })

    this.canvas.graph?.change()
  }

  positionBatchNodes(nodes: LGraphNode[], batchNode: LGraphNode): void {
    const [x, y, width] = nodes[0].getBounding()
    batchNode.pos = [x + width + 100, y + 30]

    // Retrieving Node Height is inconsistent
    let height = 0
    if (nodes[0].type === 'LoadImage') {
      height = 344
    }

    nodes.forEach((node, index) => {
      if (index > 0) {
        node.pos = [x, y + height * index + 25 * (index + 1)]
      }
    })

    this.canvas.graph?.change()
  }

  // @deprecated
  isApiJson(data: unknown): data is ComfyApiWorkflow {
    return isApiWorkflow(data)
  }

  async loadApiJson(
    apiData: ComfyApiWorkflow,
    fileName?: string,
    options: GraphActivationOptions & { deferWarnings?: boolean } = {},
  ): Promise<void | false> {
    return this.enqueueImport(() =>
      this.loadApiJsonNow(apiData, fileName, options),
    )
  }

  private async loadApiJsonNow(
    apiData: ComfyApiWorkflow,
    fileName: string | undefined,
    options: GraphActivationOptions & { deferWarnings?: boolean },
  ): Promise<void> {
    let lifecycleStarted = false
    let lifecycleCompleted = false
    let releaseCaptureSuppression: (() => void) | undefined
    try {
      await useExtensionService().invokeExtensionsAsync('beforeLoadGraph')
      lifecycleStarted = true
      const replaceCanvas = useWorkflowService().beforeLoadNewGraph(false)
      replaceCanvas()
      releaseCaptureSuppression = beginChangeCaptureSuppression()
      const graph = this.rootGraphForLoad(null, true)
      this.activateRootGraph(graph)
      withGraphIntentSource('load', () => this.clean())

      const ids = Object.keys(apiData)
      const localNodeIdsByApiId = new Map<string, NodeId>()
      {
        const taken = new Set(ids.filter((id) => !id.includes(':')))
        for (const id of ids) {
          if (!id.includes(':')) {
            localNodeIdsByApiId.set(id, toNodeId(isNaN(+id) ? id : +id))
            continue
          }
          let candidate = id.replaceAll(':', '_')
          while (taken.has(candidate)) candidate = `${candidate}_`
          taken.add(candidate)
          localNodeIdsByApiId.set(id, toNodeId(candidate))
        }
      }
      const missingNodeTypes: MissingNodeType[] = []
      const nodeReplacementStore = useNodeReplacementStore()
      await nodeReplacementStore.load()
      withGraphIntentSource('load', () => {
        for (const id of ids) {
          const data = apiData[id]
          const nodeId = localNodeIdsByApiId.get(id) ?? toNodeId(id)
          let node = LiteGraph.createNode(data.class_type, undefined, {
            targetGraph: graph,
          })
          let placeholderEntry:
            | Extract<MissingNodeType, { type: string }>
            | undefined
          if (!node) {
            const cnrId = zNodePackMetadata.shape.cnr_id.safeParse(
              data._meta?.cnr_id,
            ).data
            const auxId = zNodePackMetadata.shape.aux_id.safeParse(
              data._meta?.aux_id,
            ).data
            const packVersion = zNodePackMetadata.shape.ver.safeParse(
              data._meta?.ver,
            ).data
            const missingNode = createMissingNode(
              sanitizeNodeName(data.class_type),
              data._meta?.title ?? data.class_type,
            )
            node = missingNode
            const widgetValues: TWidgetValue[] = []
            const widgetValuesNamed: Record<string, TWidgetValue> =
              Object.create(null)
            for (const [input, value] of Object.entries(data.inputs)) {
              if (value instanceof Array) {
                node.addInput(input, '*')
              } else {
                const widgetValue = unwrapExportedWidgetValue(
                  value,
                ) as TWidgetValue
                widgetValues.push(widgetValue)
                widgetValuesNamed[input] = widgetValue
              }
            }
            if (cnrId) node.properties.cnr_id = cnrId
            if (auxId) node.properties.aux_id = auxId
            if (packVersion) node.properties.ver = packVersion
            node.last_serialization = {
              id: nodeId,
              type: data.class_type,
              pos: [node.pos[0], node.pos[1]],
              size: [node.size[0], node.size[1]],
              flags: {},
              order: 0,
              mode: node.mode,
              title: data._meta?.title ?? data.class_type,
              inputs: node.inputs.map((input, i) =>
                inputAsSerializable(input, missingNode, i),
              ),
              properties: { ...node.properties },
              widgets_values: widgetValues,
              widgets_values_named: widgetValuesNamed,
            }
            const replacement = nodeReplacementStore.getReplacementFor(
              data.class_type,
            )
            placeholderEntry = {
              type: data.class_type,
              cnrId: getCnrIdFromProperties(node.properties),
              isReplaceable: replacement !== null,
              replacement: replacement ?? undefined,
            }
            missingNodeTypes.push(placeholderEntry)
          }
          node.id = nodeId
          node.title = data._meta?.title ?? node.title
          graph.add(node)
          if (placeholderEntry && node.last_serialization) {
            node.last_serialization.id = node.id
            placeholderEntry.nodeId = String(node.id)
          }
        }

        const unresolvedInputs: (() => boolean)[] = []
        const processNodeInputs = (id: string) => {
          const data = apiData[id]
          const currentNodeId = localNodeIdsByApiId.get(id) ?? toNodeId(id)
          const node = graph.getNodeById(currentNodeId)
          if (!node) return
          const targetNode = node
          const inputs = restoreDynamicGroupInputs(node, data.inputs)

          for (const input in inputs) {
            const value = inputs[input]
            if (value instanceof Array) {
              const connectInput = () => {
                const [fromId, fromSlot] = value
                const fromNode = graph.getNodeById(
                  localNodeIdsByApiId.get(String(fromId)) ?? toNodeId(fromId),
                )
                if (!fromNode?.outputs[fromSlot]) return false

                let toSlot = targetNode.inputs.findIndex(
                  (inp) => inp.name === input,
                )
                if (toSlot === -1) {
                  try {
                    const widget = targetNode.widgets?.find(
                      (w) => w.name === input,
                    )
                    const convertFn = (
                      targetNode as LGraphNode & {
                        convertWidgetToInput?: (w: IBaseWidget) => boolean
                      }
                    ).convertWidgetToInput
                    if (widget && convertFn?.(widget)) {
                      toSlot = targetNode.inputs.findIndex(
                        (inp) => inp.name === input,
                      )
                    }
                  } catch {
                    return false
                  }
                }
                if (toSlot === -1) return false

                fromNode.connect(fromSlot, targetNode, toSlot)
                return true
              }
              if (!connectInput()) unresolvedInputs.push(connectInput)
            } else {
              function applyWidgetValue() {
                const widget = targetNode.widgets?.find((w) => w.name === input)
                if (!widget) return false
                const widgetValue = unwrapExportedWidgetValue(
                  value,
                ) as TWidgetValue
                widget.value = widgetValue
                try {
                  widget.callback?.(widgetValue)
                } catch (error) {
                  reportError(error, {
                    surface: 'graph',
                    errorType: 'failure_invoking_api_workflow_widget_callback',
                    tags: {
                      node_type: targetNode.type,
                      widget_name: input,
                    },
                    context: { fileName },
                  })
                }
                return true
              }
              if (!applyWidgetValue()) unresolvedInputs.push(applyWidgetValue)
            }
          }
        }

        for (const id of ids) processNodeInputs(id)
        let pendingInputs = unresolvedInputs
        while (pendingInputs.length > 0) {
          const remainingInputs = pendingInputs.filter(
            (applyInput) => !applyInput(),
          )
          if (remainingInputs.length === pendingInputs.length) break
          pendingInputs = remainingInputs
        }
        for (const node of graph.nodes) {
          if (!node.last_serialization) continue
          node.last_serialization.inputs = node.inputs.map((input, i) =>
            inputAsSerializable(input, node, i),
          )
        }
        graph.arrange()
      })
      this.cancelPendingCamera(graph)

      await withGraphIntentSource('load', () =>
        useExtensionService().invokeExtensionsAsync(
          'afterConfigureGraph',
          missingNodeTypes,
          { graph, workflow: null },
        ),
      )
      await useWorkflowService().afterLoadNewGraph({
        value: fileName ?? null,
        workflowData: graph.serialize() as unknown as ComfyWorkflowJSON,
        graph,
        newWorkflow: options.newWorkflow,
      })
      const activatedWorkflow = useWorkflowStore().activeWorkflow
      this.scheduleImportFit(graph)
      await useExtensionService().invokeExtensionsAsync('afterLoadGraph')
      reportUserGraphActivation(activatedWorkflow, options)
      lifecycleCompleted = true
      if (missingNodeTypes.length) {
        this.showMissingNodesError(missingNodeTypes, options)
      }
    } catch (error) {
      if (!lifecycleCompleted) {
        throw await this.reportGraphLoadFailure(error, {
          notifyExtensions: lifecycleStarted,
        })
      }
      throw error
    } finally {
      releaseCaptureSuppression?.()
    }
  }

  /**
   * Registers a Comfy web extension with the app
   * @param {ComfyExtension} extension
   */
  registerExtension(extension: ComfyExtension) {
    useExtensionService().registerExtension(extension)
  }

  /**
   * Collects context menu items from all extensions for canvas menus
   * @param canvas The canvas instance
   * @returns Array of context menu items from all extensions
   */
  collectCanvasMenuItems(canvas: LGraphCanvas): IContextMenuValue[] {
    return useExtensionService()
      .invokeExtensions('getCanvasMenuItems', canvas)
      .flat() as IContextMenuValue[]
  }

  /**
   * Collects context menu items from all extensions for node menus
   * @param node The node being right-clicked
   * @returns Array of context menu items from all extensions
   */
  collectNodeMenuItems(node: LGraphNode): IContextMenuValue[] {
    return useExtensionService()
      .invokeExtensions('getNodeMenuItems', node)
      .flat() as IContextMenuValue[]
  }

  /**
   * Reload node definitions, or register `given` ones, and refresh combo lists on all nodes; definitions owed to `addCustomNodeDefs` go through it first.
   * Resolves false, changing nothing, when the server refuses the definitions while they are owed.
   */
  async reloadNodeDefs(
    given?: Record<string, ComfyNodeDefV1>,
  ): Promise<boolean> {
    const defs = given ?? (await this.fetchReloadedNodeDefs())
    if (!defs) return false
    if (useExtensionStore().takeOwedNodeDefHooks())
      await useExtensionService().invokeExtensionsAsync(
        'addCustomNodeDefs',
        defs,
      )
    for (const nodeId in defs) {
      await this.registerNodeDef(nodeId, defs[nodeId])
    }
    markOpenGraphsAwaitingNodeTypes({ except: this.rootGraphOrUndefined })
    const nodeOutputStore = useNodeOutputStore()
    forEachNode(this.rootGraph, (node) => {
      const def = defs[node.type] as ComfyNodeDefV1 | undefined
      node.refreshComboInNode?.(defs)

      if (!def?.input) return

      if (node.widgets) {
        const nodeInputs = def.input
        for (const widget of node.widgets) {
          if (widget.type === 'combo') {
            const resolved = resolveDynamicInputSpec(
              nodeInputs,
              widget.name,
              (name) => node.widgets?.find((item) => item.name === name)?.value,
            )
            const inputSpec = resolved?.spec
            if (inputSpec && isComboInputSpecV2(inputSpec)) {
              widget.options.values = inputSpec[1]?.options
            } else if (inputSpec && isComboInputSpecV1(inputSpec)) {
              widget.options.values = inputSpec[0]
            }
          }
        }
      }

      if (isImageNode(node) || isVideoNode(node)) {
        nodeOutputStore.refreshNodeOutputs(node)
      }
    })

    await useExtensionService().invokeExtensionsAsync(
      'refreshComboInNodes',
      defs,
    )

    syncPromotedComboHostOptions(this.rootGraph)

    if (this.vueAppReady) {
      this.updateVueAppNodeDefs(defs)
    }
    return true
  }

  private async fetchReloadedNodeDefs(): Promise<
    Record<string, ComfyNodeDefV1> | undefined
  > {
    const fetched = await this.fetchNodeDefs()
    if (fetched.ok) return fetched.defs
    reportError(new Error(`GET /object_info answered ${fetched.status}`), {
      errorType: 'late_extension_failed',
      surface: 'platform',
      level: 'warning',
      tags: { step: 'reloadNodeDefs' },
    })
    return undefined
  }

  /**
   * Refresh combo list on whole nodes. False when the server refused to answer
   * with node definitions, so nothing was reloaded.
   */
  async refreshComboInNodes(): Promise<boolean> {
    const requestToastId = this.vueAppReady
      ? useToast().info(t('g.update'), {
          description: t('toastMessages.updateRequested'),
        })
      : undefined

    try {
      const reloaded = await this.reloadNodeDefs()

      if (this.vueAppReady && reloaded) {
        useToast().success(t('g.updated'), {
          description: t('toastMessages.nodeDefinitionsUpdated'),
          duration: 1000,
        })
      } else if (this.vueAppReady) {
        useToast().error(t('g.error'), {
          description: t('toastMessages.nodeDefinitionsUpdateFailed'),
        })
      }
      return reloaded
    } catch (error) {
      if (this.vueAppReady) {
        useToast().error(t('g.error'), {
          description: t('toastMessages.nodeDefinitionsUpdateFailed'),
        })
      }
      throw error
    } finally {
      if (requestToastId !== undefined) {
        useToast().dismiss(requestToastId)
      }
    }
  }

  /**
   * Clean current state
   */
  clean() {
    this.cleanRootGraph({ keepRunErrors: false, keepResourceVerdicts: false })
  }

  private cleanRootGraph({
    keepRunErrors,
    keepResourceVerdicts,
  }: {
    keepRunErrors: boolean
    keepResourceVerdicts: boolean
  }) {
    const nodeOutputStore = useNodeOutputStore()
    nodeOutputStore.resetAllOutputsAndPreviews()
    const rootGraphId = toRootGraphId(this.rootGraph.id)
    useMissingNodesErrorStore().setMissingNodeTypes(rootGraphId, [])

    if (!this.canvas.subgraph) {
      useMissingModelStore().abortVerification(rootGraphId)
      useMissingMediaStore().abortVerification(rootGraphId)
      const owned = isOwnedByWorkflow(this.rootGraph)
      if (!owned || !keepRunErrors)
        useExecutionErrorStore().clearRunErrors(rootGraphId)
      if (!owned || !keepResourceVerdicts) {
        useMissingModelStore().clearMissingModels(rootGraphId)
        useMissingMediaStore().clearMissingMedia(rootGraphId)
        useErrorOverlayStore().dismissErrorOverlay(rootGraphId)
      }
      this.rootGraph.clear()
      if (owned) this.rootGraph.id = rootGraphId
      ensureNonZeroUuid(this.rootGraph)
    }
  }

  clientPosToCanvasPos(pos: Vector2): Vector2 {
    if (!this.positionConversion) {
      throw new Error('clientPosToCanvasPos called before setup')
    }
    return this.positionConversion.clientPosToCanvasPos(pos)
  }

  canvasPosToClientPos(pos: Vector2): Vector2 {
    if (!this.positionConversion) {
      throw new Error('canvasPosToClientPos called before setup')
    }
    return this.positionConversion.canvasPosToClientPos(pos)
  }
}

export const app = new ComfyApp()
registerApp(app)
