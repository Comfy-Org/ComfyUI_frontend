import type { LGraph } from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import type { Point2D as Point } from '@comfyorg/shared-frontend-utils/geometry'

import {
  defaultOutputLabel,
  getOutputLabels,
  renameNamedLinks,
  setOutputName,
} from '@/core/graph/namedOutputs/namedOutputs'
import type {
  NameTakeover,
  SourceRef,
} from '@/core/graph/namedOutputs/namedOutputs'
import { useNameFieldStore } from '@/core/graph/nameField/nameFieldStore'
import type { NameFieldTarget } from '@/core/graph/nameField/nameFieldStore'
import { collapseRenamedLinkBadgeStack } from '@/lib/litegraph/src/canvas/linkBadges'
import {
  clearLinkSelection,
  selectSocketAt,
  selectSocketLinks,
} from '@/lib/litegraph/src/canvas/linkSelection'
import { mutateLink } from '@/lib/litegraph/src/canvas/linkVisibility'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import {
  isSubgraphInputNode,
  sourceNodeById,
} from '@/lib/litegraph/src/subgraph/linkEndNodes'
import { Subgraph } from '@/lib/litegraph/src/subgraph/Subgraph'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { useLinkSelectionStore } from '@/stores/linkSelectionStore'

/** A canvas that can open the name field: it clears its node selection so the toolbox anchors at the socket. */
export interface NameFieldHost extends LinkMutationHost {
  deselectAll(): void
}

interface SocketRef {
  nodeId: NodeId
  slot: number
  direction: SlotDirection
}

function isSelectedSocket(socket: SocketRef): boolean {
  const selected = useLinkSelectionStore().selection?.socket
  return (
    selected?.direction === socket.direction &&
    selected.nodeId === socket.nodeId &&
    selected.slot === socket.slot
  )
}

function openAtSocket(
  host: NameFieldHost,
  graph: LGraph,
  socket: SocketRef,
  target: NameFieldTarget,
  position?: Point,
): void {
  const releasesSocket = !isSelectedSocket(socket)
  host.deselectAll()
  if (position) selectSocketAt(graph, socket, position)
  else selectSocketLinks(graph, socket)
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
  openAtSocket(
    host,
    graph,
    { ...output, direction: 'output' },
    {
      kind: 'output',
      ...output,
      inputId: isSubgraphInputNode(node) ? node.slots[slot].id : undefined,
    },
  )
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
  openAtSocket(
    host,
    graph,
    { nodeId: link.origin_id, slot: link.origin_slot, direction: 'output' },
    { kind: 'links', linkIds, stackKey },
  )
}

/** Opens the toolbox name field on a slot to change its display label, anchored at `position` when given. */
export function openSlotLabelField(
  host: NameFieldHost,
  graph: LGraph,
  socket: SocketRef,
  position?: Point,
): void {
  openAtSocket(host, graph, socket, { kind: 'slotLabel', ...socket }, position)
}

interface LabeledSlot {
  readonly label: string
  rename(label: string): void
}

function subgraphIoSlot(
  graph: Subgraph,
  { nodeId, slot }: SocketRef,
): LabeledSlot | undefined {
  const input = nodeId === graph.inputNode.id ? graph.inputs[slot] : undefined
  if (input)
    return {
      label: input.displayName,
      rename: (label) => graph.inputNode.renameSlot(input, label),
    }
  const output =
    nodeId === graph.outputNode.id ? graph.outputs[slot] : undefined
  if (output)
    return {
      label: output.displayName,
      rename: (label) => graph.outputNode.renameSlot(output, label),
    }
}

function labeledSlot(
  graph: LGraph,
  socket: SocketRef,
): LabeledSlot | undefined {
  if (graph instanceof Subgraph) {
    const ioSlot = subgraphIoSlot(graph, socket)
    if (ioSlot) return ioSlot
  }
  const node = graph.getNodeById(socket.nodeId)
  const slot =
    socket.direction === 'input'
      ? node?.inputs[socket.slot]
      : node?.outputs[socket.slot]
  if (!slot) return undefined
  return {
    label: slot.label || slot.localized_name || slot.name,
    rename: (label) => {
      slot.label = label
    },
  }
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
  if (target.kind === 'slotLabel')
    return labeledSlot(graph, target)?.label ?? ''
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
  if (target.kind === 'slotLabel') {
    const slot = labeledSlot(graph, target)
    const label = value.trim()
    if (!slot || !label || label === slot.label) return renamed
    mutateLink(host, () => {
      slot.rename(label)
      host.setDirty(true)
    })
    return renamed
  }
  const output = resolveOutput(graph, target)
  return output ? setOutputName(host, graph, output, value) : renamed
}
