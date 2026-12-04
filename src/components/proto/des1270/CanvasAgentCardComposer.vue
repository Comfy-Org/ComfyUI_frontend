<script setup lang="ts">
import { uniq } from 'es-toolkit'
import { DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import MenuContent from '@comfyorg/design-system/menu/MenuContent'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isLGraphNode } from '@/utils/litegraphUtil'
import type { ReplyAttachments } from '@/workbench/extensions/agent/proto/des1270'

const { running, placeholder } = defineProps<{
  running: boolean
  placeholder: string
}>()
const emit = defineEmits<{
  send: [text: string, attachments: ReplyAttachments]
  stop: []
  close: []
}>()

const { t } = useI18n()
const draft = ref('')
const nodeTitles = ref<string[]>([])
const files = ref<string[]>([])
const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
const canSend = computed(() => !!draft.value.trim())

function addSelectedNodes(): void {
  const selected = [...useCanvasStore().getCanvas().selectedItems]
    .filter(isLGraphNode)
    .map((node) => node.title || node.type || 'Node')
  nodeTitles.value = uniq([...nodeTitles.value, ...selected])
}

function addFiles(event: Event): void {
  const input = event.target as HTMLInputElement
  files.value = uniq([
    ...files.value,
    ...[...(input.files ?? [])].map((file) => file.name)
  ])
  input.value = ''
}

function send(): void {
  if (!canSend.value) return
  emit('send', draft.value.trim(), {
    nodeTitles: nodeTitles.value,
    files: files.value
  })
  draft.value = ''
  nodeTitles.value = []
  files.value = []
}

function onPrimary(): void {
  if (running) emit('stop')
  else send()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    send()
  } else if (event.key === 'Escape') emit('close')
}
</script>

<template>
  <div
    data-testid="canvas-agent-card-composer"
    class="flex flex-col rounded-lg border border-border/50 bg-secondary transition-colors focus-within:border-muted-foreground"
  >
    <ul
      v-if="nodeTitles.length || files.length"
      class="m-0 flex list-none flex-wrap gap-1 px-2 pt-2"
    >
      <li
        v-for="title in nodeTitles"
        :key="`node:${title}`"
        class="flex items-center gap-1 rounded-md bg-background py-0.5 pr-0.5 pl-1.5 text-xs"
      >
        <i aria-hidden="true" class="icon-[comfy--node] size-3" />{{ title }}
        <Button
          variant="muted-textonly"
          size="icon-sm"
          :aria-label="t('g.remove')"
         
          @click="nodeTitles = nodeTitles.filter((n) => n !== title)"
        >
          <i aria-hidden="true" class="icon-[lucide--x] size-3" />
        </Button>
      </li>
      <li
        v-for="name in files"
        :key="`file:${name}`"
        class="flex items-center gap-1 rounded-md bg-background py-0.5 pr-0.5 pl-1.5 text-xs"
      >
        <i aria-hidden="true" class="icon-[lucide--paperclip] size-3" />{{
          name
        }}
        <Button
          variant="muted-textonly"
          size="icon-sm"
          :aria-label="t('g.remove')"
         
          @click="files = files.filter((f) => f !== name)"
        >
          <i aria-hidden="true" class="icon-[lucide--x] size-3" />
        </Button>
      </li>
    </ul>
    <textarea
      v-model="draft"
      rows="2"
      :aria-label="placeholder"
      :placeholder
      class="min-h-12 resize-none border-none bg-transparent px-3 pt-2 text-sm text-foreground outline-none placeholder:text-muted-foreground"
      @keydown="onKeydown"
    />
    <div class="flex items-center justify-between px-2 pb-2">
      <DropdownMenuRoot>
        <DropdownMenuTrigger as-child>
          <Button
            variant="muted-textonly"
            size="icon"
            :aria-label="t('agent.addToPrompt')"
          >
            <i aria-hidden="true" class="icon-[lucide--plus]" />
          </Button>
        </DropdownMenuTrigger>
        <MenuContent
          side="top"
          align="start"
          :side-offset="4"
          width="compact"
          class="agent-scope"
        >
          <MenuItem @select="fileInput?.click()">
            <i aria-hidden="true" class="icon-[lucide--paperclip]" />
            <span class="whitespace-nowrap">{{ t('agent.attach') }}</span>
          </MenuItem>
          <MenuItem @select="addSelectedNodes">
            <i aria-hidden="true" class="icon-[comfy--node]" />
            <span class="whitespace-nowrap">{{ t('agent.nodes') }}</span>
          </MenuItem>
        </MenuContent>
      </DropdownMenuRoot>
      <input
        ref="fileInput"
        data-testid="canvas-agent-card-file-input"
        type="file"
        multiple
        class="hidden"
        @change="addFiles"
      />
      <Button
        size="icon"
        :variant="running ? 'secondary' : 'inverted'"
        :aria-label="running ? t('agent.stop') : t('agent.send')"
        :disabled="!running && !canSend"
        @click="onPrimary"
      >
        <i
          aria-hidden="true"
          :class="running ? 'icon-[lucide--square]' : 'icon-[lucide--arrow-up]'"
        />
      </Button>
    </div>
  </div>
</template>
