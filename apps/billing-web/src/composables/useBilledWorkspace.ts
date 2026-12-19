import { boundWorkspaceId } from '@/entry/workspaceBinding'
import { useBilledScope } from '@/session/billingWebAuth'

export function useBilledWorkspace(): () => string | undefined {
  const session = useBilledScope()
  return () => session.value?.workspace.id ?? boundWorkspaceId()
}
