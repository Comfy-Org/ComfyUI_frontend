import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { OptionFilter } from '@/utils/rankedSearch'

export interface FilterChip {
  key: string
  label: string
  filter: OptionFilter<ComfyNodeDefImpl>
}
