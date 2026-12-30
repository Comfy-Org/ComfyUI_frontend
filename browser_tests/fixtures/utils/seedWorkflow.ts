import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'

function highest(values: readonly unknown[]): number {
  return values.reduce<number>(
    (max, value) => (typeof value === 'number' && value > max ? value : max),
    0,
  )
}

/**
 * The backend mints a host doc from the workflow the frontend posts, so at
 * first subscribe the live graph and the doc hold the same nodes. Loading the
 * doc's seed into the tab a test is about to target keeps that parity.
 *
 * Seeds carry only the fields the doc projects; the per-node bookkeeping a
 * saved workflow always has is filled in so the strict schema accepts them.
 */
export function seedAsComfyWorkflow(seed: WorkflowJSON): ComfyWorkflowJSON {
  const workflow = {
    last_node_id: highest(seed.nodes.map((node) => node.id)),
    last_link_id: highest(
      seed.links.map((link) => (Array.isArray(link) ? link[0] : undefined)),
    ),
    version: 0.4,
    ...seed,
    nodes: seed.nodes.map((node, order) => ({
      flags: {},
      order,
      mode: 0,
      properties: {},
      ...node,
    })),
  }
  // Like app.loadGraphData, a workflow whose only schema faults are a custom
  // node's nameless slots still loads as saved. Any other fault still throws.
  const parsed = zComfyWorkflow.safeParse(workflow)
  if (parsed.success) return parsed.data
  if (
    parsed.error.issues.every((issue) => isNamelessSlotIssue(workflow, issue))
  )
    return workflow as unknown as ComfyWorkflowJSON
  throw parsed.error
}

/**
 * A fault on the name or type of a node slot that has no name, at the root or
 * inside a subgraph definition.
 */
function isNamelessSlotIssue(
  workflow: unknown,
  issue: { path: readonly PropertyKey[] },
): boolean {
  const path = issue.path
  const field = path.at(-1)
  const kind = path.at(-3)
  if (
    path.length < 5 ||
    (field !== 'name' && field !== 'type') ||
    typeof path.at(-2) !== 'number' ||
    (kind !== 'inputs' && kind !== 'outputs') ||
    typeof path.at(-4) !== 'number' ||
    path.at(-5) !== 'nodes'
  )
    return false
  const slot = path
    .slice(0, -1)
    .reduce<unknown>(
      (value, key) =>
        typeof value === 'object' && value !== null
          ? (value as Record<PropertyKey, unknown>)[key]
          : undefined,
      workflow,
    )
  return (
    typeof slot === 'object' &&
    slot !== null &&
    typeof (slot as { name?: unknown }).name !== 'string'
  )
}
