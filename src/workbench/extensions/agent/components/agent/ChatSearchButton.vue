<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

const { pressed = false } = defineProps<{ pressed?: boolean }>()
const emit = defineEmits<{ toggle: [] }>()

const { t } = useI18n()
</script>

<template>
  <Button
    type="button"
    variant="muted-textonly"
    size="icon-sm"
    :tooltip="t('agent.canvas.searchChats')"
    :aria-label="t('agent.canvas.searchChats')"
    :aria-pressed="pressed"
    data-testid="chat-search-button"
    class="size-6"
    @click="emit('toggle')"
  >
    <i aria-hidden="true" class="icon-[lucide--search] size-3.5" />
  </Button>
</template>
