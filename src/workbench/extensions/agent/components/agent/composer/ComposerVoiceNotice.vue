<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

const { status, error } = defineProps<{ status: string; error?: string }>()
const emit = defineEmits<{ dismiss: [] }>()

const { t } = useI18n()
</script>

<template>
  <span class="sr-only" role="status" data-testid="composer-voice-status">
    {{ status }}
  </span>
  <div
    v-if="error"
    role="alert"
    data-testid="composer-voice-error"
    class="flex shrink-0 items-start gap-2 px-3 pt-2 text-xs text-destructive"
  >
    <span class="min-w-0 flex-1">{{ error }}</span>
    <Button
      type="button"
      variant="muted-textonly"
      size="icon-sm"
      :aria-label="t('agent.dismiss')"
      @click="emit('dismiss')"
    >
      <i-lucide:x class="size-3" />
    </Button>
  </div>
</template>
