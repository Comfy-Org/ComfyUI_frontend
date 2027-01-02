import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'
import type { LinkTopology } from '@comfyorg/graph-model/linkTopology'
import { reportError } from '@comfyorg/telemetry/reportError'
import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import type { LGraphNode, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import { bypassInputIndex } from '@/lib/litegraph/src/node/bypassInputIndex'
import { useLinkStore } from '@/stores/linkStore'

/** A named slot of a node, entered through `hosts` (outermost first); resolution stops at an unknown host. */
export interface InstanceSlot {
  readonly node: LGraphNode
  readonly hosts: readonly SubgraphNode[]
  readonly name: string
}

interface TypedInput extends InstanceSlot {
  readonly type?: ISlotType
}

function instanceSlotKey({ node, hosts, name, type }: TypedInput): string {
  return JSON.stringify([...hosts.map((host) => host.id), node.id, name, type])
}

function sameHosts(
  a: readonly SubgraphNode[],
  b: readonly SubgraphNode[],
): boolean {
  return a.length === b.length && a.every((host, index) => host === b[index])
}

interface CachedSlot<T> {
  readonly hosts: readonly SubgraphNode[]
  readonly value: ComputedRef<T | undefined>
}

/** Caches `evaluate` per instance slot in a `computed`; a slot re-entered while evaluating yields `undefined`. */
export function memoizeBySlot<T, S extends TypedInput = InstanceSlot>(
  evaluate: (slot: S) => T | undefined,
): (slot: S) => T | undefined {
  const cache = new WeakMap<LGraphNode, Map<string, CachedSlot<T>>>()
  const evaluating = new Set<string>()

  return (slot) => {
    const key = instanceSlotKey(slot)
    if (evaluating.has(key)) {
      useLinkStore().getRevision()
      return undefined
    }

    const byKey = cache.get(slot.node) ?? new Map<string, CachedSlot<T>>()
    cache.set(slot.node, byKey)
    const cached = byKey.get(key)
    if (cached && sameHosts(cached.hosts, slot.hosts)) return cached.value.value

    const value = computed(() => {
      evaluating.add(key)
      try {
        return evaluate(slot)
      } finally {
        evaluating.delete(key)
      }
    })
    byKey.set(key, { hosts: slot.hosts, value })
    return value.value
  }
}

function linkInto(node: LGraphNode, slot: number): LinkTopology | undefined {
  const { graph } = node
  return graph
    ? useLinkStore().getInputSlotLink(graphScopeOf(graph), node.id, slot)
    : undefined
}

function inputNamed(
  node: LGraphNode,
  hosts: readonly SubgraphNode[],
  index: number,
): InstanceSlot | undefined {
  const name = node.inputs.at(index)?.name
  return name === undefined ? undefined : { node, hosts, name }
}

function enclosingHost(
  node: LGraphNode,
  hosts: readonly SubgraphNode[],
): SubgraphNode | undefined {
  const host = hosts.at(-1)
  return host?.subgraph === node.graph ? host : undefined
}

function hostsEnclosing(
  graph: LGraphNode['graph'],
  node: LGraphNode,
  hosts: readonly SubgraphNode[],
): readonly SubgraphNode[] | undefined {
  const graphs = [
    hosts[0]?.graph ?? node.graph,
    ...hosts.map((host) => host.subgraph),
  ]
  const depth = graphs.indexOf(graph)
  return depth === -1 ? undefined : hosts.slice(0, depth)
}

interface OutputStep {
  readonly node: LGraphNode
  readonly hosts: readonly SubgraphNode[]
  readonly index: number
}

function originOutput(
  graph: LGraphNode['graph'],
  hosts: readonly SubgraphNode[],
  link: LinkTopology,
): OutputStep | undefined {
  const node = graph?.getNodeById(link.originNodeId)
  return node ? { node, hosts, index: link.originSlot } : undefined
}

function stepIntoSubgraph(
  host: SubgraphNode,
  { hosts, index }: OutputStep,
  type: ISlotType,
  visited: ReadonlySet<string>,
): InstanceSlot | undefined {
  if (hosts.some((outer) => outer.subgraph === host.subgraph)) return undefined
  const link = useLinkStore().getInputSlotLink(
    graphScopeOf(host.subgraph),
    SUBGRAPH_OUTPUT_ID,
    index,
  )
  if (!link) return undefined

  if (link.originNodeId === SUBGRAPH_INPUT_ID)
    return typedSourceOf(inputNamed(host, hosts, link.originSlot), type)

  const inner = originOutput(host.subgraph, [...hosts, host], link)
  return inner && outputSource(inner, type, visited)
}

function stepThroughVirtualNode(
  step: OutputStep,
  type: ISlotType,
  visited: ReadonlySet<string>,
): InstanceSlot | undefined {
  const { node, hosts, index } = step
  const forwarded = virtualOutputOf(node, index)
  if (forwarded === null) return undefined
  if (forwarded) {
    const forwardedHosts = hostsEnclosing(forwarded.node.graph, node, hosts)
    return forwardedHosts
      ? outputSource(
          {
            node: forwarded.node,
            hosts: forwardedHosts,
            index: forwarded.slot,
          },
          type,
          visited,
        )
      : undefined
  }
  if (node.inputs.length === 0)
    return { node, hosts, name: node.outputs[index].name }
  return linkInto(node, index)
    ? typedSourceOf(inputNamed(node, hosts, index), type)
    : undefined
}

function virtualOutputOf(
  node: LGraphNode,
  index: number,
): { node: LGraphNode; slot: number } | undefined | null {
  try {
    return node.resolveVirtualOutput?.(index)
  } catch (error) {
    reportError(error, {
      errorType: 'failure_resolving_virtual_output_for_preview',
      surface: 'graph',
      level: 'warning',
      sentryMode: 'once_per_page',
      tags: { nodeType: node.type },
    })
    return null
  }
}

function outputSource(
  step: OutputStep,
  type: ISlotType,
  visited: ReadonlySet<string> = new Set(),
): InstanceSlot | undefined {
  const { node, hosts, index } = step
  const name = node.outputs.at(index)?.name
  if (name === undefined) return undefined
  const key = instanceSlotKey({ node, hosts, name })
  if (visited.has(key)) return undefined
  const next = new Set(visited).add(key)

  if (node.mode === LGraphEventMode.NEVER) return undefined

  if (node.mode === LGraphEventMode.BYPASS) {
    const outputType = node.outputs[index].type
    const bypassed = bypassInputIndex(node.inputs, outputType, index, type)
    return bypassed === -1
      ? undefined
      : sourceOf(inputNamed(node, hosts, bypassed))
  }

  if (node.isSubgraphNode()) return stepIntoSubgraph(node, step, type, next)
  if (node.isVirtualNode) return stepThroughVirtualNode(step, type, next)
  return { node, hosts, name }
}

function resolveInput({
  node,
  hosts,
  name,
  type,
}: TypedInput): InstanceSlot | undefined {
  const index = node.findInputSlot(name)
  if (index < 0) return undefined
  const link = linkInto(node, index)
  if (!link) return undefined

  if (link.originNodeId === SUBGRAPH_INPUT_ID) {
    const host = enclosingHost(node, hosts)
    return host
      ? typedSourceOf(
          inputNamed(host, hosts.slice(0, -1), link.originSlot),
          type,
        )
      : undefined
  }

  const origin = originOutput(node.graph, hosts, link)
  return origin && outputSource(origin, type ?? node.inputs[index].type)
}

const memoizedSourceOf = memoizeBySlot(resolveInput)

function typedSourceOf(
  input: InstanceSlot | undefined,
  type: ISlotType | undefined,
): InstanceSlot | undefined {
  return input && memoizedSourceOf({ ...input, type })
}

/** The input whose widget supplies `input` when no output does: the outermost host input it is promoted to, else itself. */
export function widgetInputOf(input: InstanceSlot): InstanceSlot | undefined {
  const { node, hosts, name } = input
  const index = node.findInputSlot(name)
  const link = index < 0 ? undefined : linkInto(node, index)
  if (!link) return input
  if (link.originNodeId !== SUBGRAPH_INPUT_ID) return undefined
  const host = enclosingHost(node, hosts)
  const hostInput =
    host && inputNamed(host, hosts.slice(0, -1), link.originSlot)
  return hostInput ? widgetInputOf(hostInput) : input
}

/** The output slot that supplies `input`, following subgraphs, bypass, and virtual nodes as execution does. */
export function sourceOf(
  input: InstanceSlot | undefined,
): InstanceSlot | undefined {
  return typedSourceOf(input, undefined)
}
