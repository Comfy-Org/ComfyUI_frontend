<template>
  <div class="flex w-full flex-col">
    <span
      class="flex h-8 items-center px-3 text-xs/4 font-medium text-muted-foreground"
    >
      {{ t('queueStatus.recentResults') }}
    </span>

    <div v-if="results.length" class="flex flex-col gap-0.5">
      <div
        v-for="result in results"
        :key="result.id"
        class="group relative flex h-12 items-center gap-3 rounded-lg pr-1.5 pl-3 transition-colors focus-within:bg-secondary/80 hover:bg-secondary/80"
        data-testid="queue-status-recent-job"
      >
        <button
          type="button"
          class="absolute inset-0 rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-ring"
          :aria-label="t('queueStatus.viewResult', { name: result.name })"
          @click="emit('view', result.job)"
        />
        <span
          class="pointer-events-none relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-secondary group-hover:bg-background"
        >
          <img
            v-if="result.thumbSrc"
            :src="result.thumbSrc"
            alt=""
            loading="lazy"
            class="size-full object-cover"
            data-testid="queue-status-recent-thumb"
          />
          <i
            v-else
            class="icon-[lucide--file-text] size-3.5 text-muted-foreground"
            aria-hidden
          />
          <span
            v-if="result.isVideo"
            class="absolute right-0.5 bottom-0.5 flex size-3.5 items-center justify-center rounded-sm bg-background/80 text-foreground"
          >
            <i class="icon-[lucide--play] size-2.5" aria-hidden />
          </span>
        </span>
        <span class="pointer-events-none flex min-w-0 flex-1 flex-col">
          <span class="truncate text-sm/5 text-foreground" :title="result.name">
            {{ result.name }}
          </span>
          <span class="truncate text-xs/4 text-muted-foreground">
            {{ result.meta }}
          </span>
        </span>
        <TextTooltip :text="t('queueStatus.openWorkflowTooltip')" side="top">
          <Button
            variant="muted-textonly"
            size="icon"
            class="shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-background/80 hover:text-foreground pointer-coarse:opacity-100"
            :aria-label="t('queueStatus.openWorkflow', { name: result.name })"
            data-testid="queue-status-recent-workflow"
            @click="emit('openWorkflow', result.job)"
          >
            <i class="icon-[lucide--arrow-up-right]" aria-hidden />
          </Button>
        </TextTooltip>
      </div>
    </div>
    <p
      v-else
      class="flex h-12 items-center px-3 text-sm/5 text-muted-foreground"
    >
      {{ t('queueStatus.noResults') }}
    </p>

    <!-- Reaches the card's edges, like the line in the open card. -->
    <div class="-mx-1.5 mt-1.5 border-t border-border/50" aria-hidden />
    <div class="-mb-1.5 flex h-11 items-center px-1">
      <Button
        variant="muted-textonly"
        size="sm"
        class="gap-1.5 hover:text-foreground"
        data-testid="queue-status-go-history"
        @click="emit('history')"
      >
        <i class="icon-[lucide--history] size-3.5" aria-hidden />
        {{ t('queueStatus.history') }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { useI18n } from 'vue-i18n'

import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'

import type { RecentResult } from './queueStatusTypes'

defineProps<{ results: RecentResult[] }>()

const emit = defineEmits<{
  view: [job: JobListItem]
  openWorkflow: [job: JobListItem]
  history: []
}>()

const { t } = useI18n()
</script>
