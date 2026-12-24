<template>
  <div
    role="alertdialog"
    :aria-labelledby="titleId"
    class="flex flex-col gap-3 rounded-xl bg-secondary p-3"
    @keydown.esc.stop="emit('answer', 'denied')"
  >
    <p :id="titleId" class="m-0 text-sm">{{ copy.allowEdit(workflow) }}</p>
    <div class="flex flex-wrap gap-2">
      <Button
        ref="first"
        variant="inverted"
        size="md"
        class="px-3"
        @click="emit('answer', 'once')"
      >
        {{ copy.allowOnce }}
      </Button>
      <Button
        variant="outline"
        size="md"
        class="px-3"
        @click="emit('answer', 'always')"
      >
        {{ copy.alwaysAllow }}
      </Button>
      <Button
        variant="outline"
        size="md"
        class="px-3"
        @click="emit('answer', 'denied')"
      >
        {{ copy.deny }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { unrefElement } from '@vueuse/core'
import { onMounted, useId, useTemplateRef } from 'vue'

import type { ApprovalAnswer } from '@/prototypes/des1417/story/types'

import { copy } from './copy'

/** Stands for the assistant's own tool approval. Its look varies by assistant. */
const { workflow, takesFocus } = defineProps<{
  workflow: string
  takesFocus: boolean
}>()
const emit = defineEmits<{ answer: [answer: ApprovalAnswer] }>()

const titleId = useId()
const first = useTemplateRef<InstanceType<typeof Button>>('first')

onMounted(() => {
  const button = unrefElement(first)
  if (takesFocus && button instanceof HTMLElement) button.focus()
})
</script>
