import { until } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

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
  | 'saved'
  | 'superseded'
  | 'unavailable'
  | 'disabled'
  | 'not_supported'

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
    let saveRevision = 0
    let appliedSaveRevision = 0
    let cacheExpiresAtMs = 0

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
      if (canReuseCache(normalizedThreadId, options.force === true)) return

      activeLoadController?.abort()
      const controller = new AbortController()
      activeLoadController = controller
      const requestId = ++activeLoadRequestId
      const revision = saveRevision
      const appliedRevision = appliedSaveRevision

      dispatch({ type: 'load_started', threadId: normalizedThreadId })

      try {
        const features = await api.getModelFeatures({
          threadId: normalizedThreadId ?? undefined,
          signal: controller.signal
        })
        if (requestId !== activeLoadRequestId) return
        if (
          revision !== saveRevision ||
          appliedRevision !== appliedSaveRevision
        )
          return
        cacheExpiresAtMs = Date.now() + cacheDurationMs(features.max_age_s)
        dispatch({
          type: 'load_succeeded',
          threadId: normalizedThreadId,
          features
        })
      } catch (error) {
        if (requestId !== activeLoadRequestId || isAbortError(error)) return
        if (
          revision !== saveRevision ||
          appliedRevision !== appliedSaveRevision
        )
          return
        if (isRetryableFeaturesError(error)) {
          cacheExpiresAtMs = 0
          dispatch({
            type: 'load_retryable_error',
            threadId: normalizedThreadId
          })
          return
        }
        cacheExpiresAtMs = Date.now() + DEFAULT_CACHE_MS
        dispatch({ type: 'load_unavailable', threadId: normalizedThreadId })
      } finally {
        if (activeLoadController === controller) activeLoadController = null
      }
    }

    async function retry(): Promise<void> {
      await load(state.value.threadId, { force: true })
    }

    async function save(
      selectionId: string
    ): Promise<SaveModelSelectionOutcome> {
      const data = activeModelSelectionData(state.value)
      const match = data?.selections.find((option) => option.id === selectionId)
      if (!match) return 'unavailable'

      const targetThreadId = state.value.threadId
      const revision = ++saveRevision
      const sendGate = useAgentSendGateStore()
      if (sendGate.isSending) await until(() => sendGate.isSending).toBe(false)
      if (revision !== saveRevision) return 'superseded'

      try {
        const saved =
          targetThreadId === null
            ? await api.putModelPreference(match.send)
            : await api.putThreadModelSelection(targetThreadId, match.send)
        if (revision <= appliedSaveRevision) return 'superseded'
        appliedSaveRevision = revision
        dispatch({
          type: 'selection_saved',
          threadId: targetThreadId,
          selectionId: saved.selection
        })
        return 'saved'
      } catch (error) {
        if (isModelUnavailableRefusal(error)) {
          cacheExpiresAtMs = 0
          await load(targetThreadId, { force: true })
          return 'unavailable'
        }
        if (isModelSelectionDisabledRefusal(error)) {
          cacheExpiresAtMs = 0
          await load(targetThreadId, { force: true })
          return 'disabled'
        }
        if (error instanceof AgentApiError && error.status === 404) {
          cacheExpiresAtMs = Date.now() + DEFAULT_CACHE_MS
          dispatch({ type: 'load_unavailable', threadId: targetThreadId })
          return 'not_supported'
        }
        throw error
      }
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
      saveRevision += 1
      appliedSaveRevision = saveRevision
      cacheExpiresAtMs = 0
      dispatch({ type: 'reset' })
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
      load,
      retry,
      save,
      adoptThread,
      reset
    }
  }
)
