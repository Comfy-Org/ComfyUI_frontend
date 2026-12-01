<script setup lang="ts">
import { watch } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

const { visible = false, canTopUp = false } = defineProps<{
  visible?: boolean
  canTopUp?: boolean
}>()

const emit = defineEmits<{ addCredits: []; dismiss: []; shown: [] }>()

watch(
  () => visible,
  (isVisible) => {
    if (isVisible) emit('shown')
  },
  { immediate: true }
)
</script>

<template>
  <div
    v-if="visible"
    role="status"
    aria-live="polite"
    :aria-label="$t('agent.lowAllowanceNoticeLabel')"
    class="relative flex items-start gap-2 overflow-hidden rounded-lg bg-background p-4 ring-1 ring-border/50 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-warning"
  >
    <i
      aria-hidden="true"
      class="icon-[heroicons--information-circle-20-solid] size-5 text-warning"
    />
    <div class="flex min-w-0 flex-1 flex-col items-start gap-2">
      <p class="my-0 text-sm">
        {{
          canTopUp
            ? $t('agent.lowAllowanceNotice')
            : $t('agent.lowAllowanceNoticeMember')
        }}
      </p>
      <Button
        v-if="canTopUp"
        type="button"
        variant="secondary"
        size="sm"
        @click="emit('addCredits')"
      >
        {{ $t('agent.paywall.addCredits') }}
      </Button>
    </div>
    <Button
      type="button"
      variant="muted-textonly"
      size="icon-sm"
      :aria-label="$t('agent.dismiss')"
      class="shrink-0"
      @click="emit('dismiss')"
    >
      <i aria-hidden="true" class="icon-[lucide--x] size-5" />
    </Button>
  </div>
</template>
