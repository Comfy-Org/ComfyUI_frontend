import { toRaw } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { WorkflowSavedAsEvent } from '@/platform/workflow/management/stores/workflowStoreTypes'
import type { SelectedNode } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'
import type { RemovedSlots } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { ComposerPrompt } from '@/workbench/extensions/agent/types/composerPrompt'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'

export type PromptQueueDraft = {
  prompt: ComposerPrompt
  attachments: ComposerAttachment[]
  removedSlots?: RemovedSlots
}

export type PromptQueueItem = {
  id: string
  text: string
  attachments: ComposerAttachment[]
  prompt: ComposerPrompt
  references: WorkflowReference[]
  nodes: SelectedNode[]
  target: ComfyWorkflow | null
  /** Save As copies made of the target after the prompt was queued. */
  targetCopies?: readonly ComfyWorkflow[]
  removedSlots?: RemovedSlots
  /** Withdrawn before sending; only an explicit edit sends it again. */
  held?: boolean
}

export type PromptQueueState = {
  items: PromptQueueItem[]
  runningId: string | null
  editingId: string | null
  draft: PromptQueueDraft | null
  expanded: boolean
}

export type PromptQueueEvent =
  | { type: 'enqueued'; item: PromptQueueItem }
  | { type: 'started'; id: string }
  | { type: 'released'; id: string }
  | { type: 'finished'; id: string }
  | { type: 'withdrawn'; id: string }
  | { type: 'editStarted'; id: string; draft: PromptQueueDraft }
  | { type: 'editSubmitted'; item: PromptQueueItem }
  | { type: 'editCancelled' }
  | { type: 'deleted'; id: string }
  | { type: 'toggled' }
  | { type: 'savedAs'; event: WorkflowSavedAsEvent }
  | { type: 'cleared' }

export function emptyPromptQueue(): PromptQueueState {
  return {
    items: [],
    runningId: null,
    editingId: null,
    draft: null,
    expanded: true,
  }
}

function holdsQueuedNodes(
  item: PromptQueueItem,
  workflow: ComfyWorkflow | null,
): boolean {
  return [item.target, ...(item.targetCopies ?? [])].some(
    (holder) => holder !== null && toRaw(holder) === toRaw(workflow),
  )
}

/** Node tags of a queued prompt, only for its target and later copies of it. */
export function queuedNodesFor(
  item: PromptQueueItem,
  target: ComfyWorkflow | null,
): SelectedNode[] {
  return holdsQueuedNodes(item, target) ? item.nodes : []
}

export function visiblePromptQueueItems(
  state: PromptQueueState,
): PromptQueueItem[] {
  return state.items.filter((item) => item.id !== state.editingId)
}

export function nextPromptQueueItem(
  state: PromptQueueState,
): PromptQueueItem | undefined {
  if (state.runningId) return undefined
  return state.items.find((item) => item.id !== state.editingId && !item.held)
}

function itemById(
  items: PromptQueueItem[],
  id: string,
): PromptQueueItem | undefined {
  return items.find((item) => item.id === id)
}

function withoutItem(items: PromptQueueItem[], id: string): PromptQueueItem[] {
  return items.filter((item) => item.id !== id)
}

function reduceStarted(state: PromptQueueState, id: string): PromptQueueState {
  if (state.runningId || state.editingId === id) return state
  if (!itemById(state.items, id)) return state
  return { ...state, runningId: id }
}

function reduceReleased(state: PromptQueueState, id: string): PromptQueueState {
  if (state.runningId !== id) return state
  return { ...state, runningId: null }
}

function reduceFinished(state: PromptQueueState, id: string): PromptQueueState {
  if (state.runningId !== id) return state
  return {
    ...state,
    runningId: null,
    items: withoutItem(state.items, id),
  }
}

function reduceWithdrawn(
  state: PromptQueueState,
  id: string,
): PromptQueueState {
  if (state.runningId !== id) return state
  return {
    ...state,
    runningId: null,
    items: state.items.map((item) =>
      item.id === id ? { ...item, held: true } : item,
    ),
  }
}

function reduceEditStarted(
  state: PromptQueueState,
  id: string,
  draft: PromptQueueDraft,
): PromptQueueState {
  if (state.editingId || state.runningId === id) return state
  if (!itemById(state.items, id)) return state
  return { ...state, editingId: id, draft }
}

function reduceEditSubmitted(
  state: PromptQueueState,
  item: PromptQueueItem,
): PromptQueueState {
  if (state.editingId === null) return state
  return {
    ...state,
    items: itemById(state.items, state.editingId)?.held
      ? state.items.map((entry) =>
          entry.id === state.editingId ? item : entry,
        )
      : [...withoutItem(state.items, state.editingId), item],
    editingId: null,
    draft: null,
  }
}

function reduceEditCanceled(state: PromptQueueState): PromptQueueState {
  if (state.editingId === null) return state
  return { ...state, editingId: null, draft: null }
}

function reduceDeleted(state: PromptQueueState, id: string): PromptQueueState {
  if (state.runningId === id || state.editingId === id) return state
  if (!itemById(state.items, id)) return state
  return { ...state, items: withoutItem(state.items, id) }
}

function reduceSavedAs(
  state: PromptQueueState,
  { source, target }: WorkflowSavedAsEvent,
): PromptQueueState {
  return {
    ...state,
    items: state.items.map((item) =>
      holdsQueuedNodes(item, source)
        ? { ...item, targetCopies: [...(item.targetCopies ?? []), target] }
        : item,
    ),
  }
}

export function reducePromptQueue(
  state: PromptQueueState,
  event: PromptQueueEvent,
): PromptQueueState {
  switch (event.type) {
    case 'enqueued':
      return { ...state, items: [...state.items, event.item] }
    case 'started':
      return reduceStarted(state, event.id)
    case 'released':
      return reduceReleased(state, event.id)
    case 'finished':
      return reduceFinished(state, event.id)
    case 'withdrawn':
      return reduceWithdrawn(state, event.id)
    case 'editStarted':
      return reduceEditStarted(state, event.id, event.draft)
    case 'editSubmitted':
      return reduceEditSubmitted(state, event.item)
    case 'editCancelled':
      return reduceEditCanceled(state)
    case 'deleted':
      return reduceDeleted(state, event.id)
    case 'toggled':
      return { ...state, expanded: !state.expanded }
    case 'savedAs':
      return reduceSavedAs(state, event.event)
    case 'cleared':
      return emptyPromptQueue()
  }
}
