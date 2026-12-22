import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

import type { OutsideClient } from './outsideAgentClients'

/** How long an edit stays marked before it fades. */
export const EDIT_MARK_HOLD_MS = 3000
/** Fade-out at the end of the hold. */
export const EDIT_MARK_FADE_MS = 300

export interface OutsideAgentEditMark {
  id: number
  client: OutsideClient
  nodeId: NodeId
  /** True once the hold is over and the mark is fading out. */
  leaving: boolean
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

  function markEdit(
    edit: OutsideAgentUnseenEdit,
    options: { offscreen: boolean },
  ) {
    const id = nextId++
    // One mark per node: a new edit restarts the hold.
    marks.value = [
      ...marks.value.filter((mark) => mark.nodeId !== edit.nodeId),
      { ...edit, id, leaving: false },
    ]
    if (options.offscreen)
      unseen.value = [
        ...unseen.value.filter((u) => u.nodeId !== edit.nodeId),
        edit,
      ]

    later(EDIT_MARK_HOLD_MS, () => {
      marks.value = marks.value.map((mark) =>
        mark.id === id ? { ...mark, leaving: true } : mark,
      )
      later(EDIT_MARK_FADE_MS, () => {
        marks.value = marks.value.filter((mark) => mark.id !== id)
      })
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
