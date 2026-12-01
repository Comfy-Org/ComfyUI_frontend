import { until } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

import type { AgentModelSelection } from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'
import {
  AgentApiError,
  createAgentRestClient,
  isModelSelectionDisabledRefusal,
  isModelUnavailableRefusal,
  isRetryableFeaturesError
} from '@/workbench/extensions/agent/services/agent/agentRestClient'

import { useAgentSendGateStore } from './agentSendGateStore'
import type {
  ModelSelectionEvent,
  ModelSelectionState
} from './modelSelectionState'
import {
  INITIAL_MODEL_SELECTION_STATE,
  activeModelSelectionData,
  normalizeModelThreadId,
  reduceModelSelection,
  resolveTurnModelSelection
} from './modelSelectionState'

type SaveModelSelectionOutcome =
  | { readonly status: 'saved' }
  | { readonly status: 'superseded' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'disabled' }
  | { readonly status: 'not_supported' }
  | { readonly status: 'failed'; readonly cause: unknown }

const DEFAULT_CACHE_MS = 30_000

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export const useAgentModelSelectionStore = defineStore(
  'agentModelSelection',
  () => {
    const api = createAgentRestClient()
    const state = shallowRef<ModelSelectionState>(INITIAL_MODEL_SELECTION_STATE)

    let activeLoadController: AbortController | null = null
    let activeLoadRequestId = 0
    let contextEpoch = 0
    let saveRevision = 0
    let appliedSaveRevision = 0
    let pendingSaveCount = 0
    let cacheExpiresAtMs = 0

    function advanceContextEpoch(): void {
      contextEpoch += 1
      pendingSaveCount = 0
    }

    function dispatch(event: ModelSelectionEvent): void {
      state.value = reduceModelSelection(state.value, event)
    }

    function cacheDurationMs(maxAgeSeconds: number | undefined): number {
      if (
        typeof maxAgeSeconds === 'number' &&
        Number.isFinite(maxAgeSeconds) &&
        maxAgeSeconds > 0
      ) {
        return maxAgeSeconds * 1000
      }
      return DEFAULT_CACHE_MS
    }

    function canReuseCache(
      normalizedThreadId: string | null,
      force: boolean
    ): boolean {
      if (force || Date.now() >= cacheExpiresAtMs) return false
      if (state.value.phase === 'unavailable') return true
      return (
        state.value.phase === 'ready' &&
        state.value.threadId === normalizedThreadId
      )
    }

    async function load(
      nextThreadId: string | null = null,
      options: { force?: boolean } = {}
    ): Promise<void> {
      const normalizedThreadId = normalizeModelThreadId(nextThreadId)
      const threadChanged = state.value.threadId !== normalizedThreadId

      if (canReuseCache(normalizedThreadId, options.force === true)) {
        if (threadChanged) {
          advanceContextEpoch()
          dispatch({
            type: 'load_unavailable',
            threadId: normalizedThreadId
          })
        }
        return
      }

      if (threadChanged) advanceContextEpoch()

      activeLoadController?.abort()
      const controller = new AbortController()
      activeLoadController = controller
      const requestId = ++activeLoadRequestId
      const loadContextEpoch = contextEpoch
      const appliedRevision = appliedSaveRevision

      dispatch({ type: 'load_started', threadId: normalizedThreadId })

      const result = await api.getModelFeatures({
        threadId: normalizedThreadId ?? undefined,
        signal: controller.signal
      })

      if (activeLoadController === controller) activeLoadController = null

      if (
        requestId !== activeLoadRequestId ||
        loadContextEpoch !== contextEpoch
      )
        return
      if (appliedRevision !== appliedSaveRevision || pendingSaveCount > 0)
        return

      if (result.ok) {
        cacheExpiresAtMs = Date.now() + cacheDurationMs(result.value.max_age_s)
        dispatch({
          type: 'load_succeeded',
          threadId: normalizedThreadId,
          features: result.value
        })
        return
      }

      if (isAbortError(result.cause)) return

      if (isRetryableFeaturesError(result.cause)) {
        cacheExpiresAtMs = 0
        dispatch({
          type: 'load_retryable_error',
          threadId: normalizedThreadId
        })
        return
      }

      cacheExpiresAtMs = Date.now() + DEFAULT_CACHE_MS
      dispatch({ type: 'load_unavailable', threadId: normalizedThreadId })
    }

    async function retry(): Promise<void> {
      await load(state.value.threadId, { force: true })
    }

    async function save(
      selectionId: string
    ): Promise<SaveModelSelectionOutcome> {
      const data = activeModelSelectionData(state.value)
      const match = data?.selections.find((option) => option.id === selectionId)
      if (!match) return { status: 'unavailable' }

      const startContextEpoch = contextEpoch
      const revision = ++saveRevision
      const sendGate = useAgentSendGateStore()
      if (sendGate.isSending) await until(() => sendGate.isSending).toBe(false)
      if (revision !== saveRevision || startContextEpoch !== contextEpoch)
        return { status: 'superseded' }

      const targetThreadId = state.value.threadId
      pendingSaveCount += 1
      let result: Awaited<ReturnType<typeof api.putModelPreference>>
      try {
        result =
          targetThreadId === null
            ? await api.putModelPreference(match.send)
            : await api.putThreadModelSelection(targetThreadId, match.send)
      } finally {
        if (startContextEpoch === contextEpoch) pendingSaveCount -= 1
      }

      if (startContextEpoch !== contextEpoch) return { status: 'superseded' }

      if (result.ok) {
        if (revision <= appliedSaveRevision) return { status: 'superseded' }
        appliedSaveRevision = revision
        dispatch({
          type: 'selection_saved',
          selectionId: result.value.selection
        })
        return { status: 'saved' }
      }

      const cause = result.cause
      if (isModelUnavailableRefusal(cause)) {
        cacheExpiresAtMs = 0
        await load(state.value.threadId, { force: true })
        return { status: 'unavailable' }
      }
      if (isModelSelectionDisabledRefusal(cause)) {
        cacheExpiresAtMs = 0
        await load(state.value.threadId, { force: true })
        return { status: 'disabled' }
      }
      if (cause instanceof AgentApiError && cause.status === 404) {
        cacheExpiresAtMs = Date.now() + DEFAULT_CACHE_MS
        dispatch({ type: 'load_unavailable', threadId: state.value.threadId })
        return { status: 'not_supported' }
      }

      if (
        pendingSaveCount === 0 &&
        state.value.phase === 'loading' &&
        activeLoadController === null
      ) {
        if (state.value.previous !== null) {
          dispatch({ type: 'load_restored' })
        } else {
          void load(state.value.threadId, { force: true })
        }
      }

      return { status: 'failed', cause }
    }

    function adoptThread(newThreadId: string): void {
      const normalized = normalizeModelThreadId(newThreadId)
      if (normalized === null) return
      dispatch({ type: 'thread_adopted', threadId: normalized })
    }

    function reset(): void {
      activeLoadController?.abort()
      activeLoadController = null
      activeLoadRequestId += 1
      advanceContextEpoch()
      saveRevision += 1
      appliedSaveRevision = saveRevision
      cacheExpiresAtMs = 0
      dispatch({ type: 'reset' })
    }

    function turnModelSelectionForThread(
      targetThreadId: string | null
    ): AgentModelSelection | undefined {
      if (state.value.threadId !== normalizeModelThreadId(targetThreadId))
        return undefined
      return resolveTurnModelSelection(state.value)
    }

    const activeData = computed(() => activeModelSelectionData(state.value))
    const phase = computed(() => state.value.phase)
    const threadId = computed(() => state.value.threadId)
    const selections = computed(() => activeData.value?.selections ?? [])
    const groups = computed(() => activeData.value?.groups ?? [])
    const defaultSelectionId = computed(
      () => activeData.value?.defaultSelectionId ?? null
    )
    const selectedId = computed(() => activeData.value?.selectedId ?? null)
    const selectionSource = computed(
      () => activeData.value?.selectionSource ?? null
    )
    const selectedModel = computed(() => {
      const data = activeData.value
      if (!data) return null
      return (
        data.selections.find((option) => option.id === data.selectedId) ??
        data.selections.at(0) ??
        null
      )
    })
    const hasModels = computed(() => selections.value.length > 0)
    const turnModelSelection = computed(() =>
      resolveTurnModelSelection(state.value)
    )

    return {
      phase,
      threadId,
      selections,
      groups,
      defaultSelectionId,
      selectedId,
      selectionSource,
      selectedModel,
      hasModels,
      turnModelSelection,
      turnModelSelectionForThread,
      load,
      retry,
      save,
      adoptThread,
      reset
    }
  }
)
