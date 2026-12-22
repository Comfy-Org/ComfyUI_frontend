import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'

export interface AgentTurnTab {
  path: string
  awaitingApproval: boolean
}

/**
 * Cross-feature workflow-tab activity, keyed by tab path. Feature extensions
 * (the agent panel) write it; the topbar reads it, so the topbar never has to
 * import feature internals.
 */
export const useWorkflowTabActivityStore = defineStore(
  'workflowTabActivity',
  () => {
    const agentTurnTabs = shallowRef<readonly AgentTurnTab[]>([])
    const creatingTab = ref(false)
    const unseenModifiedPaths = ref<Set<string>>(new Set())
    const waitingEditPaths = shallowRef<ReadonlySet<string>>(new Set())
    /** Paths an outside client (an MCP client) is editing right now. */
    const outsideEditingPaths = shallowRef<ReadonlySet<string>>(new Set())
    /**
     * The outside client's name per path, so tab text can name it. Kept while
     * the tab is busy or has unseen changes from that client.
     */
    const clientLabels = shallowRef<ReadonlyMap<string, string>>(new Map())

    const editingPaths = computed(
      () =>
        new Set([
          ...agentTurnTabs.value.map(({ path }) => path),
          ...outsideEditingPaths.value,
        ]),
    )
    const awaitingApprovalPaths = computed(
      () =>
        new Set(
          agentTurnTabs.value.flatMap(({ path, awaitingApproval }) =>
            awaitingApproval ? [path] : [],
          ),
        ),
    )

    function setAgentTurnTabs(tabs: readonly AgentTurnTab[]): void {
      agentTurnTabs.value = tabs
    }

    function setWaitingEditPaths(paths: Iterable<string>): void {
      waitingEditPaths.value = new Set(paths)
    }

    function setOutsideClientEditing(
      path: string,
      clientLabel: string,
      editing: boolean,
    ): void {
      const paths = new Set(outsideEditingPaths.value)
      if (editing) paths.add(path)
      else paths.delete(path)
      outsideEditingPaths.value = paths
      clientLabels.value = new Map(clientLabels.value).set(path, clientLabel)
    }

    function forgetClientLabel(path: string): void {
      if (!clientLabels.value.has(path) || outsideEditingPaths.value.has(path))
        return
      const labels = new Map(clientLabels.value)
      labels.delete(path)
      clientLabels.value = labels
    }

    function setCreating(creating: boolean): void {
      creatingTab.value = creating
    }

    function markModified(path: string): void {
      unseenModifiedPaths.value.add(path)
    }

    function markSeen(path: string): void {
      unseenModifiedPaths.value.delete(path)
      forgetClientLabel(path)
    }

    function pruneClosed(openPaths: string[]): void {
      const open = new Set(openPaths)
      for (const path of unseenModifiedPaths.value)
        if (!open.has(path)) unseenModifiedPaths.value.delete(path)
      for (const path of clientLabels.value.keys())
        if (!open.has(path)) forgetClientLabel(path)
    }

    function clearAgentActivity(): void {
      agentTurnTabs.value = []
      creatingTab.value = false
      unseenModifiedPaths.value.clear()
      waitingEditPaths.value = new Set()
    }

    return {
      editingPaths,
      awaitingApprovalPaths,
      creatingTab,
      unseenModifiedPaths,
      waitingEditPaths,
      clientLabels,
      setAgentTurnTabs,
      setOutsideClientEditing,
      setWaitingEditPaths,
      setCreating,
      markModified,
      markSeen,
      pruneClosed,
      clearAgentActivity,
    }
  },
)
