<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

defineProps<{
  label: string
  name: string
  workflowName?: string
}>()

defineEmits<{ run: [] }>()
</script>

<template>
  <Button
    type="button"
    variant="outline"
    class="border-border"
    size="sm"
    :aria-label="$t(name, { workflowName })"
    @click="$emit('run')"
  >
    {{ $t(label) }}
  </Button>
</template>
