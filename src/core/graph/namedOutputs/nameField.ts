import type { LGraph } from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

import { collapseRenamedLinkBadgeStack } from '@/lib/litegraph/src/canvas/linkBadges'
import {
  clearLinkSelection,
  selectSocketLinks,
} from '@/lib/litegraph/src/canvas/linkSelection'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { useLinkSelectionStore } from '@/stores/linkSelectionStore'
import { useNameFieldStore } from '@/core/graph/namedOutputs/nameFieldStore'
import type { NameFieldTarget } from '@/core/graph/namedOutputs/nameFieldStore'
import {
  isSubgraphInputNode,
  sourceNodeById,
} from '@/lib/litegraph/src/subgraph/linkEndNodes'

import {
  defaultOutputLabel,
  getOutputLabels,
  renameNamedLinks,
  setOutputName,
} from './namedOutputs'
import type { NameTakeover, SourceRef } from './namedOutputs'

/** A canvas that can open the name field: it clears its node selection so the toolbox anchors at the socket. */
export interface NameFieldHost extends LinkMutationHost {
  deselectAll(): void
}

function isSelectedOutput(output: { nodeId: NodeId; slot: number }): boolean {
  const socket = useLinkSelectionStore().selection?.socket
  return (
    socket?.direction === 'output' &&
    socket.nodeId === output.nodeId &&
    socket.slot === output.slot
  )
}

function openAtOutput(
  host: NameFieldHost,
  graph: LGraph,
  output: { nodeId: NodeId; slot: number },
  target: NameFieldTarget,
): void {
  const releasesSocket = !isSelectedOutput(output)
  host.deselectAll()
  selectSocketLinks(graph, { ...output, direction: 'output' })
  useNameFieldStore().open({ ...target, releasesSocket })
}

/** Closes the name field, releasing the socket selection it made to anchor itself. */
export function closeNameField(host: LinkMutationHost): void {
  const store = useNameFieldStore()
  if (store.target?.releasesSocket) clearLinkSelection(host)
  store.close()
}

/** Opens the toolbox name field on an output to give it a name. */
export function openOutputNameField(
  host: NameFieldHost,
  graph: LGraph,
  { node, slot }: SourceRef,
): void {
  const output = { nodeId: node.id, slot }
  openAtOutput(host, graph, output, {
    kind: 'output',
    ...output,
    inputId: isSubgraphInputNode(node) ? node.slots[slot].id : undefined,
  })
}

/** Opens the toolbox name field at the output of the first link to rename the listed getters. */
export function openLinkNameField(
  host: NameFieldHost,
  graph: LGraph,
  linkIds: readonly LinkId[],
  stackKey?: string,
): void {
  const link = linkIds.length ? graph.getLink(linkIds[0]) : undefined
  if (!link) return
  openAtOutput(
    host,
    graph,
    { nodeId: link.origin_id, slot: link.origin_slot },
    { kind: 'links', linkIds, stackKey },
  )
}

function resolveOutput(
  graph: LGraph,
  target: Extract<NameFieldTarget, { kind: 'output' }>,
): SourceRef | undefined {
  const node = sourceNodeById(graph, target.nodeId)
  if (!node) return
  const slot =
    isSubgraphInputNode(node) && target.inputId
      ? node.slots.findIndex((input) => input.id === target.inputId)
      : target.slot
  return slot < 0 ? undefined : { node, slot }
}

/** The text the name field starts with for its target. */
export function nameFieldValue(graph: LGraph, target: NameFieldTarget): string {
  if (target.kind === 'links')
    return (
      useLinkPresentationStore().getPresentation(
        graphScopeOf(graph),
        target.linkIds[0],
      )?.label ?? ''
    )
  const output = resolveOutput(graph, target)
  if (!output) return ''
  return getOutputLabels(graph, output).length
    ? ''
    : defaultOutputLabel(graph, output)
}

/** Applies the name entered in the field to its target. */
export function submitNameField(
  host: LinkMutationHost,
  graph: LGraph,
  target: NameFieldTarget,
  value: string,
): NameTakeover {
  const renamed: NameTakeover = { ok: true, disconnected: [] }
  if (target.kind === 'links') {
    renameNamedLinks(host, graph, target.linkIds, value)
    if (target.stackKey)
      collapseRenamedLinkBadgeStack(host, target.stackKey, value.trim())
    return renamed
  }
  const output = resolveOutput(graph, target)
  return output ? setOutputName(host, graph, output, value) : renamed
}
