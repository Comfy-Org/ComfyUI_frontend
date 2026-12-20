<template>
  <div :class="cn('flex min-h-0 flex-col gap-4 overflow-y-auto p-4', ui.body)">
    <p class="m-0 text-muted-foreground">{{ translate('opened.body') }}</p>
    <div
      v-if="taxAtCheckout"
      class="flex flex-col gap-2"
      data-testid="add-credits-opened-summary"
    >
      <dl :class="summaryBoxClass">
        <div class="flex justify-between">
          <dt class="text-muted-foreground">
            {{ translate('opened.topUpCredits') }}
          </dt>
          <dd class="m-0 tabular-nums">{{ format.money(amountCents) }}</dd>
        </div>
      </dl>
      <dl :class="summaryBoxClass">
        <div class="flex justify-between">
          <dt class="text-muted-foreground">
            {{ translate('opened.subtotal') }}
          </dt>
          <dd class="m-0 tabular-nums">{{ format.money(amountCents) }}</dd>
        </div>
        <div class="flex justify-between">
          <dt class="text-muted-foreground">
            {{ translate('opened.estimatedTax') }}
          </dt>
          <dd class="m-0 text-muted-foreground">
            {{ translate('opened.taxShownOnStripe') }}
          </dd>
        </div>
      </dl>
      <dl :class="summaryBoxClass">
        <div
          class="flex justify-between font-semibold"
          data-testid="add-credits-opened-total-due"
        >
          <dt>{{ translate('opened.totalDue') }}</dt>
          <dd class="m-0 tabular-nums">
            {{
              translate('opened.totalPlusTax', {
                amount: format.money(amountCents),
              })
            }}
          </dd>
        </div>
      </dl>
    </div>
    <dl
      v-else
      :class="summaryBoxClass"
      data-testid="add-credits-opened-summary"
    >
      <div class="flex justify-between">
        <dt class="text-muted-foreground">{{ translate('opened.credits') }}</dt>
        <dd class="m-0 tabular-nums">{{ credits }}</dd>
      </div>
      <div class="flex justify-between">
        <dt class="text-muted-foreground">{{ translate('opened.amount') }}</dt>
        <dd class="m-0 tabular-nums">{{ format.money(amountCents) }}</dd>
      </div>
    </dl>
    <p
      v-if="taxAtCheckout"
      class="m-0 flex items-start gap-1.5 text-muted-foreground"
      data-testid="add-credits-opened-tax-note"
    >
      <i class="mt-0.5 icon-[lucide--info] size-3.5" aria-hidden="true" />
      {{ translate('opened.taxNote') }}
    </p>
    <AddCreditsNotice
      v-if="refusalCopy"
      :copy="refusalCopy"
      :kind="refusal?.kind"
      :support-url
      :support-label="translate('messageSupport')"
      :notice-class="ui.notice"
    />
  </div>
  <div :class="footerBarClass(ui, 'justify-end')">
    <button
      type="button"
      :class="
        cn(
          buttonVariants({ variant: 'muted-textonly', size: 'lg' }),
          ui.secondary,
        )
      "
      :disabled="!canReopen"
      data-testid="add-credits-reopen"
      @click="emit('reopen')"
    >
      {{ translate('opened.reopen') }}
      <i class="icon-[lucide--arrow-up-right]" aria-hidden="true" />
    </button>
    <button
      type="button"
      :class="
        cn(buttonVariants({ variant: 'secondary', size: 'lg' }), ui.secondary)
      "
      @click="emit('close')"
    >
      {{ translate('close') }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import type {
  AddCreditsRefusal,
  AddCreditsTranslate,
} from '@comfyorg/account-core/billing'
import { buttonVariants } from '@comfyorg/design-system/button.variants'
import { cn } from '@comfyorg/tailwind-utils'

import AddCreditsNotice from './AddCreditsNotice.vue'
import type { AddCreditsFormat, AddCreditsUi } from './addCreditsPresentation'
import { footerBarClass, noticeCopyFor } from './addCreditsPresentation'

const {
  amountCents,
  credits,
  taxAtCheckout,
  refusal,
  canReopen,
  supportUrl,
  translate,
  format,
  ui,
} = defineProps<{
  amountCents: number
  credits: string
  taxAtCheckout: boolean
  refusal: AddCreditsRefusal | undefined
  canReopen: boolean
  supportUrl: string
  translate: AddCreditsTranslate
  format: AddCreditsFormat
  ui: AddCreditsUi
}>()

const emit = defineEmits<{ reopen: []; close: [] }>()

const summaryBoxClass = computed(() =>
  cn('m-0 flex flex-col gap-1 rounded-lg bg-secondary p-3', ui.summary),
)

const refusalCopy = computed(() =>
  noticeCopyFor(refusal && { kind: 'refusal', refusal }, { translate, format }),
)
</script>
