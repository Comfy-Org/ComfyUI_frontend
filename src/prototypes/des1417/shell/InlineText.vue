<template>
  <template v-for="(part, index) in parts" :key="index">
    <template v-if="typeof part === 'string'">{{ part }}</template>
    <Button
      v-else
      variant="link"
      size="unset"
      class="inline text-foreground underline decoration-muted-foreground/50 underline-offset-4 hover:decoration-foreground"
      @click="emit('openNode', part)"
      >{{ part.label }}</Button
    >
  </template>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import type { Inline, NodeRef } from '@/prototypes/des1417/story/types'

const { parts } = defineProps<{ parts: Inline[] }>()
const emit = defineEmits<{ openNode: [node: NodeRef] }>()
</script>
