import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'

import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

import completeHostWrite from '@e2e/assets/agent/migrated-host-value/agent-host-write-complete.json' with { type: 'json' }
import incrementalHostWrite from '@e2e/assets/agent/migrated-host-value/agent-host-write-incremental.json' with { type: 'json' }
import nodeDefs from '@e2e/assets/agent/migrated-host-value/node-defs.json' with { type: 'json' }
import workflow from '@e2e/assets/agent/migrated-host-value/workflow.json' with { type: 'json' }

import type { WireOpEnvelope } from '@e2e/fixtures/agentWireFrame'

/**
 * FRONT-5168, 2026-12-15 23:16 UTC shape: an Agent-inserted subgraph host
 * with two image sockets ahead of six promoted controls, whose legacy
 * `proxyWidgets` also promote an interior `noise_seed` the definition does
 * not declare.
 *
 * `workflow.json` (under `assets/agent/migrated-host-value/`) is the `image_flux2_fp8` template's host 62 reduced to the
 * interior nodes its declared inputs and proxy entries reach, with synthetic
 * values. `node-defs.json` is ComfyUI 0.42 `object_info` for those classes with
 * synthetic model options.
 *
 * `agent-host-write-*.json` are the unedited `set_widget` ops comfy-cli
 * `workflow_ops.set_widget` emitted for `text` at comfy-cli
 * e159c6275fda23e34954ac2854fd81489add6a45, run against the document
 * projection after each arrival path. Their `host_widgets_values` carries
 * seven values; nothing in this fixture adds one.
 */
export const migratedHostWorkflow = workflow as unknown as WorkflowJSON
export const migratedHostNodeDefs = nodeDefs as unknown as Record<
  string,
  ComfyNodeDef
>
export const migratedHostCatalog: WidgetCatalog = {
  types: {
    CLIPLoader: { widget_order: ['clip_name', 'type', 'device'] },
    CLIPTextEncode: { widget_order: ['text'] },
    ImageScaleToTotalPixels: {
      widget_order: ['upscale_method', 'megapixels', 'resolution_steps']
    },
    LoadImage: { widget_order: ['image', 'upload'] },
    LoraLoaderModelOnly: { widget_order: ['lora_name', 'strength_model'] },
    PrimitiveBoolean: { widget_order: ['value'] },
    RandomNoise: { widget_order: ['noise_seed', 'control_after_generate'] },
    UNETLoader: { widget_order: ['unet_name', 'weight_dtype'] },
    VAELoader: { widget_order: ['vae_name'] }
  }
}
export const migratedHostAgentText = 'synthetic first agent prompt'
export const migratedHostEditedText = 'synthetic lighthouse at dusk'

/** The comfy-cli op's own insert id; its node ids depend on it. */
const migratedHostInsertOpId = 'a'.repeat(32)
const AGENT_ACTOR = 'agent:probe:turn-1'

export function migratedHostInsertOp(): WireOpEnvelope {
  return {
    op_id: migratedHostInsertOpId,
    actor: AGENT_ACTOR,
    base_version: 1,
    stamp: [1, AGENT_ACTOR],
    op: 'insert_workflow',
    workflow: structuredClone(migratedHostWorkflow)
  } as unknown as WireOpEnvelope
}

/**
 * The comfy-cli host write as the agent service sends it: the CLI leaves
 * stamping to the service, so only `stamp` and `base_version` are assigned.
 */
export function migratedHostAgentWrite(
  arrival: 'complete' | 'incremental'
): WireOpEnvelope {
  const op = structuredClone(
    arrival === 'complete' ? completeHostWrite : incrementalHostWrite
  )
  return {
    ...op,
    base_version: 2,
    stamp: [2, op.actor]
  } as unknown as WireOpEnvelope
}
