import type {
  EcsPromptPipelineResult,
  RunEcsPromptPipelineOptions
} from './promptPipeline'
import type {
  ConnectionValidationOutcome,
  OwnedAttachedWidget,
  OwnedWidgetRenderer,
  PrioritizedCompletionItem,
  ResolvedEcsMenuAction
} from './registries'
import { getEcsExtensionRuntime } from './runtime'
import {
  ExecState,
  NodeMeta,
  NodePreview,
  NodeProgress,
  WidgetMeta,
  Widgets
} from './tokens'
import type {
  ActionToken,
  AssetMetadata,
  AssetRef,
  AttachedWidgetBinding,
  CompletionRequest,
  ComponentToken,
  ConnectionValidationRequest,
  EditSource,
  ExecStateValue,
  ExecutionEventMap,
  GroupId,
  MenuContext,
  MenuTarget,
  NodeId,
  NodePresentationSpec,
  NodePreviewValue,
  NodeProgressValue,
  PromptTransformInput,
  SidebarTabContext,
  SlotDecorationSpec,
  TextCommandEdit,
  TextCommandInput,
  ThemeTokens,
  Unsubscribe,
  WidgetPresentationSpec,
  WidgetRendererBinding,
  WidgetValue,
  WorkflowImportPayload,
  WorkflowImportResult,
  WorldReader
} from './types'
import { EcsCommandBuffer } from './world'
import type { MergedAppChrome, ResolvedNodeBadge } from './world'

type RawEntityId = string | number

function toNodeId(id: NodeId | RawEntityId): NodeId {
  return String(id) as NodeId
}

function toGroupId(id: GroupId | RawEntityId): GroupId {
  return String(id) as GroupId
}

function widgetValuesEqual(a: WidgetValue, b: WidgetValue): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Reactive Revision & Presentation Getters
// ---------------------------------------------------------------------------

/** Reactive revision number tracked by Vue `computed()` consumers. */
export function getEcsRuntimeRevision(): number {
  return getEcsExtensionRuntime().revision.value
}

/** Returns merged, deterministically sorted badges for `nodeId`. */
export function getEcsNodeBadges(
  nodeId: NodeId | RawEntityId | null | undefined
): readonly ResolvedNodeBadge[] {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  if (nodeId === null || nodeId === undefined) return []
  return runtime.world.getMergedNodeBadges(toNodeId(nodeId))
}

/** Returns merged node-level presentation overrides for `nodeId`. */
export function getEcsNodePresentation(
  nodeId: NodeId | RawEntityId | null | undefined
): NodePresentationSpec {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  if (nodeId === null || nodeId === undefined) return {}
  return runtime.world.getMergedNodePresentation(toNodeId(nodeId))
}

/** Returns merged widget presentation override for `(nodeId, widgetName)`. */
export function getEcsWidgetPresentation(
  nodeId: NodeId | RawEntityId | null | undefined,
  widgetName: string
): WidgetPresentationSpec | undefined {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  if (nodeId === null || nodeId === undefined || !widgetName) return undefined
  return runtime.world.getMergedWidgetPresentationFor(
    toNodeId(nodeId),
    widgetName
  )
}

/** Applies any registered widget presentation normalizer chain to `raw`. */
export function normalizeEcsWidgetValue(
  nodeId: NodeId | RawEntityId | null | undefined,
  widgetName: string,
  raw: WidgetValue
): WidgetValue {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  if (nodeId === null || nodeId === undefined || !widgetName) return raw
  const spec = runtime.world.getMergedWidgetPresentationFor(
    toNodeId(nodeId),
    widgetName
  )
  if (!spec?.normalize) return raw
  try {
    return spec.normalize(raw)
  } catch (error) {
    runtime.registries.reportError(
      'host',
      `widgetPresentation.normalize:${widgetName}`,
      error
    )
    return raw
  }
}

/** Returns slot decorations matching `(nodeId, direction, slotName)`. */
export function getEcsSlotDecorations(
  nodeId: NodeId | RawEntityId | null | undefined,
  direction: 'input' | 'output',
  slotName: string
): readonly SlotDecorationSpec[] {
  const presentation = getEcsNodePresentation(nodeId)
  const decorations = presentation.slotDecorations
  if (!decorations || decorations.length === 0) return []
  return decorations.filter(
    (dec) => dec.direction === direction && dec.name === slotName
  )
}

