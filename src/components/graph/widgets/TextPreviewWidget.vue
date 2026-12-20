<template>
  <div
    class="relative max-h-[200px] min-h-[28px] w-full overflow-y-auto rounded-lg px-4 py-2 text-xs"
  >
    <div class="flex items-center gap-2">
      <div class="flex flex-1 items-center gap-2 break-all">
        <SanitizedHtml
          as="span"
          class="[&_a]:text-primary [&_a]:underline"
          :html="formattedText"
        />
        <Skeleton
          v-if="isParentNodeExecuting"
          data-testid="skeleton"
          class="h-4 flex-1"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { default as DOMPurify } from 'dompurify'
import { computed } from 'vue'

import SanitizedHtml from '@comfyorg/design-system/common/SanitizedHtml'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import { useExecutionStore } from '@/stores/executionStore'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { linkifyHtml, nl2br } from '@/utils/formatUtil'
import { escapeHtml } from '@/utils/htmlEscape'

const modelValue = defineModel<string>({ required: true })
const props = defineProps<{
  nodeId: NodeId
}>()

const executionStore = useExecutionStore()
const isParentNodeExecuting = computed(() => {
  if (executionStore.isIdle) return false
  return executionStore.executingNodeIds.includes(props.nodeId)
})
const formattedText = computed(() => {
  const src = modelValue.value
  const tokens: { label: string; url: string }[] = []
  const withPlaceholdersLinkifyIgnores = src.replace(
    /\[\[([^|\]]+)\|([^\]]+)\]\]/g,
    (_m, label, url) => {
      tokens.push({ label: String(label), url: String(url) })
      return `__LNK${tokens.length - 1}__`
    },
  )

  let html = nl2br(linkifyHtml(escapeHtml(withPlaceholdersLinkifyIgnores)))

  html = html.replace(/__LNK(\d+)__/g, (_m, i) => {
    const { label, url } = tokens[+i]
    const safeHref = escapeHtml(url)
    const safeLabel = escapeHtml(label)
    return /^https?:\/\//i.test(url)
      ? `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`
      : safeLabel
  })

  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['a', 'br'],
    ALLOWED_ATTR: ['href', 'target', 'rel'],
  })
})
</script>
