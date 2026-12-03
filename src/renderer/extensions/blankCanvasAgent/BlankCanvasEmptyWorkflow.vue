<template>
  <section
    class="flex w-full flex-col gap-1"
    data-testid="blank-canvas-empty-workflow"
  >
    <!-- Section: a header like Recent's, without See all. Its min height
         matches Recent's header, which holds the See all button. -->
    <div v-if="asSection" class="flex min-h-9 items-center px-2 pb-1">
      <h2 :class="sectionLabelClass">
        {{ t('blankCanvasAgent.emptyWorkflowSection') }}
      </h2>
    </div>
    <BlankCanvasResultRow
      leading-class="border border-dashed border-border bg-transparent"
      data-testid="blank-canvas-start-from-scratch"
      @select="emit('select')"
    >
      <template #leading>
        <i class="icon-[lucide--plus]" />
      </template>
      <template #title>
        {{
          asSection
            ? t('blankCanvasAgent.emptyWorkflow')
            : t('blankCanvasAgent.startEmptyWorkflow')
        }}
      </template>
      <template #subtitle>
        {{ t('blankCanvasAgent.doubleClickHint') }}
      </template>
    </BlankCanvasResultRow>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import { usePrototypeStates } from './prototype/prototypeStates'
import { useSectionLabelClass } from './sectionLabel'

/** Version B's way to a blank canvas: a Start from scratch section, or a single row. */
const emit = defineEmits<{ select: [] }>()

const { t } = useI18n()
const sectionLabelClass = useSectionLabelClass()
const { emptyWorkflow } = usePrototypeStates()
const asSection = computed(() => emptyWorkflow.value === 'section')
</script>
