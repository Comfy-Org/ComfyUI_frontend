import type { ModelFile } from '@comfyorg/graph-model/workflowSchema'
import type { AutomaticModelReplacement } from '@comfyorg/settings-core/types'
import { getModelFileKey } from '@/platform/workflow/core/utils/modelRequirements'
import { findAutomaticReplacement } from '@/platform/workflowErrors/missingModel/modelReplacements'

type TemplateModelInventoryEntry = {
  directory: string
  name: string
}

export type TemplateModelInventorySnapshot = {
  isComplete: boolean
  models: readonly TemplateModelInventoryEntry[]
}

export type ResolvedTemplateModelAvailability =
  | {
      model: ModelFile
      status: 'installed' | 'missing' | 'unknown'
    }
  | {
      model: ModelFile
      status: 'replaced'
      replacement: string
    }

function inventoryKey({ directory, name }: TemplateModelInventoryEntry) {
  return getModelFileKey({ directory, name: name.replaceAll('\\', '/') })
}

export function resolveTemplateModelAvailability(
  models: readonly ModelFile[],
  inventory: TemplateModelInventorySnapshot,
  replacementMode: AutomaticModelReplacement
): ResolvedTemplateModelAvailability[] {
  const installedModelKeys = new Set(inventory.models.map(inventoryKey))

  return models.map((model) => {
    if (installedModelKeys.has(inventoryKey(model)))
      return { model, status: 'installed' }
    const replacement = findAutomaticReplacement(
      model.name,
      inventory.models
        .filter(({ directory }) => directory === model.directory)
        .map(({ name }) => name),
      replacementMode
    )
    if (replacement) return { model, status: 'replaced', replacement }
    return { model, status: inventory.isComplete ? 'missing' : 'unknown' }
  })
}
