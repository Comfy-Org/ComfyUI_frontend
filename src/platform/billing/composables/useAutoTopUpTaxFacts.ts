import { computed } from 'vue'
import { z } from 'zod'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useBillingAutoTopUpCard } from '@/platform/billing/composables/useBillingAutoTopUpCard'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'

const zSkip = {
  id: z.string().min(1),
  skipped_at: z.iso.datetime({ offset: true })
}

const zSkippedReload = z.discriminatedUnion('reason', [
  z.object({
    ...zSkip,
    reason: z.literal('monthly_limit'),
    attempted_total_cents: z.number().int().nonnegative(),
    remaining_limit_cents: z.number().int().nonnegative(),
    action: z.literal('change_monthly_limit').nullable()
  }),
  z.object({
    ...zSkip,
    reason: z.literal('billing_address_missing'),
    action: z.literal('update_billing_address').nullable()
  })
])

const zProposedTaxFacts = z
  .object({
    monthly_limit_includes_tax: z.boolean().catch(false),
    last_skipped_reload: zSkippedReload.nullable().catch(null)
  })
  .catch({ monthly_limit_includes_tax: false, last_skipped_reload: null })

/** A reload billing skipped without charging, as agreed for BE-29598; amounts are USD cents including tax at the time of the skip. */
export type AutoTopUpSkippedReload = z.infer<typeof zSkippedReload>

/** The current workspace's tax-inclusive limit and last skipped reload, read from its auto top-up settings while `auto_top_up_tax_notice_enabled` is on. */
export function useAutoTopUpTaxFacts() {
  const { flags } = useFeatureFlags()
  const { state } = useBillingAutoTopUpCard()
  const facts = computed(() =>
    zProposedTaxFacts.parse(
      flags.autoTopUpTaxNoticeEnabled && state.value.kind === 'loaded'
        ? state.value.settings
        : {}
    )
  )
  return {
    limitIncludesTax: computed(() =>
      pendingServerFact('BE-29598', facts.value.monthly_limit_includes_tax)
    ),
    skippedReload: computed<AutoTopUpSkippedReload | null>(() =>
      pendingServerFact('BE-29598', facts.value.last_skipped_reload)
    )
  }
}
