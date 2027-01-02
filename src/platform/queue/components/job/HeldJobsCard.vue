<template>
  <div
    v-if="visible"
    role="status"
    data-testid="held-jobs-card"
    data-part="held-jobs-card"
    class="mx-3 flex items-start gap-3 rounded-lg border bg-background p-4 shadow-lg"
  >
    <i
      class="icon-[lucide--triangle-alert] size-5 text-warning"
      aria-hidden="true"
    />
    <div class="flex min-w-0 flex-1 flex-col">
      <p class="text-sm font-medium">{{ title }}</p>
      <p v-if="!result" class="mt-1 text-sm text-muted-foreground">
        {{
          canResumeAll
            ? $t('queue.held.cardDescription')
            : $t('queue.held.cardDescriptionNoResume')
        }}
      </p>
      <template v-else-if="result.stillHeld">
        <p
          v-for="reason in result.reasons"
          :key="reason"
          class="mt-1 text-sm text-muted-foreground"
        >
          {{ reason }}
        </p>
      </template>
      <div class="mt-3 flex flex-wrap justify-end gap-2">
        <Button size="md" variant="secondary" @click="dismiss">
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
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'

const { heldJobIds, canResumeAll, result } = defineProps<{
  heldJobIds: string[]
  canResumeAll: boolean
  result: { resumed: number; stillHeld: number; reasons: string[] } | null
}>()

const emit = defineEmits<{
  shown: []
  dismiss: []
  resumeAll: []
}>()

const { t } = useI18n()

const dismissedHeldJobIds = useSafeLocalStorage<string[]>(
  'Comfy.Queue.DismissedHeldJobIds',
  [],
)

const visible = computed(
  () =>
    result !== null ||
    heldJobIds.some((id) => !dismissedHeldJobIds.value.includes(id)),
)

watch(
  () => visible.value && !result,
  (shown) => {
    if (shown) emit('shown')
  },
  { immediate: true },
)

function dismiss() {
  if (!result) dismissedHeldJobIds.value = heldJobIds
  emit('dismiss')
}

const title = computed(() => {
  if (!result) return t('queue.held.cardTitle', heldJobIds.length)
  const resumed = t('queue.held.resultResumed', result.resumed)
  return result.stillHeld
    ? `${resumed} ${t('queue.held.resultStillHeld', result.stillHeld)}`
    : resumed
})
</script>
