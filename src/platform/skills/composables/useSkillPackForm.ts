import type { MaybeRefOrGetter } from 'vue'
import { computed, onScopeDispose, reactive, ref, toValue } from 'vue'
import { useI18n } from 'vue-i18n'

import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  AgentSkillSaveMode,
  AgentSkillSaveOutcome,
} from '@comfyorg/telemetry/types'

import {
  publishSkillPack,
  SkillPacksApiError,
} from '@/platform/skills/api/skillsApi'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import type { SkillDraftFields } from '@/platform/skills/stores/skillDraftStore'
import type { SkillPack } from '@/platform/skills/types'
import {
  CONTROL_CHARACTERS,
  codePointLength,
  MAX_DESCRIPTION_CODE_POINTS,
  utf8ByteLength,
} from '@/platform/skills/types'

type SkillPackSaveFailureOutcome = Exclude<AgentSkillSaveOutcome, 'saved'>

interface UseSkillPackFormOptions {
  pack: MaybeRefOrGetter<SkillPack>
  onSaved?: (
    saved: SkillPack,
    submitted: SkillDraftFields,
    mode: AgentSkillSaveMode,
  ) => void
  onFailed?: (
    outcome: SkillPackSaveFailureOutcome,
    mode: AgentSkillSaveMode,
  ) => void
  onUnavailable?: () => void
}

function classifyPublishFailure(error: unknown): SkillPackSaveFailureOutcome {
  if (!(error instanceof SkillPacksApiError)) return 'other'
  if (error.status === 400) return 'rejected'
  if (error.status === 409) return 'budget_full'
  if (error.status === 404) return 'unavailable'
  return 'other'
}

export function useSkillPackForm(options: UseSkillPackFormOptions) {
  const { t } = useI18n()
  const { pack: packRef, onSaved, onFailed, onUnavailable } = options
  const store = useSkillPacksStore()

  const loading = ref(false)
  let disposed = false
  const fieldError = ref<string | null>(null)
  const budgetError = ref<string | null>(null)

  const initialPack = toValue(packRef)
  const form = reactive({
    name: initialPack.name,
    description: initialPack.description,
    body: initialPack.body,
  })

  const errors = reactive({
    description: '',
    body: '',
  })

  const bodyBytes = computed(() => utf8ByteLength(form.body))

  onScopeDispose(() => {
    disposed = true
  })

  function validateDescription(): boolean {
    if (!form.description.trim()) {
      errors.description = t('skillPacks.errors.descriptionRequired')
      return false
    }
    if (CONTROL_CHARACTERS.test(form.description)) {
      errors.description = t('skillPacks.errors.descriptionSingleLine')
      return false
    }
    if (codePointLength(form.description) > MAX_DESCRIPTION_CODE_POINTS) {
      errors.description = t('skillPacks.errors.descriptionTooLong', {
        max: MAX_DESCRIPTION_CODE_POINTS,
      })
      return false
    }
    return true
  }

  function validateBody(): boolean {
    if (!form.body.trim()) {
      errors.body = t('skillPacks.errors.bodyRequired')
      return false
    }
    return true
  }

  function validate(): boolean {
    errors.description = ''
    errors.body = ''
    fieldError.value = null
    budgetError.value = null

    if (!validateDescription() || !validateBody()) {
      return false
    }
    return true
  }

  function handlePublishFailure(error: unknown, mode: AgentSkillSaveMode) {
    const outcome = classifyPublishFailure(error)
    if (outcome === 'unavailable') {
      store.markUnavailable()
      onFailed?.(outcome, mode)
      onUnavailable?.()
      return
    }
    if (!(error instanceof SkillPacksApiError)) {
      reportError(error, {
        errorType: 'error_publishing_agent_skill_pack',
        surface: 'agent',
      })
    }
    onFailed?.(outcome, mode)
    if (disposed) return
    if (error instanceof SkillPacksApiError && error.status === 409) {
      budgetError.value = error.message
    } else if (error instanceof SkillPacksApiError) {
      fieldError.value = error.message
    } else {
      fieldError.value = t('g.unknownError')
    }
  }

  async function handleSubmit() {
    if (loading.value) return
    if (!validate()) return

    const requestScope = store.scope
    const requestGeneration = store.catalogGeneration
    const name = toValue(packRef).name
    const mode: AgentSkillSaveMode = 'edit'
    const submitted: SkillDraftFields = {
      name,
      description: form.description,
      body: form.body,
    }
    loading.value = true
    try {
      const saved = await publishSkillPack({
        name,
        description: form.description,
        body: form.body,
      })
      if (!store.isCurrentScope(requestScope, requestGeneration)) return
      store.upsertPack(saved, requestScope)
      onSaved?.(saved, submitted, mode)
    } catch (error) {
      if (!store.isCurrentScope(requestScope, requestGeneration)) return
      handlePublishFailure(error, mode)
    } finally {
      loading.value = false
    }
  }

  return {
    form,
    errors,
    loading,
    fieldError,
    budgetError,
    bodyBytes,
    handleSubmit,
  }
}
