import type { AgentToolCallData } from '@comfyorg/ingest-types'

export type ComparePair = NonNullable<
  AgentToolCallData['compare_pairs']
>[number]

export type CompareFileRef = ComparePair['before']
