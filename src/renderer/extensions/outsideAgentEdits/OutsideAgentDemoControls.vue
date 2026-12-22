<template>
  <div
    class="pointer-events-auto absolute bottom-3 left-3 flex items-center gap-2 rounded-lg bg-card p-1 pl-3 text-xs text-muted-foreground shadow-md"
    data-testid="outside-agent-demo-controls"
  >
    <span>{{ $t('outsideAgentEdits.demo.title') }}</span>
    <span class="flex items-center gap-1 text-foreground">
      <i :class="cn(client.icon, 'size-3.5')" />
      {{ client.label }}
    </span>
    <Button size="sm" variant="primary" :disabled="playing" @click="play">
      <i class="icon-[lucide--play] size-3" />
      {{ $t('outsideAgentEdits.demo.play') }}
    </Button>
    <Button size="sm" variant="textonly" :disabled="playing" @click="reset">
      {{ $t('outsideAgentEdits.demo.reset') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { onBeforeUnmount } from 'vue'

import { useOutsideAgentDemo } from './useOutsideAgentDemo'

const demo = useOutsideAgentDemo()
const { play, reset, playing, client } = demo

// Lets screenshots and tests drive single steps.
const handle = window as unknown as Record<string, unknown>
handle.__outsideAgentDemo = demo
onBeforeUnmount(() => {
  delete handle.__outsideAgentDemo
})
</script>
