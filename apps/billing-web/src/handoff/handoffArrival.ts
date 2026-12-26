import { isContractIdentifier } from '@comfyorg/billing-contract'

import { HANDOFF_PATH } from '@/handoff/handoffTab'

const CAMPAIGN_TAG = /^utm_[a-z_]+$/
const TAG_VALUE = /^[\w .~*-]+$/

export type HandoffArrival = Readonly<Record<string, string>>

/** The campaign tags and journey id of a handoff link; everything else in its query is dropped. */
export function readHandoffArrival(search: string): HandoffArrival {
  const kept = [...new URLSearchParams(search)].filter(([name, value]) =>
    name === 'correlation_id'
      ? isContractIdentifier(value)
      : CAMPAIGN_TAG.test(name) && TAG_VALUE.test(value),
  )
  return { ...Object.fromEntries(kept), entry_path: HANDOFF_PATH }
}
