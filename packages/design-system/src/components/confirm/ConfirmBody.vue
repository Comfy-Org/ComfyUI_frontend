<template>
  <div
    data-slot="confirm-body"
    class="flex flex-col border-t p-4 text-sm/5 wrap-break-word text-muted-foreground"
  >
    <p
      v-if="promptTextReal"
      :class="cn('m-0', preserveNewlines && 'whitespace-pre-line')"
    >
      {{ promptTextReal }}
    </p>
    <ul
      v-if="itemList?.length"
      class="m-0 mt-3 flex list-disc flex-col gap-1 pl-5"
    >
      <li v-for="item of itemList" :key="item">
        {{ item }}
      </li>
    </ul>
    <p v-if="secondaryTextReal" class="m-0 mt-3">
      {{ secondaryTextReal }}
    </p>
  </div>
</template>
<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

const {
  promptText,
  preserveNewlines = false,
  itemList,
  secondaryText,
} = defineProps<{
  promptText?: MaybeRefOrGetter<string>
  preserveNewlines?: boolean
  itemList?: string[]
  secondaryText?: MaybeRefOrGetter<string>
}>()

const promptTextReal = computed(() => toValue(promptText))
const secondaryTextReal = computed(() => toValue(secondaryText))
</script>
