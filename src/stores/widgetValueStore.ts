import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'

import { useWidgetComponents } from './widgetComponents'
import { useWidgetPreviewStore } from './widgetPreviewStore'

import { isUuidShapedSubgraphId } from '@/schemas/subgraphIdSchema'
import type { UUID } from '@/utils/uuid'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId, SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import {
  isWidgetId,
  parseWidgetId,
  widgetId as createWidgetId
} from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import type {
  WidgetState,
  WidgetStateInit
} from '@comfyorg/graph-model/widgetState'
import {
  applyLegacyHiddenWrite,
  deriveWidgetVisibility,
  setWidgetAdvanced,
  setWidgetHiddenInPanel
} from '@/types/widgetVisibility'
import type { WidgetVisibilityComponent } from '@/types/widgetVisibility'
import { isEqual } from 'es-toolkit'
import { emitGraphIntent } from '@/lib/litegraph/src/graphIntents'
import type {
  IBaseWidget,
  IWidgetOptions,
  WidgetSizing
} from '@comfyorg/graph-model/widgets'
import { coerceRestoredWidgetValue } from '@/lib/litegraph/src/utils/restoredWidgetValue'
import type { InputSpec as InputSpecV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import { pureRead } from '@/utils/pureRead'

interface ConvertedRestoredValue {
  nodeId: NodeId
  input: string
  stored: WidgetValue
}

interface WidgetPromotion {
  sourceWidgetId: WidgetId
  nodePath: readonly NodeId[]
}

/** A renderer the live widget demands over the one registered for its type. */
export type WidgetRenderer = 'dom' | 'legacy'

export interface WidgetRenderState {
  control?: WidgetId
  hasLayoutSize?: boolean
  isDOMWidget?: boolean
  promotion?: WidgetPromotion
  renderer?: WidgetRenderer
  sizing?: WidgetSizing
  spec?: InputSpecV2
  tooltip?: string
}

type WidgetControlTargets = ReadonlyMap<WidgetId, readonly WidgetId[]>

const NO_CONTROL_TARGETS: WidgetControlTargets = new Map()

interface WidgetRestorationState {
  positional: readonly WidgetValue[]
  named?: Readonly<Record<string, WidgetValue>>
  restoreNamed: boolean
}

interface WidgetEntity {
  state: WidgetState
  render: WidgetRenderState
  visibility: WidgetVisibilityComponent
}

function setNodeScoped<T>(
  graphMap: Map<UUID, Map<NodeId, T>>,
  graphId: UUID,
  nodeId: NodeId,
  value: T
): void {
  let nodeMap = graphMap.get(graphId)
  if (!nodeMap) {
    nodeMap = new Map()
    graphMap.set(graphId, nodeMap)
  }
  nodeMap.set(nodeId, value)
}

function clearNodeScoped<T>(
  graphMap: Map<UUID, Map<NodeId, T>>,
  graphId: UUID,
  nodeId: NodeId
): void {
  const nodeMap = graphMap.get(graphId)
  if (!nodeMap) return
  nodeMap.delete(nodeId)
  if (nodeMap.size === 0) graphMap.delete(graphId)
}

/**
 * Strips one or more leading `<subgraphUuid>:` scope prefixes (nested
 * subgraphs chain them), leaving the innermost local id.
 *
 * Only a genuine UUID segment counts as a scope prefix. A bare `NodeId` can
 * itself legally contain colons for reasons that have nothing to do with
 * subgraph scoping — e.g. `insert_workflow`'s remapped ids
 * (`insert:<opId>:root:node:<originalId>`, comfy-multi-player's `remap.ts`).
 * The old unconditional "strip to the last colon" collapsed such an id down
 * to its trailing segment, which is not how it was registered, so every
 * widget lookup keyed on it came back empty (PM-1580: agent-inserted nodes
 * materialize with correct positions/types/links but render with no
 * widgets). Stopping as soon as the next segment fails the UUID check keeps
 * the rest of a non-scoped id intact.
 */
export function stripGraphPrefix(scopedId: SerializedNodeId): NodeId | null {
  let rest = String(scopedId)
  let separatorIndex = rest.indexOf(':')
  while (
    separatorIndex !== -1 &&
    isUuidShapedSubgraphId(rest.slice(0, separatorIndex))
  ) {
    rest = rest.slice(separatorIndex + 1)
    separatorIndex = rest.indexOf(':')
  }
  return parseNodeId(rest)
}

function moveWidgetReferences(
  widgets: Iterable<WidgetEntity>,
  oldId: WidgetId,
  newId: WidgetId
): void {
  for (const { render } of widgets) {
    if (render.control === oldId) render.control = newId
    if (render.promotion?.sourceWidgetId === oldId) {
      render.promotion.sourceWidgetId = newId
    }
  }
}

export const useWidgetValueStore = defineStore('widgetValue', () => {
  const components = useWidgetComponents()
  const graphWidgets = ref(new Map<UUID, Map<WidgetId, WidgetEntity>>())
  const graphNodeWidgetOrders = ref(new Map<UUID, Map<NodeId, WidgetId[]>>())
  const convertedRestoredValues = new Map<string, ConvertedRestoredValue>()
  const graphWidgetRestorations = new Map<
    UUID,
    Map<NodeId, WidgetRestorationState>
  >()

  function observeValue<TValue extends WidgetValue>(
    state: WidgetState<TValue>,
    graphId: UUID
  ): void {
    let value = state.value
    Object.defineProperty(state, 'value', {
      configurable: true,
      enumerable: true,
      get: () => value,
      set: (nextValue: TValue) => {
        if (Object.is(value, nextValue)) return
        const oldValue = value
        value = nextValue
        const widgetId = createWidgetId(graphId, state.nodeId, state.name)
        if (getWidget(widgetId) !== state) return
        emitGraphIntent({
          type: 'set_widget',
          graphId,
          nodeId: state.nodeId,
          name: state.name,
          value,
          previous: oldValue
        })
      }
    })
  }

  function setNodeWidgetRestoration(
    graphId: UUID,
    nodeId: NodeId,
    restoration: WidgetRestorationState
  ): void {
    setNodeScoped(graphWidgetRestorations, graphId, nodeId, restoration)
  }

  function flushConvertedRestoredValues(): void {
    console.warn(
      'Converted saved widget values to their widget type. The workflow file still stores them with the wrong type.',
      [...convertedRestoredValues.values()]
    )
    convertedRestoredValues.clear()
  }

  function convertRestoredValue(
    graphId: UUID,
    nodeId: NodeId,
    widget: Pick<IBaseWidget, 'name' | 'type' | 'options'>,
    saved: WidgetValue
  ): WidgetValue {
    const value = coerceRestoredWidgetValue(widget, saved)
    if (value === saved) return value
    if (convertedRestoredValues.size === 0)
      queueMicrotask(flushConvertedRestoredValues)
    convertedRestoredValues.set(`${graphId}:${nodeId}:${widget.name}`, {
      nodeId,
      input: widget.name,
      stored: saved
    })
    return value
  }

  /** Returns the saved value for `widget`, converted to its value type. */
  function getRestoredWidgetValue(
    graphId: UUID,
    nodeId: NodeId,
    widget: Pick<IBaseWidget, 'name' | 'type' | 'options'>,
    positionalIndex: number
  ): { value: WidgetValue } | undefined {
    const restoration = graphWidgetRestorations.get(graphId)?.get(nodeId)
    if (!restoration) return
    if (restoration.restoreNamed && restoration.named) {
      if (!Object.hasOwn(restoration.named, widget.name)) return
      return {
        value: convertRestoredValue(
          graphId,
          nodeId,
          widget,
          restoration.named[widget.name]
        )
      }
    }
    if (positionalIndex >= restoration.positional.length) return
    return {
      value: convertRestoredValue(
        graphId,
        nodeId,
        widget,
        restoration.positional[positionalIndex]
      )
    }
  }

  function clearNodeWidgetRestoration(graphId: UUID, nodeId: NodeId): void {
    clearNodeScoped(graphWidgetRestorations, graphId, nodeId)
  }

  function getGraphWidgets(graphId: UUID): Map<WidgetId, WidgetEntity> {
    const widgets = graphWidgets.value.get(graphId)
    if (widgets) return widgets

    const nextWidgets = reactive(new Map<WidgetId, WidgetEntity>())
    graphWidgets.value.set(graphId, nextWidgets)
    return nextWidgets
  }

  function findGraphWidgets(
    graphId: UUID
  ): Map<WidgetId, WidgetEntity> | undefined {
    return graphWidgets.value.get(graphId)
  }

  function getGraphNodeWidgetOrders(graphId: UUID): Map<NodeId, WidgetId[]> {
    const widgetOrders = graphNodeWidgetOrders.value.get(graphId)
    if (widgetOrders) return widgetOrders

    const nextWidgetOrders = reactive(new Map<NodeId, WidgetId[]>())
    graphNodeWidgetOrders.value.set(graphId, nextWidgetOrders)
    return nextWidgetOrders
  }

  function getNodeWidgetOrder(graphId: UUID, nodeId: NodeId): WidgetId[] {
    const graphOrders = getGraphNodeWidgetOrders(graphId)
    const order = graphOrders.get(nodeId)
    if (order) return order

    const nextOrder = reactive<WidgetId[]>([])
    graphOrders.set(nodeId, nextOrder)
    return nextOrder
  }

  function appendNodeWidgetOrder(widgetId: WidgetId): void {
    const { graphId, nodeId } = parseWidgetId(widgetId)
    const order = getNodeWidgetOrder(graphId, nodeId)
    if (!order.includes(widgetId)) order.push(widgetId)
  }

  function removeNodeWidgetOrder(widgetId: WidgetId): void {
    const { graphId, nodeId } = parseWidgetId(widgetId)
    const graphOrders = graphNodeWidgetOrders.value.get(graphId)
    if (!graphOrders) return
    const order = graphOrders.get(nodeId)
    if (!order) return

    const index = order.indexOf(widgetId)
    if (index !== -1) order.splice(index, 1)
    if (order.length === 0) graphOrders.delete(nodeId)
  }

  /**
   * @returns The existing state for the same widget type, replacement state
   * for a different type, or `undefined` for an invalid widget ID.
   */
  function registerWidget<
    TValue extends WidgetValue = WidgetValue,
    TType extends string = string,
    TOptions extends IWidgetOptions = IWidgetOptions
  >(
    widgetId: WidgetId,
    init: WidgetStateInit<TValue, TType, TOptions>,
    renderState?: WidgetRenderState,
    visibility?: WidgetVisibilityComponent
  ): WidgetState<TValue, TType, TOptions> | undefined
  // fallow-ignore-next-line complexity -- existing overload implementation moved upward after this PR removes obsolete mutation-context bookkeeping.
  function registerWidget(
    widgetId: WidgetId,
    init: WidgetStateInit,
    renderState: WidgetRenderState = {},
    visibility: WidgetVisibilityComponent = deriveWidgetVisibility({
      type: init.type,
      options: init.options
    })
  ): WidgetState | undefined {
    if (!isWidgetId(widgetId)) {
      console.warn(
        'widgetValueStore.registerWidget: ignoring un-keyable widget id',
        widgetId
      )
      return undefined
    }

    const { graphId, nodeId, name: storageName } = parseWidgetId(widgetId)
    const widgets = getGraphWidgets(graphId)
    const existing = widgets.get(widgetId)
    if (existing && existing.state.type === init.type) {
      Object.assign(existing.state, {
        ...init,
        name: init.name ?? storageName,
        nodeId,
        value: existing.state.value,
        y: init.y ?? existing.state.y
      })
      Object.assign(existing.render, renderState)
      Object.assign(existing.visibility.surfaces, visibility.surfaces)
      existing.visibility.suppression.byExtension =
        visibility.suppression.byExtension
      appendNodeWidgetOrder(widgetId)
      return existing.state
    }

    if (existing) components.remove(widgetId)
    const state: WidgetState = {
      ...init,
      nodeId,
      name: init.name ?? storageName,
      y: init.y ?? 0
    }
    widgets.set(widgetId, {
      state,
      render: { ...renderState },
      visibility: {
        surfaces: { ...visibility.surfaces },
        suppression: { ...visibility.suppression }
      }
    })
    appendNodeWidgetOrder(widgetId)
    const registered = widgets.get(widgetId)?.state
    if (registered) observeValue(registered, graphId)
    return registered
  }

  function getWidget(widgetId: WidgetId): WidgetState | undefined {
    if (!isWidgetId(widgetId)) return undefined

    const { graphId } = parseWidgetId(widgetId)
    return graphWidgets.value.get(graphId)?.get(widgetId)?.state
  }

  function getWidgetRenderState(
    widgetId: WidgetId
  ): WidgetRenderState | undefined {
    if (!isWidgetId(widgetId)) return undefined

    const { graphId } = parseWidgetId(widgetId)
    return graphWidgets.value.get(graphId)?.get(widgetId)?.render
  }

  function isOnItsNode(widgetId: WidgetId): boolean {
    const { graphId, nodeId } = parseWidgetId(widgetId)
    const order = graphNodeWidgetOrders.value.get(graphId)?.get(nodeId)
    return order?.includes(widgetId) ?? false
  }

  /**
   * The control widget that drives a widget, through any subgraph promotion.
   * A control or promotion source its node removed from its widgets drives
   * nothing.
   */
  function getWidgetControl(widgetId: WidgetId): WidgetId | undefined {
    const render = getWidgetRenderState(widgetId)
    if (!render) return undefined
    const sourceWidgetId = render.promotion?.sourceWidgetId
    if (sourceWidgetId && !isOnItsNode(sourceWidgetId)) return undefined
    const controlId = sourceWidgetId
      ? getWidgetRenderState(sourceWidgetId)?.control
      : render.control
    return controlId && isOnItsNode(controlId) ? controlId : undefined
  }

  const controlTargets = computed(() => {
    const byGraph = new Map<UUID, Map<WidgetId, WidgetId[]>>()
    for (const [graphId, widgets] of graphWidgets.value) {
      const targets = new Map<WidgetId, WidgetId[]>()
      for (const targetId of widgets.keys()) {
        const controlId = isOnItsNode(targetId) && getWidgetControl(targetId)
        if (!controlId) continue
        targets.set(controlId, [...(targets.get(controlId) ?? []), targetId])
      }
      byGraph.set(graphId, targets)
    }
    return byGraph
  })

  /** The widgets each control widget in a root graph drives, keyed by control. */
  function getWidgetControls(graphId: UUID): WidgetControlTargets {
    return controlTargets.value.get(graphId) ?? NO_CONTROL_TARGETS
  }

  /** Writes the given render facts for a widget, skipping the write when none changed. */
  function setWidgetRenderFacts(
    widgetId: WidgetId,
    facts: Partial<WidgetRenderState>
  ): void {
    const render = getWidgetRenderState(widgetId)
    if (!render) return
    const changed = Object.entries(facts).some(
      ([key, value]) => !isEqual(Reflect.get(render, key), value)
    )
    if (changed) Object.assign(render, facts)
  }

  function getWidgetVisibility(
    widgetId: WidgetId
  ): WidgetVisibilityComponent | undefined {
    if (!isWidgetId(widgetId)) return undefined

    const { graphId } = parseWidgetId(widgetId)
    return graphWidgets.value.get(graphId)?.get(widgetId)?.visibility
  }

  function setValue(widgetId: WidgetId, value: WidgetState['value']): boolean {
    const state = getWidget(widgetId)
    if (!state) return false
    state.value = value
    return true
  }

  /** Sets a widget to a saved value, converted to the widget's value type. */
  function restoreValue(widgetId: WidgetId, saved: WidgetValue): boolean {
    const state = getWidget(widgetId)
    if (!state) return false
    const { graphId, nodeId } = parseWidgetId(widgetId)
    state.value = convertRestoredValue(graphId, nodeId, state, saved)
    return true
  }

  /**
   * Announces a newly created widget's current value as a `set_widget`
   * intent. Registration alone announces nothing, so a widget a local edit
   * creates (a new DynamicGroup row) would otherwise reach the document only
   * if its value later changes.
   */
  function announceValue(widgetId: WidgetId): void {
    const state = getWidget(widgetId)
    if (!state) return
    emitGraphIntent({
      type: 'set_widget',
      graphId: parseWidgetId(widgetId).graphId,
      nodeId: state.nodeId,
      name: state.name,
      value: state.value ?? null,
      previous: undefined
    })
  }

  function setLabel(widgetId: WidgetId, label: string): boolean {
    const state = getWidget(widgetId)
    if (!state) return false
    state.label = label
    return true
  }

  function setOptions(
    widgetId: WidgetId,
    options: WidgetState['options']
  ): boolean {
    const state = getWidget(widgetId)
    if (!state) return false
    const visibility = getWidgetVisibility(widgetId)
    const hidden = state.options.hidden
    state.options = options
    if (hidden !== undefined) state.options.hidden = hidden
    if (visibility) {
      const nextVisibility = deriveWidgetVisibility({
        type: state.type,
        advanced: visibility.surfaces.canvas === 'advanced',
        options: state.options
      })
      Object.assign(visibility.surfaces, nextVisibility.surfaces)
      visibility.suppression.byExtension =
        nextVisibility.suppression.byExtension
    }
    return true
  }

  function updateOptions(
    widgetId: WidgetId,
    options: Partial<WidgetState['options']>
  ): boolean {
    const state = getWidget(widgetId)
    if (!state) return false
    const visibility = getWidgetVisibility(widgetId)
    if (visibility) {
      if (options.hidden !== undefined) {
        applyLegacyHiddenWrite(visibility, options.hidden)
      }
      if (options.hideInPanel !== undefined) {
        setWidgetHiddenInPanel(visibility, options.hideInPanel)
      }
      if (options.advanced !== undefined) {
        setWidgetAdvanced(visibility, options.advanced, ['vueNode', 'panel'])
      }
    }
    state.options = { ...state.options, ...options }
    return true
  }

  function releaseWidget(widgetId: WidgetId): boolean {
    if (!isWidgetId(widgetId)) return false

    const { graphId } = parseWidgetId(widgetId)
    removeNodeWidgetOrder(widgetId)
    return graphWidgets.value.get(graphId)?.delete(widgetId) ?? false
  }

  function deleteWidget(widgetId: WidgetId): boolean {
    if (!isWidgetId(widgetId)) return false

    components.remove(widgetId)
    return releaseWidget(widgetId)
  }

  function renameWidget(
    oldId: WidgetId,
    newId: WidgetId
  ): WidgetState | undefined {
    if (!isWidgetId(oldId) || !isWidgetId(newId)) return undefined
    if (oldId === newId) return getWidget(oldId)

    const previous = parseWidgetId(oldId)
    const next = parseWidgetId(newId)
    if (previous.graphId !== next.graphId || previous.nodeId !== next.nodeId) {
      return undefined
    }

    const { graphId, nodeId, name } = next
    const widgets = findGraphWidgets(graphId)
    if (!widgets) return undefined
    const entity = widgets.get(oldId)
    if (!entity || widgets.has(newId)) return undefined

    const order = graphNodeWidgetOrders.value.get(graphId)?.get(nodeId)
    if (!order) return undefined
    const index = order.indexOf(oldId)

    widgets.delete(oldId)
    entity.state.name = name
    widgets.set(newId, entity)
    moveWidgetReferences(widgets.values(), oldId, newId)
    components.move(oldId, newId)
    if (index === -1) order.push(newId)
    else order.splice(index, 1, newId)

    return entity.state
  }

  function getNodeWidgets(graphId: UUID, localNodeId: NodeId): WidgetState[] {
    return getNodeWidgetIds(graphId, localNodeId).flatMap((id) => {
      const state = getWidget(id)
      return state ? [state] : []
    })
  }

  /**
   * Merges a requested widget order against the ids already tracked for the
   * node: the request is filtered to tracked ids, then any tracked id the
   * request omitted is appended. Tracked ids are never dropped here — only
   * {@link removeNodeWidgetOrder} removes an id from the order.
   */
  function reconcileNodeWidgetOrder(
    graphId: UUID,
    localNodeId: NodeId,
    orderedWidgetIds: readonly WidgetId[]
  ): WidgetId[] {
    const currentOrder = getNodeWidgetIds(graphId, localNodeId)
    const currentIds = new Set(currentOrder)
    const nextOrder = orderedWidgetIds.filter((id) => currentIds.has(id))
    const nextIds = new Set(nextOrder)
    return [...nextOrder, ...currentOrder.filter((id) => !nextIds.has(id))]
  }

  function getNodeWidgetIds(graphId: UUID, localNodeId: NodeId): WidgetId[] {
    return [
      ...(graphNodeWidgetOrders.value.get(graphId)?.get(localNodeId) ?? [])
    ]
  }

  function setNodeWidgetOrder(
    graphId: UUID,
    localNodeId: NodeId,
    orderedWidgetIds: readonly WidgetId[]
  ): void {
    const nextOrder = reconcileNodeWidgetOrder(
      graphId,
      localNodeId,
      orderedWidgetIds
    )
    const order = getNodeWidgetOrder(graphId, localNodeId)
    order.splice(0, order.length, ...nextOrder)
  }

  function replaceNodeWidgetOrder(
    graphId: UUID,
    localNodeId: NodeId,
    orderedWidgetIds: readonly WidgetId[]
  ): void {
    const widgets = findGraphWidgets(graphId)
    const nextOrder = orderedWidgetIds.filter(
      (id) => widgets?.get(id)?.state.nodeId === localNodeId
    )
    const graphOrders = getGraphNodeWidgetOrders(graphId)
    const order = graphOrders.get(localNodeId)

    if (nextOrder.length === 0) {
      graphOrders.delete(localNodeId)
    } else if (order) {
      order.splice(0, order.length, ...nextOrder)
    } else {
      graphOrders.set(localNodeId, reactive([...nextOrder]))
    }
  }

  function releaseNodeWidgets(
    graphId: UUID,
    localNodeId: NodeId,
    { discardValues }: { discardValues: boolean }
  ): void {
    if (discardValues) components.clearNode(graphId, localNodeId)
    const graphOrders = graphNodeWidgetOrders.value.get(graphId)
    if (!graphOrders) return

    const order = graphOrders.get(localNodeId)
    if (!order) return

    if (discardValues) {
      for (const widgetId of order) {
        graphWidgets.value.get(graphId)?.delete(widgetId)
      }
    }
    graphOrders.delete(localNodeId)
  }

  function clearNode(graphId: UUID, nodeId: NodeId): void {
    components.clearNode(graphId, nodeId)
    useWidgetPreviewStore().clearNode(graphId, nodeId)
    graphWidgetRestorations.get(graphId)?.delete(nodeId)
    const widgets = graphWidgets.value.get(graphId)
    if (widgets) {
      for (const [id, entity] of widgets) {
        if (entity.state.nodeId !== nodeId) continue
        widgets.delete(id)
      }
      if (widgets.size === 0) graphWidgets.value.delete(graphId)
    }

    const widgetOrders = graphNodeWidgetOrders.value.get(graphId)
    widgetOrders?.delete(nodeId)
    if (widgetOrders?.size === 0) graphNodeWidgetOrders.value.delete(graphId)
  }

  function clearGraph(graphId: UUID): void {
    components.clearGraph(graphId)
    useWidgetPreviewStore().clearGraph(graphId)
    graphWidgets.value.delete(graphId)
    graphNodeWidgetOrders.value.delete(graphId)
    graphWidgetRestorations.delete(graphId)
  }

  return {
    registerWidget,
    setNodeWidgetRestoration,
    clearNodeWidgetRestoration,
    getRestoredWidgetValue,
    getWidget: pureRead(getWidget),
    getWidgetRenderState: pureRead(getWidgetRenderState),
    getWidgetControl: pureRead(getWidgetControl),
    getWidgetControls: pureRead(getWidgetControls),
    setWidgetRenderFacts,
    getWidgetVisibility: pureRead(getWidgetVisibility),
    setValue,
    restoreValue,
    announceValue,
    setLabel,
    setOptions,
    updateOptions,
    releaseWidget,
    deleteWidget,
    renameWidget,
    getNodeWidgets,
    getNodeWidgetIds,
    setNodeWidgetOrder,
    replaceNodeWidgetOrder,
    removeNodeWidgetOrder,
    releaseNodeWidgets,
    clearNode,
    clearGraph
  }
})
