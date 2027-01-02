import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'
import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import type { ComboInputSpec, InputSpec } from '@comfyorg/object-info-parser'
import {
  zAutogrowOptions,
  zDynamicComboInputSpec,
  zMatchTypeOptions,
} from '@comfyorg/object-info-parser'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import type { InputSpec as InputSpecV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import { range, remove } from 'es-toolkit'
import { shallowReactive } from 'vue'

import { assert } from '@/base/assert'
import { useChainCallback } from '@/composables/functional/useChainCallback'
import { useLitegraphServiceAccess } from '@/core/graph/litegraphServiceAccess'
import {
  claimOutputNames,
  followOutputMoves,
  readOutputNames,
} from '@/core/graph/namedOutputs/namedOutputs'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { realignInputLinkSlots } from '@/lib/litegraph/src/linkDeduplication'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import {
  captureInputLayout,
  inputLink,
  replaceNodeInputs,
} from '@/lib/litegraph/src/node/slotLinks'
import type { InputLayoutSnapshot } from '@/lib/litegraph/src/node/slotLinks'
import { nodeDefinition } from '@/lib/litegraph/src/nodeConstruction'
import { isSubgraphInput } from '@/lib/litegraph/src/subgraph/subgraphTypeGuards'
import { commonType } from '@/lib/litegraph/src/utils/type'
import {
  getWidgetIds,
  resolveNodeRootGraphId,
} from '@/lib/litegraph/src/utils/widget'
import { useApp } from '@/scripts/appInstance'
import { useLinkStore } from '@/stores/linkStore'
import { useWidgetComponents } from '@/stores/widgetComponents'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { ComfyApp } from '@/types/comfy'
import { findLastIndex } from '@/utils/arrayUtil'

import { dynamicGroupWidget } from './dynamicGroupWidget'

type MatchTypeNode = LGraphNode &
  Pick<Required<LGraphNode>, 'onConnectionsChange'> & {
    comfyDynamic: { matchType: Record<string, Record<string, string>> }
  }
type AutogrowNode = LGraphNode &
  Pick<Required<LGraphNode>, 'onConnectionsChange' | 'widgets'> & {
    comfyDynamic: {
      autogrow: Record<
        string,
        {
          min: number
          max: number
          inputSpecs: InputSpecV2[]
          prefix?: string
          names?: string[]
          inputSpec: InputSpecV2
        }
      >
    }
  }

type DynamicComboNode = LGraphNode & {
  comfyDynamic: {
    dynamicCombo: Record<
      string,
      { inputSpec: InputSpec; sync(): void; hasLinkedChildren(): boolean }
    >
  }
}

function commitMutatedInputs(
  node: LGraphNode,
  previous: InputLayoutSnapshot,
  assignments: ReadonlyMap<INodeInputSlot, LLink>,
) {
  const finalInputs = [...node.inputs]
  node.inputs.splice(0, node.inputs.length, ...previous.inputs)
  return replaceNodeInputs(node, previous, finalInputs, assignments)
}

function notifyRelinked(
  node: LGraphNode,
  relinked: readonly { input: INodeInputSlot; link: LLink }[],
) {
  for (const { input, link } of relinked) {
    const slot = node.inputs.indexOf(input)
    if (slot !== -1)
      node.onConnectionsChange?.(LiteGraph.INPUT, slot, true, link, input)
  }
}

function carryLinks(
  node: LGraphNode,
  removedInputs: INodeInputSlot[],
  inputLinks: Map<INodeInputSlot, LLink>,
) {
  for (const input of removedInputs) {
    const replacement = node.inputs.find((item) => item.name === input.name)
    const link = inputLinks.get(input)
    if (replacement && link) inputLinks.set(replacement, link)
  }
}

function withLinkedWidgets(
  node: LGraphNode,
  widgets: readonly IBaseWidget[],
): IBaseWidget[] {
  const owned = new Set<IBaseWidget>()
  for (const widget of widgets) {
    owned.add(widget)
    for (const linked of widget.linkedWidgets ?? []) owned.add(linked)
  }
  return (node.widgets ?? []).filter((widget) => owned.has(widget))
}

function getWidgetName(widget: IBaseWidget) {
  return widget.name
}

const LINKED_WIDGET_KEY = '\u0000linked:'

function linkedWidgetKey(owner: IBaseWidget, index: number): string {
  return `${owner.name}${LINKED_WIDGET_KEY}${index}`
}

function isLinkedWidgetKey(key: string): boolean {
  return key.includes(LINKED_WIDGET_KEY)
}

function syncNodeWidgetOrder(node: LGraphNode) {
  const graphId = resolveNodeRootGraphId(node)
  if (!graphId || !node.widgets) return
  useWidgetValueStore().setNodeWidgetOrder(
    graphId,
    node.id,
    getWidgetIds(node.widgets),
  )
}

function dynamicComboWidget(
  node: LGraphNode,
  inputName: string,
  untypedInputData: InputSpec,
  appArg: ComfyApp,
  widgetName?: string,
) {
  const { addNodeInput } = useLitegraphServiceAccess()
  const parseResult = zDynamicComboInputSpec.safeParse(untypedInputData)
  if (!parseResult.success) throw new Error('invalid DynamicCombo spec')
  const inputData = parseResult.data
  const options = Object.fromEntries(
    inputData[1].options.map(({ key, inputs }) => [key, inputs]),
  )
  const subSpec: ComboInputSpec = [Object.keys(options), {}]
  const result = useApp().widgets.COMBO(
    node,
    inputName,
    subSpec,
    appArg,
    widgetName,
  )
  assert(
    result && 'widget' in result && result.widget,
    'COMBO widget constructor returned no widget',
  )
  const { widget, minWidth, minHeight } = result
  const removedWidgetValues = new Map<
    string | undefined,
    Map<string, { type: string; value: WidgetValue }>
  >()
  let activeOption = widget.value as string | undefined
  function isInGroup(e: { name: string }): boolean {
    return e.name.startsWith(inputName + '.')
  }
  function hasLinkedChildren(): boolean {
    return node.inputs.some(
      (input, slot) => isInGroup(input) && node.isInputConnected(slot),
    )
  }
  function ownsChildren(): boolean {
    return !widget.connectionSuppressed || hasLinkedChildren()
  }
  function declaresChildren(value: string | undefined): boolean {
    const spec = value === undefined ? undefined : options[value]
    return Object.keys({ ...spec?.required, ...spec?.optional }).length > 0
  }
  function restoreRemovedValues(
    value: string | undefined,
    addedWidgets: IBaseWidget[],
  ) {
    const widgetNames = addedWidgets.filter(isInGroup).map(getWidgetName)
    const widgets = node.widgets
    if (!widgets) return
    const graphId = resolveNodeRootGraphId(node)
    const removedValues = removedWidgetValues.get(value)
    const names = new Set(widgetNames)
    for (const name of removedValues?.keys() ?? [])
      if (!isLinkedWidgetKey(name)) names.add(name)
    for (const name of names) {
      const addedWidget = widgets.find((widget) => widget.name === name)
      if (!addedWidget) continue
      const removed = removedValues?.get(name)
      const positionalIndex = widgets
        .filter((widget) => widget.serialize !== false)
        .indexOf(addedWidget)
      const restored =
        graphId && positionalIndex >= 0
          ? useWidgetValueStore().getRestoredWidgetValue(
              graphId,
              node.id,
              addedWidget,
              positionalIndex,
            )
          : undefined
      if (restored) addedWidget.value = restored.value
      else if (removed?.type === addedWidget.type)
        addedWidget.value = removed.value
    }
    for (const owner of widgets.filter(isInGroup))
      owner.linkedWidgets?.forEach((linked, index) => {
        const removed = removedValues?.get(linkedWidgetKey(owner, index))
        if (removed?.type === linked.type) linked.value = removed.value
      })
  }
  function addOptionInputs(spec: (typeof options)[string] | undefined) {
    const inputTypes: [Record<string, InputSpec> | undefined, boolean][] = [
      [spec?.required, false],
      [spec?.optional, true],
    ]
    for (const [inputs, isOptional] of inputTypes)
      for (const [key, inputSpec] of Object.entries(inputs ?? {})) {
        const name = `${widget.name}.${key}`
        const specToAdd = transformInputSpecV1ToV2(inputSpec, {
          name,
          isOptional,
        })
        specToAdd.display_name = key
        addNodeInput(node, specToAdd)
      }
  }
  function placeAddedInputs(start: number, hasAddedWidgets: boolean) {
    const socket = node.inputs.findIndex((i) => i.name === widget.name)
    if (socket === -1 && node.inputs.length > start && !hasAddedWidgets)
      throw new Error('Failed to find input socket for ' + widget.name)
    const added = node.inputs.splice(start).map((input) => {
      const existing = node.inputs.findIndex((i) => i.name === input.name)
      return existing === -1 ? input : node.inputs.splice(existing, 1)[0]
    })
    node.inputs.splice(socket + 1 || node.inputs.length, 0, ...added)
  }
  const updateWidgets = (value?: string) => {
    if (!node.widgets) throw new Error('Not Reachable')
    const newSpec = value && ownsChildren() ? options[value] : undefined
    const optionValues = removedWidgetValues.get(activeOption) ?? new Map()
    removedWidgetValues.set(activeOption, optionValues)
    activeOption = value

    const previous = captureInputLayout(node)
    const inputLinks = new Map(previous.links)
    const removedInputs = remove(node.inputs, isInGroup)
    const children = node.widgets.filter(isInGroup)
    for (const child of children)
      child.linkedWidgets?.forEach((linked, index) =>
        optionValues.set(linkedWidgetKey(child, index), {
          type: linked.type,
          value: linked.value,
        }),
      )
    for (const child of withLinkedWidgets(node, children)) {
      if (isInGroup(child))
        optionValues.set(child.name, { type: child.type, value: child.value })
      const restoreComponents = child.widgetId
        ? useWidgetComponents().keep(child.widgetId)
        : undefined
      node.removeWidget(child)
      restoreComponents?.()
    }
    forgetDynamicChildren(node, inputName)

    const insertionPoint = node.widgets.indexOf(widget) + 1
    if (insertionPoint === 0)
      throw new Error("Dynamic widget doesn't exist on node")
    const startingWidgets = new Set(node.widgets)
    const startingInputLength = node.inputs.length
    addOptionInputs(newSpec)

    const addedWidgets = remove(node.widgets, (w) => !startingWidgets.has(w))
    node.widgets.splice(insertionPoint, 0, ...addedWidgets)
    syncNodeWidgetOrder(node)
    placeAddedInputs(startingInputLength, addedWidgets.length > 0)
    if (useApp().configuringGraph) {
      growAutogrowGroupsToCover(
        node,
        removedInputs.filter((input) => inputLinks.has(input)),
        inputLinks,
      )
    }
    carryLinks(node, removedInputs, inputLinks)

    const result = commitMutatedInputs(node, previous, inputLinks)
    if (!result.ok) return
    notifyRelinked(node, result.replacements)
    restoreRemovedValues(value, addedWidgets)
    if (!node.graph) return
    node._setConcreteSlots()
    node.arrange()
    node.graph.setDirtyCanvas(true, true)
  }
  widget.callback = useChainCallback(widget.callback, () => refitHeight(node))
  let widgetValue = widget.value
  const getState = () => {
    const graphId = resolveNodeRootGraphId(node)
    if (!graphId) return undefined
    return useWidgetValueStore().getWidget(
      widgetId(graphId, node.id, widget.name),
    )
  }
  Object.defineProperty(widget, 'value', {
    get() {
      return getState()?.value ?? widgetValue
    },
    set(value) {
      const state = getState()
      if (state) state.value = value
      widgetValue = value
      updateWidgets(value)
    },
  })
  widget.value = widgetValue
  withComfyDynamicCombo(node)
  node.comfyDynamic.dynamicCombo[widget.name] = {
    inputSpec: untypedInputData,
    sync() {
      const hasChildren =
        node.inputs.some(isInGroup) || !!node.widgets?.some(isInGroup)
      if (ownsChildren() === hasChildren) return
      if (!hasChildren && !declaresChildren(activeOption)) return
      updateWidgets(activeOption)
      refitHeight(node)
    },
    hasLinkedChildren,
  }
  return { widget, minWidth, minHeight }
}

function refitHeight(node: LGraphNode) {
  node.size = [node.size[0], node.computeSize([...node.size])[1]]
  node.graph?.setDirtyCanvas(true, true)
}

function hasDynamicCombos(node: LGraphNode): node is DynamicComboNode {
  return !!node.comfyDynamic?.dynamicCombo
}

function withComfyDynamicCombo(
  node: LGraphNode,
): asserts node is DynamicComboNode {
  if (hasDynamicCombos(node)) return
  node.comfyDynamic ??= {}
  const combos: DynamicComboNode['comfyDynamic']['dynamicCombo'] = {}
  node.comfyDynamic.dynamicCombo = combos

  const originalOnConnectInput = node.onConnectInput
  node.onConnectInput = function (slot: number, ...args) {
    const name = this.inputs.at(slot)?.widget?.name
    const isCombo = !!name && Object.hasOwn(combos, name)
    if (isCombo && !isSubgraphInput(args[1])) return false
    if (originalOnConnectInput?.apply(this, [slot, ...args]) === false)
      return false
    if (isCombo) {
      for (const [i, input] of this.inputs.entries())
        if (input.name.startsWith(name + '.') && this.isInputConnected(i))
          this.disconnectInput(i)
    }
    return true
  }

  node.onAfterGraphConfigured = useChainCallback(
    node.onAfterGraphConfigured,
    () => {
      for (const name of Object.keys(combos))
        if (Object.hasOwn(combos, name)) combos[name].sync()
    },
  )
  node.onConnectionsChange = useChainCallback(
    node.onConnectionsChange,
    function (this: LGraphNode, contype: ISlotType, slot: number) {
      const name = this.inputs.at(slot)?.widget?.name
      if (contype !== LiteGraph.INPUT || !name || useApp().configuringGraph)
        return
      if (Object.hasOwn(combos, name)) combos[name].sync()
    },
  )
}

export const dynamicWidgets = {
  COMFY_DYNAMICCOMBO_V3: dynamicComboWidget,
  COMFY_DYNAMICGROUP_V3: dynamicGroupWidget,
}
const dynamicInputs: Record<
  string,
  (node: LGraphNode, inputSpec: InputSpecV2) => void
> = {
  COMFY_AUTOGROW_V3: applyAutogrow,
  COMFY_MATCHTYPE_V3: applyMatchType,
}

export function applyDynamicInputs(
  node: LGraphNode,
  inputSpec: InputSpecV2,
): boolean {
  if (!(inputSpec.type in dynamicInputs)) return false
  //TODO: move parsing/validation of inputSpec here?
  dynamicInputs[inputSpec.type](node, inputSpec)
  return true
}

function changeOutputType(
  node: LGraphNode,
  slot: number,
  combinedType: ISlotType,
) {
  const output = node.outputs[slot]
  if (output.type === combinedType) return
  const previousNames = node.graph ? readOutputNames(node.graph, node) : []
  output.type = combinedType

  if (!node.graph) return
  followOutputMoves(node.graph, node, previousNames, [...node.outputs.keys()])
  claimOutputNames(node.graph, node)
  const topologies = useLinkStore().getOutputSlotLinks(
    graphScopeOf(node.graph),
    node.id,
    slot,
  )
  for (const topology of topologies) {
    const link = node.graph.getLink(topology.id)
    if (!link) continue
    const { input, inputNode, subgraphOutput } = link.resolve(node.graph)
    const inputType = (input ?? subgraphOutput)?.type
    if (!inputType) continue
    const keep = LiteGraph.isValidConnection(combinedType, inputType)
    if (!keep && subgraphOutput) subgraphOutput.disconnect()
    else if (!keep && inputNode) inputNode.disconnectInput(link.target_slot)
    if (input && inputNode?.onConnectionsChange)
      inputNode.onConnectionsChange(
        LiteGraph.INPUT,
        link.target_slot,
        keep,
        link,
        input,
      )
  }
}

function withComfyMatchType(node: LGraphNode): asserts node is MatchTypeNode {
  if (node.comfyDynamic?.matchType) return
  node.comfyDynamic ??= {}
  node.comfyDynamic.matchType = {}

  const outputGroups = nodeDefinition(node)?.output_matchtypes
  node.onConnectionsChange = useChainCallback(
    node.onConnectionsChange,
    function (
      this: MatchTypeNode,
      contype: ISlotType,
      slot: number,
      iscon: boolean,
      linf: LLink | null | undefined,
    ) {
      const input = this.inputs.at(slot)
      const { graph } = this
      if (contype !== LiteGraph.INPUT || !graph || !input) return
      if (useApp().configuringGraph) return
      const [matchKey, matchGroup] = Object.entries(
        this.comfyDynamic.matchType,
      ).find(([, group]) => input.name in group) ?? ['', undefined]
      if (!matchGroup) return
      if (iscon && linf) {
        const { output, subgraphInput } = linf.resolve(graph)
        const connectingType = (output ?? subgraphInput)?.type
        if (connectingType) linf.type = connectingType
      }
      const groupInputs: INodeInputSlot[] = node.inputs.filter(
        (inp) => inp.name in matchGroup,
      )
      const connectedTypes = groupInputs.map((inp) => {
        const link = this.getInputLink(this.inputs.indexOf(inp))
        if (!link) return '*'
        const { output, subgraphInput } = link.resolve(graph)
        return (output ?? subgraphInput)?.type ?? '*'
      })
      const inputTypes = groupInputs.map((input, idx) =>
        commonType(
          ...connectedTypes.slice(0, idx),
          ...connectedTypes.slice(idx + 1),
          matchGroup[input.name],
        ),
      )
      const outputType = commonType(...connectedTypes)
      if (!outputType || inputTypes.some((type) => !type)) {
        console.warn(
          `[matchType] group "${matchKey}" on node ${this.id} links incompatible types; leaving its types unchanged.`,
          connectedTypes,
        )
        return
      }
      groupInputs.forEach((input, idx) => {
        const type = inputTypes[idx]
        if (type) input.type = type
      })
      this.outputs.forEach((_output, idx) => {
        if (!(outputGroups?.[idx] == matchKey)) return
        changeOutputType(this, idx, outputType)
      })
      graph.setDirtyCanvas(true, true)
    },
  )
}

function applyMatchType(node: LGraphNode, inputSpec: InputSpecV2) {
  const { addNodeInput } = useLitegraphServiceAccess()
  const name = inputSpec.name
  const parseResult = zMatchTypeOptions.safeParse(inputSpec)
  if (!parseResult.success) {
    console.warn(
      `Unparseable COMFY_MATCHTYPE_V3 spec for input "${name}"; falling back to a wildcard socket.`,
      parseResult.error.issues,
    )
    addNodeInput(node, { ...inputSpec, type: '*' })
    return
  }
  const matchTypeSpec = parseResult.data

  const { allowed_types, template_id } = matchTypeSpec.template
  const typedSpec = { ...inputSpec, type: allowed_types }
  addNodeInput(node, typedSpec)
  withComfyMatchType(node)
  node.comfyDynamic.matchType[template_id] ??= {}
  node.comfyDynamic.matchType[template_id][name] = allowed_types

  //TODO: instead apply on output add?
  //ensure outputs get updated
  const index = node.inputs.length - 1
  requestAnimationFrame(() => {
    const input = node.inputs.at(index)
    if (!input || !node.graph) return
    node.inputs[index] = shallowReactive(input)
    const existingLink = node.getInputLink(index)
    node.onConnectionsChange(
      LiteGraph.INPUT,
      index,
      !!existingLink,
      existingLink ?? undefined,
      input,
    )
  })
}

function autogrowOrdinalToName(
  ordinal: number,
  key: string,
  groupName: string,
  node: AutogrowNode,
) {
  const {
    names,
    prefix = '',
    inputSpecs,
  } = node.comfyDynamic.autogrow[groupName]
  const baseName = names
    ? names[ordinal]
    : (inputSpecs.length == 1 ? prefix : key) + ordinal
  return { name: `${groupName}.${baseName}`, display_name: baseName }
}

function insertAutogrowGroup(
  ordinal: number,
  groupName: string,
  node: AutogrowNode,
  inputLinks: Map<INodeInputSlot, LLink>,
): boolean {
  const { addNodeInput } = useLitegraphServiceAccess()
  const { max, min, inputSpecs } = node.comfyDynamic.autogrow[groupName]
  if (ordinal >= max || isAutogrowGroupConnected(node, groupName)) return false
  const namedSpecs = inputSpecs.map((input) => ({
    ...input,
    isOptional: ordinal >= min || input.isOptional,
    ...autogrowOrdinalToName(ordinal, input.name, groupName, node),
  }))

  const existingIndex = node.inputs.findIndex(
    (inp) => inp.name === namedSpecs[0].name,
  )
  const newInputs = namedSpecs.map((namedSpec) => {
    addNodeInput(node, namedSpec)
    return node.inputs.splice(node.inputs.length - 1, 1)[0]
  })
  for (const newInput of newInputs) {
    for (const existingInput of remove(
      node.inputs,
      (inp) => inp.name === newInput.name,
    )) {
      const link = inputLinks.get(existingInput)
      if (link && !inputLinks.has(newInput)) inputLinks.set(newInput, link)
      if (existingInput.label) newInput.label = existingInput.label
    }
  }

  const targetName = autogrowOrdinalToName(
    ordinal - 1,
    inputSpecs.at(-1)!.name,
    groupName,
    node,
  ).name
  const lastIndex = findLastIndex(
    node.inputs,
    (inp) => inp.name.startsWith(targetName) || inp.name === groupName,
  )
  const insertionIndex =
    lastIndex !== -1
      ? lastIndex + 1
      : existingIndex !== -1
        ? existingIndex
        : node.inputs.length
  node.inputs.splice(insertionIndex, 0, ...newInputs)
  return true
}

function addAutogrowGroup(
  ordinal: number,
  groupName: string,
  node: AutogrowNode,
) {
  const previous = captureInputLayout(node)
  const inputLinks = new Map(previous.links)
  if (!insertAutogrowGroup(ordinal, groupName, node, inputLinks)) return
  const result = commitMutatedInputs(node, previous, inputLinks)
  if (!result.ok) return
  node.graph?.setDirtyCanvas(true, true)
}

function growAutogrowGroupsToCover(
  node: LGraphNode,
  inputs: readonly INodeInputSlot[],
  inputLinks: Map<INodeInputSlot, LLink>,
) {
  if (!hasAutogrowGroups(node)) return
  const liveGroups = new Set(
    Object.keys(node.comfyDynamic.autogrow).filter(
      (groupName) => highestAutogrowOrdinal(node, groupName) !== -1,
    ),
  )
  for (const { name } of inputs) {
    const groupName = liveAutogrowGroupOf(node, name)
    if (groupName === undefined || !liveGroups.has(groupName)) continue
    const ordinal = resolveAutogrowOrdinal(name, groupName, node)
    if (ordinal === undefined) continue
    const lastOrdinal = Math.min(
      ordinal,
      node.comfyDynamic.autogrow[groupName].max - 1,
    )
    for (
      let next = highestAutogrowOrdinal(node, groupName) + 1;
      next <= lastOrdinal;
      next++
    )
      insertAutogrowGroup(next, groupName, node, inputLinks)
  }
}

function highestAutogrowOrdinal(node: AutogrowNode, groupName: string): number {
  let highest = -1
  for (const input of node.inputs) {
    if (!input.name.startsWith(`${groupName}.`)) continue
    const ordinal = resolveAutogrowOrdinal(input.name, groupName, node)
    if (ordinal !== undefined && ordinal > highest) highest = ordinal
  }
  return highest
}

const ORDINAL_REGEX = /\d+$/

function resolveAutogrowOrdinal(
  inputName: string,
  groupName: string,
  node: AutogrowNode,
): number | undefined {
  const name = inputName.slice(groupName.length + 1)
  const { names } = node.comfyDynamic.autogrow[groupName]
  if (names) {
    const index = names.indexOf(name)
    return index === -1 ? undefined : index
  }
  const match = name.match(ORDINAL_REGEX)
  return match ? parseInt(match[0]) : undefined
}
function hasAutogrowGroups(node: LGraphNode): node is AutogrowNode {
  return !!node.comfyDynamic?.autogrow
}

/**
 * The live autogrow group `name` belongs to, from the node's own
 * `comfyDynamic.autogrow` registration -- real provenance from
 * `applyAutogrow`/`addAutogrowGroup`, rather than inferred from the name's
 * shape. Confirms membership with `resolveAutogrowOrdinal`, the same check
 * growth and shrink use, so a name that merely starts with a group's prefix
 * without resolving to one of its members doesn't false-match. Undefined
 * when the node has no autogrow groups, or `name` isn't a member of any of
 * them.
 */
export function liveAutogrowGroupOf(
  node: LGraphNode,
  name: string,
): string | undefined {
  if (!hasAutogrowGroups(node)) return undefined
  for (const groupName of Object.keys(node.comfyDynamic.autogrow)) {
    if (!name.startsWith(`${groupName}.`)) continue
    if (resolveAutogrowOrdinal(name, groupName, node) !== undefined) {
      return groupName
    }
  }
  return undefined
}

/**
 * Grows the autogrow group `name` belongs to until the node holds an input by
 * that name, and returns its live index. Undefined when `name` belongs to no
 * autogrow group of this node, or the group's `max` stops short of it.
 */
export function growAutogrowInput(
  node: LGraphNode,
  name: string,
): number | undefined {
  const groupName = liveAutogrowGroupOf(node, name)
  if (groupName === undefined || !hasAutogrowGroups(node)) return undefined
  reconcileAutogrowGroup(groupName, node, {
    atLeast: resolveAutogrowOrdinal(name, groupName, node),
  })
  const index = node.inputs.findIndex((input) => input.name === name)
  return index === -1 ? undefined : index
}

function assignPackedLinks(
  packed: readonly LLink[][],
  layout: InputLayoutSnapshot,
  {
    start,
    last,
    inputAt,
  }: {
    start: number
    last: number
    inputAt: (ordinal: number, column: number) => INodeInputSlot | undefined
  },
) {
  const assignments = new Map(layout.links)
  const moved: { input: INodeInputSlot; link: LLink }[] = []
  for (const [column, links] of packed.entries()) {
    for (const ordinal of range(start, last + 1)) {
      const input = inputAt(ordinal, column)
      if (input) assignments.delete(input)
    }
    for (const [offset, link] of links.entries()) {
      const input = inputAt(start + offset, column)
      if (!input) continue
      assignments.set(input, link)
      if (layout.links.get(input) !== link) moved.push({ input, link })
    }
  }
  return { assignments, moved }
}

function reconcileAutogrowGroup(
  groupName: string,
  node: AutogrowNode,
  { atLeast = -1, compactFrom = Infinity } = {},
) {
  if (!Object.hasOwn(node.comfyDynamic.autogrow, groupName)) return
  const { min, max, inputSpecs } = node.comfyDynamic.autogrow[groupName]
  const start = Math.min(compactFrom, max)
  const nameAt = (ordinal: number, column: number) =>
    autogrowOrdinalToName(ordinal, inputSpecs[column].name, groupName, node)
      .name
  const inputAt = (ordinal: number, column: number) =>
    node.inputs.find((input) => input.name === nameAt(ordinal, column))

  const before = captureInputLayout(node)
  const linkAt = (ordinal: number, column: number) => {
    const input = inputAt(ordinal, column)
    return input && before.links.get(input)
  }
  const packed = inputSpecs.map((_, column) =>
    range(start, max).flatMap((ordinal) => linkAt(ordinal, column) ?? []),
  )
  const highestLinked = Math.max(
    -1,
    ...range(0, start).filter((ordinal) =>
      inputSpecs.some((_, column) => linkAt(ordinal, column)),
    ),
    ...packed.flatMap((links) =>
      links.length ? [start + links.length - 1] : [],
    ),
  )
  const last = Math.min(max - 1, Math.max(min, highestLinked + 1, atLeast))

  for (const ordinal of range(0, last + 1))
    if (!inputAt(ordinal, 0)) addAutogrowGroup(ordinal, groupName, node)

  const layout = captureInputLayout(node)
  const { assignments, moved } = assignPackedLinks(packed, layout, {
    start,
    last,
    inputAt,
  })
  const removed = layout.inputs.filter((input) => {
    if (!input.name.startsWith(`${groupName}.`)) return false
    const ordinal = resolveAutogrowOrdinal(input.name, groupName, node)
    return ordinal !== undefined && ordinal > last && compactFrom !== Infinity
  })
  if (!moved.length && !removed.length) return

  const result = replaceNodeInputs(
    node,
    layout,
    layout.inputs.filter((input) => !removed.includes(input)),
    assignments,
  )
  if (!result.ok) return
  node.graph?.setDirtyCanvas(true, true)

  notifyRelinked(node, moved)
  const removedNames = new Set(removed.map((input) => input.widget?.name))
  for (const widget of withLinkedWidgets(
    node,
    node.widgets.filter((w) => removedNames.has(w.name)),
  ))
    node.removeWidget(widget)
  syncNodeWidgetOrder(node)
  refitHeight(node)
}

function restoreAutogrowGroup(
  groupName: string,
  node: AutogrowNode,
  info: ISerialisedNode,
) {
  const { min, max } = node.comfyDynamic.autogrow[groupName]
  const requiredOrdinals = (info.inputs ?? []).flatMap((input) => {
    if (!input.name.startsWith(`${groupName}.`)) return []
    const ordinal = resolveAutogrowOrdinal(input.name, groupName, node)
    if (ordinal === undefined) return []
    return [input.link == null ? ordinal : ordinal + 1]
  })
  const last = Math.min(Math.max(min, ...requiredOrdinals), max - 1)
  for (let ordinal = 0; ordinal <= last; ordinal++)
    addAutogrowGroup(ordinal, groupName, node)
}

function trimAutogrowGroups(node: AutogrowNode) {
  for (const [groupName, { max }] of Object.entries(node.comfyDynamic.autogrow))
    reconcileAutogrowGroup(groupName, node, { compactFrom: max })
}

function isAutogrowGroupConnected(node: LGraphNode, groupName: string) {
  const index = node.inputs.findIndex((input) => input.name === groupName)
  if (index === -1 || !node.graph) return false
  return inputLink(node.graph, node.id, index)?.type === node.inputs[index].type
}

function syncAutogrowGroup(node: AutogrowNode, groupName: string) {
  if (isAutogrowGroupConnected(node, groupName))
    removeGroupChildren(node, groupName)
  else if (!node.inputs.some((input) => input.name.startsWith(`${groupName}.`)))
    growAutogrowToMin(node, groupName)
}

function growAutogrowToMin(node: AutogrowNode, groupName: string) {
  const { min } = node.comfyDynamic.autogrow[groupName]
  for (let i = 0; i === 0 || i < min + 1; i++)
    addAutogrowGroup(i, groupName, node)
}

function removeGroupChildren(node: LGraphNode, groupName: string) {
  const prefix = `${groupName}.`
  for (let slot = node.inputs.length - 1; slot >= 0; slot--) {
    if (
      node.inputs[slot].name.startsWith(prefix) &&
      node.isInputConnected(slot)
    )
      node.disconnectInput(slot)
  }
  const previous = captureInputLayout(node)
  const finalInputs = previous.inputs.filter(
    (input) => !input.name.startsWith(prefix),
  )
  if (finalInputs.length === previous.inputs.length) return
  const result = replaceNodeInputs(node, previous, finalInputs)
  if (!result.ok) return
  for (const widget of withLinkedWidgets(
    node,
    node.widgets?.filter((w) => w.name.startsWith(prefix)) ?? [],
  ))
    node.removeWidget(widget)
  forgetDynamicChildren(node, groupName)
  syncNodeWidgetOrder(node)
  refitHeight(node)
}

function dynamicRegistries(node: LGraphNode): Record<string, unknown>[] {
  return [
    hasAutogrowGroups(node) && node.comfyDynamic.autogrow,
    hasDynamicCombos(node) && node.comfyDynamic.dynamicCombo,
  ].filter((registry) => registry !== false)
}

function forgetDynamicChildren(node: LGraphNode, groupName: string) {
  for (const registry of dynamicRegistries(node))
    for (const nested of Object.keys(registry))
      if (nested.startsWith(`${groupName}.`)) delete registry[nested]
}

function withComfyAutogrow(node: LGraphNode): asserts node is AutogrowNode {
  if (node.comfyDynamic?.autogrow) return
  node.widgets ??= []
  node.comfyDynamic ??= {}
  const groups: AutogrowNode['comfyDynamic']['autogrow'] = {}
  node.comfyDynamic.autogrow = groups

  node.onConfigure = useChainCallback(
    node.onConfigure,
    function (this: AutogrowNode, info: ISerialisedNode) {
      for (const groupName of Object.keys(this.comfyDynamic.autogrow))
        restoreAutogrowGroup(groupName, this, info)
      if (this.graph) realignInputLinkSlots(this.graph, [[this.id, info]])
      else trimAutogrowGroups(this)
    },
  )

  node.onGraphConfigured = useChainCallback(
    node.onGraphConfigured,
    function (this: AutogrowNode) {
      trimAutogrowGroups(this)
    },
  )

  const originalOnConnectInput = node.onConnectInput
  node.onConnectInput = function (slot: number, ...args) {
    const groupInput = this.inputs.at(slot)
    if (
      groupInput &&
      Object.hasOwn(groups, groupInput.name) &&
      !isSubgraphInput(args[1])
    )
      return false
    return originalOnConnectInput?.apply(this, [slot, ...args]) ?? true
  }

  node.onAfterGraphConfigured = useChainCallback(
    node.onAfterGraphConfigured,
    function (this: AutogrowNode) {
      for (const groupName of Object.keys(groups))
        syncAutogrowGroup(this, groupName)
    },
  )

  node.onConnectionsChange = useChainCallback(
    node.onConnectionsChange,
    function (this: AutogrowNode, contype: ISlotType, slot: number, iscon) {
      const input = this.inputs.at(slot)
      if (contype !== LiteGraph.INPUT || !input) return
      if (Object.hasOwn(this.comfyDynamic.autogrow, input.name)) {
        if (!useApp().configuringGraph) syncAutogrowGroup(this, input.name)
        return
      }
      if (useApp().configuringGraph) return
      const groupName = liveAutogrowGroupOf(this, input.name)
      if (groupName === undefined) return
      if (iscon) return reconcileAutogrowGroup(groupName, this)
      const { min } = this.comfyDynamic.autogrow[groupName]
      const ordinal = resolveAutogrowOrdinal(input.name, groupName, this)
      if (ordinal === undefined || ordinal + 1 < min) return
      requestAnimationFrame(() =>
        reconcileAutogrowGroup(groupName, this, { compactFrom: ordinal }),
      )
    },
  )
}
function applyAutogrow(node: LGraphNode, inputSpecV2: InputSpecV2) {
  const groupName = inputSpecV2.name
  if (!node.inputs.some((input) => input.name === groupName))
    node.addInput(groupName, inputSpecV2.type, {
      localized_name: inputSpecV2.display_name,
    })
  withComfyAutogrow(node)

  const parseResult = zAutogrowOptions.safeParse(inputSpecV2)
  if (!parseResult.success) throw new Error('invalid Autogrow spec')
  const inputSpec = parseResult.data
  const { input, min = 1, names, prefix, max = 100 } = inputSpec.template

  const inputTypes: (Record<string, InputSpec> | undefined)[] = [
    input.required,
    input.optional,
  ]
  const inputsV2 = inputTypes.flatMap((inputType, index) =>
    Object.entries(inputType ?? {}).map(([name, v]) =>
      transformInputSpecV1ToV2(v, { name, isOptional: index === 1 }),
    ),
  )
  node.comfyDynamic.autogrow[groupName] = {
    names,
    min,
    max: names?.length ?? max,
    prefix,
    inputSpecs: inputsV2,
    inputSpec: inputSpecV2,
  }
  growAutogrowToMin(node, groupName)
}

/**
 * Makes `node` own the dynamic children (autogrow group or dynamic combo
 * options) `interiorInput` defines, through `input`. False if it defines none.
 */
export function bindPromotedDynamicInput(
  node: LGraphNode,
  input: INodeInputSlot,
  interiorNode: LGraphNode,
  interiorInput: INodeInputSlot,
): boolean {
  return (
    bindPromotedAutogrowGroup(node, input, interiorNode, interiorInput) ||
    bindPromotedDynamicCombo(node, input, interiorNode, interiorInput)
  )
}

/** Removes the dynamic children `node` owns through `input`; false if none. */
export function unbindPromotedDynamicInput(
  node: LGraphNode,
  input: INodeInputSlot,
): boolean {
  const registry = dynamicRegistries(node).find((r) =>
    Object.hasOwn(r, input.name),
  )
  if (!registry) return false
  removeGroupChildren(node, input.name)
  delete registry[input.name]
  const groupWidget = node.widgets?.find((w) => w.name === input.name)
  if (groupWidget) node.removeWidget(groupWidget)
  input.widget = undefined
  syncNodeWidgetOrder(node)
  return true
}

function bindPromotedDynamicCombo(
  node: LGraphNode,
  input: INodeInputSlot,
  interiorNode: LGraphNode,
  interiorInput: INodeInputSlot,
): boolean {
  const interiorName = interiorInput.widget?.name
  if (
    !interiorName ||
    !hasDynamicCombos(interiorNode) ||
    !Object.hasOwn(interiorNode.comfyDynamic.dynamicCombo, interiorName)
  )
    return false
  const { inputSpec, hasLinkedChildren } =
    interiorNode.comfyDynamic.dynamicCombo[interiorName]
  if (hasLinkedChildren()) return false
  if (
    hasDynamicCombos(node) &&
    Object.hasOwn(node.comfyDynamic.dynamicCombo, input.name) &&
    node.comfyDynamic.dynamicCombo[input.name].inputSpec === inputSpec
  )
    return true
  unbindPromotedDynamicInput(node, input)
  input.widget = { name: input.name }
  const { widget } = dynamicComboWidget(node, input.name, inputSpec, useApp())
  if (input.label) widget.label = input.label
  copyComboValues(interiorNode, interiorName, node, input.name)
  return true
}

function copyComboValues(
  from: LGraphNode,
  fromName: string,
  to: LGraphNode,
  toName: string,
) {
  for (const { name, value } of from.widgets ?? []) {
    if (name !== fromName && !name.startsWith(`${fromName}.`)) continue
    const targetName = toName + name.slice(fromName.length)
    const target = to.widgets?.find((w) => w.name === targetName)
    if (target) target.value = value
  }
}

function bindPromotedAutogrowGroup(
  node: LGraphNode,
  input: INodeInputSlot,
  interiorNode: LGraphNode,
  interiorInput: INodeInputSlot,
): boolean {
  if (
    !hasAutogrowGroups(interiorNode) ||
    !Object.hasOwn(interiorNode.comfyDynamic.autogrow, interiorInput.name)
  )
    return false
  const { inputSpec } = interiorNode.comfyDynamic.autogrow[interiorInput.name]
  if (
    hasAutogrowGroups(node) &&
    Object.hasOwn(node.comfyDynamic.autogrow, input.name) &&
    node.comfyDynamic.autogrow[input.name].inputSpec.template ===
      inputSpec.template
  )
    return true
  unbindPromotedDynamicInput(node, input)
  applyAutogrow(node, {
    ...inputSpec,
    name: input.name,
    display_name: input.label ?? inputSpec.display_name,
  })
  return true
}
