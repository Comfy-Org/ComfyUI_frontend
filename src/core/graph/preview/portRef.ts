import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'
import type { LGraphNode, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import { bypassInputIndex } from '@/lib/litegraph/src/node/bypassInputIndex'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'

/** A node and the SubgraphNodes it was entered through, outermost first; resolution stops at an unknown host. */
export interface NodeInstance {
  readonly node: LGraphNode
  readonly hosts: readonly SubgraphNode[]
}

/** One input or output slot of one node instance. */
export interface PortRef {
  readonly instance: NodeInstance
  readonly slot: number
}

type Step =
  | { readonly kind: 'input'; readonly port: PortRef }
  | { readonly kind: 'output'; readonly port: PortRef }

type OutputResolution = Step | 'source' | undefined

function enclosingHost(instance: NodeInstance): SubgraphNode | undefined {
  const host = instance.hosts.at(-1)
  return host?.subgraph === instance.node.graph ? host : undefined
}

function outerInstance(host: SubgraphNode, inner: NodeInstance): NodeInstance {
  return { node: host, hosts: inner.hosts.slice(0, -1) }
}

function linkInto({ instance, slot }: PortRef) {
  const { graph } = instance.node
  return graph ? inputLink(graph, instance.node.id, slot) : undefined
}

function stepFromInput({ instance, slot }: PortRef): Step | undefined {
  const link = linkInto({ instance, slot })
  if (!link) return undefined

  if (link.origin_id === SUBGRAPH_INPUT_ID) {
    const host = enclosingHost(instance)
    return host
      ? {
          kind: 'input',
          port: {
            instance: outerInstance(host, instance),
            slot: link.origin_slot
          }
        }
      : undefined
  }

  const origin = instance.node.graph?.getNodeById(link.origin_id)
  return origin
    ? {
        kind: 'output',
        port: {
          instance: { node: origin, hosts: instance.hosts },
          slot: link.origin_slot
        }
      }
    : undefined
}

function stepIntoSubgraph(
  host: SubgraphNode,
  { instance, slot }: PortRef
): OutputResolution {
  const link = host.subgraph.outputNode.slots[slot]?.getLinks().at(0)
  if (!link) return undefined

  if (link.origin_id === SUBGRAPH_INPUT_ID)
    return { kind: 'input', port: { instance, slot: link.origin_slot } }

  const origin = host.subgraph.getNodeById(link.origin_id)
  return origin
    ? {
        kind: 'output',
        port: {
          instance: { node: origin, hosts: [...instance.hosts, host] },
          slot: link.origin_slot
        }
      }
    : undefined
}

function hostsEnclosing(
  graph: LGraphNode['graph'],
  { node, hosts }: NodeInstance
): readonly SubgraphNode[] | undefined {
  const graphs = [
    hosts[0]?.graph ?? node.graph,
    ...hosts.map((host) => host.subgraph)
  ]
  const depth = graphs.indexOf(graph)
  return depth === -1 ? undefined : hosts.slice(0, depth)
}

function stepThroughVirtualNode({ instance, slot }: PortRef): OutputResolution {
  const forwarded = instance.node.resolveVirtualOutput?.(slot)
  if (forwarded) {
    const hosts = hostsEnclosing(forwarded.node.graph, instance)
    return hosts
      ? {
          kind: 'output',
          port: {
            instance: { node: forwarded.node, hosts },
            slot: forwarded.slot
          }
        }
      : undefined
  }

  return linkInto({ instance, slot })
    ? { kind: 'input', port: { instance, slot } }
    : 'source'
}

function resolveOutput(port: PortRef, type: ISlotType): OutputResolution {
  const { node } = port.instance
  if (node.mode === LGraphEventMode.NEVER) return undefined

  if (node.mode === LGraphEventMode.BYPASS) {
    const outputType = node.outputs.at(port.slot)?.type
    if (outputType === undefined) return undefined
    const index = bypassInputIndex(node.inputs, outputType, port.slot, type)
    return index === -1
      ? undefined
      : { kind: 'input', port: { instance: port.instance, slot: index } }
  }

  if (node.isSubgraphNode()) return stepIntoSubgraph(node, port)
  if (node.isVirtualNode) return stepThroughVirtualNode(port)
  return 'source'
}

/** A port's identity: its instance path and slot. */
export function portKey({ instance, slot }: PortRef): string {
  const path = [...instance.hosts, instance.node].map((node) => node.id)
  return `${path.join(':')}:${slot}`
}

function stepKey({ kind, port }: Step): string {
  return `${kind}:${portKey(port)}`
}

/** The output that supplies `input`, following subgraphs, bypass, and virtual nodes as execution does. */
export function sourceOf(input: PortRef): PortRef | undefined {
  const type = input.instance.node.inputs.at(input.slot)?.type
  if (type === undefined) return undefined

  const visited = new Set<string>()
  let step: Step | undefined = { kind: 'input', port: input }
  while (step) {
    const key = stepKey(step)
    if (visited.has(key)) return undefined
    visited.add(key)

    if (step.kind === 'input') {
      step = stepFromInput(step.port)
      continue
    }

    const resolution = resolveOutput(step.port, type)
    if (resolution === 'source') return step.port
    step = resolution
  }
  return undefined
}
