<template>
  <div
    data-testid="held-job-selection-bar"
    class="absolute bottom-2 left-1/2 z-40 flex w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-2 rounded-lg bg-foreground p-2 text-background shadow-md"
  >
    <Button
      :tooltip="$t('queue.held.deselectAll')"
      variant="inverted"
      size="icon-lg"
      :aria-label="$t('queue.held.deselectAll')"
      class="hover:bg-background/10"
      @click="emit('deselect')"
    >
      <i class="icon-[lucide--x]" />
    </Button>
    <span class="text-sm font-bold whitespace-nowrap tabular-nums">
      {{ $t('queue.held.selectedCount', { count }) }}
    </span>
    <div class="ml-auto flex shrink-0 items-center gap-1">
      <Button
        :tooltip="$t('queue.held.resumeSelected')"
        variant="inverted"
        size="icon-lg"
        :aria-label="$t('queue.held.resumeSelected')"
        class="hover:bg-background/10"
        @click="emit('resume')"
      >
        <i class="icon-[lucide--play]" />
      </Button>
      <span class="h-6 w-px bg-background/20" aria-hidden="true" />
      <Button
        :tooltip="$t('queue.jobMenu.cancelJob')"
        variant="inverted"
        size="icon-lg"
        :aria-label="$t('queue.jobMenu.cancelJob')"
        class="hover:bg-background/10"
        @click="emit('cancel')"
      >
        <i class="icon-[lucide--trash-2]" />
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

const { count } = defineProps<{ count: number }>()

const emit = defineEmits<{
  deselect: []
  resume: []
  cancel: []
}>()
</script>
