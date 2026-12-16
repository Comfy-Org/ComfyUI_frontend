import { isApplyingRemoteChange } from '@/lib/litegraph/src/graphIntents'
import type { CommitSource } from '@/platform/extApi/types'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

import { applying } from './commits'
import { documentUid } from './identities'
import { reportWarning } from './reportWarning'

type CallbackKind =
  | 'presentation'
  | 'question'
  | 'prompt'
  | 'execution'
  | 'user'
  | 'requested'
  | 'update'
  | 'undo'
  | 'redo'
  | 'remote'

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
const RESTORING: ReadonlySet<CallbackKind> = new Set(['undo', 'redo'])
const reported = new Set<string>()
let current: RunningMark | undefined

function refusesSaved({ kind }: RunningMark): boolean {
  return kind === 'remote' || LOCKED.has(kind) || RESTORING.has(kind)
}

/** Runs pack code under `mark`, or under a mark already running that refuses saved edits when `mark` would allow them; work `fn` defers runs unmarked. */
export function runningAs<T>(mark: RunningMark, fn: () => T): T {
  const outer = current
  current = outer && refusesSaved(outer) && !refusesSaved(mark) ? outer : mark
  try {
    return fn()
  } finally {
    current = outer
  }
}

/** Updates after undo, redo or a remote change may only refresh the display. */
export function runningUpdate<T>(
  source: CommitSource,
  packId: string,
  fn: () => T
): T {
  const kind = source === 'local' || source === 'load' ? 'update' : source
  return runningAs({ kind, packId }, fn)
}

/** The locked callback running now, if any. */
export function lockedCallback(): RunningMark | undefined {
  return current && LOCKED.has(current.kind) ? current : undefined
}

/** The pack whose callback runs now, if the host marked one. */
export function runningPack(): string | undefined {
  return current?.packId
}

function refusal(
  member: string,
  refuses: (mark: RunningMark) => boolean
):
  | { readonly reason: 'edit_not_allowed'; readonly message: string }
  | undefined {
  if (!current || !refuses(current)) return undefined
  const { kind, packId } = current
  const message = `${member} cannot edit inside a ${kind} callback.`
  const key = `${packId}\u0000${kind}`
  if (!reported.has(key)) {
    reported.add(key)
    reportWarning('node_api_edit_not_allowed', `${packId}: ${message}`)
  }
  return { reason: 'edit_not_allowed', message }
}

/** Refuses saved edits during a remote write, a read-only callback or a restore. */
export function editRefusal(member: string) {
  if (current?.kind === 'remote' || isApplyingRemoteChange()) {
    const message = `${member} cannot edit during a remote change.`
    const packId = runningPack() ?? 'host'
    const key = `${packId}\u0000remote`
    if (!reported.has(key)) {
      reported.add(key)
      reportWarning(
        'node_api_unsupported_in_shared_doc',
        `${packId}: ${message}`
      )
    }
    return { reason: 'unsupported_in_shared_doc' as const, message }
  }
  return refusal(member, refusesSaved)
}

/** The `edit_not_allowed` refusal of a view or local call `member` makes inside a locked callback, reported once per pack and kind; `undefined` elsewhere. */
export function viewRefusal(member: string) {
  return refusal(member, (mark) => LOCKED.has(mark.kind))
}

/** The `edit_not_allowed` refusal of `member` inside an undo or redo update, reported once per pack and kind; `undefined` elsewhere. */
export function restoreRefusal(member: string) {
  return refusal(member, (mark) => RESTORING.has(mark.kind))
}

/** Runs `fn` as one undo step of the workflow on screen, joining a step already open. */
export function inOneStep<T>(fn: () => T): T {
  const workflow = useWorkflowStore().activeWorkflow
  const tracker = workflow?.changeTracker
  if (!workflow || !tracker) return fn()
  return applying(documentUid(workflow), () => tracker.runTransaction(fn))
}

/** Runs a user action of `packId` as one undo step, with edits allowed. */
export function runningUserAction<T>(packId: string, fn: () => T): T {
  return inOneStep(() => runningAs({ kind: 'user', packId }, fn))
}
