import type {
  ClipboardItems,
  ISerialisedGraph,
  SerialisableGraph,
} from '@comfyorg/graph-model/serialisation'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { zClipboardItems } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useToast } from '@/components/ui/toast/toastStore'
import { migrateLegacyGroups } from '@/core/graph/migrateLegacyGroups'
import { t } from '@/i18n'
import { useNodeDefStore } from '@/stores/nodeDefStore'

import {
  dropLegacyLinkNulls,
  dropLegacyNodeNulls,
  dropLegacySubgraphNulls,
} from './legacyClipboardNulls'

type LegacyWorkflowGraph = Omit<ISerialisedGraph, 'links'> & {
  links?: ISerialisedGraph['links']
}

type WorkflowGraph = LegacyWorkflowGraph | SerialisableGraph | ComfyWorkflowJSON

export function workflowToClipboardItems(
  workflow: WorkflowGraph,
): ClipboardItems | undefined {
  const normalized = structuredClone(workflow)
  dropLegacyNulls(normalized.nodes ?? [])
  flattenSubgraphs(normalized.definitions?.subgraphs ?? []).forEach(
    dropLegacySubgraphNulls,
  )
  const migration = migrateLegacyGroups(
    normalized,
    useNodeDefStore().nodeDefsByName,
  )
  if (migration.kind === 'refused') {
    reportError(new Error('Legacy group migration refused'), {
      surface: 'graph',
      errorType: 'failure_pasting_legacy_group',
    })
    useToast().warning(t('toastMessages.legacyGroupMigrationRefused'))
    return
  }
  const graph = migration.kind === 'converted' ? migration.workflow : normalized

  return zClipboardItems.parse({
    nodes: dropLegacyNodeNulls(graph.nodes ?? []),
    groups: graph.groups ?? [],
    reroutes:
      graph.version === 0.4
        ? (graph.extra?.reroutes ?? [])
        : 'reroutes' in graph
          ? (graph.reroutes ?? [])
          : [],
    links: dropLegacyLinkNulls(getLinks(graph)),
    subgraphs: flattenSubgraphs(graph.definitions?.subgraphs ?? []).map(
      (subgraph) => {
        delete subgraph.definitions
        return dropLegacySubgraphNulls(subgraph)
      },
    ),
  })
}

function getLinks(graph: WorkflowGraph) {
  const presentation = graph.extra?.linkPresentation
  const parentIds = new Map<number, number | undefined>(
    graph.extra?.linkExtensions?.map(({ id: extensionId, parentId }) => [
      Number(extensionId),
      parentId,
    ]),
  )
  return (graph.links ?? []).map((entry) => {
    if (!Array.isArray(entry)) return entry
    const [id, origin_id, origin_slot, target_id, target_slot, type] = entry
    const link = {
      id,
      origin_id,
      origin_slot,
      target_id,
      target_slot,
      type,
      parentId: parentIds.get(id),
    }
    return { ...link, ...presentation?.[id] }
  })
}

interface NestedSubgraph {
  id: string
  nodes?: unknown
  inputs?: unknown
  outputs?: unknown
  definitions?: { subgraphs?: NestedSubgraph[] }
}

function flattenSubgraphs(definitions: NestedSubgraph[]): NestedSubgraph[] {
  const result: NestedSubgraph[] = []
  const visited = new Set<string>()

  function visit(subgraph: NestedSubgraph): void {
    if (visited.has(subgraph.id)) return
    visited.add(subgraph.id)

    const nested = subgraph.definitions?.subgraphs ?? []
    result.push(subgraph)
    nested.forEach(visit)
  }

  definitions.forEach(visit)
  return result
}
