<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import type { LGraphButton } from '@/lib/litegraph/src/litegraph'

const { buttons } = defineProps<{ buttons: LGraphButton[] }>()
const emit = defineEmits<{ click: [button: LGraphButton] }>()
</script>

<template>
  <Button
    v-for="(button, index) in buttons"
    :key="index"
    size="icon-sm"
    variant="inherit"
    class="z-40 shrink-0"
    :icon="button.iconClass"
    :aria-label="button.label ?? button.name"
    :data-node-tooltip="button.label"
    data-testid="node-title-button"
    @pointerdown.stop
    @dblclick.stop
    @click.stop="emit('click', button)"
  />
</template>
