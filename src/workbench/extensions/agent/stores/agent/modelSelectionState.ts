import type {
  AgentModelFeatureGroup,
  AgentModelFeatureSelection,
  AgentModelFeatures,
  AgentModelSelection,
} from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'

type ModelSelectionSource = string

type RefusedSelectionScope =
  | { readonly kind: 'selections'; readonly ids: readonly string[] }
  | { readonly kind: 'all' }

export interface ModelSelectionData {
  readonly selections: readonly AgentModelFeatureSelection[]
  readonly groups: readonly AgentModelFeatureGroup[]
  readonly defaultSelectionId: string
  readonly selectedId: string
  readonly selectionSource: ModelSelectionSource
  readonly refusedSelection?: RefusedSelectionScope
}

export type ModelSelectionState =
  | { readonly phase: 'idle'; readonly threadId: string | null }
  | {
      readonly phase: 'loading'
      readonly threadId: string | null
      readonly previous: ModelSelectionData | null
      readonly previousThreadModel: AgentModelFeatureSelection | null
    }
  | {
      readonly phase: 'ready'
      readonly threadId: string | null
      readonly data: ModelSelectionData
    }
  | { readonly phase: 'unavailable'; readonly threadId: string | null }
  | { readonly phase: 'error'; readonly threadId: string | null }

export type ModelSelectionEvent =
  | { readonly type: 'load_started'; readonly threadId: string | null }
  | {
      readonly type: 'load_succeeded'
      readonly threadId: string | null
      readonly features: AgentModelFeatures
    }
  | { readonly type: 'load_unavailable'; readonly threadId: string | null }
  | { readonly type: 'load_retryable_error'; readonly threadId: string | null }
  | { readonly type: 'load_restored' }
  | {
      readonly type: 'override_refused'
      readonly scope: RefusedSelectionScope
    }
  | { readonly type: 'fallback_to_default' }
  | {
      readonly type: 'selection_saved'
      readonly selectionId: string
    }
  | { readonly type: 'thread_adopted'; readonly threadId: string }
  | { readonly type: 'reset' }

export const INITIAL_MODEL_SELECTION_STATE: ModelSelectionState = {
  phase: 'idle',
  threadId: null,
}

export function normalizeModelThreadId(
  threadId: string | null | undefined,
): string | null {
  if (!threadId || threadId === 'new') return null
  return threadId
}

export function activeModelSelectionData(
  state: ModelSelectionState,
): ModelSelectionData | null {
  if (state.phase === 'ready') return state.data
  if (state.phase === 'loading') return state.previous
  return null
}

export function selectedModelFromData(
  data: ModelSelectionData | null,
): AgentModelFeatureSelection | null {
  if (!data) return null
  return (
    data.selections.find((option) => option.id === data.selectedId) ??
    data.selections.at(0) ??
    null
  )
}

function previousDataForThread(
  state: ModelSelectionState,
  threadId: string | null,
): ModelSelectionData | null {
  if (state.threadId !== threadId) return null
  return activeModelSelectionData(state)
}

function previousThreadModelForLoad(
  state: ModelSelectionState,
  threadId: string | null,
): AgentModelFeatureSelection | null {
  if (state.threadId === threadId) {
    return state.phase === 'loading' ? state.previousThreadModel : null
  }
  return (
    selectedModelFromData(activeModelSelectionData(state)) ??
    (state.phase === 'loading' ? state.previousThreadModel : null)
  )
}

function mergeRefusedSelection(
  existing: RefusedSelectionScope | undefined,
  incoming: RefusedSelectionScope,
): RefusedSelectionScope {
  if (existing?.kind === 'all' || incoming.kind === 'all') {
    return { kind: 'all' }
  }
  const merged = new Set([...(existing?.ids ?? []), ...incoming.ids])
  return { kind: 'selections', ids: [...merged] }
}

function withRefusedSelection(
  state: ModelSelectionState,
  scope: RefusedSelectionScope,
): ModelSelectionState {
  if (state.phase === 'ready') {
    return {
      ...state,
      data: {
        ...state.data,
        refusedSelection: mergeRefusedSelection(
          state.data.refusedSelection,
          scope,
        ),
      },
    }
  }
  if (state.phase === 'loading' && state.previous !== null) {
    return {
      ...state,
      previous: {
        ...state.previous,
        refusedSelection: mergeRefusedSelection(
          state.previous.refusedSelection,
          scope,
        ),
      },
    }
  }
  return state
}

