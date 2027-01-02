<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import type { HTMLAttributes } from 'vue'

import type { NoticeVariants } from './notice.variants'
import { noticeIconVariants, noticeVariants } from './notice.variants'

const {
  band,
  dismissible,
  dismissLabel,
  class: customClass = '',
} = defineProps<
  {
    band?: NoticeVariants['band']
    class?: HTMLAttributes['class']
  } & (
    | { dismissible: true; dismissLabel: string }
    | { dismissible?: false; dismissLabel?: string }
  )
>()

const emit = defineEmits<{ dismiss: [event: MouseEvent] }>()
</script>

<template>
  <div
    data-slot="notice"
    role="note"
    :class="cn(noticeVariants({ band }), customClass)"
  >
    <span
      aria-hidden="true"
      data-testid="notice-icon"
      :class="noticeIconVariants({ band })"
    >
      <slot name="icon">
        <i
          data-testid="notice-default-icon"
          class="icon-[heroicons--information-circle-20-solid]"
        />
      </slot>
    </span>
    <div class="flex min-w-0 flex-1 flex-col gap-2">
      <p class="my-0 text-sm/5"><slot /> <slot name="link" /></p>
      <div
        v-if="$slots.actions"
        data-testid="notice-actions"
        class="flex justify-end gap-2"
      >
        <slot name="actions" />
      </div>
    </div>
    <Button
      v-if="dismissible"
      type="button"
      variant="muted-textonly"
      size="icon-sm"
      :aria-label="dismissLabel"
      class="shrink-0"
      @click="emit('dismiss', $event)"
    >
      <i aria-hidden="true" class="icon-[lucide--x] size-5" />
    </Button>
  </div>
</template>
