<template>
  <div
    role="meter"
    :aria-valuemin="0"
    :aria-valuemax="capacity.limit"
    :aria-valuenow="valueNow"
    :aria-label="ariaLabel"
    class="flex min-w-0 items-center gap-2 text-xs/4 text-muted-foreground tabular-nums"
    data-testid="run-capacity-meter"
  >
    <RunCapacityGauge v-if="!textOnly" :capacity />
    <span class="flex min-w-0 gap-1">
      <span :class="cn('truncate', full && 'text-foreground')">{{
        label
      }}</span>
      <span v-if="waitingLabel" class="shrink-0">{{ waitingLabel }}</span>
    </span>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { RunCapacity } from './runCapacity'
import { capacityCountKey, isAtCapacity } from './runCapacity'
import RunCapacityGauge from './RunCapacityGauge.vue'

const { capacity, queued, textOnly } = defineProps<{
  capacity: RunCapacity
  /** Every queued run, when some wait on something other than the limit. */
  queued?: number
  /** Leaves out the gauge where the count alone is enough. */
  textOnly?: boolean
}>()

const { t } = useI18n()

const full = computed(() => isAtCapacity(capacity))
const valueNow = computed(() => Math.min(capacity.running, capacity.limit))

const label = computed(() => {
  const counts = { running: capacity.running, limit: capacity.limit }
  if (capacity.limit === 1 && capacity.running <= 1)
    return t('queue.capacity.oneAtATime')
  return t(capacityCountKey(capacity), counts)
})

const waitingCount = computed(() => queued ?? capacity.waiting)
const waitingLabel = computed(() =>
  waitingCount.value === 0
    ? ''
    : t('queue.capacity.meterWaiting', { count: waitingCount.value }),
)

const ariaLabel = computed(() =>
  t('queue.capacity.meterAria', {
    running: capacity.running,
    limit: capacity.limit,
    waiting: waitingCount.value,
  }),
)
</script>
