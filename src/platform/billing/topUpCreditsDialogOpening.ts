import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useDialogStore } from '@/stores/dialogStore'

let closes = 0

/** Returns whether an opening started now may still show its dialog. */
export function beginTopUpCreditsDialogOpening(): () => boolean {
  const identity = useWorkspaceIdentity()
  const closesAtStart = closes
  const identityGeneration = identity.identityGeneration
  const workspaceId = identity.activeWorkspaceId
  return () =>
    closes === closesAtStart &&
    identity.identityGeneration === identityGeneration &&
    identity.activeWorkspaceId === workspaceId
}

/** Closes the top-up dialog and cancels openings still loading it. */
export function closeTopUpCreditsDialog(): void {
  closes++
  useDialogStore().closeDialog({ key: 'top-up-credits' })
}
