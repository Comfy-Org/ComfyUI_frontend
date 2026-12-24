<template>
  <div
    ref="root"
    data-testid="agent-edits-banner-row"
    class="pointer-events-none absolute inset-x-2 bottom-8 flex justify-center"
  >
    <CanvasBanner data-testid="agent-edits-banner" size="sm" class="max-w-full">
      <template #icon>
        <i
          :class="
            isFinished
              ? 'icon-[lucide--check] text-success'
              : 'icon-[lucide--loader-circle] text-muted-foreground motion-safe:animate-spin'
          "
          aria-hidden="true"
        />
      </template>
      <template #title>{{ title }}</template>
      <template #actions>
        <div class="flex shrink-0 items-center gap-1.5">
          <Button
            v-if="hasView"
            ref="viewButton"
            variant="secondary"
            size="sm"
            @click="emit('view')"
          >
            {{ t('agentEdits.view') }}
          </Button>
          <Button
            v-if="isFinished"
            variant="muted-textonly"
            size="icon-sm"
            class="size-6 rounded-sm"
            :aria-label="t('g.close')"
            @click="emit('dismiss')"
          >
            <i class="icon-[lucide--x]" aria-hidden="true" />
          </Button>
        </div>
      </template>
    </CanvasBanner>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import CanvasBanner from '@comfyorg/design-system/common/CanvasBanner'
import { computed, onBeforeUnmount, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { EditsBanner } from './useAgentHighlight'

const { title, banner } = defineProps<{
  title: string
  banner: EditsBanner
}>()

const emit = defineEmits<{ view: []; dismiss: []; focusLost: [] }>()

const { t } = useI18n()
const isFinished = computed(() => banner.status === 'finished')
const hasView = computed(() => banner.count > 0)

const viewButton = useTemplateRef('viewButton')
watch(hasView, () => {
  if (viewButton.value?.$el === document.activeElement) emit('focusLost')
})

const root = useTemplateRef('root')
onBeforeUnmount(() => {
  if (root.value?.contains(document.activeElement)) emit('focusLost')
})
</script>
