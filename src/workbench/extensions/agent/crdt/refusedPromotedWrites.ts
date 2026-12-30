import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

interface RefusedWrite {
  previous: unknown
  active: () => boolean
  replay: () => void
}

const writes = new WeakMap<LGraphNode, Map<string, RefusedWrite>>()

export function replaceRefusedWrite(
  node: LGraphNode,
  name: string,
  next?: RefusedWrite,
): void {
  const pending = writes.get(node) ?? new Map<string, RefusedWrite>()
  const prior = pending.get(name)
  pending.delete(name)
  if (!next) return
  // Several keystrokes can arrive before the first normalized snapshot.
  if (prior?.active()) next.previous = prior.previous
  pending.set(name, next)
  writes.set(node, pending)
}

export function holdsRefusedWrite(
  node: LGraphNode,
  name: string,
  value: unknown,
  { normalized }: { normalized: boolean },
): boolean {
  const pending = writes.get(node)
  const write = pending?.get(name)
  if (!pending || !write) return false
  if (!write.active()) {
    pending.delete(name)
    return false
  }
  if (!normalized) return true
  if (!Object.is(write.previous, value)) {
    pending.delete(name)
    return false
  }
  // Let sibling widgets finish projection before the minter reads them.
  queueMicrotask(() => {
    if (pending.get(name) !== write) return
    pending.delete(name)
    if (write.active()) write.replay()
  })
  return true
}
