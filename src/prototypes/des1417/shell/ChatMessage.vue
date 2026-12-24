<template>
  <div
    v-if="entry.kind === 'user'"
    class="flex max-w-4/5 flex-col gap-2 self-end rounded-2xl bg-secondary px-4 py-2 text-sm wrap-break-word whitespace-pre-wrap"
  >
    <span
      v-if="entry.pasted"
      class="scrollbar-custom max-h-40 overflow-auto rounded-lg bg-background px-3 py-2 text-xs/normal text-muted-foreground"
      >{{ entry.pasted }}</span
    >
    <span>{{ entry.text }}</span>
  </div>

  <div
    v-else-if="entry.kind === 'activity'"
    class="flex items-center gap-2 text-sm text-muted-foreground tabular-nums"
    role="status"
  >
    <i aria-hidden="true" :class="cn(ACTIVITY_ICONS[entry.state])" />
    {{ entry.text }}
  </div>

  <div v-else class="flex flex-col gap-3 text-sm/6">
    <template v-for="(block, index) in entry.message" :key="index">
      <p v-if="'p' in block" class="m-0">
        <InlineText :parts="block.p" @open-node="emit('openNode', $event)" />
      </p>
      <component
        :is="block.ordered ? 'ol' : 'ul'"
        v-else-if="'list' in block"
        :class="
          cn(
            'm-0 flex flex-col gap-2 pl-5',
            block.ordered ? 'list-decimal' : 'list-disc',
          )
        "
      >
        <li v-for="(item, itemIndex) in block.list" :key="itemIndex">
          <InlineText :parts="item" @open-node="emit('openNode', $event)" />
        </li>
      </component>
      <img
        v-else
        :src="block.image"
        :alt="block.alt"
        class="size-56 rounded-lg object-cover inset-ring inset-ring-border"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import type { NodeRef } from '@/prototypes/des1417/story/types'
import type { ChatEntry } from '@/prototypes/des1417/story/useStoryRunner'

import InlineText from './InlineText.vue'

const { entry } = defineProps<{ entry: ChatEntry }>()
const emit = defineEmits<{ openNode: [node: NodeRef] }>()

const ACTIVITY_ICONS = {
  working: 'icon-[lucide--loader-circle] animate-spin',
  done: 'icon-[lucide--check]',
  stopped: 'icon-[lucide--circle-slash]',
}
</script>
