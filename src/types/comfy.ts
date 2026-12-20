import type { ShallowRef } from 'vue'

import type { Positionable } from '@comfyorg/graph-model/interfaces'
import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'
import type {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  Vector2,
} from '@/lib/litegraph/src/litegraph'
import type { MissingModelPipelineResult } from '@/platform/workflowErrors/missingModel/types'
import type {
  MissingNodeType,
  WorkflowOpening,
} from '@/platform/workflowErrors/nodeReplacement/types'
import type { SettingParams } from '@comfyorg/settings-core/types'
import type {
  ComfyApiWorkflow,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'
import type { Keybinding } from '@comfyorg/keybindings/types'
import type {
  ExecutionErrorWsMessage,
  NodeExecutionOutput,
  ProgressWsMessage,
} from '@comfyorg/api-client/executionTypes'
import type { NodeError } from '@comfyorg/api-client/types'
import type {
  DroppedFileKind,
  WorkflowOpenSource,
  WorkflowQueueIntent,
} from '@comfyorg/telemetry/types'
import type {
  ComfyWorkflow,
  LoadedComfyWorkflow,
} from '@/platform/workflow/management/stores/comfyWorkflow'
import type { ComfyNodeDef, InputSpec } from '@comfyorg/object-info-parser'
import type { ComfyApi } from '@comfyorg/api-client/ComfyApi'
import type { ComfyUI } from '@/scripts/ui'
import type { ComfyAppMenu } from '@/scripts/ui/menu/index'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { ComfyCommand } from '@comfyorg/keybindings/commandStore'
import type {
  NodeExecutionId,
  NodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type { AuthUserInfo } from '@comfyorg/api-client/authTypes'
import type {
  BottomPanelExtension,
  ExtensionManager,
  ExtensionProvenance,
} from '@/types/extensionTypes'

export type ComfyWidgetConstructor = (
  node: LGraphNode,
  inputName: string,
  inputData: InputSpec,
  app: ComfyApp,
  widgetName?: string,
) => { widget: IBaseWidget; minWidth?: number; minHeight?: number }

export type CustomComfyWidgetConstructor = (
  ...args: Parameters<ComfyWidgetConstructor>
) =>
  | {
      widget?: IBaseWidget
      minWidth?: number
      minHeight?: number
    }
  | IBaseWidget
  | undefined

type Widgets = Record<string, CustomComfyWidgetConstructor>

/**
 * `intent` is telemetry attribution only and never affects what gets executed.
 */
export interface QueuePromptOptions {
  queueNodeIds?: NodeExecutionId[]
  intent?: WorkflowQueueIntent
  runImageClickedAt?: number
  submission?: {
    promptId: string
    prepare: (output: ComfyApiWorkflow) => ComfyApiWorkflow | undefined
    settle: (outcome: 'accepted' | 'rejected' | 'unknown') => void
  }
}

export interface LoadGraphDataOptions {
  checkForRerouteMigration?: boolean
  openSource?: WorkflowOpenSource
  shareId?: string
  deferWarnings?: boolean
  opening?: WorkflowOpening
  skipAssetScans?: boolean
  silentAssetErrors?: boolean
  restoreHistory?: boolean
  workflowNavigationId?: number
  isCurrent?: () => boolean
  beforeActivate?: () => void
  onActivated?: (workflow: LoadedComfyWorkflow) => void
  /** Checked once when the load reaches the front of the queue; false skips it. */
  isReady?: () => boolean
  /** Graph to load, produced at the front of the queue; undefined skips the load. */
  resolveGraphData?: () => ComfyWorkflowJSON | undefined
  initiator?: 'user'
  newWorkflow?: boolean
  /** Telemetry detail for a workflow opened from a dropped file. */
  fileDrop?: { fileKind: DroppedFileKind; altHeld: boolean }
}

export type NodeDefsFetch =
  | { ok: true; defs: Record<string, ComfyNodeDef> }
  | { ok: false; status: number }

export interface ComfyApp {
  vueAppReady: boolean
  readonly api: ComfyApi
  readonly ui: ComfyUI
  extensionManager: ExtensionManager
  nodePreviewImages: Partial<Record<string, string[]>>
  nodeOutputs: Partial<Record<string, NodeExecutionOutput>>

  /** @deprecated Use {@link rootGraph} instead */
  readonly graph: LGraph
  readonly rootGraph: LGraph
  readonly rootGraphOrUndefined: LGraph | undefined
  /** Safe to check without triggering error logs. */
  readonly isGraphReady: boolean

  /** The canvas, once {@link setup} has created it. Accessing it earlier is a bug. */
  canvas: LGraphCanvas
  /** Same as {@link canvas}, but `undefined` before {@link setup} creates it. */
  readonly canvasOrUndefined: LGraphCanvas | undefined
  readonly canvasElRef: ShallowRef<HTMLCanvasElement | undefined>
  readonly canvasEl: HTMLCanvasElement
  readonly configuringGraph: boolean
  ctx: CanvasRenderingContext2D
  dragOverNode: Pick<LGraphNode, 'onDragDrop' | 'id'> | null

  bodyTop: HTMLElement
  bodyLeft: HTMLElement
  bodyRight: HTMLElement
  bodyBottom: HTMLElement
  canvasContainer: HTMLElement
  readonly menu: ComfyAppMenu
  /** Set by the Comfy.Clipspace extension. */
  openClipspace: () => void

  /** @deprecated Use app.extensionManager.lastNodeErrors instead */
  readonly lastNodeErrors: Record<string, NodeError> | null
  /** @deprecated Use app.extensionManager.lastExecutionError instead */
  readonly lastExecutionError: ExecutionErrorWsMessage | null
  /** @deprecated Use useExecutionStore().executingNodeId instead */
  readonly runningNodeId: SerializedNodeId | null
  /** @deprecated Use useWorkspaceStore().shiftDown instead */
  readonly shiftDown: boolean
  /** @deprecated Use useWidgetStore().widgets instead */
  readonly widgets: Record<
    string,
    ComfyWidgetConstructor | CustomComfyWidgetConstructor
  >
  /** @deprecated storageLocation is always 'server' */
  readonly storageLocation: string
  /** @deprecated storage migration is no longer needed. */
  readonly isNewUserSession: boolean
  /** @deprecated Use useExtensionStore().extensions instead */
  readonly extensions: ComfyExtension[]
  /** @deprecated Use useExecutionStore().executingNodeProgress instead */
  readonly progress: ProgressWsMessage | null

  /** @deprecated Use useLitegraphService().resetView instead */
  resetView(): void
  getPreviewFormatParam(): string
  getRandParam(): string

  setup(canvasEl: HTMLCanvasElement): Promise<void>
  getNodeDefs(): Promise<Record<string, ComfyNodeDef>>
  fetchNodeDefs(): Promise<NodeDefsFetch>
  registerNodes(): Promise<void>
  registerNodeDef(nodeId: string, nodeDef: ComfyNodeDef): Promise<void>
  registerNodesFromDefs(defs: Record<string, ComfyNodeDef>): Promise<void>
  loadTemplateData(templateData: {
    templates?: { name?: string; data?: string }[]
  }): void
  loadGraphData(
    graphData?: ComfyWorkflowJSON,
    clean?: boolean,
    restore_view?: boolean,
    workflow?: string | null | ComfyWorkflow,
    options?: LoadGraphDataOptions,
  ): Promise<LoadedComfyWorkflow | boolean | undefined>
  /** Create a root graph wired with the app's per-graph lifecycle hooks. */
  createRootGraph(): LGraph
  activateRootGraph(graph: LGraph): void
  /** Run `operation` after every earlier graph load or root graph switch has settled. */
  enqueueGraphLoad<T>(operation: () => Promise<T>): Promise<T>
  refreshMissingModels(options?: {
    silent?: boolean
    reloadDefs?: boolean
  }): Promise<MissingModelPipelineResult>
  graphToPrompt(
    graph?: LGraph,
  ): Promise<{ workflow: ComfyWorkflowJSON; output: ComfyApiWorkflow }>
  queuePrompt(
    number: number,
    batchCount?: number,
    options?: QueuePromptOptions,
  ): Promise<boolean>
  queuePrompt(
    number: number,
    batchCount: number,
    queueNodeIds: NodeExecutionId[],
  ): Promise<boolean>
  showErrorOnFileLoad(file: File): void
  handleFile(
    file: File,
    openSource?: WorkflowOpenSource,
    options?: {
      deferWarnings?: boolean
      onNodeCreated?: (node: LGraphNode) => void
      initiator?: 'user'
    },
  ): Promise<void | false>
  handleFileList(fileList: File[]): Promise<void>
  handleAudioFileList(fileList: File[]): Promise<void>
  handleVideoFileList(fileList: File[]): Promise<void>
  positionNodes(nodes: LGraphNode[]): void
  positionBatchNodes(nodes: LGraphNode[], batchNode: LGraphNode): void
  isApiJson(data: unknown): data is ComfyApiWorkflow
  loadApiJson(
    apiData: ComfyApiWorkflow,
    fileName?: string,
    options?: Pick<
      LoadGraphDataOptions,
      'deferWarnings' | 'initiator' | 'newWorkflow'
    >,
  ): Promise<void | false>
  registerExtension(extension: ComfyExtension): void
  collectCanvasMenuItems(canvas: LGraphCanvas): IContextMenuValue[]
  collectNodeMenuItems(node: LGraphNode): IContextMenuValue[]
  reloadNodeDefs(defs?: Record<string, ComfyNodeDef>): Promise<boolean>
  refreshComboInNodes(): Promise<boolean>
  clean(): void
  clientPosToCanvasPos(pos: Vector2): Vector2
  canvasPosToClientPos(pos: Vector2): Vector2
}

export interface AboutPageBadge {
  label: string
  url: string
  icon: string
  severity?: 'danger' | 'warn'
}

type MenuCommandGroup = {
  path: string[]
  commands: string[]
}

export interface TopbarBadge {
  text: string
  label?: string
  variant?: 'info' | 'warning' | 'error'
  /** If not provided, variant will determine the default icon */
  icon?: string
  tooltip?: string
}

export interface ActionBarButton {
  /**
   * Icon class to display (e.g., "icon-[lucide--message-circle-question-mark]")
   */
  icon: string
  label?: string
  tooltip?: string
  class?: string
  onClick: () => void
}

/** The graph a configure hook runs for and the workflow that owns it, if any. */
export interface GraphConfigureContext {
  graph: LGraph
  workflow: ComfyWorkflow | null
}

export interface ComfyExtension {
  name: string
  provenance?: ExtensionProvenance
  commands?: ComfyCommand[]
  keybindings?: Keybinding[]
  menuCommands?: MenuCommandGroup[]
  settings?: SettingParams[]
  bottomPanelTabs?: BottomPanelExtension[]
  aboutPageBadges?: AboutPageBadge[]
  topbarBadges?: TopbarBadge[]
  actionBarButtons?: ActionBarButton[]
  /** Called after the canvas is created but before nodes are added */
  init?(app: ComfyApp): Promise<void> | void
  /** Called after the application is fully set up and running */
  setup?(app: ComfyApp): Promise<void> | void
  /**
   * Called before nodes are registered with the graph
   * @param defs The collection of node definitions, add custom ones or edit existing ones
   */
  addCustomNodeDefs?(
    defs: Record<string, ComfyNodeDef>,
    app: ComfyApp,
  ): Promise<void> | void
  getCustomWidgets?(app: ComfyApp): Promise<Widgets> | Widgets

  /** @returns An array of command ids to add to the selection toolbox */
  getSelectionToolboxCommands?(selectedItem: Positionable): string[]

  /**
   * @returns An array of context menu items to add (null values represent separators)
   */
  getCanvasMenuItems?(canvas: LGraphCanvas): (IContextMenuValue | null)[]

  /**
   * @returns An array of context menu items to add (null values represent separators)
   */
  getNodeMenuItems?(node: LGraphNode): (IContextMenuValue | null)[]

  beforeRegisterNodeDef?(
    nodeType: typeof LGraphNode,
    nodeData: ComfyNodeDef,
    app: ComfyApp,
  ): Promise<void> | void

  /** Modifications is expected to be made in place. */
  beforeRegisterVueAppNodeDefs?(defs: ComfyNodeDef[], app: ComfyApp): void

  /**
   * Allows the extension to register additional nodes with LGraph after standard nodes are added.
   * Custom node classes should extend **LGraphNode**.
   */
  registerCustomNodes?(app: ComfyApp): Promise<void> | void
  /**
   * Allows the extension to modify a node that has been reloaded onto the graph.
   */
  loadedGraphNode?(node: LGraphNode, app: ComfyApp): void
  /** Allows the extension to run code after the constructor of the node */
  nodeCreated?(node: LGraphNode, app: ComfyApp): void

  beforeLoadGraph?(app: ComfyApp): Promise<void> | void

  afterLoadGraph?(app: ComfyApp): Promise<void> | void

  onGraphLoadError?(error: unknown, app: ComfyApp): Promise<void> | void

  /**
   * Allows the extension to modify the graph data before it is configured.
   * @param context The graph being configured, which may not be `app.rootGraph`
   */
  beforeConfigureGraph?(
    graphData: ComfyWorkflowJSON,
    missingNodeTypes: MissingNodeType[],
    app: ComfyApp,
    context: GraphConfigureContext,
  ): Promise<void> | void

  /**
   * @param context The graph that was configured, which may not be `app.rootGraph`
   */
  afterConfigureGraph?(
    missingNodeTypes: MissingNodeType[],
    app: ComfyApp,
    context: GraphConfigureContext,
  ): Promise<void> | void

  /**
   * Fired whenever authentication resolves, providing the anonymized user id..
   * Extensions can register at any time and will receive the latest value immediately.
   * This is an experimental API and may be changed or removed in the future.
   */
  onAuthUserResolved?(user: AuthUserInfo, app: ComfyApp): Promise<void> | void

  /**
   * This is an experimental API and may be changed or removed in the future.
   */
  onAuthTokenRefreshed?(): Promise<void> | void

  /**
   * This is an experimental API and may be changed or removed in the future.
   */
  onAuthUserLogout?(): Promise<void> | void

  onNodeOutputsUpdated?(
    nodeOutputs: Partial<Record<NodeLocatorId, NodeExecutionOutput>>,
  ): void

  [key: string]: unknown
}
