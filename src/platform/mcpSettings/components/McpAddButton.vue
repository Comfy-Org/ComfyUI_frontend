<template>
  <div class="flex flex-col gap-2">
    <Button
      as="a"
      :href
      target="_blank"
      rel="noopener noreferrer"
      variant="inverted"
      size="lg"
      class="w-fit"
      @click="emit('open')"
    >
      {{ $t('mcpSettings.addTo', { assistant }) }}
      <i class="icon-[lucide--arrow-up-right]" aria-hidden="true" />
    </Button>
    <p v-if="noteKey" class="m-0 text-sm text-muted-foreground">
      {{ $t(noteKey) }}
    </p>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

const { href, assistant, noteKey } = defineProps<{
  href: string
  assistant: string
  noteKey?: string
}>()

const emit = defineEmits<{ open: [] }>()
</script>
