<template>
  <div class="relative isolate">
    <span
      v-for="depth in PEEK_MAX"
      :key="depth"
      :class="cn(PEEK_BASE, depth <= stack ? PEEK_DEPTH[depth] : PEEK_HIDDEN)"
      data-testid="queue-status-peek"
      aria-hidden
    />
    <div
      class="relative z-2 flex h-9 overflow-hidden rounded-lg border border-border/50 bg-background shadow-md has-focus-visible:border-ring"
    >
      <Button
        variant="base"
        size="unset"
        v-bind="disclosure"
        data-testid="queue-status-toast"
        :class="
          cn(
            'relative h-full items-center justify-start gap-2 rounded-none bg-transparent p-0 text-left font-normal hover:bg-secondary/80 focus-visible:ring-0',
            paddingClass,
          )
        "
        @click="emit('activate')"
      >
        <img
          v-if="resultThumb"
          :src="resultThumb"
          alt=""
          class="size-7 shrink-0 rounded-md object-cover"
          data-testid="queue-status-thumb"
        />
        <i
          v-else-if="standstill"
          :class="cn('size-4 shrink-0', STANDSTILL_ICON[standstill])"
          data-testid="queue-status-standstill"
          aria-hidden
        />
        <RunCapacityGauge v-else-if="!outcome && capacity" :capacity />
        <span
          v-else
          class="relative flex size-4 shrink-0 items-center justify-center"
        >
          <Spinner
            v-if="!outcome"
            class="size-4 text-foreground"
            data-testid="queue-status-spinner"
            aria-hidden
          />
          <i v-else :class="cn('size-4', TERMINAL_ICON[outcome])" aria-hidden />
        </span>

        <span
          class="truncate text-sm/5 font-normal whitespace-nowrap text-foreground tabular-nums"
          :aria-live="liveness"
        >
          {{ label }}
        </span>

        <Badge v-if="badge" variant="compact" severity="muted">
          {{ badge }}
        </Badge>

        <i
          v-if="!outcome"
          :class="
            cn(
              'icon-[lucide--chevron-down] size-3.5 text-muted-foreground transition-transform duration-200',
              expanded && 'rotate-180',
            )
          "
          data-testid="queue-status-chevron"
          aria-hidden
        />

        <div
          v-if="progress !== undefined"
          class="pointer-events-none absolute bottom-0 left-0 h-0.5 w-full origin-left bg-foreground/70 transition-transform duration-200 ease-out"
          :style="{ transform: `scaleX(${progress / 100})` }"
          data-testid="queue-status-progress"
          aria-hidden
        />
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import Spinner from '@comfyorg/design-system/spinner/Spinner'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { RunCapacity } from '@/platform/queue/components/capacity/runCapacity'
import RunCapacityGauge from '@/platform/queue/components/capacity/RunCapacityGauge.vue'

import type { BatchOutcome } from './queueStatusTypes'

const {
  label,
  badge,
  capacity = null,
  progress,
  expanded = false,
  outcome = null,
  thumbSrc,
  stack = 0,
  standstill,
} = defineProps<{
  label: string
  badge?: string
  /** Shows the slots in use in place of the spinner. */
  capacity?: RunCapacity | null
  /** Percent for the hairline under the pill; omitted while terminal. */
  progress?: number
  expanded?: boolean
  /** Set once the queue drains; null while work is active. */
  outcome?: BatchOutcome | null
  /** The finished result, shown on the Completed chip. */
  thumbSrc?: string
  /** Cards peeking out under the chip while the list is folded. */
  stack?: number
  /** Nothing runs until the user acts, so no spinner. */
  standstill?: 'paused' | 'notPutBack'
}>()

const PEEK_BASE =
  'pointer-events-none absolute inset-x-0 top-0 h-9 rounded-lg bg-secondary shadow-md transition-[translate,scale,opacity] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none'
const PEEK_MAX = 2
const PEEK_DEPTH: Record<number, string> = {
  1: 'z-1 translate-y-[8px] scale-x-[0.94]',
  2: 'z-0 translate-y-[15px] scale-x-[0.88] opacity-60',
}
/** Slides back under the chip instead of vanishing when the list fans out. */
const PEEK_HIDDEN = 'z-0 translate-y-0 scale-x-100 opacity-0'

const emit = defineEmits<{ activate: [] }>()

const { t } = useI18n()

const accessibleName = computed(() =>
  [
    label,
    badge,
    expanded ? t('queueStatus.hideRuns') : t('queueStatus.showRuns'),
  ]
    .filter(Boolean)
    .join(', '),
)

const resultThumb = computed(() => (outcome ? thumbSrc : undefined))
const paddingClass = computed(() => {
  if (!outcome) return 'px-2.5'
  return resultThumb.value ? 'pr-3 pl-1' : 'px-3'
})
/** A finished batch has no list to open, so the chip is a plain button. */
const disclosure = computed(() =>
  outcome
    ? {}
    : { 'aria-expanded': expanded, 'aria-label': accessibleName.value },
)
/** Announces state changes, not every percent. */
const liveness = computed(() => (progress === undefined ? 'polite' : 'off'))

const STANDSTILL_ICON = {
  paused: 'icon-[lucide--pause] text-foreground',
  notPutBack: 'icon-[lucide--circle-alert] text-destructive',
}

const TERMINAL_ICON: Record<BatchOutcome, string> = {
  completed: 'icon-[lucide--check] text-foreground',
  cancelled: 'icon-[lucide--circle-slash] text-muted-foreground',
  failed: 'icon-[lucide--circle-alert] text-destructive',
}
</script>
