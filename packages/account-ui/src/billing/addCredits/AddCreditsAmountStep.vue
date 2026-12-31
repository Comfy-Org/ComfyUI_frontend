<template>
  <div :class="cn('flex min-h-0 flex-col gap-4 overflow-y-auto p-4', ui.body)">
    <slot name="description" />
    <RadioGroupRoot
      :model-value="selectedPreset"
      :disabled="view.locked"
      orientation="horizontal"
      :class="cn('grid grid-cols-4 gap-2', ui.presets)"
      :aria-label="translate('title')"
      @update:model-value="pickPreset"
    >
      <RadioGroupItem
        v-for="cents in ADD_CREDITS_PRESETS_CENTS"
        :key="cents"
        :value="String(cents)"
        :disabled="cents > bounds.maxCents"
        :class="
          cn(
            buttonVariants({ variant: 'secondary', size: 'lg' }),
            'border border-solid border-transparent text-base data-[state=checked]:border-foreground',
            ui.preset,
          )
        "
      >
        {{ format.dollars(cents) }}
      </RadioGroupItem>
    </RadioGroupRoot>

    <div
      v-if="negativeBalanceCredits !== undefined"
      :class="
        cn(
          'flex flex-col text-muted-foreground',
          balanceAfter?.runsPaused && 'text-warning',
          ui.line,
        )
      "
      data-testid="add-credits-negative-balance"
    >
      <p class="m-0">
        {{
          translate('negativeBalance', {
            credits: format.count(negativeBalanceCredits),
          })
        }}
      </p>
      <p v-if="balanceAfter" class="m-0">
        {{
          balanceAfter.credits < 0
            ? translate('stillNegativeAfter', {
                credits: format.count(-balanceAfter.credits),
              })
            : translate('balanceAfter', {
                credits: format.count(balanceAfter.credits),
              })
        }}
      </p>
    </div>
    <PlanRequiredCallout
      v-if="planNote"
      :note="planNote"
      :callout-class="ui.notice"
      data-testid="add-credits-plan-line"
      @choose-plan="emit('choosePlan')"
    />

    <AddCreditsAmountField
      :input="customInput"
      :error="amountError"
      :locked="view.locked"
      :label="translate('customAmountLabel')"
      prefix="$"
      reserve-note
      input-test-id="add-credits-amount-input"
      note-test-id="add-credits-amount-error"
      :ui
      @type="emit('type', $event)"
    />

    <slot name="autoTopUp" />

    <slot
      name="notice"
      :notice="view.notice"
      :title="noticeCopy?.title"
      :body="noticeCopy?.body"
    >
      <AddCreditsNotice
        v-if="noticeCopy"
        :key="noticeCopy.tone"
        :copy="noticeCopy"
        :kind="noticeKindOf(view.notice)"
        :support-url
        :support-label="translate('messageSupport')"
        :notice-class="ui.notice"
      />
    </slot>
    <slot v-if="!view.notice" name="extra" />
  </div>

  <AddCreditsAmountFooter
    :view
    :footer
    :support-url
    :translate
    :ui
    @continue="emit('continue')"
  />
</template>

<script setup lang="ts">
import type {
  AddCreditsAmountView,
  AddCreditsBounds,
  AddCreditsPlanLine,
  AddCreditsTranslate,
} from '@comfyorg/account-core/billing'
import { ADD_CREDITS_PRESETS_CENTS } from '@comfyorg/account-core/billing'
import { buttonVariants } from '@comfyorg/design-system/button.variants'
import { cn } from '@comfyorg/tailwind-utils'
import { RadioGroupItem, RadioGroupRoot } from 'reka-ui'
import { computed } from 'vue'

import PlanRequiredCallout from '#/billing/PlanRequiredCallout.vue'

import AddCreditsAmountField from './AddCreditsAmountField.vue'
import AddCreditsAmountFooter from './AddCreditsAmountFooter.vue'
import AddCreditsNotice from './AddCreditsNotice.vue'
import type { AddCreditsFormat, AddCreditsUi } from './addCreditsPresentation'
import {
  amountErrorFor,
  footerCopyFor,
  noticeCopyFor,
  noticeKindOf,
} from './addCreditsPresentation'
import type { AddCreditsQuote } from './useAddCreditsDialog'

const {
  view,
  quote,
  bounds,
  negativeBalanceCredits,
  planLine,
  canChoosePlan = false,
  supportUrl,
  translate,
  format,
  ui,
} = defineProps<{
  view: AddCreditsAmountView
  quote: AddCreditsQuote | undefined
  bounds: AddCreditsBounds
  negativeBalanceCredits?: number
  planLine?: AddCreditsPlanLine
  canChoosePlan?: boolean
  supportUrl: string
  translate: AddCreditsTranslate
  format: AddCreditsFormat
  ui: AddCreditsUi
}>()

const emit = defineEmits<{
  preset: [cents: number]
  type: [input: string]
  continue: []
  choosePlan: []
}>()

const context = computed(() => ({ translate, format }))
const planNote = computed(() =>
  planLine === undefined
    ? undefined
    : {
        title: translate(`planTitle.${planLine}`),
        body: translate(`planLine.${planLine}`),
        action:
          canChoosePlan && planLine !== 'ended_sales_managed'
            ? translate('choosePlan')
            : undefined,
      },
)
const selectedPreset = computed(() =>
  view.amount.kind === 'preset' ? String(view.amount.cents) : undefined,
)
const customInput = computed(() =>
  view.amount.kind === 'custom' ? view.amount.input : '',
)
const amountError = computed(() => amountErrorFor(view, bounds, context.value))
const noticeCopy = computed(() => noticeCopyFor(view.notice, context.value))
const footer = computed(() => footerCopyFor(view, quote, context.value))
const balanceAfter = computed(() =>
  quote?.status === 'ok' ? quote.balanceAfter : undefined,
)

function pickPreset(value: unknown) {
  if (typeof value === 'string') emit('preset', Number(value))
}
</script>
