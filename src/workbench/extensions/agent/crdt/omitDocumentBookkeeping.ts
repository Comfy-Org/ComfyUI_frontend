import {
  NODE_INCARNATION_KEY,
  OPAQUE_WIDGETS_KEY,
  WIDGET_FORM_KEY
} from '@comfyorg/comfy-multi-player'
import { isPlainObject } from 'es-toolkit'
import { omit } from 'es-toolkit/compat'

import { omitClientLocalProperties } from '@/utils/clientLocalNodeProperties'

export function omitDocumentBookkeeping<T extends object>(record: T) {
  return omit(record, NODE_INCARNATION_KEY, OPAQUE_WIDGETS_KEY, WIDGET_FORM_KEY)
}

function omitFromNodeList(nodes: unknown): unknown {
  if (!Array.isArray(nodes)) return nodes
  return nodes.map((node: unknown) =>
    isPlainObject(node) ? omitClientLocalProperties(node) : node
  )
}

/**
 * Strips client-local node properties from a whole workflow (root nodes and
 * every subgraph definition), for a canvas sent to seed the shared document.
 */
export function omitClientLocalWorkflowProperties(
  workflow: Record<string, unknown>
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...workflow,
    nodes: omitFromNodeList(workflow.nodes)
  }
  const definitions = workflow.definitions
  if (isPlainObject(definitions) && Array.isArray(definitions.subgraphs)) {
    next.definitions = {
      ...definitions,
      subgraphs: definitions.subgraphs.map((subgraph: unknown) =>
        isPlainObject(subgraph)
          ? { ...subgraph, nodes: omitFromNodeList(subgraph.nodes) }
          : subgraph
      )
    }
  }
  return next
}
