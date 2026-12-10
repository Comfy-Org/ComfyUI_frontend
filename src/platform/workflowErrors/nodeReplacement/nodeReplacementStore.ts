import { isEqual, isPlainObject, mapValues, omit } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, ref, toRaw } from 'vue'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { nodeDefinition } from '@/lib/litegraph/src/nodeConstruction'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { extractCustomNodeName } from '@/platform/customNodes/manager/utils/packUtils'
import { ServerFeatureFlag } from '@/platform/remoteConfig/serverFeatureFlag'
import { useSettingStore } from '@/platform/settings/settingStore'
import { api } from '@/scripts/api'
import { useNodeDefStore } from '@/stores/nodeDefStore'

import {
  getCoreEquivalent,
  getInstalledCoreEquivalent
} from './coreEquivalentAllowlist'
import { fetchNodeReplacements } from './nodeReplacementService'
import type {
  NodeReplacement,
  NodeReplacementResponse,
  PackSwapKind
} from './types'
import { PACK_SWAP_KINDS } from './types'

/** Whether the entry swaps between installed packs' nodes, which never applies to a missing node. */
export function isPackSwap(replacement: NodeReplacement): boolean {
  return PACK_SWAP_KINDS.some((kind) => kind === replacement.kind)
}

const INPUT_SECTIONS = new Set<PropertyKey>(['required', 'optional'])

/**
 * The inputs without what changes at runtime, at any depth: combo option
 * lists, which name files on the server and grow in place on upload, and
 * defaults, which packs such as Custom-Scripts rewrite in place.
 */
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
  return [
    isCombo ? 'COMBO' : type,
    interfaceOf(
      omit(
        isPlainObject(options) ? options : {},
        isCombo ? ['default', 'options'] : ['default']
      )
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
  const isEnabled = computed(() =>
    settingStore.get('Comfy.NodeReplacement.Enabled')
  )

  async function load() {
    if (!isEnabled.value || isLoaded.value) return
    if (!hasNodeReplacementFeature()) return

    try {
      replacements.value = await fetchNodeReplacements()
      isLoaded.value = true
    } catch (error) {
      console.error('Failed to load node replacements:', error)
    }
  }

  function hasNodeReplacementFeature(): boolean {
    return api.getServerFeature(ServerFeatureFlag.NODE_REPLACEMENTS, false)
  }

  function entriesFor(nodeType: string): NodeReplacement[] {
    return Object.hasOwn(replacements.value, nodeType)
      ? replacements.value[nodeType]
      : []
  }

  const compatibilityTypes = computed(
    () =>
      new Set(
        isEnabled.value && settingStore.get('Comfy.VueNodes.Enabled')
          ? Object.entries(replacements.value)
              .filter(([, entries]) =>
                entries.some((entry) => entry.kind === 'compatibility')
              )
              .map(([type]) => type)
          : []
      )
  )

  function replacementsFor(nodeType: string): NodeReplacement[] {
    if (!isEnabled.value) return []
    return entriesFor(nodeType).filter((entry) => !isPackSwap(entry))
  }

  function getReplacementFor(nodeType: string): NodeReplacement | null {
    return replacementsFor(nodeType)[0] ?? null
  }

  function hasReplacement(nodeType: string): boolean {
    return replacementsFor(nodeType).length > 0
  }

  function getMissingNodeReplacement(
    node: Parameters<typeof getCoreEquivalent>[0]
  ) {
    return resolveMissingNodeReplacement(node.type, getCoreEquivalent(node))
  }

  function resolveMissingNodeReplacement(
    type: string,
    candidate?: NodeReplacement | null
  ): NodeReplacement | null {
    if (!isEnabled.value) return null
    return (
      getReplacementFor(type) ??
      (candidate && candidate.new_node_id in LiteGraph.registered_node_types
        ? candidate
        : null)
    )
  }

  function liveDefinition(node: LGraphNode): ComfyNodeDefImpl | null {
    if (!node.graph || node.last_serialization) return null
    const installed = nodeDefStore.fromLGraphNode(node)
    const built = nodeDefinition(node)
    return installed &&
      built &&
      isEqual(slotsOf(toRaw(built)), slotsOf(toRaw(installed)))
      ? installed
      : null
  }

  function isCoreTarget(type: string): boolean {
    return nodeDefStore.getNodeDefByName(type)?.isCoreNode === true
  }

  function getInstalledNodeReplacement(node: LGraphNode) {
    if (!isEnabled.value) return null
    const source = liveDefinition(node)
    if (!source || source.output_node || source.output_is_list?.some(Boolean))
      return null
    const local = getInstalledCoreEquivalent(
      node.type,
      source.python_module,
      () => serializeForReplacement(node)
    )
    if (!local) return null
    return isCoreTarget(local.new_node_id) ? local : null
  }

  function getInstalledPackSwap(
    node: LGraphNode,
    kind: PackSwapKind
  ): NodeReplacement | null {
    if (!isEnabled.value) return null
    if (kind === 'compatibility' && !compatibilityTypes.value.has(node.type))
      return null
    const candidates = entriesFor(node.type).filter(
      (candidate) => candidate.kind === kind
    )
    if (!candidates.length) return null
    const source = liveDefinition(node)
    const pack = extractCustomNodeName(source?.python_module)?.toLowerCase()
    if (!source || !pack) return null
    const entry = candidates.find((candidate) => candidate.old_pack === pack)
    const target = entry && nodeDefStore.getNodeDefByName(entry.new_node_id)
    return entry && target && hasSameInterface(source, target) ? entry : null
  }

  return {
    replacements,
    isLoaded,
    isEnabled,
    compatibilityTypes,
    load,
    getInstalledNodeReplacement,
    getInstalledPackSwap,
    getMissingNodeReplacement,
    resolveMissingNodeReplacement,
    getReplacementFor,
    hasReplacement
  }
})
