import type { SkippedAutoReload } from '@comfyorg/ingest-types'
import { zSkippedAutoReload } from '@comfyorg/ingest-types/zod'
import { computed } from 'vue'
import { z } from 'zod'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useBillingAutoTopUpCard } from '@/platform/billing/composables/useBillingAutoTopUpCard'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'

const zTaxFacts = z
  .object({
    monthly_limit_includes_tax: z.boolean().catch(false),
    last_skipped_reload: zSkippedAutoReload.nullable().catch(null),
  })
  .catch({ monthly_limit_includes_tax: false, last_skipped_reload: null })

/** The current workspace's tax-inclusive limit and last skipped reload, read from its auto top-up settings while `auto_top_up_tax_notice_enabled` is on. */
export function useAutoTopUpTaxFacts() {
  const { flags } = useFeatureFlags()
  const { state } = useBillingAutoTopUpCard()
  const facts = computed(() =>
    zTaxFacts.parse(
      flags.autoTopUpTaxNoticeEnabled && state.value.kind === 'loaded'
        ? state.value.settings
        : {},
    ),
  )
  return {
    limitIncludesTax: computed(() =>
      receiveServerFact(
        'monthly_limit_includes_tax',
        facts.value.monthly_limit_includes_tax,
      ),
    ),
    skippedReload: computed<SkippedAutoReload | null>(() =>
      receiveServerFact('last_skipped_reload', facts.value.last_skipped_reload),
    ),
  }
}
