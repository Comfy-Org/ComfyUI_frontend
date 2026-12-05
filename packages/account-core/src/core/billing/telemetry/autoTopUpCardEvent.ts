import type { AutoReloadSettings } from '@comfyorg/ingest-types'

export type AutoTopUpCardStatus = AutoReloadSettings['status']

export type AutoTopUpCardBillingEvent = {
  operation: 'auto_top_up_card'
  stage: 'viewed'
  outcome: 'pending'
  status: AutoTopUpCardStatus
}
