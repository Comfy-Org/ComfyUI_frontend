<script setup lang="ts">
import { onClickOutside, useRafFn } from '@vueuse/core'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Tag from '@comfyorg/design-system/chip/Tag'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isLGraphNode } from '@/utils/litegraphUtil'
import type { ComposerTarget } from '@/workbench/extensions/agent/proto/des1270'
import {
  composerFor,
  options
} from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentComposer from './CanvasAgentComposer.vue'
import { bottomComposerSpan } from './canvasAgentGeometry'
import { useCanvasAgentComposer } from './useCanvasAgentComposer'

const { t } = useI18n()
const canvasStore = useCanvasStore()
const lg = canvasStore.getCanvas()
const { close, send } = useCanvasAgentComposer()

const always = computed(() => options.value.bottomComposer === 'always')
const selection = computed<ComposerTarget>(() => {
  const nodes = canvasStore.selectedItems.filter(isLGraphNode)
  return {
    ids: nodes.map((node) => String(node.id)),
    titles: nodes.map((node) => node.title || node.type || 'Node')
  }
})
const target = computed(
  () => composerFor.value ?? (always.value ? selection.value : null)
)

const box = ref({ left: 0, width: 0, bottom: 8 })
useRafFn(() => {
  const canvas = lg.canvas.getBoundingClientRect()
  const dock = document
    .querySelector('[data-testid="docked-agent-panel"]')
    ?.getBoundingClientRect()
  const right = dock?.width ? Math.min(canvas.right, dock.left) : canvas.right
  const sidebar = document
    .querySelector('[data-testid="side-toolbar"]')
    ?.getBoundingClientRect()
  const left = sidebar?.width
    ? Math.max(canvas.left, sidebar.right)
    : canvas.left
  const toolbar = document
    .querySelector('[data-testid="zoom-controls-button"]')
    ?.closest('[role="toolbar"]')
    ?.getBoundingClientRect()
  const span = bottomComposerSpan({ left, right }, toolbar?.left)
  box.value = {
    ...span,
    bottom: toolbar ? window.innerHeight - toolbar.bottom : 8
  }
})

const root = useTemplateRef<HTMLElement>('root')
const composer = useTemplateRef<{ focus: () => void }>('composer')
onClickOutside(
  root,
  () => {
    if (!always.value) close()
  },
  {
    ignore: [
      '[data-testid="canvas-agent-toolbar-button"]',
      '[data-testid="canvas-agent-button"]'
    ]
  }
)
watch(composerFor, async (open) => {
  if (!open) return
  await nextTick()
  composer.value?.focus()
})

function onSend(text: string): void {
  send(text, target.value)
}

function onClose(): void {
  close()
  if (always.value) (document.activeElement as HTMLElement | null)?.blur()
}
</script>

<template>
  <div
    v-if="target"
    ref="root"
    data-testid="canvas-agent-bottom-composer"
    class="pointer-events-auto fixed flex flex-col gap-2 rounded-2xl border border-border bg-secondary p-2 shadow-lg"
    :style="{
      left: `${box.left}px`,
      width: `${box.width}px`,
      bottom: `${box.bottom}px`
    }"
  >
    <div v-if="target.titles.length" class="flex flex-wrap gap-1 px-1">
      <Tag
        v-for="(title, index) in target.titles"
        :key="`${target.ids[index]}`"
        :label="title"
        shape="rounded"
        class="max-w-48"
      >
        <template #icon>
          <i aria-hidden="true" class="icon-[lucide--at-sign] size-3" />
        </template>
      </Tag>
    </div>
    <CanvasAgentComposer
      ref="composer"
      bare
      fill
      :autofocus="!always"
      :placeholder="
        target.titles.length ? undefined : t('agent.canvas.placeholderWorkflow')
      "
      @send="onSend"
      @close="onClose"
    />
  </div>
</template>
