import { defineStore } from 'pinia'
import { reactive } from 'vue'

import type {
  GraphScope,
  OwningGraphId,
  RootGraphId
} from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

export interface OutputName {
  nodeId: NodeId
  slot: number
  name: string
}

type OwnerNames = Map<string, OutputName>

function outputKey(nodeId: NodeId, slot: number): string {
  return `${nodeId}:${slot}`
}

/**
 * Names given to output slots, partitioned by root and owning graph. A named
 * output passes its name to the hidden links it creates. Entries exist only
 * for named outputs (`extra.outputNames` in the wire format).
 */
export const useOutputNameStore = defineStore('outputName', () => {
  const roots = reactive(new Map<RootGraphId, Map<OwningGraphId, OwnerNames>>())

  function ownerNames(scope: GraphScope): OwnerNames | undefined {
    return roots.get(scope.rootGraphId)?.get(scope.owningGraphId)
  }

  function getName(
    scope: GraphScope,
    nodeId: NodeId,
    slot: number
  ): string | undefined {
    return ownerNames(scope)?.get(outputKey(nodeId, slot))?.name
  }

  /** Sets or, for a blank name, removes an output's name. */
  function setName(
    scope: GraphScope,
    nodeId: NodeId,
    slot: number,
    name: string | undefined
  ): void {
    const trimmed = name?.trim()
    const key = outputKey(nodeId, slot)
    const root = roots.get(scope.rootGraphId)
    const names = root?.get(scope.owningGraphId)
    if (!trimmed) {
      names?.delete(key)
      if (names?.size === 0) root?.delete(scope.owningGraphId)
      if (root?.size === 0) roots.delete(scope.rootGraphId)
      return
    }
    const entry = { nodeId, slot, name: trimmed }
    if (names) names.set(key, entry)
    else if (root) root.set(scope.owningGraphId, new Map([[key, entry]]))
    else
      roots.set(
        scope.rootGraphId,
        new Map([[scope.owningGraphId, new Map([[key, entry]])]])
      )
  }

  function graphNames(scope: GraphScope): readonly OutputName[] {
    return [...(ownerNames(scope)?.values() ?? [])]
  }

  function clearGraph(rootGraphId: RootGraphId): void {
    roots.delete(rootGraphId)
  }

  function clearOwner(scope: GraphScope): void {
    roots.get(scope.rootGraphId)?.delete(scope.owningGraphId)
  }

  return { getName, setName, graphNames, clearGraph, clearOwner }
})
