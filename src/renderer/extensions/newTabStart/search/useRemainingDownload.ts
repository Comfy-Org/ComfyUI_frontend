import { ref, watch } from 'vue'
import type { Ref } from 'vue'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useTemplateModelAvailability } from '@/platform/workflow/templates/composables/useTemplateModelAvailability'
import { resolveTemplateModelMetadata } from '@/platform/workflow/templates/utils/templateModelMetadata'
import { extractTemplateModelRequirementDetails } from '@/platform/workflow/templates/utils/templateModelRequirements'
import {
  deriveTemplateModelSetup,
  remainingModelDownloadTotal
} from '@/platform/workflow/templates/utils/templateModelSetup'
import { isModelDownloadable } from '@/platform/workflowErrors/missingModel/missingModelDownload'
import { api } from '@/scripts/api'
import { isLocalDesktopHost, isSelfHostedBrowser } from '@/utils/envUtil'

const IDLE_DOWNLOADS = {
  stateFor: () => ({ status: 'idle' }),
  canResume: () => false
}

const remainingByTemplate = new Map<string, Promise<number | null>>()

async function resolveRemainingBytes(name: string): Promise<number | null> {
  const response = await fetch(api.fileURL(`/templates/${name}.json`))
  if (!response.ok) return null
  const requirements = extractTemplateModelRequirementDetails(
    await response.json()
  )
  if (requirements.length === 0) return 0
  const models = requirements.map(({ model }) => model)
  const [availability, metadata] = await Promise.all([
    useTemplateModelAvailability().resolveAvailability(models),
    resolveTemplateModelMetadata(models)
  ])
  const setup = deriveTemplateModelSetup(requirements, availability, metadata, {
    isDownloadable: isModelDownloadable
  })
  const total = remainingModelDownloadTotal(setup.rows, IDLE_DOWNLOADS)
  return total.isComplete ? total.bytes : null
}

/** Drops the cached totals, so they are worked out again against the current model inventory. */
export function forgetRemainingDownloads(): void {
  remainingByTemplate.clear()
}

function remainingBytes(name: string): Promise<number | null> {
  let pending = remainingByTemplate.get(name)
  if (!pending) {
    pending = resolveRemainingBytes(name).catch(() => null)
    remainingByTemplate.set(name, pending)
    void pending.then((bytes) => {
      if (bytes === null) remainingByTemplate.delete(name)
    })
  }
  return pending
}

/** Bytes a template still needs to download, as the templates dialog counts them; local only. */
export function useRemainingDownload(
  template: () => TemplateInfo
): Ref<number | undefined> {
  const bytes = ref<number>()
  watch(
    () => template().name,
    async (name) => {
      bytes.value = undefined
      const { sourceModule = 'default' } = template()
      if (sourceModule !== 'default') return
      if (!isLocalDesktopHost() && !isSelfHostedBrowser()) return
      const remaining = await remainingBytes(name)
      if (template().name !== name) return
      bytes.value = remaining && remaining > 0 ? remaining : undefined
    },
    { immediate: true }
  )
  return bytes
}
