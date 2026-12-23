import type { WebReturnControl } from '@comfyorg/account-core/billing'

import { billingWebTelemetry } from '@/telemetry/billingWebTelemetry'

export function reportReturnClicked(control: WebReturnControl): void {
  billingWebTelemetry.trackBillingEvent({
    operation: 'web_return',
    stage: 'clicked',
    outcome: 'pending',
    control,
  })
}
