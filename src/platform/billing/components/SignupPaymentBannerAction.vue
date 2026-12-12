<template>
  <Button
    v-if="visible"
    v-bind="attributes"
    :variant
    size="md"
    class="shrink-0 no-underline"
    :loading="loading"
    @click="emit('click')"
  >
    {{ label }}
    <i class="icon-[lucide--arrow-up-right]" aria-hidden="true" />
  </Button>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

defineProps<{
  visible: boolean
  attributes: object
  label: string
  variant: 'inverted' | 'secondary'
  loading: boolean
}>()
const emit = defineEmits<{ click: [] }>()
</script>
