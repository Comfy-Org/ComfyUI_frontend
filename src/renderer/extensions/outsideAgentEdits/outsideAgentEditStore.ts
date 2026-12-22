import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

import type { OutsideClient } from './outsideAgentClients'

/** How long the highlight stays on a client's last edited node. */
export const EDIT_MARK_HOLD_MS = 2000

export interface OutsideAgentEditMark {
  id: number
  client: OutsideClient
  nodeId: NodeId
}

/** A node edited off screen that the person hasn't seen yet. */
export interface OutsideAgentUnseenEdit {
  client: OutsideClient
  nodeId: NodeId
}

/**
 * Edits an outside client (an MCP client such as Claude Code) applied to the
 * open canvas. Only code that applies an outside edit calls `markEdit`, so the
 * person's own edits are never marked.
 */
export const useOutsideAgentEditStore = defineStore('outsideAgentEdits', () => {
  const marks = shallowRef<OutsideAgentEditMark[]>([])
  /** Off-screen edits, oldest first; one entry per node. */
  const unseen = shallowRef<OutsideAgentUnseenEdit[]>([])
  let nextId = 1
  const timers = new Set<ReturnType<typeof setTimeout>>()

  function later(ms: number, run: () => void) {
    const timer = setTimeout(() => {
      timers.delete(timer)
      run()
    }, ms)
    timers.add(timer)
  }

  /**
   * The client "grabs" the node it just edited: its highlight moves there at
   * once, leaving the previous node with no fade. One highlight per client.
   */
  function markEdit(
    edit: OutsideAgentUnseenEdit,
    options: { offscreen: boolean },
  ) {
    const id = nextId++
    marks.value = [
      ...marks.value.filter((mark) => mark.client.label !== edit.client.label),
      { ...edit, id },
    ]
    if (options.offscreen)
      unseen.value = [
        ...unseen.value.filter((u) => u.nodeId !== edit.nodeId),
        edit,
      ]

    // After the client's last edit, the highlight stays briefly, then goes.
    later(EDIT_MARK_HOLD_MS, () => {
      marks.value = marks.value.filter((mark) => mark.id !== id)
    })
  }

  function markSeen(nodeId: NodeId) {
    unseen.value = unseen.value.filter((u) => u.nodeId !== nodeId)
  }

  function clear() {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    marks.value = []
    unseen.value = []
  }

  return { marks, unseen, markEdit, markSeen, clear }
})
