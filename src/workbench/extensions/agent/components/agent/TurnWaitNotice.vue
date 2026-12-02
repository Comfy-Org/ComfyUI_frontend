<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

const { visible = true, limit } = defineProps<{
  visible?: boolean
  limit?: number
}>()

const emit = defineEmits<{ dismiss: [] }>()
const { t } = useI18n()
</script>

<template>
  <div
    v-if="visible"
    role="status"
    aria-live="polite"
    class="relative flex items-start gap-2 overflow-hidden rounded-lg bg-background p-4 ring-1 ring-border/50 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-muted"
  >
    <i
      aria-hidden="true"
      class="icon-[lucide--hourglass] size-5 text-muted-foreground"
    />
    <i18n-t
      v-if="limit !== undefined"
      keypath="agent.turnWaitLimitNotice"
      :plural="limit"
      tag="p"
      class="my-0 min-w-0 flex-1 text-sm"
    >
      <template #heading>
        <strong class="font-semibold">{{
          t('agent.turnWaitLimitHeading', { count: limit }, limit)
        }}</strong>
      </template>
    </i18n-t>
    <i18n-t
      v-else
      keypath="agent.turnWaitLimitNoticeFallback"
      tag="p"
      class="my-0 min-w-0 flex-1 text-sm"
    >
      <template #heading>
        <strong class="font-semibold">{{
          t('agent.turnWaitLimitHeadingFallback')
        }}</strong>
      </template>
    </i18n-t>
    <Button
      type="button"
      variant="muted-textonly"
      size="icon-sm"
      :aria-label="t('agent.dismiss')"
      class="shrink-0"
      @click="emit('dismiss')"
    >
      <i aria-hidden="true" class="icon-[lucide--x] size-5" />
    </Button>
  </div>
</template>
