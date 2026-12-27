import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { OptionFilter } from '@/platform/searchRanking/rankedSearch'

export interface FilterChip {
  key: string
  label: string
  filter: OptionFilter<ComfyNodeDefImpl>
}
