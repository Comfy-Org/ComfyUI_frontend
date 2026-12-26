<template>
  <div
    ref="rootEl"
    data-testid="terminal-root"
    class="relative size-full overflow-hidden bg-neutral-900"
  >
    <div
      :class="
        cn(
          'size-full rounded-none p-2 [&_.xterm]:overflow-y-hidden [&_.xterm-screen]:overflow-hidden [&_.xterm-screen]:bg-neutral-900',
          isPhoneLayout
            ? '[&_.xterm]:overflow-hidden'
            : '[&_.xterm]:overflow-x-auto',
        )
      "
    >
      <div ref="terminalEl" data-testid="terminal-host" class="h-full" />
    </div>
    <Button
      :tooltip="tooltipText"
      tooltip-side="left"
      data-testid="terminal-copy-button"
      variant="secondary"
      size="sm"
      :class="
        cn(
          'absolute top-2 right-8 transition-opacity touch:pointer-events-auto touch:opacity-100',
          isPhoneLayout && 'size-11',
          {
            'pointer-events-none opacity-0 select-none': !isHovered,
          },
        )
      "
      :aria-label="tooltipText"
      @click="handleCopy"
    >
      <i class="icon-[lucide--copy]" />
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { useElementHover, useEventListener, useMediaQuery } from '@vueuse/core'
import type { IDisposable } from '@xterm/xterm'
import type { Ref } from 'vue'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTerminal } from '@/composables/bottomPanelTabs/useTerminal'
import { isDesktop } from '@/platform/distribution/types'
import { electronAPI } from '@/utils/envUtil'

const { t } = useI18n()

const emit = defineEmits<{
  created: [ReturnType<typeof useTerminal>, Ref<HTMLElement | undefined>]
  unmounted: []
}>()
const terminalEl = ref<HTMLElement | undefined>()
const rootEl = ref<HTMLElement | undefined>()
const hasSelection = ref(false)

const isHovered = useElementHover(rootEl)
const isPhoneLayout = useMediaQuery(
  '(max-width: 767px), (max-height: 500px) and (pointer: coarse)',
)

const terminalData = useTerminal(terminalEl)
emit('created', terminalData, ref(rootEl))

const { terminal } = terminalData
let selectionDisposable: IDisposable | undefined

const tooltipText = computed(() => {
  return hasSelection.value
    ? t('serverStart.copySelectionTooltip')
    : t('serverStart.copyAllTooltip')
})

const handleCopy = async () => {
  const existingSelection = terminal.getSelection()
  const shouldSelectAll = !existingSelection
  if (shouldSelectAll) terminal.selectAll()

  const selectedText = shouldSelectAll
    ? terminal.getSelection()
    : existingSelection

  if (selectedText) {
    await navigator.clipboard.writeText(selectedText)

    if (shouldSelectAll) {
      terminal.clearSelection()
    }
  }
}

const showContextMenu = (event: MouseEvent) => {
  event.preventDefault()
  electronAPI()?.showContextMenu({ type: 'text' })
}

if (isDesktop) {
  useEventListener(terminalEl, 'contextmenu', showContextMenu)
}

onMounted(() => {
  selectionDisposable = terminal.onSelectionChange(() => {
    hasSelection.value = terminal.hasSelection()
  })
})

onUnmounted(() => {
  selectionDisposable?.dispose()
  emit('unmounted')
})
</script>
