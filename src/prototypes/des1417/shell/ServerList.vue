<template>
  <div
    role="group"
    :aria-labelledby="titleId"
    class="flex flex-col rounded-xl bg-secondary p-1 text-sm"
  >
    <p :id="titleId" class="m-0 px-3 py-2">{{ copy.servers }}</p>
    <div class="flex min-h-12 items-center gap-2 rounded-lg px-3 py-2">
      <i
        :class="cn('shrink-0 text-muted-foreground', STATUS_ICONS[status])"
        aria-hidden="true"
      />
      <span>{{ copy.server }}</span>
      <span class="text-muted-foreground" role="status">
        {{ copy.serverStatus[status] }}
      </span>
      <Button
        v-if="status === 'failed'"
        ref="action"
        variant="inverted"
        size="md"
        class="ml-auto px-3"
        @click="emit('reconnect')"
      >
        {{ copy.reconnect }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { unrefElement } from '@vueuse/core'
import { onMounted, useId, useTemplateRef } from 'vue'

import type { ServerStatus } from '@/prototypes/des1417/story/types'

import { copy } from './copy'

const { status, takesFocus } = defineProps<{
  status: ServerStatus
  takesFocus: boolean
}>()
const emit = defineEmits<{ reconnect: [] }>()

const STATUS_ICONS = {
  failed: 'icon-[lucide--x]',
  connecting: 'icon-[lucide--loader-circle] animate-spin',
  connected: 'icon-[lucide--check]',
}

const titleId = useId()
const action = useTemplateRef<InstanceType<typeof Button>>('action')

onMounted(() => {
  const button = unrefElement(action)
  if (takesFocus && button instanceof HTMLElement) button.focus()
})
</script>
