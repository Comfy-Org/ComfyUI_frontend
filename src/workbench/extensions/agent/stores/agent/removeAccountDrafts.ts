import { safeLocalStorage } from '@/base/storage/safeStorage'
import {
  getWorkspaceId,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'

export function removeAccountDrafts(previousAccount: string): void {
  const scope = `${encodeURIComponent(previousAccount)}:${getWorkspaceId()}`
  safeLocalStorage.removeItem(StorageKeys.agentComposerDraft(scope))
  safeLocalStorage.removeItem(StorageKeys.agentPendingSendDraft(scope))
}
