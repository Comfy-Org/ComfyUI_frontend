<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Tag from '@comfyorg/design-system/chip/Tag'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import {
  composerFor,
  options
} from '@/workbench/extensions/agent/proto/des1270'

import type { ExamplePrompt } from './canvasAgentPrompts'
import {
  EXAMPLE_PROMPTS,
  nodeTraits,
  selectionKind
} from './canvasAgentPrompts'
import type { SendOptions } from './useCanvasAgentComposer'

const {
  autofocus = true,
  bare = false,
  fill = false,
  fromWidth,
  placeholder
} = defineProps<{
  autofocus?: boolean
  bare?: boolean
  fill?: boolean
  fromWidth?: number
  placeholder?: string
}>()
const emit = defineEmits<{
  send: [text: string, sent: SendOptions]
  close: []
}>()

const { t } = useI18n()
const text = ref('')
const input = useTemplateRef<HTMLInputElement>('input')
const width = ref(fromWidth ? `${fromWidth}px` : undefined)
onMounted(() => {
  if (autofocus) input.value?.focus()
  if (width.value)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => (width.value = undefined))
    )
})

const hint = computed(() => placeholder ?? t('agent.canvas.placeholder'))

const lg = useCanvasStore().getCanvas()
const titles = computed(() => composerFor.value?.titles ?? [])
const nodeList = computed(() => titles.value.join(', '))
const countLabel = computed(() =>
  titles.value.length === 1
    ? titles.value[0]
    : t('agent.canvas.nodeCount', titles.value.length)
)
const examples = computed<readonly ExamplePrompt[]>(() => {
  if (options.value.examplePrompts === 'off') return []
  const ids = new Set(composerFor.value?.ids)
  const nodes = (lg.graph?.nodes ?? []).filter((node) =>
    ids.has(String(node.id))
  )
  return EXAMPLE_PROMPTS[selectionKind(nodes.map(nodeTraits))]
})

function sendExample(example: ExamplePrompt): void {
  emit('send', t(`agent.canvas.examples.${example.key}`), {
    action: example.action
  })
}

function send(): void {
  const value = text.value.trim()
  if (!value) return
  emit('send', value, {})
  text.value = ''
}

defineExpose({ focus: () => input.value?.focus() })

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault()
    send()
  } else if (event.key === 'Escape') emit('close')
}
</script>

<template>
  <div
    data-testid="canvas-agent-composer"
    :style="{ width }"
    :class="
      cn(
        'pointer-events-auto flex flex-col gap-1.5 transition-[width] duration-200 ease-out motion-reduce:transition-none',
        fill ? 'w-full' : 'w-93',
        !bare &&
          'rounded-xl border border-border bg-secondary py-1.5 pr-1.5 pl-3 shadow-lg'
      )
    "
  >
    <div
      v-if="options.composerNodes === 'line' && titles.length"
      data-testid="canvas-agent-composer-nodes"
      :class="cn('flex gap-1 overflow-x-auto', bare && 'px-2 pt-1')"
    >
      <Tag
        v-for="(title, index) in titles"
        :key="`${index}-${title}`"
        :label="title"
        shape="rounded"
        class="shrink-0"
      >
        <template #icon>
          <i aria-hidden="true" class="icon-[comfy--node] size-3" />
        </template>
      </Tag>
    </div>
    <div
      v-if="options.examplePrompts === 'chips' && examples.length"
      data-testid="canvas-agent-example-chips"
      :class="cn('flex flex-wrap gap-1', bare && 'px-2 pt-1')"
    >
      <Button
        v-for="example in examples"
        :key="example.key"
        size="sm"
        variant="tertiary"
        @click="sendExample(example)"
      >
        {{ t(`agent.canvas.examples.${example.key}`) }}
      </Button>
    </div>
    <div :class="cn('flex items-center gap-2', bare && 'h-8 pl-2')">
      <TextTooltip
        v-if="options.composerNodes === 'count' && titles.length"
        :text="titles.length > 1 ? nodeList : ''"
        side="top"
      >
        <span data-testid="canvas-agent-composer-count" class="shrink-0">
          <Tag :label="countLabel" shape="rounded" class="max-w-40">
            <template #icon>
              <i aria-hidden="true" class="icon-[comfy--node] size-3" />
            </template>
          </Tag>
        </span>
      </TextTooltip>
      <input
        ref="input"
        v-model="text"
        type="text"
        :aria-label="hint"
        :placeholder="hint"
        class="min-w-0 flex-1 border-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        @keydown="onKeydown"
      />
      <Button
        size="icon"
        variant="inverted"
        :aria-label="t('agent.canvas.send')"
        :disabled="!text.trim()"
        @click="send"
      >
        <i aria-hidden="true" class="icon-[lucide--arrow-up]" />
      </Button>
    </div>
    <ul
      v-if="options.examplePrompts === 'list' && examples.length"
      data-testid="canvas-agent-example-list"
      :aria-label="t('agent.canvas.examplePrompts')"
      :class="
        cn(
          'm-0 flex list-none flex-col border-t border-border p-0 pt-1',
          bare && 'px-1 pb-1'
        )
      "
    >
      <li v-for="example in examples" :key="example.key">
        <Button
          size="md"
          variant="muted-textonly"
          class="w-full justify-start font-normal"
          @click="sendExample(example)"
        >
          <i aria-hidden="true" class="icon-[lucide--astroid] size-3" />
          {{ t(`agent.canvas.examples.${example.key}`) }}
        </Button>
      </li>
    </ul>
  </div>
</template>
