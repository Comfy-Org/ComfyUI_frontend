import type {
  ClipboardItems,
  ExportedSubgraph
} from '@comfyorg/graph-model/serialisation'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { zClipboardItems } from '@comfyorg/graph-model/workflowSchema'

function definitionsById(
  definitions: readonly ExportedSubgraph[]
): Map<string, ExportedSubgraph> {
  const byId = new Map<string, ExportedSubgraph>()
  const visit = (definition: ExportedSubgraph) => {
    if (byId.has(definition.id)) return
    byId.set(definition.id, definition)
    definition.definitions?.subgraphs?.forEach(visit)
  }
  definitions.forEach(visit)
  return byId
}

/** The definition and every definition it nests, without unrelated siblings. */
function reachableDefinitions(
  byId: ReadonlyMap<string, ExportedSubgraph>,
  subgraphId: string
): ExportedSubgraph[] {
  const reached = new Map<string, ExportedSubgraph>()
  const pending = [subgraphId]
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    const definition = byId.get(id)
    if (!definition || reached.has(id)) continue
    const { definitions: _nested, ...flat } = definition
    reached.set(id, flat)
    for (const node of definition.nodes ?? []) pending.push(node.type)
  }
  return [...reached.values()]
}

/**
 * Clipboard items that add one instance of subgraph `subgraphId` together
 * with a copy of its definition, taken from the first workflow that defines
 * it. Inserting them mints fresh definition ids, so the copy is owned by the
 * receiving workflow and never shares the source workflow's live definition.
 * Returns nothing when no workflow defines it or its saved definitions are
 * not a valid clipboard payload.
 */
export function subgraphDefinitionCopyItems(
  workflows: Iterable<ComfyWorkflowJSON | null | undefined>,
  subgraphId: string
): ClipboardItems | undefined {
  for (const workflow of workflows) {
    const definitions = workflow?.definitions?.subgraphs
    if (!definitions?.length) continue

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
          properties: {}
        }
      ],
      subgraphs: structuredClone(definitions)
    })
    if (!parsed.success) continue
    const byId = definitionsById(parsed.data.subgraphs ?? [])
    if (!byId.has(subgraphId)) continue

    return {
      ...parsed.data,
      subgraphs: reachableDefinitions(byId, subgraphId)
    }
  }
  return undefined
}
