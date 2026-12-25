<template>
  <div
    :class="cn('flex flex-col gap-4 px-4 pt-1 pb-3', className)"
    data-testid="credits-breakdown"
  >
    <div v-if="state.kind !== 'noPlan'" class="flex flex-col gap-2 pt-2">
      <div class="flex items-start justify-between gap-2 text-sm">
        <span class="text-muted-foreground">{{ copy.planCredits }}</span>
        <div v-if="loading" :class="cn(SKELETON, 'w-18')" />
        <span
          v-else
          class="text-muted-foreground tabular-nums"
          data-testid="credits-breakdown-plan"
          >{{ planLine.before
          }}<span class="font-semibold text-foreground">{{
            planLine.value
          }}</span
          >{{ planLine.after }}</span
        >
      </div>
      <div
        v-if="loading || usedPercent !== null"
        v-bind="meterAttrs"
        class="h-1 overflow-hidden rounded-full bg-accent"
      >
        <div
          class="h-full rounded-full bg-foreground"
          :style="{ width: `${usedPercent ?? 0}%` }"
        />
      </div>
      <p
        v-if="planNote"
        :role="state.kind === 'unavailable' ? 'alert' : undefined"
        class="m-0 text-xs text-muted-foreground"
        data-testid="credits-breakdown-plan-note"
      >
        {{ planNote }}
      </p>
    </div>
    <div class="flex flex-col gap-2 pt-2">
      <BillingCreditsBreakdownRow
        :label="copy.topUpCredits"
        :value="topUp"
        :loading
        value-test-id="credits-breakdown-top-up"
      />
      <BillingCreditsBreakdownRow
        v-if="uncoveredUsage"
        class="pt-4"
        :label="copy.uncoveredUsage"
        :value="uncoveredUsage"
        value-test-id="credits-breakdown-uncovered"
      />
      <slot name="topUpNote" />
    </div>
    <p v-if="pendingUsage" class="m-0 text-xs text-muted-foreground">
      {{ pendingUsage }}
    </p>
  </div>
</template>

<script setup lang="ts">
import type { CreditsFlyoutState } from '@comfyorg/account-core/billing'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import type { HTMLAttributes } from 'vue'

import BillingCreditsBreakdownRow from './BillingCreditsBreakdownRow.vue'
import {
  centsToCredits,
  formatWholeCredits,
  pendingUsageLine,
  planDateLine,
  planUsedPercent,
  splitPlanOfPool,
} from './creditsCardCopy'
import type { CreditsBreakdownCopy } from './creditsCardCopy'

const {
  state,
  copy,
  locale,
  class: className,
} = defineProps<{
  state: CreditsFlyoutState
  copy: CreditsBreakdownCopy
  locale: string
  class?: HTMLAttributes['class']
}>()

const SKELETON = 'h-3 animate-pulse rounded-sm bg-secondary'

const loading = computed(() => state.kind === 'loading')
const plan = computed(() => (state.kind === 'plan' ? state : null))
const pendingUsage = computed(() =>
  state.kind === 'plan' || state.kind === 'noPlan'
    ? pendingUsageLine(state.pendingChargesCents, copy, locale)
    : undefined,
)

const credits = (cents: number) =>
  formatWholeCredits(centsToCredits(cents), locale)

const uncoveredUsage = computed(() => {
  if (state.kind !== 'plan' && state.kind !== 'noPlan') return null
  const value = centsToCredits(-(state.uncoveredUsageCents ?? 0))
  return value < 0 ? formatWholeCredits(value, locale) : null
})

const planLine = computed(() => {
  if (!plan.value) return { before: '', value: '—', after: '' }
  const value = credits(plan.value.planCents)
  const total = plan.value.planPoolCredits
  if (!total) return { before: '', value, after: '' }
  return {
    ...splitPlanOfPool(copy.planOfPool, formatWholeCredits(total, locale)),
    value,
  }
})

const usedPercent = computed(() =>
  plan.value ? planUsedPercent(plan.value) : null,
)

const meterAttrs = computed<HTMLAttributes>(() =>
  usedPercent.value === null
    ? { 'aria-hidden': true }
    : {
        role: 'meter',
        'aria-label': copy.planCredits,
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': usedPercent.value,
      },
)

const planNote = computed(() => {
  if (state.kind === 'unavailable') return copy.unavailable
  return plan.value
    ? planDateLine(plan.value, copy, locale, plan.value.cadence)
    : ''
})

const topUp = computed(() =>
  state.kind === 'plan' || state.kind === 'noPlan'
    ? credits(state.topUpCents)
    : '—',
)
</script>
