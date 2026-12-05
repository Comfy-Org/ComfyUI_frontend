import type { AgentToolCallData } from '@comfyorg/ingest-types'

/**
 * A before/after pair the agent backend declares for one output image of a
 * transform run (upscale or recognised edit), on `wait_for_job` / `get_output`
 * tool calls.
 */
export type ComparePair = NonNullable<
  AgentToolCallData['compare_pairs']
>[number]

export type CompareFileRef = ComparePair['before']
