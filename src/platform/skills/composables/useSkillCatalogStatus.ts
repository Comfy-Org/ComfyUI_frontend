import { computed } from 'vue'

import { useBuiltinSkillsStore } from '@/platform/skills/stores/builtinSkillsStore'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'

export type SkillCatalogStatus =
  | 'loading'
  | 'empty'
  | 'failed'
  | 'refused'
  | 'unavailable'
export type BuiltinSkillCatalogStatus = 'loading' | 'failed' | 'refused'

export const SKILL_CATALOG_STATUS_LABELS = {
  loading: 'agent.skillsLoading',
  empty: 'agent.noSkillsYet',
  failed: 'agent.skillsLoadError',
  refused: 'agent.skillsLoadError',
  unavailable: 'agent.skillsUnavailable'
} as const satisfies Record<SkillCatalogStatus, string>

export const BUILTIN_SKILL_CATALOG_STATUS_LABELS = {
  loading: 'agent.comfySkillsLoading',
  failed: 'agent.comfySkillsLoadError',
  refused: 'agent.comfySkillsLoadError'
} as const satisfies Record<BuiltinSkillCatalogStatus, string>

export function useSkillCatalogStatus() {
  const skills = useSkillPacksStore()

  return computed<SkillCatalogStatus | undefined>(() => {
    if (skills.packs.length > 0) return undefined
    if (skills.loading) return skills.catalogConfirmed ? 'empty' : 'loading'
    if (skills.loadFailed) {
      return skills.loadFailureReason ? 'refused' : 'failed'
    }
    if (skills.catalogUnavailable) return 'unavailable'
    return skills.catalogConfirmed ? 'empty' : 'loading'
  })
}

function isUserCatalogRefused(
  skillPacks: ReturnType<typeof useSkillPacksStore>
): boolean {
  return skillPacks.loadFailed && Boolean(skillPacks.loadFailureReason)
}

function resolveBuiltinFailureStatus(
  loopbackRefused: boolean,
  userCatalogRefused: boolean
): BuiltinSkillCatalogStatus | undefined {
  if (!loopbackRefused) return 'failed'
  return userCatalogRefused ? undefined : 'refused'
}

export function useBuiltinSkillCatalogStatus() {
  const skillPacks = useSkillPacksStore()
  const builtinSkills = useBuiltinSkillsStore()

  return computed<BuiltinSkillCatalogStatus | undefined>(() => {
    if (!builtinSkills.routesAvailable || builtinSkills.visibleSkills.length) {
      return undefined
    }
    if (builtinSkills.loading) {
      return builtinSkills.catalogConfirmed ? undefined : 'loading'
    }
    if (builtinSkills.loadFailed) {
      return resolveBuiltinFailureStatus(
        builtinSkills.loopbackRefused,
        isUserCatalogRefused(skillPacks)
      )
    }
    return builtinSkills.catalogConfirmed || !builtinSkills.catalogRequested
      ? undefined
      : 'loading'
  })
}
