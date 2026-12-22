import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTabActivityStore } from '@/stores/workflowTabActivityStore'

import type { OutsideClient } from './outsideAgentClients'
import { EDIT_MARK_HOLD_MS } from './outsideAgentEditStore'

/** Per workflow path: ends the busy state after the client's last edit. */
const holdTimers = new Map<string, ReturnType<typeof setTimeout>>()

/**
 * Shows an outside client's edits on the workflow tab, with the same rules as
 * Comfy Agent: busy while it edits, and an unseen dot on a tab that isn't
 * open. The busy state ends with the canvas highlight's hold.
 */
export function useOutsideAgentTabActivity() {
  const tabActivity = useWorkflowTabActivityStore()
  const workflowStore = useWorkflowStore()

  function noteEdit(path: string, client: OutsideClient) {
    tabActivity.setOutsideClientEditing(path, client.label, true)
    if (workflowStore.activeWorkflow?.path !== path)
      tabActivity.markModified(path)

    clearTimeout(holdTimers.get(path))
    holdTimers.set(
      path,
      setTimeout(() => {
        holdTimers.delete(path)
        tabActivity.setOutsideClientEditing(path, client.label, false)
      }, EDIT_MARK_HOLD_MS),
    )
  }

  function noteEditOnActiveTab(client: OutsideClient) {
    const path = workflowStore.activeWorkflow?.path
    if (path) noteEdit(path, client)
  }

  return { noteEdit, noteEditOnActiveTab }
}
