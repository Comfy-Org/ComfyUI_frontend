import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { useTimeoutFn } from '@vueuse/core'
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

const HIGHLIGHT_HOLD_MS = 2000

interface EditingAgent {
  name: string
  icon: string
}

/** The node an agent last edited in one workflow. */
export interface AgentEdit {
  agent: EditingAgent
  rootGraphId: RootGraphId
  node: NodeLocatorId
}

export const useAgentEditHighlightStore = defineStore(
  'agentEditHighlight',
  () => {
    const current = shallowRef<AgentEdit | null>(null)
    const unseen = shallowRef<readonly AgentEdit[]>([])
    const hold = useTimeoutFn(
      () => {
        current.value = null
      },
      HIGHLIGHT_HOLD_MS,
      { immediate: false },
    )

    function highlight(edit: AgentEdit): void {
      current.value = edit
      hold.start()
    }

    function recordEdits({
      nodes,
      ...source
    }: Omit<AgentEdit, 'node'> & { nodes: readonly NodeLocatorId[] }): void {
      const edits = nodes.map((node) => ({ ...source, node }))
      const latest = edits.at(-1)
      if (!latest) return
      unseen.value = [
        ...unseen.value.filter(
          (edit) =>
            edit.rootGraphId !== source.rootGraphId ||
            !nodes.includes(edit.node),
        ),
        ...edits,
      ]
      highlight(latest)
    }

    function markSeen(edits: readonly AgentEdit[]): void {
      if (edits.length === 0) return
      unseen.value = unseen.value.filter((edit) => !edits.includes(edit))
    }

    function resetWorkflow(rootGraphId: RootGraphId): void {
      unseen.value = unseen.value.filter(
        (edit) => edit.rootGraphId !== rootGraphId,
      )
      if (current.value?.rootGraphId !== rootGraphId) return
      hold.stop()
      current.value = null
    }

    return { current, unseen, highlight, recordEdits, markSeen, resetWorkflow }
  },
)
