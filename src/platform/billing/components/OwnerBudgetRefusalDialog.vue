<template>
  <AppDialogPanel
    size="compact"
    class="w-90 max-w-full"
    data-testid="owner-budget-refusal-dialog"
    @close="onClose"
  >
    <template #title>
      {{
        heldJob
          ? t('subscription.plansLink.budgetRefused.owner.heldJobTitle')
          : t('subscription.plansLink.runRefusedTitle')
      }}
    </template>

    <div class="flex flex-col gap-3">
      <p class="m-0 text-sm text-muted-foreground">
        {{ body }}
      </p>
      <template v-if="refusal.otherBudgets.length > 0">
        <Button
          variant="outline"
          size="md"
          class="self-start"
          :aria-expanded="showsOtherBudgets"
          @click="toggleOtherBudgets"
        >
          {{
            t(
              'subscription.plansLink.budgetRefused.owner.moreBudgets',
              { n: refusal.otherBudgets.length },
              refusal.otherBudgets.length,
            )
          }}
          <i
            :class="
              showsOtherBudgets
                ? 'icon-[lucide--chevron-up]'
                : 'icon-[lucide--chevron-down]'
            "
            aria-hidden="true"
          />
        </Button>
        <ul
          v-if="showsOtherBudgets"
          class="m-0 flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground"
        >
          <li v-for="(budget, index) in refusal.otherBudgets" :key="index">
            <span class="flex justify-between gap-2">
              <span>{{ scopeLabel(budget.scopeKind) }}</span>
              <span>
                <span class="text-destructive">{{
                  credits(budget.spentCredits)
                }}</span>
                {{
                  t('subscription.plansLink.budgetRefused.owner.ofLimit', {
                    limit: credits(budget.limitCredits),
                  })
                }}
              </span>
            </span>
          </li>
        </ul>
      </template>
    </div>

    <template #footer>
      <Button variant="muted-textonly" size="lg" @click="onClose">
        {{ t('g.close') }}
      </Button>
      <Button
        v-if="canSetBudgets"
        as="a"
        variant="inverted"
        size="lg"
        :href="budgetsHref"
        target="_blank"
        :rel="platformLinkRel()"
        @click="raiseBudget"
      >
        {{ t('subscription.plansLink.budgetRefused.owner.raiseBudget') }}
        <i class="icon-[lucide--arrow-up-right]" aria-hidden="true" />
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import Button from '@comfyorg/design-system/button/Button'
import { formatCredits } from '@/base/credits/comfyCredits'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import type { OwnerBudgetRefusal } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { ownerBudgetRefusalKey } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { formatResetDate } from '@/platform/workflowErrors/errorCatalog/promptErrorResolver'
import { usePlatformHandoff } from '@/platform/billing/composables/usePlatformHandoff'
import { platformLinkRel } from '@/platform/workspace/utils/platformLink'
import { useTelemetry } from '@comfyorg/telemetry'

const {
  refusal,
  onClose,
  heldJob = false,
} = defineProps<{
  refusal: OwnerBudgetRefusal
  onClose: () => void
  heldJob?: boolean
}>()

const { canSetBudgets } = useBillingCapabilities()

useTelemetry()?.trackBillingEvent({
  operation: 'budget_refusal',
  stage: 'viewed',
  outcome: 'pending',
  reason: refusal.reason,
  view: 'owner',
  has_reset_date: true,
  can_set_budgets: canSetBudgets.value,
})

const { t, te, locale } = useI18n()

const showsOtherBudgets = ref(false)
const { href: budgetsHref, track: trackRaiseBudget } = usePlatformHandoff(
  '/profile/billing?tab=budgets',
  { target: 'budgets' },
)

function raiseBudget() {
  trackRaiseBudget()
  onClose()
}

function toggleOtherBudgets() {
  showsOtherBudgets.value = !showsOtherBudgets.value
  if (!showsOtherBudgets.value) return
  useTelemetry()?.trackBillingEvent({
    operation: 'budget_refusal',
    stage: 'other_budgets_expanded',
    outcome: 'pending',
    reason: refusal.reason,
  })
}

function credits(value: number): string {
  return formatCredits({
    value,
    locale: locale.value,
    numberOptions: { minimumFractionDigits: 0, maximumFractionDigits: 0 },
  })
}

function scopeLabel(scopeKind: string): string {
  const key = `subscription.plansLink.budgetRefused.owner.scope.${scopeKind}`
  return te(key) ? t(key) : scopeKind
}

const body = computed(() => {
  const cap = heldJob && refusal.cap === 'apiKey' ? 'heldApiKey' : refusal.cap
  const sentence = t(
    ownerBudgetRefusalKey(cap, { canSetBudgets: canSetBudgets.value }),
    {
      spent: credits(refusal.spentCredits),
      limit: credits(refusal.limitCredits),
      resetDate: formatResetDate(refusal.resetsAt),
    },
  )
  return [
    sentence,
    t('subscription.plansLink.budgetRefused.runningJobsMayStop'),
    ...(refusal.otherBudgets.length === 0
      ? [t('subscription.plansLink.budgetRefused.owner.creditsDontRaiseBudget')]
      : []),
  ].join(' ')
})
</script>
