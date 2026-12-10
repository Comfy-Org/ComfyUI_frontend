import { groupBy, isEqual, isPlainObject, mapValues, omit } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, ref, toRaw } from 'vue'
import { reportError } from '@comfyorg/telemetry/reportError'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { nodeDefinition } from '@/lib/litegraph/src/nodeConstruction'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { extractCustomNodeName } from '@/platform/customNodes/manager/utils/packUtils'
import type { FlattenableWorkflowNode } from '@/platform/workflow/core/utils/workflowFlattening'
import { ServerFeatureFlag } from '@/platform/remoteConfig/serverFeatureFlag'
import { useSettingStore } from '@/platform/settings/settingStore'
import { api } from '@/scripts/api'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useWidgetStore } from '@/stores/widgetStore'

import { getRegistryCnrId } from './cnrIdUtil'
import {
  getCoreEquivalent,
  getInstalledCoreEquivalent
} from './coreEquivalentAllowlist'
import { fetchNodeReplacements } from './nodeReplacementService'
import type { NodeReplacement, NodeReplacementResponse } from './types'
import { PACK_SWAP_KIND } from './types'

function packOf(definition: ComfyNodeDefImpl | null | undefined) {
  return extractCustomNodeName(definition?.python_module)?.toLowerCase()
}

/** A missing node's saved widgets: workflow `widgets_values`, or an API prompt's named inputs. */
export type SavedWidgets =
  | { widgetsValues: FlattenableWorkflowNode['widgets_values'] }
  | { apiInputs: Record<string, unknown> }

const API_OMITTED_WIDGET_IDS = new Set([
  'control_after_generate',
  'control_filter_list'
])

function fitsSavedWidgets(
  entry: NodeReplacement,
  saved: SavedWidgets
): boolean {
  const widgetIds = entry.old_widget_ids ?? []
  if ('apiInputs' in saved) {
    const inputs = Object.entries(saved.apiInputs)
    const names = new Set(inputs.map(([name]) => name))
    return (
      widgetIds.every(
        (id) => API_OMITTED_WIDGET_IDS.has(id) || names.has(id)
      ) &&
      inputs.every(
        ([name, value]) => Array.isArray(value) || widgetIds.includes(name)
      )
    )
  }
  const values = saved.widgetsValues ?? []
  return Array.isArray(values) && values.length === widgetIds.length
}

/** Whether the entry swaps between installed packs' nodes, which never applies to a missing node. */
export function isPackSwap(replacement: NodeReplacement): boolean {
  return replacement.kind === PACK_SWAP_KIND
}

const INPUT_SECTIONS = new Set<PropertyKey>(['required', 'optional'])

function interfaceOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(interfaceOf)
  if (!isPlainObject(value)) return value
  return mapValues(value, (child, key) =>
    INPUT_SECTIONS.has(key) && isPlainObject(child)
      ? mapValues(child, inputInterface)
      : interfaceOf(child)
  )
}

function inputInterface(spec: unknown): unknown {
  if (!Array.isArray(spec)) return spec
  const [type, options] = spec
  const isCombo = Array.isArray(type) || type === 'COMBO'
  const settings = isPlainObject(options) ? options : {}
  return [
    isCombo ? 'COMBO' : type,
    useWidgetStore().widgets.has(
      String(settings.widgetType ?? (isCombo ? 'COMBO' : type))
    ),
    interfaceOf(
      omit(settings, ['default', 'widgetType', ...(isCombo ? ['options'] : [])])
    )
  ]
}

function hasSameInterface(source: ComfyNodeDefImpl, target: ComfyNodeDefImpl) {
  const [from, to] = [toRaw(source), toRaw(target)]
  return (
    isEqual(interfaceOf(from.input), interfaceOf(to.input)) &&
    isEqual(from.output, to.output) &&
    isEqual(from.output_is_list, to.output_is_list) &&
    isEqual(from.output_name, to.output_name)
  )
}

function slotsOf({
  inputs,
  outputs
}: Pick<ComfyNodeDefImpl, 'inputs' | 'outputs'>) {
  return [
    Object.values(inputs).map(({ name, type, isOptional }) => [
      name,
      type,
      isOptional
    ]),
    outputs.map(({ name, type, is_list }) => [name, type, is_list])
  ]
}

