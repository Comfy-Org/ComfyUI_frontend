<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Button from '@comfyorg/design-system/button/Button'
import type { PinStatus } from '@/workbench/extensions/agent/proto/des1270'

const {
  title,
  loading = false,
  failed = false,
  subtitle,
  status
} = defineProps<{
  title: string
  loading?: boolean
  failed?: boolean
  subtitle?: string
  status?: PinStatus
}>()
const STATUS_DOT: Partial<Record<PinStatus, string>> = {
  waiting: 'bg-warning',
  done: 'bg-success',
  failed: 'bg-destructive'
}
const emit = defineEmits<{ select: [] }>()
const { t } = useI18n()
const displayTitle = computed(() => title.trim() || t('agent.untitledChat'))
const accessibleName = computed(() =>
  [
    displayTitle.value,
    subtitle,
    status ? t(`agent.canvas.status.${status}`) : undefined
  ]
    .filter(Boolean)
    .join(', ')
)
const errorId = useId()
</script>

<template>
  <div class="flex min-w-0 flex-1 flex-col">
    <Button
      type="button"
      variant="muted-textonly"
      size="unset"
      :aria-busy="loading"
      :aria-label="accessibleName"
      :aria-describedby="failed ? errorId : undefined"
      :disabled="loading"
      class="min-w-0 justify-start text-left text-xs font-normal"
      @click="emit('select')"
    >
      <i
        v-if="loading"
        aria-hidden="true"
        class="icon-[lucide--loader-circle] animate-spin"
      />
      <i v-else aria-hidden="true" class="icon-[lucide--circle-check]" />
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="truncate">{{ displayTitle }}</span>
        <span
          v-if="subtitle"
          data-testid="chat-history-node"
          class="flex min-w-0 items-center gap-1 truncate text-muted-foreground"
        >
          <i aria-hidden="true" class="icon-[lucide--workflow] size-3" />
          <span class="truncate">{{ subtitle }}</span>
        </span>
      </span>
      <i
        v-if="status === 'working'"
        aria-hidden="true"
        data-testid="chat-history-status"
        class="icon-[lucide--loader-circle] size-3 text-muted-foreground motion-safe:animate-spin"
      />
      <span
        v-else-if="status && STATUS_DOT[status]"
        aria-hidden="true"
        data-testid="chat-history-status"
        :class="cn('size-2 shrink-0 rounded-full', STATUS_DOT[status])"
      />
    </Button>
    <span v-if="loading" role="status" class="sr-only">{{
      t('g.loading')
    }}</span>
    <span
      v-if="failed"
      :id="errorId"
      role="alert"
      class="pl-6 text-xs whitespace-normal text-destructive"
      >{{ t('agent.historyOpenFailed') }}</span
    >
  </div>
</template>
