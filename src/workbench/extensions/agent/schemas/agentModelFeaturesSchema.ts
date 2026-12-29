import type {
  AgentFeatureSelection,
  AgentFeatures,
  AgentModelSelection,
  AgentModelSelectionSaved,
} from '@comfyorg/ingest-types'
import {
  zAgentFeatures,
  zAgentModelSelection,
  zAgentModelSelectionDisabled,
  zAgentModelSelectionSaved,
  zAgentModelUnavailable,
} from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

export type {
  AgentFeatureSelection as AgentModelFeatureSelection,
  AgentModelSelection,
  AgentModelSelectionSaved,
}
export {
  zAgentModelSelection,
  zAgentModelSelectionDisabled,
  zAgentModelSelectionSaved,
  zAgentModelUnavailable,
}

export type AgentModelFeatureGroup = NonNullable<
  AgentFeatures['groups']
>[number]

export const zAgentModelFeatures = zAgentFeatures
  .extend({
    max_age_s: z.number().optional(),
  })
  .passthrough()

export type AgentModelFeatures = z.infer<typeof zAgentModelFeatures>