function serializeForReplacement(node: LGraphNode) {
  try {
    return node.serialize()
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_serializing_installed_node_for_replacement'
    })
    return null
  }
}

export const useNodeReplacementStore = defineStore('nodeReplacement', () => {
  const settingStore = useSettingStore()
  const nodeDefStore = useNodeDefStore()
  const replacements = ref<NodeReplacementResponse>({})
  const isLoaded = ref(false)
  const standInEntries = computed(() =>
    groupBy(
      Object.values(replacements.value).flat().filter(isPackSwap),
      (entry) => entry.new_node_id
    )
  )
  const isEnabled = computed(() =>
    settingStore.get('Comfy.NodeReplacement.Enabled')
  )

  async function load() {
    if (!isLoaded.value) await reload()
  }

  async function reload() {
    if (!isEnabled.value || !hasNodeReplacementFeature()) return

    try {
      replacements.value = await fetchNodeReplacements()
      isLoaded.value = true
    } catch (error) {
      reportError(error, {
        surface: 'platform',
        errorType: 'failure_loading_node_replacements'
      })
    }
  }

  function hasNodeReplacementFeature(): boolean {
    return api.getServerFeature(ServerFeatureFlag.NODE_REPLACEMENTS, false)
  }

  const compatibilityTypes = computed(
    () =>
      new Set(
        isEnabled.value && settingStore.get('Comfy.VueNodes.Enabled')
          ? Object.entries(replacements.value)
              .filter(([, entries]) => entries.some(isPackSwap))
              .map(([type]) => type)
          : []
      )
  )

  function allEntriesFor(nodeType: string): NodeReplacement[] {
    return Object.hasOwn(replacements.value, nodeType)
      ? replacements.value[nodeType]
      : []
  }

  function entriesFor(nodeType: string): NodeReplacement[] {
    if (!isEnabled.value) return []
    return allEntriesFor(nodeType).filter((entry) => !isPackSwap(entry))
  }

  function matchPack(
    entries: NodeReplacement[],
    pack: string | undefined
  ): NodeReplacement | undefined {
    return (
      entries.find(
        (entry) =>
          entry.old_pack != null && entry.old_pack.toLowerCase() === pack
      ) ?? entries.find((entry) => entry.old_pack == null)
    )
  }

  /** Replacement for a registered node type; pack entries apply only when its definition comes from that pack. */
  function getReplacementForInstalled(
    nodeType: string,
    pythonModule: string | undefined
  ): NodeReplacement | null {
    const pack = extractCustomNodeName(pythonModule)?.toLowerCase()
    return matchPack(entriesFor(nodeType), pack) ?? null
  }

  /** Replacement for an unregistered node type, matched by the pack the workflow saved it from. */
  function getReplacementForMissing(
    nodeType: string,
    cnrId: string | undefined,
    saved: SavedWidgets
  ): NodeReplacement | null {
    const entries = entriesFor(nodeType)
    const match = matchPack(entries, cnrId?.toLowerCase())
    if (match) return match
    const [first] = entries
    const fitsOnlyPack =
      cnrId === undefined &&
      entries.length > 0 &&
      entries.every(
        (entry) =>
          entry.old_pack?.toLowerCase() === first.old_pack?.toLowerCase()
      ) &&
      fitsSavedWidgets(first, saved)
    return fitsOnlyPack ? first : null
  }

  function hasReplacement(nodeType: string): boolean {
    return entriesFor(nodeType).length > 0
  }

  function getMissingNodeReplacement(
    node: Parameters<typeof getCoreEquivalent>[0]
  ) {
    return resolveMissingNodeReplacement(
      node.type,
      getRegistryCnrId(node.properties),
      { widgetsValues: savedWidgetsValues(node.widgets_values) },
      getCoreEquivalent(node)
    )
  }

  function resolveMissingNodeReplacement(
    type: string,
    cnrId: string | undefined,
    saved: SavedWidgets,
    candidate?: NodeReplacement | null
  ): NodeReplacement | null {
    if (!isEnabled.value) return null
    return (
      getReplacementForMissing(type, cnrId, saved) ??
      (candidate && candidate.new_node_id in LiteGraph.registered_node_types
        ? candidate
        : null)
    )
  }

  function installedDefinition(node: LGraphNode): ComfyNodeDefImpl | null {
    return node.graph && !node.last_serialization
      ? nodeDefStore.fromLGraphNode(node)
      : null
  }

  function isBuiltWith(node: LGraphNode, installed: ComfyNodeDefImpl) {
    const built = nodeDefinition(node)
    if (!built) return false
    const definition =
      built instanceof ComfyNodeDefImpl ? built : new ComfyNodeDefImpl(built)
    return isEqual(slotsOf(toRaw(definition)), slotsOf(toRaw(installed)))
  }

  function liveDefinition(node: LGraphNode): ComfyNodeDefImpl | null {
    const installed = installedDefinition(node)
    return installed && isBuiltWith(node, installed) ? installed : null
  }

  function isCoreTarget(type: string): boolean {
    return nodeDefStore.getNodeDefByName(type)?.isCoreNode === true
  }

  function getInstalledNodeReplacement(node: LGraphNode) {
    if (!isEnabled.value) return null
    const source = installedDefinition(node)
    if (!source || source.output_node || source.output_is_list?.some(Boolean))
      return null
    const local = getInstalledCoreEquivalent(
      node.type,
      source.python_module,
      () => (isBuiltWith(node, source) ? serializeForReplacement(node) : null)
    )
    if (!local) return null
    return isCoreTarget(local.new_node_id) ? local : null
  }

  function getInstalledPackSwap(node: LGraphNode): NodeReplacement | null {
    if (!compatibilityTypes.value.has(node.type)) return null
    const candidates = allEntriesFor(node.type).filter(isPackSwap)
    if (!candidates.length) return null
    const source = liveDefinition(node)
    const pack = packOf(source)
    if (!source || !pack) return null
    const entry = candidates.find((candidate) => candidate.old_pack === pack)
    const target = entry && nodeDefStore.getNodeDefByName(entry.new_node_id)
    return entry && target && hasSameInterface(source, target) ? entry : null
  }

  const standInOriginalPacks = computed(
    () =>
      new Map(
        Object.values(replacements.value)
          .flat()
          .flatMap((entry) =>
            isPackSwap(entry) && entry.old_pack
              ? [[entry.new_node_id, entry.old_pack] as const]
              : []
          )
      )
  )

  /** The pack of the node a compatibility stand-in runs, or undefined when no loaded compatibility entry names the type with a pack. */
  function getStandInOriginalPack(nodeType: string): string | undefined {
    return standInOriginalPacks.value.get(nodeType)
  }

  /** The pack a missing node needs: a compatibility stand-in needs its original's pack, other nodes the pack they were saved from. */
  function getMissingNodePack(
    nodeType: string,
    savedPack: string | undefined
  ): string | undefined {
    return getStandInOriginalPack(nodeType) ?? savedPack
  }

  function getInstalledOriginal(node: LGraphNode): NodeReplacement | null {
    if (!isEnabled.value || !Object.hasOwn(standInEntries.value, node.type))
      return null
    const standIn = liveDefinition(node)
    const pack = packOf(standIn)
    if (!standIn || !pack) return null
    const entry = standInEntries.value[node.type].find(
      ({ old_node_id, old_pack }) => {
        const original = nodeDefStore.getNodeDefByName(old_node_id)
        return (
          !!original &&
          !!old_pack &&
          packOf(original) === old_pack &&
          hasSameInterface(standIn, original)
        )
      }
    )
    return entry
      ? {
          ...entry,
          old_node_id: entry.new_node_id,
          new_node_id: entry.old_node_id,
          old_pack: pack
        }
      : null
  }

  return {
    replacements,
    isLoaded,
    isEnabled,
    compatibilityTypes,
    load,
    reload,
    getInstalledNodeReplacement,
    getInstalledPackSwap,
    getInstalledOriginal,
    getMissingNodeReplacement,
    resolveMissingNodeReplacement,
    getReplacementForInstalled,
    getReplacementForMissing,
    getMissingNodePack,
    getStandInOriginalPack,
    hasReplacement
  }
})

function savedWidgetsValues(
  values: unknown
): FlattenableWorkflowNode['widgets_values'] {
  return Array.isArray(values) ? values : undefined
}
