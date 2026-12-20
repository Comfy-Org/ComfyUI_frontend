<script setup lang="ts">
import { computed } from 'vue'
import type { HTMLAttributes } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Slider from '@comfyorg/design-system/slider/Slider'
import { getStopDiscountedMonthlyUsd } from '@comfyorg/account-ui/billing/catalog'
import {
  DEFAULT_TEAM_PLAN_STOP_INDEX,
  TEAM_PLAN_CREDIT_STOPS,
} from '@/platform/billing/subscription/constants/teamPlanCreditStops'
import type { CreditStop } from '@/platform/billing/subscription/constants/teamPlanCreditStops'

const {
  disabled = false,
  class: rootClass,
  stops = TEAM_PLAN_CREDIT_STOPS,
  defaultStopIndex = DEFAULT_TEAM_PLAN_STOP_INDEX,
  cycle = 'yearly',
} = defineProps<{
  disabled?: boolean
  class?: HTMLAttributes['class']
  stops?: readonly CreditStop[]
  defaultStopIndex?: number
  cycle?: 'monthly' | 'yearly'
}>()

const emit = defineEmits<{
  change: [stop: { index: number; usd: number; credits: number }]
}>()

const usd = defineModel<number>({
  default: TEAM_PLAN_CREDIT_STOPS[DEFAULT_TEAM_PLAN_STOP_INDEX].usd,
})

const selectedIndex = computed(() => {
  const i = stops.findIndex((stop) => stop.usd === usd.value)
  if (i !== -1) return i
  return Math.min(Math.max(defaultStopIndex, 0), Math.max(stops.length - 1, 0))
})

const current = computed<CreditStop>(() => stops[selectedIndex.value])

const effectiveDiscountPercent = computed(() =>
  cycle === 'monthly'
    ? current.value.discountPercentYearly / 2
    : current.value.discountPercentYearly,
)
const discountedMonthly = computed(() =>
  getStopDiscountedMonthlyUsd(current.value, cycle),
)
const saveAmount = computed(() => current.value.usd - discountedMonthly.value)
const hasDiscount = computed(() => effectiveDiscountPercent.value > 0)

const displayMonthly = computed(() => Math.round(discountedMonthly.value))
const displayOriginal = computed(() => Math.round(current.value.usd))
const displayBilledYearly = computed(
  () => current.value.periodChargeUsd?.yearly ?? displayMonthly.value * 12,
)

const sliderModel = computed<number[]>({
  get: () => [selectedIndex.value],
  set: ([index]) => {
    const stop = stops[index]
    if (!stop) return
    usd.value = stop.usd
    emit('change', { index, usd: stop.usd, credits: stop.credits })
  },
})

const lastIndex = computed(() => Math.max(stops.length - 1, 0))

const formatUsd = (value: number) => `$${value.toLocaleString('en-US')}`
const formatCreditsCompact = (value: number) =>
  new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value)

const { t } = useI18n()
</script>

<template>
  <div :class="cn('flex w-full flex-col gap-3', rootClass)">
    <div class="flex flex-col gap-2">
      <div
        class="flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap"
      >
        <span
          class="flex shrink-0 items-baseline gap-1.5 text-base text-muted-foreground"
        >
          <span
            class="text-[2rem]/none font-semibold text-foreground tabular-nums"
            data-testid="credit-slider-price"
          >
            {{ formatUsd(displayMonthly) }}
          </span>
          <span
            v-if="hasDiscount"
            class="tabular-nums line-through"
            data-testid="credit-slider-original-price"
          >
            {{ formatUsd(displayOriginal) }}
          </span>
          <span>
            {{ t('subscription.usdPerMonth') }}
          </span>
        </span>
        <span
          v-if="hasDiscount"
          data-testid="credit-slider-save"
          class="shrink-0 rounded-full border-2 border-primary px-2 py-1 text-sm font-bold text-primary xl:ms-auto"
        >
          {{
            t('subscription.creditSliderSave', {
              percent: effectiveDiscountPercent,
              amount: formatUsd(saveAmount),
            })
          }}
        </span>
      </div>
      <p
        class="m-0 text-sm text-muted-foreground tabular-nums"
        data-testid="credit-slider-billed-yearly"
      >
        {{
          cycle === 'monthly'
            ? t('subscription.billedMonthly')
            : t('subscription.billedYearly', {
                total: formatUsd(displayBilledYearly),
              })
        }}
      </p>
    </div>

    <Slider
      v-model="sliderModel"
      :min="0"
      :max="lastIndex"
      :step="1"
      :disabled="disabled"
      range-class="bg-foreground"
      thumb-class="bg-foreground"
    />

    <ol
      data-testid="credit-slider-stops"
      class="m-0 flex list-none justify-between p-0"
    >
      <li
        v-for="(stop, i) in stops"
        :key="stop.usd"
        :data-selected="i === selectedIndex ? '' : undefined"
        :class="
          cn(
            'flex items-center gap-1 text-xs tabular-nums',
            i === selectedIndex
              ? 'font-semibold text-foreground'
              : 'text-muted-foreground',
          )
        "
      >
        <i
          :class="
            cn(
              'icon-[lucide--coins] size-3',
              i === selectedIndex ? 'bg-credit' : 'bg-muted-foreground',
            )
          "
          aria-hidden="true"
        />
        {{ formatCreditsCompact(stop.credits) }}
      </li>
    </ol>
  </div>
</template>
