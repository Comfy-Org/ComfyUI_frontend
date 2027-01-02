<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
const { label, visible, nodeReferenceDisabledReason } = defineProps<{
  label: string
  visible: boolean
  nodeReferenceDisabledReason?: string
}>()
const emit = defineEmits<{ selectNodes: [event: Event] }>()
const placeholderHint = computed(() => {
  const [text = '', mentionNodes = ''] = label.split('\n')
  return { text, mentionNodes }
})
</script>
<template>
  <div
    :aria-hidden="!visible || undefined"
    :inert="!visible"
    :class="
      cn(
        'pointer-events-none z-10 col-start-1 row-start-1 self-start p-3 font-inter text-sm/5 font-normal text-muted-foreground',
        !visible && 'invisible',
      )
    "
  >
    <span>{{ placeholderHint.text }} </span>
    <Button
      v-if="placeholderHint.mentionNodes"
      :tooltip="nodeReferenceDisabledReason ?? ''"
      type="button"
      variant="link"
      size="link"
      :aria-disabled="!!nodeReferenceDisabledReason || undefined"
      :aria-description="nodeReferenceDisabledReason"
      class="pointer-events-auto py-0 align-top aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      @click="emit('selectNodes', $event)"
    >
      <i
        aria-hidden="true"
        class="icon-[lucide--mouse-pointer-click] size-3.5"
      />
      <span>{{ placeholderHint.mentionNodes }}</span>
    </Button>
  </div>
</template>
