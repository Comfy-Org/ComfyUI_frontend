import type { ModelFile } from '@comfyorg/graph-model/workflowSchema'
import type { AutomaticModelReplacement } from '@comfyorg/settings-core/types'

import { resolveModelOption } from '@/platform/workflowErrors/missingModel/modelReplacements'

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

export function resolveTemplateModelAvailability(
  models: readonly ModelFile[],
  inventory: TemplateModelInventorySnapshot,
  replacementMode: AutomaticModelReplacement,
): ResolvedTemplateModelAvailability[] {
  return models.map((model) => {
    const resolution = resolveModelOption(
      model.name,
      inventory.models
        .filter(({ directory }) => directory === model.directory)
        .map(({ name }) => name),
      replacementMode,
    )
    if (resolution.status === 'listed') return { model, status: 'installed' }
    if (resolution.status === 'replaced')
      return { model, status: 'replaced', replacement: resolution.option }
    return { model, status: inventory.isComplete ? 'missing' : 'unknown' }
  })
}
