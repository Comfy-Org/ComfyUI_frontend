import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { zComfyNodeDef } from '@comfyorg/object-info-parser'
import completeHostWrite from '@e2e/assets/agent/migrated-host-value/agent-host-write-complete.json' with { type: 'json' }
import incrementalHostWrite from '@e2e/assets/agent/migrated-host-value/agent-host-write-incremental.json' with { type: 'json' }
import attachedWorkflow from '@e2e/assets/agent/migrated-host-value/attached-workflow.json' with { type: 'json' }
import nodeDefs from '@e2e/assets/agent/migrated-host-value/node-defs.json' with { type: 'json' }
import workflow from '@e2e/assets/agent/migrated-host-value/workflow.json' with { type: 'json' }
import { z } from 'zod'

export const migratedHostWorkflow: WorkflowJSON = workflow
export const attachedHostWorkflow: WorkflowJSON = attachedWorkflow
export const migratedHostNodeDefs = z
  .record(z.string(), zComfyNodeDef)
  .parse(nodeDefs)
export const migratedHostCatalog: WidgetCatalog = {
  types: {
    CLIPLoader: { widget_order: ['clip_name', 'type', 'device'] },
    CLIPTextEncode: { widget_order: ['text'] },
    ImageScaleToTotalPixels: {
      widget_order: ['upscale_method', 'megapixels', 'resolution_steps'],
    },
    LoadImage: { widget_order: ['image', 'upload'] },
    LoraLoaderModelOnly: { widget_order: ['lora_name', 'strength_model'] },
    PrimitiveBoolean: { widget_order: ['value'] },
    RandomNoise: { widget_order: ['noise_seed', 'control_after_generate'] },
    UNETLoader: { widget_order: ['unet_name', 'weight_dtype'] },
    VAELoader: { widget_order: ['vae_name'] },
  },
}
export const migratedHostAgentText = 'synthetic first agent prompt'
export const migratedHostEditedText = 'synthetic lighthouse at dusk'

const migratedHostInsertOpId = 'a'.repeat(32)
const AGENT_ACTOR = 'agent:probe:turn-1'

export function migratedHostInsertOp() {
  return {
    op_id: migratedHostInsertOpId,
    actor: AGENT_ACTOR,
    base_version: 1,
    stamp: [1, AGENT_ACTOR],
    op: 'insert_workflow',
    workflow: structuredClone(migratedHostWorkflow),
  }
}

/**
 * The comfy-cli host write as the agent service sends it: the CLI leaves
 * stamping to the service, so only `stamp` and `base_version` are assigned.
 */
export function migratedHostAgentWrite(arrival: 'complete' | 'incremental') {
  const op = structuredClone(
    arrival === 'complete' ? completeHostWrite : incrementalHostWrite,
  )
  return {
    ...op,
    base_version: 2,
    stamp: [2, op.actor],
  }
}
