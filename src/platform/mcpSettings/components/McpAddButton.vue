<template>
  <div class="flex flex-col gap-2">
    <Button
      as="a"
      :href
      :target="opensWebPage ? '_blank' : undefined"
      :rel="opensWebPage ? 'noopener noreferrer' : undefined"
      variant="inverted"
      size="lg"
      class="w-fit"
      @click="emit('open')"
    >
      {{ $t('mcpSettings.addTo', { assistant }) }}
      <i
        v-if="opensWebPage"
        class="icon-[lucide--arrow-up-right]"
        aria-hidden="true"
      />
    </Button>
    <p v-if="noteKey" class="m-0 text-sm text-muted-foreground">
      {{ $t(noteKey) }}
    </p>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed } from 'vue'

const { href, assistant, noteKey } = defineProps<{
  href: string
  assistant: string
  noteKey?: string
}>()

const emit = defineEmits<{ open: [] }>()

const opensWebPage = computed(() => /^https?:/.test(href))
</script>