/** Returns the custom slot type color registered for `slotType`, if any. */
export function getEcsTypeColor(slotType: string): string | undefined {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  if (!slotType) return undefined
  return runtime.registries.getTypeColor(slotType)
}

/** Returns merged workspace app chrome (action bar, top bar badges, sidebar tabs). */
export function getEcsAppChrome(): MergedAppChrome {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  return runtime.world.getMergedAppChrome()
}

/** Returns ephemeral execution preview output for `nodeId`, if any. */
export function getEcsNodePreview(
  nodeId: NodeId | RawEntityId | null | undefined
): NodePreviewValue | undefined {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  if (nodeId === null || nodeId === undefined) return undefined
  return runtime.world.get(toNodeId(nodeId), NodePreview)
}

/** Returns ephemeral execution lifecycle state for `nodeId`, if any. */
export function getEcsNodeExecState(
  nodeId: NodeId | RawEntityId | null | undefined
): ExecStateValue | undefined {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  if (nodeId === null || nodeId === undefined) return undefined
  return runtime.world.get(toNodeId(nodeId), ExecState)
}

/** Returns ephemeral execution/presentation progress for `nodeId`, if any. */
export function getEcsNodeProgress(
  nodeId: NodeId | RawEntityId | null | undefined
): NodeProgressValue | undefined {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  if (nodeId === null || nodeId === undefined) return undefined
  return runtime.world.get(toNodeId(nodeId), NodeProgress)
}

/** Creates an interactive `SidebarTabContext` for mounting `SidebarTabSpec` views. */
export function createEcsSidebarTabContext(): SidebarTabContext {
  return getEcsExtensionRuntime().createSidebarTabContext()
}

// ---------------------------------------------------------------------------
// Widget Renderer & Attached Widget Lookups
// ---------------------------------------------------------------------------

/** Looks up a registered custom widget renderer by `widgetType`. */
export function getEcsWidgetRenderer(
  widgetType: string
): OwnedWidgetRenderer | undefined {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  if (!widgetType) return undefined
  return runtime.registries.getWidgetRenderer(widgetType)
}

/** Lists companion attached widgets registered for `nodeType` (or `*`). */
export function getEcsAttachedWidgetsForNode(
  nodeType: string
): readonly OwnedAttachedWidget[] {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  if (!nodeType) return []
  return runtime.registries.listAttachedWidgets(nodeType)
}

// ---------------------------------------------------------------------------
// Menus, Completions, Keybindings & Rules
// ---------------------------------------------------------------------------

export interface CollectEcsMenuContextInput {
  readonly nodeId?: NodeId | RawEntityId
  readonly selectedNodeIds?: readonly (NodeId | RawEntityId)[]
  readonly groupId?: GroupId | RawEntityId
}

/**
 * Collects sorted menu actions for `target`, automatically wiring action
 * execution to flush queued commands and dispatch referenced `CommandToken`s.
 */
export function collectEcsMenuActions(
  target: MenuTarget,
  context?: CollectEcsMenuContextInput
): readonly ResolvedEcsMenuAction[] {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value

  const cmdBuffer = new EcsCommandBuffer()
  const menuCtx: MenuContext = {
    world: runtime.world.createWorldReader(),
    cmd: cmdBuffer,
    nodeId:
      context?.nodeId !== undefined ? toNodeId(context.nodeId) : undefined,
    selectedNodeIds: (context?.selectedNodeIds ?? []).map(toNodeId),
    groupId:
      context?.groupId !== undefined ? toGroupId(context.groupId) : undefined
  }

  const actions = runtime.registries.collectMenuActions(target, menuCtx)

  return actions.map((action) => {
    const flushCommands = (label: string): void => {
      if (cmdBuffer.length > 0) {
        runtime.applyBufferedCommands(cmdBuffer, { label })
      }
    }

    let wrappedRun: (() => Promise<void>) | undefined
    if (action.run) {
      const originalRun = action.run
      wrappedRun = async () => {
        await originalRun()
        flushCommands(`ECS Menu: ${action.id}`)
      }
    } else if (action.command !== undefined) {
      const commandRef = action.command
      wrappedRun = async () => {
        await runtime.dispatchCommand(commandRef)
      }
    }

    const wrappedChildren = action.children?.map((child) => ({
      ...child,
      run: async () => {
        await child.run()
        flushCommands(`ECS Menu: ${action.id}/${child.id}`)
      }
    }))

    return {
      ...action,
      run: wrappedRun,
      children: wrappedChildren
    }
  })
}

