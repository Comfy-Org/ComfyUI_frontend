import { cloneDeep } from 'es-toolkit/compat'
import type {
  ClipboardItems,
  ExportedSubgraph,
} from '@comfyorg/graph-model/serialisation'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { zClipboardItems } from '@comfyorg/graph-model/workflowSchema'

function definitionsById(
  definitions: readonly ExportedSubgraph[],
): Map<string, ExportedSubgraph> {
  const byId = new Map<string, ExportedSubgraph>()
  function visit(definition: ExportedSubgraph): void {
    if (byId.has(definition.id)) return
    byId.set(definition.id, definition)
    definition.definitions?.subgraphs?.forEach(visit)
  }
  definitions.forEach(visit)
  return byId
}

type ReachabilityOptions = {
  byId: ReadonlyMap<string, ExportedSubgraph>
  subgraphId: string
  destination: ReadonlyMap<string, unknown>
}
function reachableDefinitions({
  byId,
  subgraphId,
  destination,
}: ReachabilityOptions): ExportedSubgraph[] | undefined {
  const reached = new Map<string, ExportedSubgraph>()
  const pending = [subgraphId]
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    const definition = byId.get(id)
    if (reached.has(id)) continue
    if (!definition) {
      if (destination.has(id)) return undefined
      continue
    }
    const { definitions: _nested, ...flat } = definition
    reached.set(id, flat)
    for (const node of definition.nodes ?? []) pending.push(node.type)
  }
  return [...reached.values()]
}

type CopyOptions = {
  workflow: ComfyWorkflowJSON | null | undefined
  subgraphId: string
  destination?: ReadonlyMap<string, unknown>
}

/** Items that insert one instance of `subgraphId` with an owned copy of its definition. */
export function subgraphDefinitionCopyItems({
  workflow,
  subgraphId,
  destination = new Map(),
}: CopyOptions): ClipboardItems | undefined {
  const definitions = workflow?.definitions?.subgraphs
  if (!definitions?.length) return undefined

  const parsed = zClipboardItems.safeParse({
    nodes: [
      {
        id: 1,
        type: subgraphId,
        pos: [0, 0],
        size: [100, 100],
        flags: {},
        order: 0,
        mode: 0,
        properties: {},
      },
    ],
    subgraphs: cloneDeep(definitions),
  })
  if (!parsed.success) return undefined
  const byId = definitionsById(parsed.data.subgraphs ?? [])
  if (!byId.has(subgraphId)) return undefined

  const subgraphs = reachableDefinitions({ byId, subgraphId, destination })
  return subgraphs && { ...parsed.data, subgraphs }
}
