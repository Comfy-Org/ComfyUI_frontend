<template>
  <div
    role="note"
    :class="
      cn(
        'flex flex-col gap-2 rounded-lg border border-solid border-warning/60 bg-warning/10 p-3 text-sm',
        calloutClass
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
        <span class="text-muted-foreground">{{ note.body }}</span>
      </div>
    </div>
    <CheckoutButton
      v-if="note.action"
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
import { cn } from '@comfyorg/tailwind-utils'

import CheckoutButton from './checkout/CheckoutButton.vue'

/** A plan-required warning: the requirement first, then what credits don't do. */
export interface PlanRequiredNote {
  readonly title: string
  readonly body: string
  /** Label for the Choose a plan button; omitted when the user can't pick one here. */
  readonly action?: string
}

const { note, calloutClass } = defineProps<{
  note: PlanRequiredNote
  calloutClass?: string
}>()

const emit = defineEmits<{ choosePlan: [] }>()
</script>