/** Queries all matching ECS asset metadata providers and merges metadata deterministically. */
export async function queryEcsAssetMetadata(
  asset: AssetRef,
  opts?: { readonly signal?: AbortSignal }
): Promise<AssetMetadata | undefined> {
  const runtime = getEcsExtensionRuntime()
  return runtime.registries.queryAssetMetadata(
    asset,
    runtime.world.createWorldReader(),
    opts
  )
}

/** Queries all matching ECS completion providers, deduped and ranked by priority. */
export async function queryEcsCompletions(
  request: CompletionRequest,
  opts?: { readonly inputType?: string; readonly signal?: AbortSignal }
): Promise<readonly PrioritizedCompletionItem[]> {
  const runtime = getEcsExtensionRuntime()
  return runtime.registries.queryCompletions(
    request,
    runtime.world.createWorldReader(),
    opts
  )
}

/** Resolves and runs the winning editor text keybinding for `combo`. */
export function executeEcsTextKeybinding(
  combo: string,
  input: TextCommandInput,
  opts?: { readonly inputType?: string }
): TextCommandEdit | undefined {
  const runtime = getEcsExtensionRuntime()
  return runtime.registries.executeTextKeybinding(combo, input, {
    inputType: opts?.inputType,
    world: runtime.world.createWorldReader()
  })
}

export type ValidateEcsConnectionInput =
  | ConnectionValidationRequest
  | Omit<ConnectionValidationRequest, 'world'>

/** Runs all registered ECS connection validators (first veto wins). */
export function validateEcsConnection(
  request: ValidateEcsConnectionInput
): ConnectionValidationOutcome {
  const runtime = getEcsExtensionRuntime()
  const fullRequest: ConnectionValidationRequest =
    'world' in request
      ? request
      : {
          ...request,
          world: runtime.world.createWorldReader()
        }
  return runtime.registries.validateConnection(fullRequest)
}

// ---------------------------------------------------------------------------
// Drop, Import & Double-Click Dispatchers
// ---------------------------------------------------------------------------

export interface CanEcsDropPayload {
  readonly nodeType: string
  readonly file: { readonly name?: string; readonly type: string }
}

/** Checks whether any ECS drop handler accepts dropping `file` on `nodeType`. */
export function canEcsDropOnNode(payload: CanEcsDropPayload): boolean {
  const runtime = getEcsExtensionRuntime()
  void runtime.revision.value
  return runtime.registries.canDropOnNode(payload.nodeType, payload.file)
}

export interface DispatchEcsNodeDropPayload {
  readonly nodeId: NodeId | RawEntityId
  readonly nodeType: string
  readonly file: File
}

/** Dispatches a file drop on a node and flushes any queued ECS commands. */
export async function dispatchEcsNodeDrop(
  payload: DispatchEcsNodeDropPayload
): Promise<boolean> {
  const runtime = getEcsExtensionRuntime()
  const cmdBuffer = new EcsCommandBuffer()
  const claimed = await runtime.registries.dispatchNodeDrop({
    world: runtime.world.createWorldReader(),
    cmd: cmdBuffer,
    nodeId: toNodeId(payload.nodeId),
    nodeType: payload.nodeType,
    file: payload.file
  })
  if (cmdBuffer.length > 0) {
    runtime.applyBufferedCommands(cmdBuffer, { label: 'ECS Node Drop' })
  }
  return claimed
}

/** Runs registered workflow import handlers against a dropped/imported file payload. */
export async function tryEcsImportWorkflow(
  payload: WorkflowImportPayload
): Promise<WorkflowImportResult> {
  const runtime = getEcsExtensionRuntime()
  return runtime.registries.runImportHandlers(payload)
}

