<template>
  <div class="relative size-full">
    <p
      v-if="errorMessage"
      data-testid="terminal-error-message"
      class="p-4 text-center"
    >
      {{ errorMessage }}
    </p>
    <AppSpinner
      v-else-if="loading"
      data-testid="terminal-loading-spinner"
      class="absolute inset-0 z-10 m-auto size-8"
    />
    <BaseTerminal
      v-show="!loading && !errorMessage"
      @created="terminalCreated"
    />
  </div>
</template>

<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import type { Terminal } from '@xterm/xterm'
import type { Ref } from 'vue'
import { shallowRef, watch } from 'vue'

import AppSpinner from '@/components/common/AppSpinner.vue'
import { useLogsTerminal } from '@/composables/bottomPanelTabs/useLogsTerminal'
import type { useTerminal } from '@/composables/bottomPanelTabs/useTerminal'

import BaseTerminal from './BaseTerminal.vue'

const COMPACT_TERMINAL_QUERY =
  '(max-width: 767px), (max-height: 500px) and (pointer: coarse)'
const terminal = shallowRef<Terminal>()
const isCompactWidth = useMediaQuery(COMPACT_TERMINAL_QUERY)
const { errorMessage, loading } = useLogsTerminal(terminal)
let resizeTerminal: (() => void) | undefined

watch(isCompactWidth, (compact) => {
  const instance = terminal.value
  if (!instance) return
  instance.options.fontSize = compact ? 12 : 15
  resizeTerminal?.()
})

const terminalCreated = (
  { terminal: instance, useAutoSize }: ReturnType<typeof useTerminal>,
  root: Ref<HTMLElement | undefined>,
) => {
  instance.options.fontSize = isCompactWidth.value ? 12 : 15
  // Auto-size terminal to fill container width.
  // minCols: 80 ensures minimum width for colab environments, except on
  // compact screens where it would force horizontal scrolling.
  // See https://github.com/comfyanonymous/ComfyUI/issues/6396
  const { resize } = useAutoSize({
    root,
    autoRows: true,
    autoCols: true,
    minCols: () => (isCompactWidth.value ? Number.NEGATIVE_INFINITY : 80),
  })
  resizeTerminal = resize
  terminal.value = instance
}
</script>
