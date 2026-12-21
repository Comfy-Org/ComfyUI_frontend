import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

/** How long an edit stays marked before it fades. */
export const EDIT_MARK_HOLD_MS = 3000
/** Fade-out at the end of the hold. */
export const EDIT_MARK_FADE_MS = 300

export type OutsideAgentEditKind = 'add' | 'move' | 'widget' | 'link'

export interface OutsideAgentLinkEnds {
  fromNodeId: NodeId
  fromSlot: number
  toNodeId: NodeId
  toSlot: number
}

export interface OutsideAgentEditMark {
  id: number
  kind: OutsideAgentEditKind
  /** The outside client's own name, e.g. "Claude Code". */
  clientName: string
  nodeId: NodeId
  widgetName?: string
  link?: OutsideAgentLinkEnds
  /** True once the hold is over and the mark is fading out. */
  leaving: boolean
}

/** The latest off-screen edit on a node, kept until the person sees it. */
export type OutsideAgentEdgePointer = Omit<
  OutsideAgentEditMark,
  'id' | 'leaving'
>

/**
 * Edits an outside client (an MCP client such as Claude Code) applied to the
 * open canvas. Only code that applies an outside edit calls `markEdit`, so the
 * person's own edits are never marked.
 */
export const useOutsideAgentEditStore = defineStore('outsideAgentEdits', () => {
  const marks = shallowRef<OutsideAgentEditMark[]>([])
  const pointers = shallowRef<OutsideAgentEdgePointer[]>([])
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
    edit: Omit<OutsideAgentEditMark, 'id' | 'leaving'>,
    options: { offscreen: boolean },
  ) {
    const id = nextId++
    // One mark per node and kind: a new edit restarts the hold.
    marks.value = [
      ...marks.value.filter(
        (mark) => !(mark.nodeId === edit.nodeId && mark.kind === edit.kind),
      ),
      { ...edit, id, leaving: false },
    ]
    if (options.offscreen) showPointer(edit)

    later(EDIT_MARK_HOLD_MS, () => {
      marks.value = marks.value.map((mark) =>
        mark.id === id ? { ...mark, leaving: true } : mark,
      )
      later(EDIT_MARK_FADE_MS, () => {
        marks.value = marks.value.filter((mark) => mark.id !== id)
      })
    })
  }

  function showPointer(edit: OutsideAgentEdgePointer) {
    pointers.value = [
      ...pointers.value.filter((pointer) => pointer.nodeId !== edit.nodeId),
      edit,
    ]
  }

  function dismissPointer(nodeId: NodeId) {
    pointers.value = pointers.value.filter(
      (pointer) => pointer.nodeId !== nodeId,
    )
  }

  function clear() {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    marks.value = []
    pointers.value = []
  }

  return { marks, pointers, markEdit, dismissPointer, clear }
})
