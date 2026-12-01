<template>
  <div
    role="status"
    data-testid="held-jobs-card"
    class="mx-3 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 rounded-lg border bg-background p-4 shadow-lg"
  >
    <i
      class="col-start-1 row-start-1 icon-[lucide--triangle-alert] size-5 text-warning"
      aria-hidden="true"
    />
    <p class="col-start-2 row-start-1 text-sm font-medium">{{ title }}</p>
    <p
      v-if="!result"
      class="col-start-2 row-start-2 mt-1 text-sm text-muted-foreground"
    >
      {{
        canResumeAll
          ? $t('queue.held.cardDescription')
          : $t('queue.held.cardDescriptionNoResume')
      }}
    </p>
    <div class="col-start-2 row-start-3 mt-3 flex flex-wrap justify-end gap-2">
      <Button size="md" variant="secondary" @click="emit('dismiss')">
        {{ $t('queue.held.dismiss') }}
      </Button>
      <Button
        v-if="canResumeAll"
        size="md"
        variant="secondary"
        @click="emit('resumeAll')"
      >
        {{ $t('queue.held.resumeAll') }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

const { heldCount, canResumeAll, result } = defineProps<{
  heldCount: number
  canResumeAll: boolean
  result: { resumed: number; stillHeld: number } | null
}>()

const emit = defineEmits<{
  dismiss: []
  resumeAll: []
}>()

const { t } = useI18n()

const title = computed(() => {
  if (!result) return t('queue.held.cardTitle', heldCount)
  const resumed = t('queue.held.resultResumed', result.resumed)
  return result.stillHeld
    ? `${resumed} ${t('queue.held.resultStillHeld', result.stillHeld)}`
    : resumed
})
</script>
