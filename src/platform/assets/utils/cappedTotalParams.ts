import { isCloud } from '@/platform/distribution/types'

export function cappedTotalParams(): { capped_total?: 'true' } {
  return isCloud ? { capped_total: 'true' } : {}
}
