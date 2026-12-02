import { storeToRefs } from 'pinia'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { reportError } from '@comfyorg/telemetry/reportError'
import { useToast } from '@/components/ui/toast/toastStore'

import {
  deleteSkillPack as deleteSkillPackApi,
  skillPacksReporting,
  SkillPacksApiError
} from '@/platform/skills/api/skillsApi'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { SkillPack } from '@/platform/skills/types'

export function useSkillPacks() {
  const { t } = useI18n()
  const toast = useToast()
  const store = useSkillPacksStore()
  const { packs, loading, hasLoaded } = storeToRefs(store)

  const operatingPackName = ref<string | null>(null)

  function reportUnexpected(error: unknown, errorType: string) {
    reportError(error, {
      errorType,
      surface: 'agent',
      ...skillPacksReporting(error)
    })
    toast.error(t('g.error'), {
      description:
        error instanceof SkillPacksApiError
          ? error.message
          : t('g.unknownError')
    })
  }

  async function fetchSkillPacks() {
    try {
      await store.fetchPacks()
    } catch (error) {
      reportUnexpected(error, 'error_fetching_agent_skill_packs')
    }
  }

  /**
   * Delete 404 means missing pack or disabled gate; re-list to distinguish them.
   */
  async function deleteSkillPack(pack: SkillPack) {
    const requestScope = store.scope
    operatingPackName.value = pack.name
    try {
      await deleteSkillPackApi(pack.name)
      store.removePack(pack.name, requestScope)
    } catch (error) {
      if (!store.isCurrentScope(requestScope)) return
      if (error instanceof SkillPacksApiError && error.status === 404) {
        store.removePack(pack.name, requestScope)
        await fetchSkillPacks()
        return
      }
      reportUnexpected(error, 'error_deleting_agent_skill_pack')
    } finally {
      operatingPackName.value = null
    }
  }

  return {
    packs,
    loading,
    hasLoaded,
    operatingPackName,
    fetchSkillPacks,
    deleteSkillPack
  }
}
