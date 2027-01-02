import { reportError } from '@comfyorg/telemetry/reportError'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { isComfyAgentReady } from '@/platform/remoteConfig/comfyAgentFeature'
import { skillFetchReporting } from '@/platform/skills/api/skillPacksReporting'
import {
  isLoopbackOnlyRefusal,
  listSkillPacks,
  SkillPacksApiError,
} from '@/platform/skills/api/skillsApi'
import type { SkillPack } from '@/platform/skills/types'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

const AGENT_EXPERIENCE_FLAG = 'agent-in-app-experience'
const SKILL_PACKS_FLAG = 'agent-skill-packs'

function isGateOff(error: unknown): boolean {
  return error instanceof SkillPacksApiError && error.status === 404
}

export const useSkillPacksStore = defineStore('skillPacks', () => {
  const packs = ref<SkillPack[]>([])
  const loading = ref(false)
  const hasLoaded = ref(false)
  // CRUD can populate a partial cache; only a full listing proves absence.
  // Refreshes keep the last confirmation until a response replaces it.
  const catalogConfirmed = ref(false)
  const loadFailed = ref(false)
  const loadFailureReason = ref<string>()
  const loopbackRefused = ref(false)
  const catalogUnavailable = ref(false)
  const flagsEnabled = ref(false)
  // Disabled backend gates answer 404, independently of PostHog flags.
  const routesAvailable = ref(true)

  const agentHosted = computed(isComfyAgentReady)
  const surfaceEnabled = computed(() => flagsEnabled.value || agentHosted.value)
  const enabled = computed(() => surfaceEnabled.value && routesAvailable.value)

  let flagGateStarted = false
  let fetchGeneration = 0
  const catalogGeneration = ref(0)
  let inFlight: Promise<boolean> | undefined
  let catalogRequested = false
  const { resolvedUserInfo } = useCurrentUser()
  const workspace = useTeamWorkspaceStore()
  function currentScope(): string {
    return JSON.stringify([
      location.origin,
      api.apiURL('/agent/skills'),
      resolvedUserInfo.value?.id ?? null,
      workspace.workspaceId ?? null,
    ])
  }
  const scope = ref(currentScope())

  function invalidateCatalog(): void {
    fetchGeneration++
    catalogGeneration.value++
    inFlight = undefined
    packs.value = []
    loading.value = false
    hasLoaded.value = false
    catalogConfirmed.value = false
    loadFailed.value = false
    loadFailureReason.value = undefined
    loopbackRefused.value = false
    catalogUnavailable.value = false
    routesAvailable.value = true
  }

  watch(
    currentScope,
    (next) => {
      scope.value = next
      invalidateCatalog()
      if (catalogRequested && surfaceEnabled.value && resolvedUserInfo.value)
        void ensurePacks()
    },
    { flush: 'sync' },
  )

  watch(
    surfaceEnabled,
    (isEnabled, wasEnabled) => {
      if (wasEnabled && !isEnabled) invalidateCatalog()
      if (!wasEnabled && isEnabled && catalogRequested) {
        void fetchPacks().catch(reportFetchFailure)
      }
    },
    { flush: 'sync' },
  )

  async function subscribeCloudSkillPackFlags(): Promise<void> {
    if (__DISTRIBUTION__ !== 'cloud') return
    try {
      const { default: posthog } = await import('posthog-js')
      const sync = () => {
        flagsEnabled.value =
          posthog.isFeatureEnabled(AGENT_EXPERIENCE_FLAG) === true &&
          posthog.isFeatureEnabled(SKILL_PACKS_FLAG) === true
      }
      posthog.onFeatureFlags((_flags, _variants, context) => {
        // Ignore failed flag deliveries.
        if (context?.errorsLoading) return
        sync()
      })
      sync()
    } catch (error) {
      flagGateStarted = false
      reportError(error, {
        errorType: 'agent_skill_packs_flag_gate_failure',
        surface: 'agent',
      })
    }
  }

  async function startFlagGate({
    fetch = true,
  }: { fetch?: boolean } = {}): Promise<void> {
    catalogRequested ||= fetch
    if (flagGateStarted) {
      if (fetch && surfaceEnabled.value) {
        if (!routesAvailable.value) void fetchPacks().catch(reportFetchFailure)
        else void ensurePacks()
      }
      return
    }
    flagGateStarted = true
    if (fetch && surfaceEnabled.value)
      void fetchPacks().catch(reportFetchFailure)
    await subscribeCloudSkillPackFlags()
  }

  function reportFetchFailure(error: unknown): void {
    reportError(error, {
      errorType: 'error_fetching_agent_skill_packs',
      surface: 'agent',
      ...skillFetchReporting(error),
    })
  }

  function syncScope(): void {
    const next = currentScope()
    if (scope.value === next) return
    scope.value = next
    invalidateCatalog()
  }

  function fetchPacks(): Promise<boolean> {
    syncScope()
    catalogRequested = true
    if (inFlight) return inFlight
    const request = fetchPacksOnce().finally(() => {
      if (inFlight === request) inFlight = undefined
    })
    inFlight = request
    return request
  }

  function isCurrentScope(
    requestScope: string,
    requestGeneration?: number,
  ): boolean {
    syncScope()
    if (requestScope !== scope.value) return false
    return (
      requestGeneration === undefined ||
      requestGeneration === catalogGeneration.value
    )
  }

  // Syncs first: a backend change has no reactive source, so a response may be
  // the first to notice it and must move the store to the new scope.
  function isSuperseded(generation: number, requestScope: string): boolean {
    return !isCurrentScope(requestScope) || generation !== fetchGeneration
  }

  function applyCatalog(nextPacks: SkillPack[]): void {
    packs.value = nextPacks
    hasLoaded.value = true
    catalogConfirmed.value = true
    catalogUnavailable.value = false
    routesAvailable.value = true
  }

  async function fetchPacksOnce(): Promise<boolean> {
    const generation = ++fetchGeneration
    const requestScope = scope.value
    loading.value = true
    loadFailed.value = false
    loadFailureReason.value = undefined
    loopbackRefused.value = false
    catalogUnavailable.value = false
    try {
      const nextPacks = await listSkillPacks()
      if (isSuperseded(generation, requestScope)) return false
      applyCatalog(nextPacks)
      return true
    } catch (error) {
      if (isSuperseded(generation, requestScope)) return false
      if (isGateOff(error) && !catalogConfirmed.value) {
        packs.value = []
        hasLoaded.value = false
        catalogUnavailable.value = true
        return false
      }
      loadFailed.value = true
      if (isLoopbackOnlyRefusal(error)) {
        loopbackRefused.value = true
        loadFailureReason.value = error.message.trim() || undefined
      }
      throw error
    } finally {
      if (generation === fetchGeneration) loading.value = false
    }
  }

  function upsertPack(pack: SkillPack, requestScope = scope.value): void {
    syncScope()
    if (requestScope !== scope.value) return
    fetchGeneration++
    inFlight = undefined
    loading.value = false
    hasLoaded.value = true
    loadFailed.value = false
    loadFailureReason.value = undefined
    loopbackRefused.value = false
    catalogUnavailable.value = false
    const rest = packs.value.filter((existing) => existing.name !== pack.name)
    packs.value = [...rest, pack].sort((a, b) => a.name.localeCompare(b.name))
  }

  function removePack(name: string, requestScope = scope.value): void {
    syncScope()
    if (requestScope !== scope.value) return
    fetchGeneration++
    inFlight = undefined
    loading.value = false
    if (catalogConfirmed.value) {
      loadFailed.value = false
      loadFailureReason.value = undefined
      loopbackRefused.value = false
    } else if (loadFailed.value) {
      hasLoaded.value = false
    }
    catalogUnavailable.value = false
    packs.value = packs.value.filter((pack) => pack.name !== name)
  }

  function markUnavailable(): void {
    fetchGeneration++
    inFlight = undefined
    loading.value = false
    routesAvailable.value = false
    hasLoaded.value = false
    catalogConfirmed.value = false
    packs.value = []
  }

  async function refreshPacks(): Promise<void> {
    syncScope()
    if (!enabled.value) return
    await fetchPacks().catch(reportFetchFailure)
  }

  // Lists after any in-flight request, so the result covers earlier changes.
  async function refreshPacksInBackground(): Promise<void> {
    syncScope()
    const requestScope = scope.value
    if (inFlight) await inFlight.catch(() => undefined)
    if (!isCurrentScope(requestScope) || !enabled.value) return
    await fetchPacks().catch(reportFetchFailure)
  }

  async function ensurePacks(): Promise<void> {
    syncScope()
    if (
      !enabled.value ||
      loading.value ||
      (hasLoaded.value && !loadFailed.value)
    )
      return
    await refreshPacks()
  }

  return {
    packs,
    loading,
    hasLoaded,
    catalogConfirmed,
    catalogGeneration,
    loadFailed,
    loadFailureReason,
    loopbackRefused,
    catalogUnavailable,
    scope,
    enabled,
    flagsEnabled,
    routesAvailable,
    startFlagGate,
    fetchPacks,
    refreshPacks,
    refreshPacksInBackground,
    ensurePacks,
    isCurrentScope,
    upsertPack,
    removePack,
    markUnavailable,
  }
})
