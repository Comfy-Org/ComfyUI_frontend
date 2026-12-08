import { isEqual } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { reportError } from '@comfyorg/telemetry/reportError'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { extractCustomNodeName } from '@/platform/customNodes/manager/utils/packUtils'
import { ServerFeatureFlag } from '@/platform/remoteConfig/serverFeatureFlag'
import { useSettingStore } from '@/platform/settings/settingStore'
import { api } from '@/scripts/api'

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

function registeredDefinition(type: string): ComfyNodeDefImpl | undefined {
  const definition = LiteGraph.registered_node_types[type]?.nodeData
  return definition instanceof ComfyNodeDefImpl ? definition : undefined
}

function isCoreTarget(type: string): boolean {
  return registeredDefinition(type)?.isCoreNode === true
}

function liveDefinition(node: LGraphNode): ComfyNodeDefImpl | undefined {
  if (!node.graph || node.last_serialization) return undefined
  if (node.constructor !== LiteGraph.registered_node_types[node.type])
    return undefined
  const source = node.constructor.nodeData
  return source instanceof ComfyNodeDefImpl ? source : undefined
}

/** Whether the entry swaps between installed packs' nodes, which never applies to a missing node. */
export function isPackSwap(replacement: NodeReplacement): boolean {
  return PACK_SWAP_KINDS.some((kind) => kind === replacement.kind)
}

function hasSameInterface(source: ComfyNodeDefImpl, target: ComfyNodeDefImpl) {
  return (
    isEqual(source.input, target.input) &&
    isEqual(source.output, target.output) &&
    isEqual(source.output_is_list, target.output_is_list) &&
    isEqual(source.output_name, target.output_name)
  )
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
          ? Object.keys(replacements.value).filter((type) =>
              entriesFor(type).some((entry) => entry.kind === 'compatibility')
            )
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
    const source = liveDefinition(node)
    const pack = extractCustomNodeName(source?.python_module)?.toLowerCase()
    if (!source || !pack) return null
    const entry = entriesFor(node.type).find(
      (candidate) => candidate.kind === kind && candidate.old_pack === pack
    )
    const target = entry && registeredDefinition(entry.new_node_id)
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
