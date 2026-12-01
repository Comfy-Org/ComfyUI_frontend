import type { AgentModelSelection } from '@comfyorg/ingest-types'
import {
  zAgentError as zGeneratedAgentError,
  zAgentModelSelection,
  zAgentModelUnavailable
} from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

export type { AgentModelSelection }
export { zAgentModelUnavailable }

export const zAgentModelSelectionSend = zAgentModelSelection.extend({
  option_id: z.string().min(1)
})
export type AgentModelSelectionSend = z.infer<typeof zAgentModelSelectionSend>

const zAgentModelFeatureGroup = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1)
  })
  .passthrough()
export type AgentModelFeatureGroup = z.infer<typeof zAgentModelFeatureGroup>

const zAgentModelFeatureSelection = z
  .object({
    id: z.string().min(1),
    kind: z.string().optional(),
    label: z.string().min(1),
    description: z.string().optional(),
    group: z.string().optional(),
    cost_tier: z.number().int().min(1).max(3).optional(),
    show_model: z.boolean().optional(),
    model_label: z.string().optional(),
    send: zAgentModelSelectionSend
  })
  .passthrough()
export type AgentModelFeatureSelection = z.infer<
  typeof zAgentModelFeatureSelection
>

const zAgentModelSelected = z
  .object({
    selection: z.string().min(1),
    source: z.enum(['thread', 'saved_default'])
  })
  .passthrough()

export const zAgentModelFeatures = z
  .object({
    schema: z.literal(1),
    max_age_s: z.number().optional(),
    stale_max_s: z.number().optional(),
    target: z.string().optional(),
    enabled: z.boolean(),
    groups: z.array(zAgentModelFeatureGroup).optional(),
    selections: z.array(zAgentModelFeatureSelection),
    default_selection: z.string().min(1).optional(),
    selected: zAgentModelSelected.optional()
  })
  .passthrough()
export type AgentModelFeatures = z.infer<typeof zAgentModelFeatures>

export const zAgentModelSelectionSaved = z
  .object({
    selection: z.string().min(1)
  })
  .passthrough()
export type AgentModelSelectionSaved = z.infer<typeof zAgentModelSelectionSaved>

export const zAgentModelSelectionDisabled = zGeneratedAgentError
  .extend({
    code: z.literal('model_selection_disabled')
  })
  .passthrough()
