import { computed, toValue } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  centsToCredits,
  formatCreditsFromCents,
} from '@/base/credits/comfyCredits'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'

function formatMicrosFieldHoldingCents(
  maybeCents: number | undefined,
  locale: string,
): string {
  const cents = maybeCents ?? 0
  return formatCreditsFromCents({
    cents,
    locale,
    numberOptions: {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    },
  })
}

export function useSubscriptionCredits() {
  const billingContext = useBillingContext()
  const { locale } = useI18n()

  const totalCredits = computed(() => {
    const balance = toValue(billingContext.balance)
    return formatMicrosFieldHoldingCents(balance?.amountMicros, locale.value)
  })

  const monthlyBonusCredits = computed(() => {
    const balance = toValue(billingContext.balance)
    return formatMicrosFieldHoldingCents(
      balance?.cloudCreditBalanceMicros,
      locale.value,
    )
  })

  const prepaidCredits = computed(() => {
    const balance = toValue(billingContext.balance)
    return formatMicrosFieldHoldingCents(
      balance?.prepaidBalanceMicros,
      locale.value,
    )
  })

  const isLoadingBalance = computed(() => toValue(billingContext.isLoading))

  const creditsFromMicrosFieldHoldingCents = (
    maybeCents: number | undefined,
  ): number => centsToCredits(maybeCents ?? 0)

  const monthlyBonusCreditsValue = computed(() =>
    creditsFromMicrosFieldHoldingCents(
      toValue(billingContext.balance)?.cloudCreditBalanceMicros,
    ),
  )

  const prepaidCreditsValue = computed(() =>
    creditsFromMicrosFieldHoldingCents(
      toValue(billingContext.balance)?.prepaidBalanceMicros,
    ),
  )

  return {
    totalCredits,
    monthlyBonusCredits,
    prepaidCredits,
    monthlyBonusCreditsValue,
    prepaidCreditsValue,
    isLoadingBalance,
  }
}