/** Dispatches a node double-click event and flushes any queued ECS commands. */
export async function dispatchEcsNodeDoubleClick(
  nodeId: NodeId | RawEntityId
): Promise<boolean> {
  const runtime = getEcsExtensionRuntime()
  const id = toNodeId(nodeId)
  const nodeType = runtime.world.get(id, NodeMeta)?.type ?? ''
  const cmdBuffer = new EcsCommandBuffer()
  const handled = await runtime.registries.dispatchNodeDoubleClick({
    world: runtime.world.createWorldReader(),
    cmd: cmdBuffer,
    nodeId: id,
    nodeType
  })
  if (cmdBuffer.length > 0) {
    runtime.applyBufferedCommands(cmdBuffer, { label: 'ECS Node Double Click' })
  }
  return handled
}

// ---------------------------------------------------------------------------
// Prompt Pipeline & Lifecycle Event Bridges
// ---------------------------------------------------------------------------

export type RunEcsPromptTransformInput =
  | PromptTransformInput
  | Omit<PromptTransformInput, 'world'>

/** Runs the staged ECS prompt transform pipeline (`prepare` -> `expand` -> `template`). */
export async function runEcsPromptTransforms(
  input: RunEcsPromptTransformInput,
  opts?: RunEcsPromptPipelineOptions
): Promise<EcsPromptPipelineResult> {
  const runtime = getEcsExtensionRuntime()
  const fullInput: PromptTransformInput =
    'world' in input
      ? input
      : {
          ...input,
          world: runtime.world.createWorldReader()
        }
  return runtime.runPromptPipeline(fullInput, opts)
}

/** Forwards a host execution lifecycle event into ECS `exec` systems and observers. */
export function notifyEcsExecutionEvent<K extends keyof ExecutionEventMap>(
  kind: K,
  payload: ExecutionEventMap[K]
): void {
  getEcsExtensionRuntime().dispatchExecutionEvent(kind, payload)
}

/** Forwards a generic backend WebSocket message into ECS `backend:message` observers. */
export function notifyEcsBackendMessage(event: string, data: unknown): void {
  getEcsExtensionRuntime().dispatchBackendMessage(event, data)
}

/** Notifies the ECS runtime that the host graph mutated (`local`, `remote`, or `load`). */
export function notifyEcsGraphChanged(source: EditSource = 'local'): void {
  getEcsExtensionRuntime().syncAndTick(source)
}

// ---------------------------------------------------------------------------
// Custom Widget & Companion Attached Widget Binding Factories
// ---------------------------------------------------------------------------

export interface EcsWidgetBindingHandle extends WidgetRendererBinding {
  readonly widgetType?: string
  dispatchAction<Payload>(
    action: ActionToken<Payload> | string,
    payload: Payload,
    opts?: { readonly coalesceKey?: string }
  ): void
  onCommit(
    listener: (next: WidgetValue, world: WorldReader) => void
  ): Unsubscribe
}

/**
 * Creates a live `WidgetRendererBinding` (plus `dispatchAction` / `onCommit`
 * conveniences) for mounting custom ECS widget renderers.
 */
