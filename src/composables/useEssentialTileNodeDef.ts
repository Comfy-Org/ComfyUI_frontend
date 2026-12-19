import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import type { EssentialTile } from '@/constants/essentialsNodes'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { BLUEPRINT_TYPE_PREFIX } from '@/utils/blueprintUtils'

export function resolveEssentialTileNodeDef(
  tile: EssentialTile,
  nodeDefStore: ReturnType<typeof useNodeDefStore>
): ComfyNodeDefImpl | undefined {
  const name = tile.nodeName
  if (!name) return undefined
  if (!name.startsWith(BLUEPRINT_TYPE_PREFIX))
    return nodeDefStore.allNodeDefsByName[name]

  // Match blueprints only: an open workflow's own subgraph can share the
  // blueprint's display name, and placing it elsewhere is refused.
  const blueprints = nodeDefStore.blueprintNodeDefsByName
  const exact = blueprints.get(name)
  if (exact) return exact
  const subgraphName = name.slice(BLUEPRINT_TYPE_PREFIX.length)
  return [...blueprints.values()].find(
    (nodeDef) => nodeDef.display_name === subgraphName
  )
}

export function useEssentialTileNodeDef(tile: MaybeRefOrGetter<EssentialTile>) {
  const nodeDefStore = useNodeDefStore()
  return computed(() =>
    resolveEssentialTileNodeDef(toValue(tile), nodeDefStore)
  )
}
