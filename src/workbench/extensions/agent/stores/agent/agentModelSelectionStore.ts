import { isInChina } from '@comfyorg/account-ui/auth/regionProbe'
import { until } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

import type {
  AgentModelFeatureSelection,
  AgentModelSelection,
} from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'
import {
  AgentApiError,
  createAgentRestClient,
  isInvalidFeaturesResponseError,
  isModelSelectionDisabledRefusal,
  isModelUnavailableRefusal,
  isNetworkFeaturesError,
  isRetryableHttpFeaturesError,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'

import { useAgentSendGateStore } from './agentSendGateStore'
import type {
  ModelSelectionData,
  ModelSelectionEvent,
  ModelSelectionState,
} from './modelSelectionState'
import {
  INITIAL_MODEL_SELECTION_STATE,
  activeModelSelectionData,
  normalizeModelThreadId,
  reduceModelSelection,
  resolveTurnModelSelection,
  selectedModelFromData,
} from './modelSelectionState'

type SaveModelSelectionOutcome =
  | { readonly status: 'saved' }
  | { readonly status: 'superseded' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'disabled' }
  | { readonly status: 'not_supported' }
  | { readonly status: 'failed'; readonly cause: unknown }

const DEFAULT_CACHE_MS = 30_000

/**
 * Users in mainland China start on the Fast option (product call, 2026-12-04):
 * a visible saved preference they can change, never a silent model swap.
 */
const CHINA_DEFAULT_SELECTION_ID = 'fast'

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export const useAgentModelSelectionStore = defineStore(
  'agentModelSelection',
  () => {
    const api = createAgentRestClient()
    const state = shallowRef<ModelSelectionState>(INITIAL_MODEL_SELECTION_STATE)

    type FeaturesResult = Awaited<ReturnType<typeof api.getModelFeatures>>
    interface DeferredRefresh {
      readonly contextEpoch: number
      readonly threadId: string | null
      readonly result: FeaturesResult
    }

    let activeLoadController: AbortController | null = null
    let activeLoadRequestId = 0
    let contextEpoch = 0
    let saveRevision = 0
    let appliedSaveRevision = 0
    let pendingSaveCount = 0
    let deferredRefresh: DeferredRefresh | null = null
    let cacheExpiresAtMs = 0
    let regionDefaultChecked = false

    function dispatch(event: ModelSelectionEvent): void {
      state.value = reduceModelSelection(state.value, event)
    }

    function advanceContextEpoch(): void {
      contextEpoch += 1
      pendingSaveCount = 0
      deferredRefresh = null
    }

    function invalidateActiveLoad(): void {
      activeLoadController?.abort()
      activeLoadController = null
      activeLoadRequestId += 1
      deferredRefresh = null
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
      force: boolean,
    ): boolean {
      if (force || Date.now() >= cacheExpiresAtMs) return false
      if (state.value.phase === 'unavailable') return true
      return (
        state.value.phase === 'ready' &&
        state.value.threadId === normalizedThreadId
      )
    }

    function applyLoadResult(
      normalizedThreadId: string | null,
      result: FeaturesResult,
    ): void {
      if (result.ok) {
        cacheExpiresAtMs = Date.now() + cacheDurationMs(result.value.max_age_s)
        dispatch({
          type: 'load_succeeded',
          threadId: normalizedThreadId,
          features: result.value,
        })
        return
      }

      if (isAbortError(result.cause)) return

      if (
        isRetryableHttpFeaturesError(result.cause) ||
        isInvalidFeaturesResponseError(result.cause) ||
        isNetworkFeaturesError(result.cause)
      ) {
        cacheExpiresAtMs = 0
        dispatch({
          type: 'load_retryable_error',
          threadId: normalizedThreadId,
        })
        return
      }

      cacheExpiresAtMs = Date.now() + DEFAULT_CACHE_MS
      dispatch({ type: 'load_unavailable', threadId: normalizedThreadId })
    }

    function tryReuseCachedLoad(
      normalizedThreadId: string | null,
      threadChanged: boolean,
      force: boolean,
    ): boolean {
      if (!canReuseCache(normalizedThreadId, force)) return false
      if (threadChanged) {
        advanceContextEpoch()
        dispatch({
          type: 'load_unavailable',
          threadId: normalizedThreadId,
        })
      }
      return true
    }

    async function load(
      nextThreadId: string | null = null,
      options: { force?: boolean } = {},
    ): Promise<void> {
      const normalizedThreadId = normalizeModelThreadId(nextThreadId)
      const threadChanged = state.value.threadId !== normalizedThreadId

      if (
        tryReuseCachedLoad(
          normalizedThreadId,
          threadChanged,
          options.force === true,
        )
      )
        return

      if (threadChanged) advanceContextEpoch()

      invalidateActiveLoad()
      const controller = new AbortController()
      activeLoadController = controller
      const requestId = activeLoadRequestId
      const loadContextEpoch = contextEpoch
      const appliedRevision = appliedSaveRevision

      dispatch({ type: 'load_started', threadId: normalizedThreadId })

      const result = await api.getModelFeatures({
        threadId: normalizedThreadId ?? undefined,
        signal: controller.signal,
      })

      if (activeLoadController === controller) activeLoadController = null

      if (
        requestId !== activeLoadRequestId ||
        loadContextEpoch !== contextEpoch ||
        appliedRevision !== appliedSaveRevision
      )
        return

      if (pendingSaveCount > 0) {
        deferredRefresh = {
          contextEpoch: loadContextEpoch,
          threadId: normalizedThreadId,
          result,
        }
        return
      }

      applyLoadResult(normalizedThreadId, result)
      void applyRegionDefault()
    }

    function needsRegionDefault(): boolean {
      if (state.value.phase !== 'ready' || state.value.threadId !== null)
        return false
      const data = state.value.data
      return (
        data.selectionSource === 'default' &&
        data.defaultSelectionId !== CHINA_DEFAULT_SELECTION_ID &&
        data.selections.some(
          (option) => option.id === CHINA_DEFAULT_SELECTION_ID,
        )
      )
    }

    /**
     * Once per session, a caller with no saved choice who is in mainland
     * China gets Fast saved as their preference, so the picker shows it.
     * A saved or thread selection always wins.
     */
    async function applyRegionDefault(): Promise<void> {
      if (regionDefaultChecked || state.value.phase !== 'ready') return
      if (state.value.threadId !== null) return
      regionDefaultChecked = true
      if (!needsRegionDefault()) return
      const revisionBeforeProbe = saveRevision
      const inChina = await isInChina().catch(() => false)
      // A pick made while the probe ran wins, and a turn already sending
      // started on the server default, so leave its thread alone.
      if (!inChina || saveRevision !== revisionBeforeProbe) return
      if (useAgentSendGateStore().isSending || !needsRegionDefault()) return
      await save(CHINA_DEFAULT_SELECTION_ID)
    }

    async function retry(): Promise<void> {
      await load(state.value.threadId, { force: true })
    }

    function matchesSentModel(
      sent: AgentModelSelection,
      currentSend: AgentModelSelection,
    ): boolean {
      if (sent.model_id !== currentSend.model_id) return false
      if (sent.option_id === undefined) return true
      return sent.option_id === currentSend.option_id
    }

    function findSelectedOption(
      data: ModelSelectionData | null,
    ): AgentModelFeatureSelection | undefined {
      return data?.selections.find((option) => option.id === data.selectedId)
    }

    function matchesRefusedOption(
      data: ModelSelectionData | null,
      failedModelSelection: AgentModelSelection | undefined,
    ): string | null {
      if (!data) return null
      if (failedModelSelection === undefined) return data.selectedId
      const currentOption = findSelectedOption(data)
      if (
        !currentOption ||
        !matchesSentModel(failedModelSelection, currentOption.send)
      )
        return null
      return currentOption.id
    }

    async function handleTurnModelUnavailable(
      failedThreadId: string | null,
      failedModelSelection?: AgentModelSelection,
    ): Promise<void> {
      const normalized = normalizeModelThreadId(failedThreadId)
      if (normalized !== state.value.threadId) return
      const startEpoch = contextEpoch
      const current = activeModelSelectionData(state.value)
      const refusedId = matchesRefusedOption(current, failedModelSelection)
      if (failedModelSelection !== undefined && refusedId === null) return
      if (refusedId !== null) {
        dispatch({
          type: 'override_refused',
          scope: { kind: 'selections', ids: [refusedId] },
        })
        dispatch({ type: 'fallback_to_default' })
      }
      await load(normalized, { force: true })
      if (startEpoch !== contextEpoch || state.value.threadId !== normalized)
        return
      if (
        matchesRefusedOption(
          activeModelSelectionData(state.value),
          failedModelSelection,
        ) !== null
      ) {
        dispatch({ type: 'fallback_to_default' })
      }
    }

    function flushDeferredRefresh(): boolean {
      if (
        deferredRefresh === null ||
        deferredRefresh.contextEpoch !== contextEpoch
      ) {
        return false
      }
      const pending = deferredRefresh
      deferredRefresh = null
      applyLoadResult(pending.threadId, pending.result)
      return true
    }

    function recoverAfterSaveFailure(): void {
      if (pendingSaveCount !== 0) return
      if (flushDeferredRefresh()) return
      if (state.value.phase !== 'loading' || activeLoadController !== null)
        return
      if (state.value.previous !== null) {
        dispatch({ type: 'load_restored' })
      } else {
        void load(state.value.threadId, { force: true })
      }
    }

    async function handleRefusedSave(
      scope: Extract<
        ModelSelectionEvent,
        { type: 'override_refused' }
      >['scope'],
      revision: number,
      startContextEpoch: number,
      status: 'unavailable' | 'disabled',
    ): Promise<SaveModelSelectionOutcome> {
      if (
        startContextEpoch !== contextEpoch ||
        revision <= appliedSaveRevision
      ) {
        return { status }
      }
      deferredRefresh = null
      cacheExpiresAtMs = 0
      dispatch({ type: 'override_refused', scope })
      if (status === 'unavailable') dispatch({ type: 'fallback_to_default' })
      await load(state.value.threadId, { force: true })
      if (
        status === 'unavailable' &&
        startContextEpoch === contextEpoch &&
        revision > appliedSaveRevision
      ) {
        dispatch({ type: 'fallback_to_default' })
      }
      return { status }
    }

    async function handleSaveFailure(
      cause: unknown,
      selectionId: string,
      revision: number,
      startContextEpoch: number,
    ): Promise<SaveModelSelectionOutcome> {
      if (isModelUnavailableRefusal(cause)) {
        return handleRefusedSave(
          { kind: 'selections', ids: [selectionId] },
          revision,
          startContextEpoch,
          'unavailable',
        )
      }
      if (isModelSelectionDisabledRefusal(cause)) {
        return handleRefusedSave(
          { kind: 'all' },
          revision,
          startContextEpoch,
          'disabled',
        )
      }
      if (cause instanceof AgentApiError && cause.status === 404) {
        invalidateActiveLoad()
        cacheExpiresAtMs = Date.now() + DEFAULT_CACHE_MS
        dispatch({ type: 'load_unavailable', threadId: state.value.threadId })
        return { status: 'not_supported' }
      }
      recoverAfterSaveFailure()
      return { status: 'failed', cause }
    }

    async function persistSelection(
      targetThreadId: string | null,
      selection: Parameters<typeof api.putModelPreference>[0],
      startContextEpoch: number,
    ): Promise<Awaited<ReturnType<typeof api.putModelPreference>>> {
      pendingSaveCount += 1
      try {
        return targetThreadId === null
          ? await api.putModelPreference(selection)
          : await api.putThreadModelSelection(targetThreadId, selection)
      } finally {
        if (startContextEpoch === contextEpoch) pendingSaveCount -= 1
      }
    }

    async function commitSavedSelection(
      selectionId: string,
      revision: number,
    ): Promise<SaveModelSelectionOutcome> {
      const currentSelections = activeModelSelectionData(
        state.value,
      )?.selections
      if (!currentSelections?.some((option) => option.id === selectionId)) {
        if (
          pendingSaveCount === 0 &&
          !flushDeferredRefresh() &&
          activeLoadController === null
        ) {
          await load(state.value.threadId, { force: true })
        }
        return { status: 'saved' }
      }
      appliedSaveRevision = revision
      deferredRefresh = null
      dispatch({ type: 'selection_saved', selectionId })
      return { status: 'saved' }
    }

    async function save(
      selectionId: string,
    ): Promise<SaveModelSelectionOutcome> {
      const initialData = activeModelSelectionData(state.value)
      if (!initialData?.selections.some((option) => option.id === selectionId))
        return { status: 'unavailable' }

      const startContextEpoch = contextEpoch
      const revision = ++saveRevision
      const sendGate = useAgentSendGateStore()
      if (sendGate.isSending) await until(() => sendGate.isSending).toBe(false)
      if (revision !== saveRevision || startContextEpoch !== contextEpoch)
        return { status: 'superseded' }

      const currentMatch = activeModelSelectionData(
        state.value,
      )?.selections.find((option) => option.id === selectionId)
      if (!currentMatch) return { status: 'unavailable' }

      const result = await persistSelection(
        state.value.threadId,
        currentMatch.send,
        startContextEpoch,
      )
      if (startContextEpoch !== contextEpoch) return { status: 'superseded' }

      if (!result.ok) {
        return handleSaveFailure(
          result.cause,
          selectionId,
          revision,
          startContextEpoch,
        )
      }
      if (revision <= appliedSaveRevision) return { status: 'superseded' }
      return commitSavedSelection(result.value.selection, revision)
    }

    function adoptThread(newThreadId: string): void {
      const normalized = normalizeModelThreadId(newThreadId)
      if (normalized === null) return
      dispatch({ type: 'thread_adopted', threadId: normalized })
    }

    function reset(): void {
      invalidateActiveLoad()
      advanceContextEpoch()
      saveRevision += 1
      appliedSaveRevision = saveRevision
      cacheExpiresAtMs = 0
      regionDefaultChecked = false
      dispatch({ type: 'reset' })
    }

    /**
     * Returns the last confirmed selection without waiting on an in-flight
     * `save` PUT; sends before the PUT resolves keep the prior selection.
     */
    function turnModelSelectionForThread(
      targetThreadId: string | null,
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
    const selectedId = computed(() => activeData.value?.selectedId ?? null)
    const selectionSource = computed(
      () => activeData.value?.selectionSource ?? null,
    )
    const selectedModel = computed(() =>
      selectedModelFromData(activeData.value),
    )
    const switchingDisplayModel = computed(() =>
      state.value.phase === 'loading' ? state.value.previousThreadModel : null,
    )
    const hasModels = computed(() => selections.value.length > 0)
    const turnModelSelection = computed(() =>
      resolveTurnModelSelection(state.value),
    )

    return {
      phase,
      threadId,
      selections,
      groups,
      selectedId,
      selectionSource,
      selectedModel,
      switchingDisplayModel,
      hasModels,
      turnModelSelection,
      turnModelSelectionForThread,
      load,
      retry,
      handleTurnModelUnavailable,
      save,
      adoptThread,
      reset,
    }
  },
)
