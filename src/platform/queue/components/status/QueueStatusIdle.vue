<template>
  <Popover v-model:open="open">
    <div
      class="pointer-events-auto flex h-7 overflow-hidden rounded-lg border border-border/50 bg-background shadow-sm has-focus-visible:border-ring"
    >
      <PopoverTrigger as-child>
        <Button
          variant="base"
          size="unset"
          data-testid="queue-status-idle"
          :aria-expanded="open"
          class="group h-full gap-1 rounded-none bg-transparent pr-1.5 pl-2.5 text-xs/4 font-normal text-muted-foreground hover:bg-secondary/80 hover:text-foreground focus-visible:ring-0 data-[state=open]:bg-secondary/90"
        >
          {{ label }}
          <i
            class="icon-[lucide--chevron-down] size-3 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180"
            aria-hidden
          />
        </Button>
      </PopoverTrigger>
    </div>
    <PopoverContent
      :align="align"
      side="bottom"
      :side-offset="8"
      :collision-padding="8"
      data-testid="queue-status-idle-panel"
      class="w-80 rounded-xl border-border/50 p-1.5 shadow-lg"
      @open-auto-focus="focusListWithoutRing"
    >
      <div
        ref="listRoot"
        role="group"
        :aria-label="t('queueStatus.recentResults')"
        tabindex="-1"
        class="outline-none"
      >
        <QueueStatusRecents
          :results="results"
          @view="emit('view', $event)"
          @open-workflow="emit('openWorkflow', $event)"
          @history="emit('history')"
        />
      </div>
    </PopoverContent>
  </Popover>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import PopoverContent from '@comfyorg/design-system/popover/PopoverContent'
import { PopoverRoot as Popover, PopoverTrigger } from 'reka-ui'
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'

import QueueStatusRecents from './QueueStatusRecents.vue'
import type { RecentResult } from './queueStatusTypes'

const { align = 'end' } = defineProps<{
  label: string
  results: RecentResult[]
  align?: 'start' | 'end'
}>()

const open = defineModel<boolean>('open', { required: true })

const emit = defineEmits<{
  view: [job: JobListItem]
  openWorkflow: [job: JobListItem]
  history: []
}>()

const { t } = useI18n()

const listRoot = useTemplateRef<HTMLDivElement>('listRoot')

function focusListWithoutRing(event: Event) {
  event.preventDefault()
  listRoot.value?.focus()
}
</script>
