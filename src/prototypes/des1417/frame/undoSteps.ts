import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

type Item = Record<string, unknown>

const isSame = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b)

const linksOf = (state: ComfyWorkflowJSON): unknown[] => state.links ?? []

function idOf(link: unknown): unknown {
  return Array.isArray(link) ? link[0] : (link as Item).id
}

/**
 * Repeats one change, the step from `before` to `after`, in another saved
 * state. It copies only the node fields and links that the change touched, so
 * what the person did in `state` stays.
 */
export function withChange(
  state: ComfyWorkflowJSON,
  before: ComfyWorkflowJSON,
  after: ComfyWorkflowJSON,
): ComfyWorkflowJSON {
  const oldNodes = new Map(
    before.nodes.map((node) => [String(node.id), node as unknown as Item]),
  )
  const changes = new Map<string, Item>()
  const added: ComfyWorkflowJSON['nodes'] = []
  for (const node of after.nodes) {
    const old = oldNodes.get(String(node.id))
    if (!old) {
      added.push(node)
      continue
    }
    const changed = Object.entries(node).filter(
      ([key, value]) => !isSame(value, old[key]),
    )
    if (changed.length > 0)
      changes.set(String(node.id), Object.fromEntries(changed))
  }

  const oldLinks = new Set(linksOf(before).map(idOf))
  const newLinks = new Set(linksOf(after).map(idOf))
  // Not structuredClone: the saved states can be reactive proxies.
  const next = {
    ...state,
    last_node_id: after.last_node_id,
    last_link_id: after.last_link_id,
    nodes: [
      ...state.nodes.map((node) => ({
        ...node,
        ...changes.get(String(node.id)),
      })),
      ...added,
    ],
    links: [
      ...linksOf(state).filter(
        (link) => !oldLinks.has(idOf(link)) || newLinks.has(idOf(link)),
      ),
      ...linksOf(after).filter((link) => !oldLinks.has(idOf(link))),
    ],
  }
  return JSON.parse(JSON.stringify(next))
}