export function createEcsWidgetBinding(
  nodeId: NodeId | RawEntityId,
  widgetName: string,
  widgetType?: string
): EcsWidgetBindingHandle {
  const runtime = getEcsExtensionRuntime()
  const id = toNodeId(nodeId)

  const readValue = (): WidgetValue => {
    const widgets = runtime.world.get(id, Widgets)
    if (widgets && Object.prototype.hasOwnProperty.call(widgets, widgetName)) {
      return widgets[widgetName]
    }
    if (widgetType) {
      const renderer = runtime.registries.getWidgetRenderer(widgetType)
      if (renderer?.contribution.defaultValue !== undefined) {
        return renderer.contribution.defaultValue
      }
    }
    return undefined
  }

  return {
    get docUid() {
      return runtime.world.docUid
    },
    nodeId: id,
    widgetName,
    widgetType,
    get options(): Readonly<Record<string, unknown>> {
      const meta = runtime.world.get(id, WidgetMeta)
      const entry = meta?.widgets.find((w) => w.name === widgetName)
      return entry?.options ?? {}
    },
    get theme(): ThemeTokens {
      return runtime.getThemeTokens()
    },
    getValue(): WidgetValue {
      return readValue()
    },
    getSiblingValue(siblingName: string): WidgetValue {
      return runtime.world.get(id, Widgets)?.[siblingName]
    },
    setValue(
      value: WidgetValue,
      opts?: { readonly coalesceKey?: string }
    ): void {
      const cmdBuffer = new EcsCommandBuffer()
      cmdBuffer.setWidgets(id, { [widgetName]: value }, opts)
      runtime.applyBufferedCommands(cmdBuffer, {
        label: `ECS Widget Edit: ${widgetName}`,
        coalesceKey: opts?.coalesceKey
      })
    },
    dispatch<Payload>(action: ActionToken<Payload>, payload: Payload): void {
      void runtime.dispatchAction(action, payload)
    },
    dispatchAction<Payload>(
      action: ActionToken<Payload> | string,
      payload: Payload,
      opts?: { readonly coalesceKey?: string }
    ): void {
      void runtime.dispatchAction(action, payload, opts)
    },
    onChange(listener: (next: WidgetValue) => void): Unsubscribe {
      let lastValue = readValue()
      return runtime.onWorldChange(() => {
        const next = readValue()
        if (!widgetValuesEqual(lastValue, next)) {
          lastValue = next
          listener(next)
        }
      })
    },
    onCommit(
      listener: (next: WidgetValue, world: WorldReader) => void
    ): Unsubscribe {
      return runtime.onWorldChange((world) => {
        listener(readValue(), world)
      })
    },
    onThemeChange(listener: (theme: ThemeTokens) => void): Unsubscribe {
      return runtime.onThemeChange(listener)
    }
  }
}

export interface EcsAttachedWidgetBindingHandle extends AttachedWidgetBinding {
  dispatchAction<Payload>(
    action: ActionToken<Payload> | string,
    payload: Payload,
    opts?: { readonly coalesceKey?: string }
  ): void
  onCommit(listener: (world: WorldReader) => void): Unsubscribe
}

/**
 * Creates a live `AttachedWidgetBinding` (plus `dispatchAction` / `onCommit`
 * conveniences) for mounting companion attached widgets on target nodes.
 */
export function createEcsAttachedWidgetBinding(
  nodeId: NodeId | RawEntityId,
  nodeType?: string
): EcsAttachedWidgetBindingHandle {
  const runtime = getEcsExtensionRuntime()
  const id = toNodeId(nodeId)

  return {
    get docUid() {
      return runtime.world.docUid
    },
    nodeId: id,
    get nodeType(): string {
      return nodeType ?? runtime.world.get(id, NodeMeta)?.type ?? ''
    },
    get theme(): ThemeTokens {
      return runtime.getThemeTokens()
    },
    getWidgetValue(widgetName: string): WidgetValue {
      return runtime.world.get(id, Widgets)?.[widgetName]
    },
    setWidgetValue(
      widgetName: string,
      value: WidgetValue,
      opts?: { readonly coalesceKey?: string }
    ): void {
      const cmdBuffer = new EcsCommandBuffer()
      cmdBuffer.setWidgets(id, { [widgetName]: value }, opts)
      runtime.applyBufferedCommands(cmdBuffer, {
        label: `ECS Attached Widget Edit: ${widgetName}`,
        coalesceKey: opts?.coalesceKey
      })
    },
    getComponent<T>(
      token: ComponentToken<T, boolean, 'node'>
    ): Readonly<T> | undefined {
      return runtime.world.get(id, token)
    },
    dispatch<Payload>(action: ActionToken<Payload>, payload: Payload): void {
      void runtime.dispatchAction(action, payload)
    },
    dispatchAction<Payload>(
      action: ActionToken<Payload> | string,
      payload: Payload,
      opts?: { readonly coalesceKey?: string }
    ): void {
      void runtime.dispatchAction(action, payload, opts)
    },
    onWorldChange(listener: (world: WorldReader) => void): Unsubscribe {
      return runtime.onWorldChange(listener)
    },
    onCommit(listener: (world: WorldReader) => void): Unsubscribe {
      return runtime.onWorldChange(listener)
    },
    onThemeChange(listener: (theme: ThemeTokens) => void): Unsubscribe {
      return runtime.onThemeChange(listener)
    }
  }
}
