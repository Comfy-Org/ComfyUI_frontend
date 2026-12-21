import type {
  ExecutableLGraphNode,
  LGraph,
} from '@/lib/litegraph/src/litegraph'

export type VirtualNodeFailure = Pick<ExecutableLGraphNode, 'id' | 'type'>

interface PromptBuilds {
  count: number
  failure?: { error: object; node: VirtualNodeFailure }
}

const promptBuilds = new WeakMap<LGraph, PromptBuilds>()

/** Increments each time a prompt build of `graph` begins. */
export function getPromptBuildCount(graph: LGraph): number {
  return promptBuilds.get(graph)?.count ?? 0
}

/** Starts a prompt build of `graph` and returns its build count. */
export function beginPromptBuild(graph: LGraph): number {
  const count = getPromptBuildCount(graph) + 1
  promptBuilds.set(graph, { count })
  return count
}

/** Records that `node` threw `error` in build `count`, unless a later build of `graph` has begun. */
export function recordVirtualNodeFailure(
  graph: LGraph,
  count: number,
  error: unknown,
  node: VirtualNodeFailure,
): void {
  if (typeof error !== 'object' || error === null) return
  if (getPromptBuildCount(graph) !== count) return
  promptBuilds.set(graph, {
    count,
    failure: { error, node: { id: node.id, type: node.type } },
  })
}

/** The virtual node that threw `error`, if exactly one build of `graph` began after `countBefore`. */
export function virtualNodeFailureSince(
  graph: LGraph,
  countBefore: number,
  error: unknown,
): VirtualNodeFailure | undefined {
  const builds = promptBuilds.get(graph)
  const failure = builds?.count === countBefore + 1 ? builds.failure : undefined
  return failure && failure.error === error ? failure.node : undefined
}
