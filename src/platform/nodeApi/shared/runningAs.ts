import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

import { reportWarning } from './reportWarning'

type CallbackKind =
  | 'presentation'
  | 'question'
  | 'prompt'
  | 'execution'
  | 'user'
  | 'requested'

/** Who runs now: the callback kind, the pack, and the hook a V4 handle names in its refusal. */
export interface RunningMark {
  readonly kind: CallbackKind
  readonly packId: string
  readonly hook?: string
}

const LOCKED: ReadonlySet<CallbackKind> = new Set([
  'presentation',
  'question',
  'prompt',
  'execution'
])
const reported = new Set<string>()
let current: RunningMark | undefined

/** Runs pack code under `mark`, or under a locked mark already running when `mark` would allow edits; work `fn` defers runs unmarked. */
export function runningAs<T>(mark: RunningMark, fn: () => T): T {
  const outer = current
  current =
    outer && LOCKED.has(outer.kind) && !LOCKED.has(mark.kind) ? outer : mark
  try {
    return fn()
  } finally {
    current = outer
  }
}

/** The locked callback running now, if any. */
export function lockedCallback(): RunningMark | undefined {
  return current && LOCKED.has(current.kind) ? current : undefined
}

/** The pack whose callback runs now, if the host marked one. */
export function runningPack(): string | undefined {
  return current?.packId
}

/** The `edit_not_allowed` refusal of `member` inside a locked callback, reported once per pack and kind; `undefined` outside one. */
export function editRefusal(
  member: string
):
  | { readonly reason: 'edit_not_allowed'; readonly message: string }
  | undefined {
  const locked = lockedCallback()
  if (!locked) return undefined
  const message = `${member} cannot edit inside a ${locked.kind} callback.`
  const key = `${locked.packId}\u0000${locked.kind}`
  if (!reported.has(key)) {
    reported.add(key)
    reportWarning('node_api_edit_not_allowed', `${locked.packId}: ${message}`)
  }
  return { reason: 'edit_not_allowed', message }
}

/** Runs `fn` as one undo step of the workflow on screen, joining a step already open. */
export function inOneStep<T>(fn: () => T): T {
  const tracker = useWorkflowStore().activeWorkflow?.changeTracker
  return tracker ? tracker.runTransaction(fn) : fn()
}

/** Runs a user action of `packId` as one undo step, with edits allowed. */
export function runningUserAction<T>(packId: string, fn: () => T): T {
  return inOneStep(() => runningAs({ kind: 'user', packId }, fn))
}
