import { isApplyingRemoteChange } from '@/lib/litegraph/src/graphIntents'
import type { CommitSource, DocumentUid } from '@/platform/extApi/types'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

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
  readonly checkpoint?: {
    readonly documentUid: DocumentUid
    readonly version: number
  }
}

const LOCKED: ReadonlySet<CallbackKind> = new Set([
  'presentation',
  'question',
  'prompt',
  'execution'
])
const READ_ONLY_UPDATES: ReadonlySet<CallbackKind> = new Set([
  'undo',
  'redo',
  'remote'
])
const reported = new Set<string>()
let current: RunningMark | undefined
let readOnlyUpdate: RunningMark | undefined

function refusesSaved({ kind }: RunningMark): boolean {
  return LOCKED.has(kind) || READ_ONLY_UPDATES.has(kind)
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
  event: {
    readonly source: CommitSource
    readonly documentUid: DocumentUid
    readonly version: number
  },
  packId: string,
  fn: () => T
): T {
  const { source } = event
  const kind = source === 'local' || source === 'load' ? 'update' : source
  const outer = readOnlyUpdate
  const mark: RunningMark = { kind, packId, checkpoint: event }
  if (!outer && READ_ONLY_UPDATES.has(kind)) readOnlyUpdate = mark
  try {
    return runningAs(mark, fn)
  } finally {
    readOnlyUpdate = outer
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

function refusal(member: string, { kind, packId }: RunningMark) {
  const reason =
    kind === 'remote'
      ? ('unsupported_in_shared_doc' as const)
      : ('edit_not_allowed' as const)
  const message = member + ' cannot edit inside a ' + kind + ' callback.'
  const key = packId + '\u0000' + kind
  if (!reported.has(key)) {
    reported.add(key)
    reportWarning('node_api_' + reason, packId + ': ' + message)
  }
  return { reason, message }
}

/** Refuses both immediate and queued writes during a remote frame or a read-only update. */
export function updateRefusal(member: string) {
  if (isApplyingRemoteChange())
    return refusal(member, { kind: 'remote', packId: runningPack() ?? 'host' })
  return readOnlyUpdate && refusal(member, readOnlyUpdate)
}

/** Identifies an immediate remote observer eligible for local layout updates. */
export function remoteCheckpoint() {
  if (current?.kind !== 'remote' || current !== readOnlyUpdate) return
  return current.checkpoint
}

/** Refuses saved edits during a remote write, a read-only callback or a restore. */
export function editRefusal(member: string) {
  return updateRefusal(member) ?? viewRefusal(member)
}

/** Refuses display edits inside locked callbacks. */
export function viewRefusal(member: string) {
  if (current && LOCKED.has(current.kind)) return refusal(member, current)
}

/** Runs `fn` as one undo step of the workflow on screen, joining a step already open. */
export function inOneStep<T>(fn: () => T): T {
  const workflow = useWorkflowStore().activeWorkflow
  const tracker = workflow?.changeTracker
  if (!workflow || !tracker) return fn()
  return tracker.runTransaction(fn)
}

/** Runs a user action of `packId` as one undo step, with edits allowed. */
export function runningUserAction<T>(packId: string, fn: () => T): T {
  return inOneStep(() => runningAs({ kind: 'user', packId }, fn))
}
