import type { Positionable } from '@comfyorg/graph-model/interfaces'
import { uniq } from 'es-toolkit'
import type { MaybeRefOrGetter } from 'vue'
import { computed, toValue } from 'vue'

import type { LGraphGroup } from '@/lib/litegraph/src/LGraphGroup'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { isLGraphGroup, isLGraphNode } from '@/utils/litegraphUtil'

type MixedSelectionItem = LGraphGroup | LGraphNode
type FlatAndCategorizeSelectedItemsResult = {
  all: MixedSelectionItem[]
  nodes: LGraphNode[]
  groups: LGraphGroup[]
  nodeToParentGroup: Map<LGraphNode, LGraphGroup>
}

type FlatItemsContext = {
  nodeToParentGroup: Map<LGraphNode, LGraphGroup>
  depth: number
  parentGroup?: LGraphGroup
}

/** Flattens selected groups into their contents and splits the result into nodes and groups, dropping unsupported items. */
export function flatAndCategorizeSelectedItems(
  items: Positionable[],
): FlatAndCategorizeSelectedItemsResult {
  const ctx: FlatItemsContext = {
    nodeToParentGroup: new Map<LGraphNode, LGraphGroup>(),
    depth: 0,
  }
  const { all, nodes, groups } = flatItems(items, ctx)
  return {
    all: uniq(all),
    nodes: uniq(nodes),
    groups: uniq(groups),
    nodeToParentGroup: ctx.nodeToParentGroup,
  }
}

export function useFlatAndCategorizeSelectedItems(
  items: MaybeRefOrGetter<Positionable[]>,
) {
  const result = computed(() => flatAndCategorizeSelectedItems(toValue(items)))

  return {
    flattedItems: computed(() => result.value.all),
    selectedNodes: computed(() => result.value.nodes),
    selectedGroups: computed(() => result.value.groups),
    nodeToParentGroup: computed(() => result.value.nodeToParentGroup),
  }
}

function flatItems(
  items: Positionable[],
  ctx: FlatItemsContext,
): Omit<FlatAndCategorizeSelectedItemsResult, 'nodeToParentGroup'> {
  const result: MixedSelectionItem[] = []
  const nodes: LGraphNode[] = []
  const groups: LGraphGroup[] = []

  if (ctx.depth > 1000) {
    return {
      all: [],
      nodes: [],
      groups: [],
    }
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i]

    if (isLGraphGroup(item)) {
      result.push(item)
      groups.push(item)

      const children = Array.from(item.children)
      const childCtx: FlatItemsContext = {
        nodeToParentGroup: ctx.nodeToParentGroup,
        depth: ctx.depth + 1,
        parentGroup: item,
      }
      const {
        all: childAll,
        nodes: childNodes,
        groups: childGroups,
      } = flatItems(children, childCtx)
      result.push(...childAll)
      nodes.push(...childNodes)
      groups.push(...childGroups)
    } else if (isLGraphNode(item)) {
      result.push(item)
      nodes.push(item)
      if (ctx.parentGroup) {
        ctx.nodeToParentGroup.set(item, ctx.parentGroup)
      }
    }
  }
  return {
    all: result,
    nodes,
    groups,
  }
}
