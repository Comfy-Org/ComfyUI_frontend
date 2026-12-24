<template>
  <div
    role="group"
    :aria-labelledby="titleId"
    class="relative flex flex-col gap-3 rounded-xl border p-4 text-sm"
  >
    <p class="m-0 pr-8 text-muted-foreground">{{ status }}</p>
    <p :id="titleId" class="m-0">{{ question }}</p>
    <div class="flex flex-wrap gap-2">
      <Button
        variant="inverted"
        class="px-3"
        aria-keyshortcuts="Meta+Enter"
        @click="emit('reply', yes)"
      >
        {{ yes.say }}
        <span class="flex opacity-60" aria-hidden="true">
          <i class="icon-[lucide--command] size-3" />
          <i class="icon-[lucide--corner-down-left] size-3" />
        </span>
      </Button>
      <Button variant="secondary" class="px-3" @click="emit('reply', no)">
        {{ no.say }}
      </Button>
    </div>
    <Button
      variant="muted-textonly"
      size="icon"
      class="absolute top-2 right-2"
      :aria-label="copy.close"
      @click="emit('close')"
    >
      <i class="icon-[lucide--x]" aria-hidden="true" />
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useId } from 'vue'

import type { Reply } from '@/prototypes/des1417/story/types'

import { copy } from './copy'

const { no, question, status, yes } = defineProps<{
  status: string
  question: string
  yes: Reply
  no: Reply
}>()
const emit = defineEmits<{ reply: [reply: Reply]; close: [] }>()

const titleId = useId()
</script>
