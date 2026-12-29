import { reportError } from '@comfyorg/telemetry/reportError'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { skillFetchReporting } from '@/platform/skills/api/skillPacksReporting'
import {
  isLoopbackOnlyRefusal,
  listBuiltinSkills,
} from '@/platform/skills/api/skillsApi'
import {
  filterVisibleBuiltinSkills,
  filterVisibleUserPacks,
  findCatalogSkill,
} from '@/platform/skills/skillCatalogLookup'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { BuiltinSkill, SkillPack } from '@/platform/skills/types'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

export const useBuiltinSkillsStore = defineStore('builtinSkills', () => {
  const skillPacks = useSkillPacksStore()
  const skills = ref<BuiltinSkill[]>([])
  const loading = ref(false)
  const hasLoaded = ref(false)
  const catalogConfirmed = ref(false)
  const loadFailed = ref(false)
  const loadFailureReason = ref<string>()
  const loopbackRefused = ref(false)
  const routesAvailable = ref(true)
  const catalogRequested = ref(false)

  let fetchGeneration = 0
  let inFlight: Promise<boolean> | undefined

  const { resolvedUserInfo } = useCurrentUser()
  const workspace = useTeamWorkspaceStore()

  function currentScope(): string {
    return JSON.stringify([
      location.origin,
      api.apiURL('/agent/skills/builtin'),
      resolvedUserInfo.value?.id ?? null,
      workspace.workspaceId ?? null,
    ])
  }

  const scope = ref(currentScope())

  const visibleSkills = computed<BuiltinSkill[]>(() =>
    filterVisibleBuiltinSkills(skills.value, skillPacks.packs),
  )

  const visibleUserPacks = computed<SkillPack[]>(() =>
    filterVisibleUserPacks(skillPacks.packs, skills.value),
  )

  function findVisibleSkill(
    name: string,
  ): BuiltinSkill | SkillPack | undefined {
    return findCatalogSkill(name, {
      visibleSkills: visibleSkills.value,
      visibleUserPacks: visibleUserPacks.value,
    })
  }

  function resolveCatalogSkill(
    name: string,
  ): BuiltinSkill | SkillPack | undefined {
    return findCatalogSkill(name, {
      visibleSkills: visibleSkills.value,
      visibleUserPacks: visibleUserPacks.value,
      builtinConfirmed: catalogConfirmed.value,
      builtinSettled:
        !routesAvailable.value || catalogConfirmed.value || loadFailed.value,
      userConfirmed: skillPacks.catalogConfirmed,
    })
  }

  function invalidateCatalog(): void {
    fetchGeneration++
    inFlight = undefined
    skills.value = []
    loading.value = false
    hasLoaded.value = false
    catalogConfirmed.value = false
    loadFailed.value = false
    loadFailureReason.value = undefined
    loopbackRefused.value = false
    routesAvailable.value = true
  }

  function markUnavailable(): void {
    fetchGeneration++
    inFlight = undefined
    loading.value = false
    routesAvailable.value = false
    hasLoaded.value = false
    catalogConfirmed.value = false
    loadFailed.value = false
    loadFailureReason.value = undefined
    loopbackRefused.value = false
    skills.value = []
  }

  watch(
    currentScope,
    (next) => {
      scope.value = next
      invalidateCatalog()
      if (
        catalogRequested.value &&
        skillPacks.enabled &&
        resolvedUserInfo.value
      ) {
        void ensureSkills()
      }
    },
    { flush: 'sync' },
  )

  watch(
    () => skillPacks.enabled,
    (isEnabled, wasEnabled) => {
      if (wasEnabled && !isEnabled) invalidateCatalog()
      if (!wasEnabled && isEnabled && catalogRequested.value) {
        void ensureSkills()
      }
    },
    { flush: 'sync' },
  )

  function reportFetchFailure(error: unknown): void {
    reportError(error, {
      errorType: 'error_fetching_agent_builtin_skills',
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

  function isCurrentScope(requestScope: string): boolean {
    syncScope()
    return requestScope === scope.value
  }

  function isSuperseded(generation: number, requestScope: string): boolean {
    return !isCurrentScope(requestScope) || generation !== fetchGeneration
  }

  function applyCatalog(nextSkills: BuiltinSkill[]): void {
    skills.value = nextSkills
    hasLoaded.value = true
    catalogConfirmed.value = true
    routesAvailable.value = true
    loadFailed.value = false
    loadFailureReason.value = undefined
    loopbackRefused.value = false
  }

  async function fetchSkillsOnce(): Promise<boolean> {
    const generation = ++fetchGeneration
    const requestScope = scope.value
    loading.value = true
    loadFailed.value = false
    loadFailureReason.value = undefined
    loopbackRefused.value = false
    try {
      const result = await listBuiltinSkills()
      if (isSuperseded(generation, requestScope)) return false
      if (result.status === 'unavailable') {
        markUnavailable()
        return false
      }
      if (result.status === 'error') {
        loadFailed.value = true
        if (isLoopbackOnlyRefusal(result.error)) {
          loopbackRefused.value = true
          loadFailureReason.value = result.error.message.trim() || undefined
        }
        reportFetchFailure(result.error)
        return false
      }
      applyCatalog(result.skills)
      return true
    } finally {
      if (generation === fetchGeneration) loading.value = false
    }
  }

  function fetchSkills(): Promise<boolean> {
    syncScope()
    catalogRequested.value = true
    if (inFlight) return inFlight
    const request = fetchSkillsOnce().finally(() => {
      if (inFlight === request) inFlight = undefined
    })
    inFlight = request
    return request
  }

  async function refreshSkills(): Promise<void> {
    syncScope()
    if (!skillPacks.enabled) return
    await fetchSkills()
  }

  async function ensureSkills(): Promise<void> {
    syncScope()
    if (
      !skillPacks.enabled ||
      !routesAvailable.value ||
      hasLoaded.value ||
      loadFailed.value
    )
      return
    if (inFlight) {
      await inFlight
      return
    }
    if (loading.value) return
    await fetchSkills()
  }

  return {
    skills,
    visibleSkills,
    visibleUserPacks,
    findVisibleSkill,
    resolveCatalogSkill,
    loading,
    hasLoaded,
    catalogConfirmed,
    loadFailed,
    loadFailureReason,
    loopbackRefused,
    routesAvailable,
    catalogRequested,
    scope,
    refreshSkills,
    ensureSkills,
  }
})
