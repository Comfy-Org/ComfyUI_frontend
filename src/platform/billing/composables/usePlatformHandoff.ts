import type { PlatformHandoffDestination } from '@comfyorg/account-core/billing'
import { useTelemetry } from '@comfyorg/telemetry'
import { computed, ref, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import type { PlatformHandoffView } from '@/platform/billing/localBillingHandoff'
import { openPlatformBillingHandoff } from '@/platform/billing/localBillingHandoff'
import { opensLocalBillingHandoff } from '@/platform/billing/localBillingWebEnabled'
import { createJourneyId } from '@/platform/billing/utils/checkoutJourney'
import { platformLink } from '@/platform/workspace/utils/platformLink'

export function usePlatformHandoff(
  path: MaybeRefOrGetter<`/${string}`>,
  destination: MaybeRefOrGetter<PlatformHandoffDestination>,
) {
  const correlationId = ref(createJourneyId())
  const href = computed(() => platformLink(toValue(path), correlationId.value))
  const available = computed(() => !opensLocalBillingHandoff())

  function track() {
    useTelemetry()?.trackBillingEvent({
      operation: 'platform_handoff',
      stage: 'opened',
      outcome: 'pending',
      correlation_id: correlationId.value,
      ...toValue(destination),
    })
    setTimeout(() => {
      correlationId.value = createJourneyId()
    })
  }

  return { href, track, available }
}

export function openPlatformBilling(
  track: () => void,
  view?: PlatformHandoffView,
): void {
  track()
  if (opensLocalBillingHandoff()) void openPlatformBillingHandoff(view)
}

export function usePlatformBillingLink(
  path: MaybeRefOrGetter<`/${string}`>,
  destination: MaybeRefOrGetter<PlatformHandoffDestination>,
  view?: PlatformHandoffView,
) {
  const { href: platformHref, track } = usePlatformHandoff(path, destination)
  const href = computed(() =>
    opensLocalBillingHandoff() ? undefined : platformHref.value,
  )
  const button = computed(() =>
    href.value
      ? { as: 'a', href: href.value, target: '_blank', rel: 'noopener' }
      : { as: 'button' },
  )
  return { href, button, open: () => openPlatformBilling(track, view) }
}

export function usePlatformPlansLink() {
  return usePlatformBillingLink(
    '/profile/billing/plans',
    { target: 'plans' },
    'plans',
  )
}