function withDefaultSelectionFallback(
  state: ModelSelectionState,
): ModelSelectionState {
  const existing = activeModelSelectionData(state)
  if (!existing) return state
  const updated: ModelSelectionData = {
    ...existing,
    selectedId: existing.defaultSelectionId,
    selectionSource: 'default',
  }
  if (state.phase === 'ready') return { ...state, data: updated }
  if (state.phase === 'loading') return { ...state, previous: updated }
  return state
}

function resolveDefaultSelectionId(
  selections: readonly AgentModelFeatureSelection[],
  requestedDefault: string | undefined,
): string {
  const hasDefault =
    requestedDefault !== undefined &&
    selections.some((option) => option.id === requestedDefault)
  return hasDefault ? requestedDefault : selections[0].id
}

function resolveInitialSelection(
  selections: readonly AgentModelFeatureSelection[],
  defaultSelectionId: string,
  serverSelected: AgentModelFeatures['selected'],
): { selectedId: string; selectionSource: ModelSelectionSource } {
  if (
    serverSelected &&
    selections.some((option) => option.id === serverSelected.selection)
  ) {
    return {
      selectedId: serverSelected.selection,
      selectionSource: serverSelected.source ?? 'default',
    }
  }

  return {
    selectedId: defaultSelectionId,
    selectionSource: 'default',
  }
}

function resolveFeaturesData(
  features: AgentModelFeatures,
): ModelSelectionData | null {
  const selections = features.selections ?? []
  if (!features.enabled || selections.length === 0) return null

  const defaultSelectionId = resolveDefaultSelectionId(
    selections,
    features.default_selection,
  )
  const { selectedId, selectionSource } = resolveInitialSelection(
    selections,
    defaultSelectionId,
    features.selected,
  )

  return {
    selections,
    groups: features.groups ?? [],
    defaultSelectionId,
    selectedId,
    selectionSource,
  }
}

export function reduceModelSelection(
  state: ModelSelectionState,
  event: ModelSelectionEvent,
): ModelSelectionState {
  switch (event.type) {
    case 'load_started':
      return {
        phase: 'loading',
        threadId: event.threadId,
        previous: previousDataForThread(state, event.threadId),
        previousThreadModel: previousThreadModelForLoad(state, event.threadId),
      }
    case 'load_succeeded': {
      const data = resolveFeaturesData(event.features)
      if (data === null) {
        return { phase: 'unavailable', threadId: event.threadId }
      }
      return { phase: 'ready', threadId: event.threadId, data }
    }
    case 'load_unavailable':
      return { phase: 'unavailable', threadId: event.threadId }
    case 'load_retryable_error':
      return {
        phase: 'error',
        threadId: event.threadId,
      }
    case 'load_restored': {
      if (state.phase !== 'loading' || state.previous === null) return state
      return {
        phase: 'ready',
        threadId: state.threadId,
        data: state.previous,
      }
    }
    case 'override_refused':
      return withRefusedSelection(state, event.scope)
    case 'fallback_to_default':
      return withDefaultSelectionFallback(state)
    case 'selection_saved': {
      const existing = activeModelSelectionData(state)
      if (
        !existing ||
        !existing.selections.some((option) => option.id === event.selectionId)
      )
        return state
      return {
        phase: 'ready',
        threadId: state.threadId,
        data: {
          ...existing,
          selectedId: event.selectionId,
          selectionSource: state.threadId === null ? 'saved_default' : 'thread',
          refusedSelection: undefined,
        },
      }
    }
    case 'thread_adopted': {
      if (state.threadId !== null) return state
      return { ...state, threadId: event.threadId }
    }
    case 'reset':
      return INITIAL_MODEL_SELECTION_STATE
  }
}

export function resolveTurnModelSelection(
  state: ModelSelectionState,
): AgentModelSelection | undefined {
  const data = activeModelSelectionData(state)
  if (!data) return undefined
  const { selections, defaultSelectionId, selectedId, refusedSelection } = data
  if (selectedId === defaultSelectionId) return undefined
  if (refusedSelection?.kind === 'all') return undefined
  if (
    refusedSelection?.kind === 'selections' &&
    refusedSelection.ids.includes(selectedId)
  )
    return undefined
  const match = selections.find((option) => option.id === selectedId)
  if (!match) return undefined
  return match.send.option_id !== undefined
    ? { model_id: match.send.model_id, option_id: match.send.option_id }
    : { model_id: match.send.model_id }
}
