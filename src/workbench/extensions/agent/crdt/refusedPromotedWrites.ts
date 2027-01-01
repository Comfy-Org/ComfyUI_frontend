import { isEqual } from 'es-toolkit'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

interface RefusedWrite {
  previous: unknown
  /** The edit being held; typing back to the baseline leaves nothing to hold. */
  value?: unknown
  /** The minter that registered the hold; its teardown drops it. */
  owner?: object
  active: () => boolean
  /** Same host and document, ignoring whether the canvas still shows the edit. */
  scoped?: () => boolean
  replay: () => void
}

const writes = new Map<string, Map<string, RefusedWrite>>()

function hostKey(node: LGraphNode): string | null {
  const rootGraphId = node.graph?.rootGraph.id
  return rootGraphId === undefined ? null : `${rootGraphId}:${node.id}`
}

export function replaceRefusedWrite(
  node: LGraphNode,
  name: string,
  next?: RefusedWrite,
): boolean {
  const key = hostKey(node)
  if (key === null) return false
  const pending = writes.get(key) ?? new Map<string, RefusedWrite>()
  const prior = pending.get(name)
  pending.delete(name)
  if (!next) {
    if (pending.size === 0) writes.delete(key)
    return false
  }
  if (prior && (prior.scoped ?? prior.active)()) next.previous = prior.previous
  if (next.value !== undefined && isEqual(next.previous, next.value)) {
    if (pending.size === 0) writes.delete(key)
    return true
  }
  pending.set(name, next)
  writes.set(key, pending)
  return false
}

/** Drop every hold a torn-down minter registered; its closures pin the graph. */
export function clearRefusedWrites(owner: object): void {
  for (const [key, pending] of writes) {
    for (const [name, write] of pending)
      if (write.owner === owner) pending.delete(name)
    if (pending.size === 0) writes.delete(key)
  }
}

export function hasRefusedWrite(node: LGraphNode, name: string): boolean {
  const key = hostKey(node)
  const pending = key === null ? undefined : writes.get(key)
  const write = pending?.get(name)
  if (!key || !pending || !write) return false
  if ((write.scoped ?? write.active)()) return true
  pending.delete(name)
  if (pending.size === 0 && writes.get(key) === pending) writes.delete(key)
  return false
}

export function holdsRefusedWrite(
  node: LGraphNode,
  name: string,
  value: unknown,
  { normalized }: { normalized: boolean },
): boolean {
  const key = hostKey(node)
  const pending = key === null ? undefined : writes.get(key)
  const write = pending?.get(name)
  if (!key || !pending || !write) return false
  if (!write.active()) {
    pending.delete(name)
    if (pending.size === 0) writes.delete(key)
    return false
  }
  if (!isEqual(write.previous, value)) {
    pending.delete(name)
    if (pending.size === 0) writes.delete(key)
    return false
  }
  if (!normalized) return true
  queueMicrotask(() => {
    if (pending.get(name) !== write) return
    if (write.active()) write.replay()
    if (pending.get(name) !== write) return
    pending.delete(name)
    if (pending.size === 0 && writes.get(key) === pending) writes.delete(key)
  })
  return true
}
