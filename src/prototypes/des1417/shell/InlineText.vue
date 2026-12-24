<template>
  <template v-for="(piece, index) in pieces" :key="index">
    <template v-if="typeof piece === 'string'">{{ piece }}</template>
    <code
      v-else-if="'code' in piece"
      class="rounded-sm bg-secondary px-1 py-0.5 font-mono text-xs"
      >{{ piece.code }}</code
    >
    <span v-else class="whitespace-nowrap"
      ><Button
        variant="link"
        size="unset"
        class="inline text-foreground underline decoration-muted-foreground/50 underline-offset-4 hover:decoration-foreground"
        @click="emit('openNode', piece.node)"
        >{{ piece.node.label }}</Button
      >{{ piece.punctuation }}</span
    >
  </template>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed } from 'vue'

import type { Inline, NodeRef } from '@/prototypes/des1417/story/types'

const { parts } = defineProps<{ parts: Inline[] }>()
const emit = defineEmits<{ openNode: [node: NodeRef] }>()

type Link = { node: NodeRef; punctuation: string }

const pieces = computed(() => {
  const result: (string | Link | { code: string })[] = []
  for (const part of parts) {
    const previous = result.at(-1)
    if (typeof part !== 'string' && 'code' in part) {
      result.push(part)
    } else if (typeof part !== 'string') {
      result.push({ node: part, punctuation: '' })
    } else if (typeof previous === 'object' && 'node' in previous) {
      const punctuation = /^[.,:]*/.exec(part)?.[0] ?? ''
      previous.punctuation = punctuation
      result.push(part.slice(punctuation.length))
    } else {
      result.push(part)
    }
  }
  return result
})
</script>
