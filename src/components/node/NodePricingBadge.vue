<template>
  <span v-if="nodeDef.api_node && priceLabel">
    <CreditBadge :text="priceLabel" />
  </span>
</template>

<script setup lang="ts">
import { evaluateNodeDefPricing } from '@comfyorg/shared-frontend-utils/nodePricing'
import { ref, watch } from 'vue'

import CreditBadge from '@comfyorg/design-system/badge/CreditBadge'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'

const { nodeDef } = defineProps<{
  nodeDef: ComfyNodeDefImpl
}>()

const priceLabel = ref('')

watch(
  () => nodeDef.name,
  (name) => {
    if (!nodeDef.api_node) {
      priceLabel.value = ''
      return
    }
    const capturedName = name
    evaluateNodeDefPricing(nodeDef)
      .then((label) => {
        if (nodeDef.name === capturedName) priceLabel.value = label
      })
      .catch((e) => {
        console.error('[NodePricingBadge] pricing evaluation failed:', e)
      })
  },
  { immediate: true },
)
</script>
