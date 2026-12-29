<template>
  <div class="flex flex-col gap-2">
    <span class="text-sm text-foreground">
      {{ plan.name }}
    </span>
    <div class="flex items-baseline gap-2 text-foreground">
      <span class="text-2xl font-semibold tabular-nums">
        ${{ displayPrice }}
      </span>
      <span class="text-base">
        {{ copy.usdPerMonth }}
      </span>
    </div>
    <span class="text-muted-foreground">
      {{ billedLabel }}
    </span>
    <span class="text-muted-foreground">
      {{ copy.startingToday }}
    </span>
  </div>

  <div
    :class="cn('flex flex-col gap-3 pt-16 pb-8', compact && 'xl:pt-6 xl:pb-4')"
  >
    <div class="flex items-center justify-between">
      <span class="text-foreground">
        {{ refillLabel }}
      </span>
      <div class="flex items-center gap-1">
        <i class="icon-[lucide--coins] bg-credit" />
        <span class="font-bold text-foreground tabular-nums">
          {{ refillCredits }}
        </span>
      </div>
    </div>
  </div>

  <div
    v-if="showChargeDetails"
    :class="
      cn(
        'flex flex-col gap-2 border-t border-border/50 pt-8',
        compact && 'xl:pt-6',
      )
    "
  >
    <div
      v-for="row in taxRows"
      :key="row.kind"
      class="flex items-center justify-between gap-2 text-muted-foreground"
    >
      <span>{{ row.label }}</span>
      <span class="tabular-nums">{{ row.amount }}</span>
    </div>
    <div
      v-if="totalDueToday"
      class="flex items-center justify-between text-base text-foreground"
    >
      <span>
        {{ copy.totalDueToday }}
      </span>
      <span class="font-bold tabular-nums">
        {{ totalDueToday }}
      </span>
    </div>
    <span v-if="renewalTerms" class="text-sm text-muted-foreground">
      {{ renewalTerms }}
    </span>
  </div>
  <div v-if="discounts.length" class="flex flex-col gap-2 pt-4 text-sm">
    <div
      v-for="discount in discounts"
      :key="discount.key"
      class="flex items-center justify-between text-muted-foreground"
    >
      <span>{{ discount.label }}</span>
      <span class="text-foreground">
        {{ discount.name
        }}<template v-if="discount.amount"> · −{{ discount.amount }}</template>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { SubscriptionPreview } from '@comfyorg/account-core/billing'
import { cn } from '@comfyorg/tailwind-utils'
/**
 * The new-subscription confirm's money block: the plan and its price, the
 * credits a period refills, today's charge with the renewal terms, and the
 * discounts the quote applied.
 */
import { computed } from 'vue'

import type { CheckoutCopy } from './checkoutCopy'
import type {
  CheckoutBillingCycle,
  CheckoutPlan,
  CheckoutTax,
} from './checkoutQuote'
import {
  formatAmountDueToday,
  formatNumber,
  formatQuoteMoney,
  formatRenewalAmount,
  isYearlyCheckout,
  resolveRenewalDate,
} from './checkoutQuote'

const {
  plan,
  tax,
  copy,
  locale,
  previewData,
  billingCycle,
  compact = false,
} = defineProps<{
  plan: CheckoutPlan
  tax?: CheckoutTax
  copy: CheckoutCopy
  locale: string
  previewData: SubscriptionPreview | null
  billingCycle: CheckoutBillingCycle
  /** The embedded card form sits beside the summary, so it tightens up. */
  compact?: boolean
}>()

const isYearly = computed(() =>
  isYearlyCheckout(previewData?.new_plan.duration, billingCycle),
)
const quotedPrice = computed(() =>
  plan.pricedByQuote ? previewData?.new_plan : undefined,
)

const displayPrice = computed(() => {
  if (quotedPrice.value) {
    const cents = quotedPrice.value.price_cents
    return ((isYearly.value ? cents / 12 : cents) / 100).toFixed(0)
  }
  return formatNumber(
    isYearly.value ? plan.monthlyPriceUsd.yearly : plan.monthlyPriceUsd.monthly,
    locale,
  )
})

const billedLabel = computed(() => {
  if (!isYearly.value) return copy.billedMonthly
  const usd = quotedPrice.value
    ? quotedPrice.value.price_cents / 100
    : (plan.yearlyChargeUsd ?? plan.monthlyPriceUsd.yearly * 12)
  return copy.billedYearly(`$${formatNumber(usd, locale)}`)
})

const refillLabel = computed(() =>
  isYearly.value ? copy.eachYearCreditsRefill : copy.eachMonthCreditsRefill,
)

const refillCredits = computed(() =>
  formatNumber(
    isYearly.value ? plan.monthlyCredits * 12 : plan.monthlyCredits,
    locale,
  ),
)

const totalDueToday = computed(
  () =>
    tax?.pending ??
    (previewData ? formatAmountDueToday(previewData, locale) : ''),
)

const taxRows = computed(() => {
  if (!tax || !previewData || !totalDueToday.value) return []
  const money = (cents: number) =>
    formatQuoteMoney(cents, previewData?.currency, locale)
  const amount =
    tax.pending ??
    (previewData.tax_cents === undefined ? '' : money(previewData.tax_cents))
  const taxRow = { kind: 'tax', label: tax.label, amount }
  if (previewData.subtotal_cents === undefined) return [taxRow]
  return [
    {
      kind: 'subtotal',
      label: tax.subtotal,
      amount: money(previewData.subtotal_cents),
    },
    taxRow,
  ]
})

const renewalDate = computed(() => {
  if (!previewData) return undefined
  const renewsAt = resolveRenewalDate(previewData)
  if (!renewsAt) return undefined
  const date = new Date(renewsAt)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
})

const renewalTerms = computed(() => {
  if (!previewData || tax?.pending) return ''
  if (previewData.automatic_tax)
    return tax?.renewalTerms ?? copy.renewalTaxTerms?.(renewalDate.value)
  const amount = formatRenewalAmount(previewData, locale)
  if (!amount) return ''
  return renewalDate.value
    ? copy.renewsAt(amount, renewalDate.value)
    : copy.renewsAtAmount(amount)
})

const showChargeDetails = computed(() =>
  Boolean(totalDueToday.value || renewalTerms.value),
)

const discounts = computed(() =>
  (previewData?.discounts ?? []).map((discount) => ({
    key: `${discount.kind}:${discount.code}`,
    label: copy.discount[discount.kind],
    name: discount.name || discount.code,
    amount: discount.amount_off_cents
      ? formatQuoteMoney(
          discount.amount_off_cents,
          previewData?.currency,
          locale,
        )
      : '',
  })),
)
</script>
