<template>
  <div
    role="note"
    :class="
      cn(
        'flex flex-col gap-2 rounded-lg border border-solid border-warning/60 bg-warning/10 text-sm',
        compact ? 'p-2' : 'p-3',
        calloutClass,
      )
    "
    data-testid="plan-required-callout"
  >
    <div class="flex gap-2">
      <i
        class="mt-0.5 icon-[lucide--circle-alert] text-warning"
        aria-hidden="true"
      />
      <div class="flex min-w-0 flex-col">
        <span class="font-medium text-foreground">{{ note.title }}</span>
        <span v-if="!compact" class="text-muted-foreground">{{
          note.body
        }}</span>
        <CheckoutButton
          v-if="compact && note.action"
          variant="link"
          size="unset"
          :class="compactActionClass"
          data-testid="plan-required-choose-plan"
          @click="emit('choosePlan')"
        >
          {{ note.action }}
        </CheckoutButton>
      </div>
    </div>
    <a
      v-if="!compact && note.action && note.href"
      :href="note.href"
      target="_blank"
      rel="noopener"
      :class="
        cn(
          buttonVariants({ variant: 'secondary', size: 'sm' }),
          'self-start no-underline',
        )
      "
      data-testid="plan-required-choose-plan"
      @click="emit('choosePlan')"
    >
      {{ note.action }}
    </a>
    <CheckoutButton
      v-else-if="!compact && note.action"
      variant="secondary"
      size="sm"
      class="self-start"
      data-testid="plan-required-choose-plan"
      @click="emit('choosePlan')"
    >
      {{ note.action }}
    </CheckoutButton>
  </div>
</template>

<script setup lang="ts">
import { buttonVariants } from '@comfyorg/design-system/button.variants'
import { cn } from '@comfyorg/tailwind-utils'

import CheckoutButton from './checkout/CheckoutButton.vue'

/** A plan-required warning: the requirement first, then what credits don't do. */
export interface PlanRequiredNote {
  readonly title: string
  readonly body: string
  /** Label for the Choose a plan button; omitted when the user can't pick one here. */
  readonly action?: string
  /** Where Choose a plan goes when it is a link; without one it is a button that only emits. */
  readonly href?: string
}

const {
  note,
  calloutClass,
  compact = false,
} = defineProps<{
  note: PlanRequiredNote
  calloutClass?: string
  compact?: boolean
}>()

const compactActionClass =
  'max-w-full self-start justify-start p-0 text-left text-xs text-inherit font-normal whitespace-normal underline underline-offset-4'

const emit = defineEmits<{ choosePlan: [] }>()
</script>
