<template>
  <Transition
    leave-active-class="pointer-events-none transition-opacity duration-200 ease-out motion-reduce:transition-none"
    leave-to-class="opacity-0"
  >
    <div
      v-if="loading"
      class="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-background p-4 text-center text-sm text-muted-foreground"
    >
      <Spinner :aria-label="label" />
      <p class="m-0" role="status">{{ slow ? copy.slow : label }}</p>
      <Button v-if="slow" variant="secondary" @click="emit('reload')">
        {{ copy.reload }}
      </Button>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Spinner from '@comfyorg/design-system/spinner/Spinner'

import { copy } from './copy'

const { label, loading, slow } = defineProps<{
  label: string
  loading: boolean
  slow: boolean
}>()
const emit = defineEmits<{ reload: [] }>()
</script>
