<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'

import type { PromptToken } from './promptReferenceFormats'
import { promptTokenColors, promptTokenIssueColor } from './promptEditorUi'

const { text, tokens, scrollTop } = defineProps<{
  text: string
  tokens: readonly PromptToken[]
  scrollTop: number
}>()
const layer = useTemplateRef('layer')
const segments = computed(() => {
  const parts: { key: string; text: string; token?: PromptToken }[] = []
  let at = 0
  for (const token of tokens) {
    parts.push({ key: `text-${at}`, text: text.slice(at, token.from) })
    parts.push({ key: `token-${token.from}`, text: token.text, token })
    at = token.to
  }
  parts.push({ key: `text-${at}`, text: `${text.slice(at)}\u200b` })
  return parts
})

watch(
  () => scrollTop,
  (top) => {
    if (layer.value) layer.value.scrollTop = top
  },
  { flush: 'post' }
)

function tokenStyle(token: PromptToken) {
  const color = promptTokenIssueColor(token) ?? promptTokenColors[token.kind]
  return {
    color: `color-mix(in srgb, ${color} 70%, var(--foreground))`,
    backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)`,
    textDecoration: token.issue ? `underline wavy ${color}` : undefined
  }
}

function tokenAt(x: number, y: number) {
  const elements = layer.value?.querySelectorAll('[data-token-kind]') ?? []
  for (const [index, element] of [...elements].entries()) {
    const rect = [...element.getClientRects()].find(
      (box) =>
        x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
    )
    if (rect) return { token: tokens[index], rect }
  }
}

defineExpose({ tokenAt })
</script>

<template>
  <div
    ref="layer"
    aria-hidden="true"
    class="pointer-events-none overflow-hidden wrap-break-word whitespace-pre-wrap"
  >
    <template v-for="segment in segments" :key="segment.key">
      <span
        v-if="segment.token"
        class="rounded-sm"
        :data-token-kind="segment.token.kind"
        :data-token-issue="segment.token.issue"
        :style="tokenStyle(segment.token)"
        >{{ segment.text }}</span
      >
      <template v-else>{{ segment.text }}</template>
    </template>
  </div>
</template>
