<script setup lang="ts">
import type { OperationPlanLabel } from '@/checkout/operationPlan'

const { recovered } = defineProps<{
  recovered?: { readonly label?: OperationPlanLabel }
}>()
</script>

<template>
  <div
    v-if="recovered"
    class="flex flex-col gap-2 text-foreground"
    data-testid="checkout-operation-plan"
  >
    <span v-if="recovered.label?.name" class="text-sm">
      {{ recovered.label.name }}
    </span>
    <p
      v-if="recovered.label?.price"
      class="m-0 flex items-baseline gap-2 tabular-nums"
    >
      <span class="text-2xl font-semibold">{{ recovered.label.price }}</span>
      <span class="text-base">{{ recovered.label.period }}</span>
    </p>
  </div>
</template>
