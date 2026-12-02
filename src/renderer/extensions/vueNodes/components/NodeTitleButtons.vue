<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { LGraphButton } from '@/lib/litegraph/src/litegraph'

const { buttons } = defineProps<{ buttons: LGraphButton[] }>()
const emit = defineEmits<{ click: [button: LGraphButton] }>()
</script>

<template>
  <Button
    v-for="button in buttons"
    :key="button.name ?? button.text"
    size="icon-sm"
    variant="textonly"
    class="z-40 shrink-0 font-[PrimeIcons,sans-serif] text-inherit hover:bg-transparent"
    :style="{ fontSize: `${button.fontSize}px` }"
    :aria-label="button.label ?? button.text"
    :title="button.label"
    data-testid="node-title-button"
    @pointerdown.stop
    @dblclick.stop
    @click.stop="emit('click', button)"
  >
    {{ button.text }}
  </Button>
</template>
