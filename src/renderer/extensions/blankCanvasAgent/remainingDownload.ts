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

/** Nothing is downloading from the start screen, so every row is idle. */
const IDLE_DOWNLOADS = {
  stateFor: () => ({ status: 'idle' }),
  canResume: () => false
}

/** Bytes still to download per template; null when it is not fully known. */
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

function remainingBytes(name: string): Promise<number | null> {
  let pending = remainingByTemplate.get(name)
  if (!pending) {
    pending = resolveRemainingBytes(name).catch(() => null)
    remainingByTemplate.set(name, pending)
    // Only a known total is kept; an unknown one is asked again next time.
    void pending.then((bytes) => {
      if (bytes === null) remainingByTemplate.delete(name)
    })
  }
  return pending
}

/**
 * What a template still needs to download, the same total the templates
 * dialog shows: models not yet installed only. Undefined on Cloud, when all
 * is installed, or until the total is fully known. Resolved only for the
 * results on screen, and cached per template.
 */
/**
 * What a template still needs to download before it can run: bytes, null
 * when not yet fully known, or undefined where models are not downloaded
 * here (Cloud, or templates from custom node packs).
 */
export async function remainingDownload(
  template: TemplateInfo
): Promise<number | null | undefined> {
  const { sourceModule = 'default' } = template
  if (sourceModule !== 'default') return undefined
  if (!isLocalDesktopHost() && !isSelfHostedBrowser()) return undefined
  return remainingBytes(template.name)
}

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
