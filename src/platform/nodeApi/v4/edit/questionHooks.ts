import { editWhileAsked } from '@/platform/nodeApi/shared/invalidArgument'
import { lockedCallback, runningAs } from '@/platform/nodeApi/shared/runningAs'

/** Runs the hook of `packId` the host asks a question; an edit it makes throws a `TypeError`, so the hook only answers. */
export function asking<T>(hook: string, packId: string, ask: () => T): T {
  return runningAs({ kind: 'question', packId, hook }, ask)
}

/** Throws a `TypeError` for an edit made while a locked callback runs. */
export function refuseEditWhileAsked(): void {
  const locked = lockedCallback()
  if (locked) throw editWhileAsked(locked.hook ?? `A ${locked.kind} callback`)
}
