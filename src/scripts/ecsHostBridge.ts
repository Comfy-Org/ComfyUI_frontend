import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeId as GraphNodeId } from '@comfyorg/graph-model/nodeId'

import { useToast } from '@/components/ui/toast/toastStore'
import { isGraphLoading } from '@/core/graph/graphLoadState'
import { isGraphConfiguring } from '@/core/graph/withGraphConfiguring'
import { registerConnectionValidator } from '@/lib/litegraph/src/connectivitySystem'
import {
  LGraphGroup,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import type { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import type {
  EcsHostGraphLike,
  EcsHostGroupLike,
  EcsHostNodeLike,
  EcsHostServices
} from '@/platform/extApiEcs/hostAdapter'
import {
  dispatchEcsNodeDrop,
  notifyEcsExecutionEvent,
  notifyEcsGraphChanged,
  tryEcsImportWorkflow,
  validateEcsConnection
} from '@/platform/extApiEcs/registryAccess'
import {
  getEcsExtensionRuntime,
  installEcsDevGlobal
} from '@/platform/extApiEcs/runtime'
import {
  ECS_SIMULACRUM_PACKS,
  disableAllEcsSimulacra,
  disableEcsSimulacrum,
  enableAllEcsSimulacra,
  enableEcsSimulacrum,
  toggleEcsSimulacrum
} from '@/platform/extApiEcs/simulacra/catalog'
import type {
  DocumentUid,
  GroupId,
  NodeId as EcsNodeId,
  ThemeTokens,
  ToastMessage,
  WorkflowImportResult
} from '@/platform/extApiEcs/types'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { QueuePromptOptions } from '@/types/comfy'

export interface EcsHostAppLike {
  readonly canvas?: LGraphCanvas
  readonly rootGraphOrUndefined?: LGraph
  queuePrompt(
    number: number,
    batchCount?: number,
    options?: QueuePromptOptions
  ): Promise<boolean>
}

function ecsDocUidForGraph(graph: LGraph | null | undefined): DocumentUid {
  const id = graph?.rootGraph.id ?? graph?.id ?? 'default'
  return `doc:${id}` as DocumentUid
}

function pickThemeToken(
  tokens: Record<string, string | undefined>,
  keys: readonly string[],
  fallback: string
): string {
  for (const key of keys) {
    const value = tokens[key]
    if (value) return value
  }
  return fallback
}

function readEcsThemeTokens(): ThemeTokens {
  const tokens = useThemeStore().activeTheme.cssTokens as Record<
    string,
    string | undefined
  >
  return {
    surface: pickThemeToken(tokens, ['input', 'background'], '#1e1e1e'),
    surfaceHover: pickThemeToken(tokens, ['accent', 'muted'], '#2a2a2a'),
    border: pickThemeToken(tokens, ['border', 'node-border'], '#3f3f46'),
    text: pickThemeToken(tokens, ['foreground', 'node-foreground'], '#e4e4e7'),
    textMuted: pickThemeToken(tokens, ['muted-foreground'], '#a1a1aa'),
    accent: pickThemeToken(tokens, ['primary'], '#3b82f6')
  }
}

function showEcsToast(message: ToastMessage): void {
  const toast = useToast()
  const opts = {
    description: message.detail,
    duration: message.life
  }
  switch (message.severity) {
    case 'success':
      toast.success(message.summary, opts)
      break
    case 'warn':
      toast.warning(message.summary, opts)
      break
    case 'error':
      toast.error(message.summary, opts)
      break
    default:
      toast.info(message.summary, opts)
      break
  }
}

function createHostNode(
  nodeType: string,
  opts?: {
    readonly title?: string
    readonly position?: readonly [number, number]
  }
): EcsHostNodeLike | null {
  const node = LiteGraph.createNode(nodeType)
  if (!node) return null
  if (opts?.title) node.title = opts.title
  if (opts?.position) {
    node.pos = [opts.position[0], opts.position[1]]
  }
  return node as unknown as EcsHostNodeLike
}

function createHostGroup(opts: {
  readonly title: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly color?: string
}): EcsHostGroupLike {
  const group = new LGraphGroup(opts.title)
  group.pos = [opts.x, opts.y]
  group.size = [opts.width, opts.height]
  if (opts.color) group.color = opts.color
  return group as unknown as EcsHostGroupLike
}

function runHostUndoTransaction<T>(_label: string, fn: () => T): T {
  const tracker = useWorkflowStore().activeWorkflow?.changeTracker
  if (!tracker) return fn()
  tracker.beforeChange()
  try {
    return fn()
  } finally {
    tracker.afterChange()
  }
}

function readSelectedNodeIds(app: EcsHostAppLike): readonly EcsNodeId[] {
  const selected = app.canvas?.selectedItems
  if (!selected) return []
  const ids: EcsNodeId[] = []
  for (const item of selected) {
    if (item instanceof LGraphNode) {
      ids.push(String(item.id) as EcsNodeId)
    }
  }
  return ids
}

function readSelectedGroupIds(app: EcsHostAppLike): readonly GroupId[] {
  const selected = app.canvas?.selectedItems
  if (!selected) return []
  const ids: GroupId[] = []
  for (const item of selected) {
    if (item instanceof LGraphGroup) {
      ids.push(String(item.id) as GroupId)
    }
  }
  return ids
}

function createEcsHostServices(app: EcsHostAppLike): EcsHostServices {
  return {
    createNode: createHostNode,
    createGroup: createHostGroup,
    runUndoTransaction: runHostUndoTransaction,
    notify: showEcsToast,
    queuePrompt: async (opts) => {
      const queueNodeIds = opts?.targetNodeIds?.map((id) =>
        createNodeExecutionId([id])
      )
      await app.queuePrompt(0, 1, queueNodeIds ? { queueNodeIds } : {})
    },
    getSelectedNodeIds: () => readSelectedNodeIds(app),
    getSelectedGroupIds: () => readSelectedGroupIds(app),
    getThemeTokens: readEcsThemeTokens
  }
}

const wiredGraphs = new WeakSet<LGraph>()

function hookGraphChangeSync(graph: LGraph): void {
  if (wiredGraphs.has(graph)) return
  wiredGraphs.add(graph)

  const syncIfActive = (): void => {
    if (isGraphConfiguring() || isGraphLoading(graph)) return
    const runtime = getEcsExtensionRuntime()
    if (runtime.getAttachedGraph() !== (graph as unknown as EcsHostGraphLike)) {
      return
    }
    notifyEcsGraphChanged('local')
  }

  const prevOnAfterChange = graph.onAfterChange
  graph.onAfterChange = function (changedGraph, info) {
    prevOnAfterChange?.call(this, changedGraph, info)
    syncIfActive()
  }
  graph.events.addEventListener('node:added', syncIfActive)
  graph.events.addEventListener('node:removed', syncIfActive)
}

export function attachEcsRuntimeToGraph(
  graph: LGraph,
  app: EcsHostAppLike
): void {
  hookGraphChangeSync(graph)
  const runtime = getEcsExtensionRuntime()
  const hostGraph = graph as unknown as EcsHostGraphLike
  if (runtime.getAttachedGraph() === hostGraph) return
  runtime.attachGraph(hostGraph, createEcsHostServices(app), {
    docUid: ecsDocUidForGraph(graph)
  })
}

export function notifyEcsGraphLoaded(graph: LGraph, app: EcsHostAppLike): void {
  hookGraphChangeSync(graph)
  const runtime = getEcsExtensionRuntime()
  const hostGraph = graph as unknown as EcsHostGraphLike
  if (runtime.getAttachedGraph() !== hostGraph) {
    runtime.attachGraph(hostGraph, createEcsHostServices(app), {
      docUid: ecsDocUidForGraph(graph)
    })
    return
  }
  notifyEcsGraphChanged('load')
}

let uninstallConnectionValidator: (() => void) | undefined
let canvasAfterChangeListenerInstalled = false

export function installEcsConnectionValidator(): () => void {
  uninstallConnectionValidator?.()
  uninstallConnectionValidator = registerConnectionValidator(
    (_graph, outputNode, outputIndex, inputNode, inputIndex) => {
      const outputSlot = outputNode.outputs.at(outputIndex)
      const inputSlot = inputNode.inputs.at(inputIndex)
      const outcome = validateEcsConnection({
        origin: {
          nodeId: String(outputNode.id) as EcsNodeId,
          nodeType: outputNode.type,
          slot: outputSlot ? outputSlot.name : outputIndex,
          slotType: outputSlot ? String(outputSlot.type) : '*'
        },
        target: {
          nodeId: String(inputNode.id) as EcsNodeId,
          nodeType: inputNode.type,
          slot: inputSlot ? inputSlot.name : inputIndex,
          slotType: inputSlot ? String(inputSlot.type) : '*'
        }
      })
      return outcome.allowed
    }
  )
  return () => {
    uninstallConnectionValidator?.()
    uninstallConnectionValidator = undefined
  }
}

function installEcsSimulacraDevGlobal(): void {
  if (typeof globalThis === 'undefined') return
  Object.assign(globalThis, {
    __comfyExtEcsSimulacra: {
      packs: ECS_SIMULACRUM_PACKS.map((p) => p.id),
      enable: (id: string) => enableEcsSimulacrum(id),
      disable: (id: string) => disableEcsSimulacrum(id),
      toggle: (id: string) => toggleEcsSimulacrum(id),
      enableAll: () => enableAllEcsSimulacra(),
      disableAll: () => disableAllEcsSimulacra()
    }
  })
}

export function initializeEcsHostBridge(
  graph: LGraph,
  app: EcsHostAppLike
): void {
  installEcsDevGlobal()
  installEcsSimulacraDevGlobal()
  installEcsConnectionValidator()
  attachEcsRuntimeToGraph(graph, app)

  if (!canvasAfterChangeListenerInstalled && typeof document !== 'undefined') {
    canvasAfterChangeListenerInstalled = true
    document.addEventListener('litegraph:canvas', (event: Event) => {
      const detail = (event as CustomEvent<{ subType?: string } | null>).detail
      if (detail?.subType !== 'after-change') return
      const activeGraph = app.rootGraphOrUndefined
      if (!activeGraph || isGraphConfiguring() || isGraphLoading(activeGraph)) {
        return
      }
      notifyEcsGraphChanged('local')
    })
  }
}

export async function dispatchEcsCanvasDrop(
  node: LGraphNode,
  files: readonly File[]
): Promise<boolean> {
  if (files.length === 0) return false
  let claimedAll = true
  let claimedAny = false
  for (const file of files) {
    const claimed = await dispatchEcsNodeDrop({
      nodeId: node.id,
      nodeType: node.type,
      file
    })
    if (claimed) {
      claimedAny = true
    } else {
      claimedAll = false
    }
  }
  return claimedAny && claimedAll
}

export async function importEcsWorkflowFromFile(
  file: File
): Promise<WorkflowImportResult> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return tryEcsImportWorkflow({
    bytes,
    name: file.name,
    type: file.type
  })
}

export function forwardEcsExecutionStart(
  graph: LGraph | null,
  promptId?: string,
  timestamp?: number
): void {
  notifyEcsExecutionEvent('execution:start', {
    docUid: ecsDocUidForGraph(graph),
    promptId,
    at: timestamp ?? Date.now()
  })
}

export function forwardEcsNodeExecuting(
  graph: LGraph | null | undefined,
  rawNodeId: string | number | null | undefined
): void {
  if (rawNodeId === null || rawNodeId === undefined) return
  const node = graph?.getNodeById(rawNodeId as GraphNodeId)
  notifyEcsExecutionEvent('execution:nodeExecuting', {
    docUid: ecsDocUidForGraph(graph),
    nodeId: String(node?.id ?? rawNodeId) as EcsNodeId,
    nodeType: node?.type,
    at: Date.now()
  })
}

export function forwardEcsNodeExecuted(
  graph: LGraph | null,
  nodeId: string | number,
  nodeType: string | undefined,
  output: Readonly<Record<string, unknown>>
): void {
  notifyEcsExecutionEvent('execution:nodeExecuted', {
    docUid: ecsDocUidForGraph(graph),
    nodeId: String(nodeId) as EcsNodeId,
    nodeType,
    at: Date.now(),
    output
  })
}
