<template>
  <div
    :class="
      cn(
        'group relative flex size-full flex-col overflow-hidden rounded-md border-(length:--node-widget-border-width) border-node-border transition-all focus-within:ring focus-within:ring-ring',
        !options.disabled && (isReadOnly ? 'bg-input/50' : 'bg-input'),
        borderStyle
      )
    "
    :style="{ minHeight: `${textareaMinHeight()}px` }"
    data-part="widget-textarea"
  >
    <div class="flex h-6 shrink-0 items-center gap-2 px-3">
      <label
        v-if="!hideLayoutField"
        :for="id"
        class="min-w-0 truncate text-2xs text-node-foreground"
        @pointerdown.stop
        @pointermove.stop
        @pointerup.stop
      >
        {{ displayName }}
      </label>
      <div
        role="group"
        :aria-label="$t('g.actions')"
        data-part="widget-textarea-actions"
        class="ml-auto flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100"
      >
        <span
          class="inline-flex items-center text-2xs text-muted-foreground tabular-nums after:mr-1 after:ml-1.5 after:h-3 after:w-px after:bg-border"
        >
          {{ characterCount }}
        </span>
        <Button
          variant="textonly"
          size="icon-sm"
          :class="actionButtonClass"
          :title="isCopied ? $t('g.copied') : $t('g.copyToClipboard')"
          :aria-label="isCopied ? $t('g.copied') : $t('g.copyToClipboard')"
          @click="handleCopy"
          @pointerdown.capture.stop
        >
          <i
            :class="
              cn(
                'size-3',
                isCopied ? 'icon-[lucide--check]' : 'icon-[lucide--copy]'
              )
            "
          />
        </Button>
        <Button
          v-if="!widgetLinkedUpstream(widgetId)"
          variant="textonly"
          size="icon-sm"
          :class="actionButtonClass"
          :title="$t('textEditor.expand')"
          :aria-label="$t('textEditor.expand')"
          @click="openTextEditor"
          @pointerdown.capture.stop
        >
          <i class="icon-[lucide--maximize-2] size-3" />
        </Button>
      </div>
    </div>
    <Textarea
      v-bind="filteredProps"
      :id
      ref="textAreaRef"
      :model-value="text"
      class="min-h-0 flex-1 resize-none overflow-hidden rounded-none bg-transparent pt-0 pr-4 font-mono text-(length:--comfy-textarea-font-size) leading-normal not-disabled:text-foreground hover:overflow-auto focus:overflow-auto focus-visible:ring-0"
      :placeholder
      :readonly="isReadOnly"
      data-capture-wheel="true"
      @pointerdown.capture.stop="trackFocus"
      @pointermove.capture.stop
      @pointerup.capture.stop
      @contextmenu.capture="handleContextMenu"
      @keydown="handleTextareaKeydown"
      @blur="completion.close"
      @update:model-value="handleTextUpdate"
    />
    <div
      v-if="completion.isOpen.value"
      role="listbox"
      data-part="widget-textarea-completions"
      class="absolute inset-x-2 bottom-2 z-20 max-h-40 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-md"
      @pointerdown.stop
    >
      <div
        v-for="(item, index) in completion.items.value"
        :key="`${item.label}:${index}`"
        role="option"
        :aria-selected="index === completion.activeIndex.value"
        :class="
          cn(
            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1 text-left text-xs',
            index === completion.activeIndex.value
              ? 'bg-secondary text-foreground'
              : 'text-muted-foreground hover:bg-secondary/60'
          )
        "
        @mousedown.prevent="completion.accept(index)"
      >
        <span class="truncate font-mono text-foreground">{{ item.label }}</span>
        <span
          v-if="item.detail"
          class="shrink-0 truncate text-2xs text-muted-foreground"
        >
          {{ item.detail }}
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { refAutoReset } from '@vueuse/core'
import { omit } from 'es-toolkit'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  useId,
  useTemplateRef
} from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import { isNodeOptionsOpen } from '@/composables/graph/useMoreOptionsMenu'
import { useAppMode } from '@/composables/useAppMode'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { usePromptEditorExperimentStore } from '@/renderer/extensions/textEditor/promptEditorExperimentStore'
import { showTextEditor } from '@/renderer/extensions/textEditor/textEditorDialog'
import { executeEcsTextKeybinding } from '@/platform/extApiEcs/registryAccess'
import { useExtEcsCompletionPopover } from '@/renderer/extensions/vueNodes/widgets/composables/useExtEcsCompletionPopover'
import {
  useWidgetBorderStyle,
  widgetLabel,
  widgetLinkedUpstream,
  widgetName,
  widgetOptions
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { textareaMinHeight } from '@/renderer/extensions/vueNodes/widgets/textareaFloor'
import { usePromptPanelStore } from '@/renderer/extensions/textEditor/promptPanelStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { useHideLayoutField } from '@/types/widgetTypes'
import { cn } from '@comfyorg/tailwind-utils'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import {
  INPUT_EXCLUDED_PROPS,
  filterWidgetProps
} from '@/utils/widgetPropFilter'

const actionButtonClass =
  'pointer-events-none rounded-sm hover:bg-muted group-hover:pointer-events-auto pointer-coarse:pointer-events-auto'

const {
  widgetId,
  nodeId,
  nodeTitle,
  nodeType,
  placeholder = ''
} = defineProps<{
  widgetId: WidgetId
  nodeId?: NodeId
  nodeTitle?: string
  nodeType?: string
  placeholder?: string
}>()

const options = computed(() => widgetOptions(widgetId))
const borderStyle = useWidgetBorderStyle(() => widgetId)

const textAreaRef = useTemplateRef('textAreaRef')

const modelValue = defineModel<string | number | null>({ default: '' })
const text = computed(() => String(modelValue.value ?? ''))

function resolveTextareaEl(): HTMLTextAreaElement | null {
  const el = textAreaRef.value?.$el as HTMLElement | undefined
  if (!el) return null
  return el instanceof HTMLTextAreaElement ? el : el.querySelector('textarea')
}

function formatTextKeybindingCombo(event: KeyboardEvent): string {
  const parts: string[] = []
  if (event.ctrlKey) parts.push('Ctrl')
  if (event.metaKey) parts.push('Meta')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  parts.push(event.key)
  return parts.join('+')
}

function resolveCurrentNodeType(): string {
  return (
    nodeType ??
    (nodeId !== undefined
      ? (useCanvasStore().currentGraph?.getNodeById(nodeId)?.type ?? '')
      : '')
  )
}

const completion = useExtEcsCompletionPopover({
  getNodeId: () => nodeId,
  getNodeType: resolveCurrentNodeType,
  getWidgetName: () => widgetName(widgetId) ?? '',
  getText: () => text.value,
  isReadOnly: () => isReadOnly.value,
  onApply(nextText, nextCursor) {
    modelValue.value = nextText
    void nextTick(() => {
      const textarea = resolveTextareaEl()
      if (!textarea) return
      textarea.focus()
      textarea.setSelectionRange(nextCursor, nextCursor)
    })
  }
})

function applyTextareaSelection(start: number, end: number): void {
  void nextTick(() => {
    const el = resolveTextareaEl()
    if (!el) return
    el.focus()
    el.setSelectionRange(start, end)
  })
}

function tryRunEcsTextareaShortcut(
  event: KeyboardEvent,
  textarea: HTMLTextAreaElement
): void {
  const edited = executeEcsTextKeybinding(
    formatTextKeybindingCombo(event),
    {
      text: text.value,
      selectionStart: textarea.selectionStart ?? 0,
      selectionEnd: textarea.selectionEnd ?? 0,
      nodeType: resolveCurrentNodeType(),
      widgetName: widgetName(widgetId) ?? undefined
    },
    { inputType: 'STRING' }
  )
  if (!edited) return
  event.preventDefault()
  modelValue.value = edited.text
  applyTextareaSelection(edited.selectionStart, edited.selectionEnd)
}

function handleTextareaKeydown(event: KeyboardEvent): void {
  completion.onKeydown(event)
  if (event.defaultPrevented || isReadOnly.value) return
  if (!event.ctrlKey && !event.metaKey && !event.altKey) return
  const textarea = resolveTextareaEl()
  if (textarea) tryRunEcsTextareaShortcut(event, textarea)
}

function handleTextUpdate(value: string | number | undefined): void {
  modelValue.value = String(value ?? '')
  void nextTick(() => {
    const textarea = resolveTextareaEl()
    const cursor = textarea?.selectionStart ?? text.value.length
    void completion.refresh(cursor)
  })
}

const isFocused = ref(false)
function trackFocus() {
  isFocused.value = document.activeElement === textAreaRef.value?.$el
}

const hideLayoutField = useHideLayoutField()
const { copyToClipboard } = useCopyToClipboard()
const isCopied = refAutoReset(false, 2000)

const filteredProps = computed(() =>
  filterWidgetProps(options.value, INPUT_EXCLUDED_PROPS)
)

const displayName = computed(
  () => widgetLabel(widgetId) || widgetName(widgetId)
)
const { t, n } = useI18n()
const characterCount = computed(() =>
  t(
    'textEditor.characterCount',
    { count: n(text.value.length) },
    text.value.length
  )
)
const id = useId()

const isReadOnly = computed(() =>
  Boolean(options.value.read_only || options.value.disabled)
)

function handleContextMenu(e: MouseEvent) {
  if (isNodeOptionsOpen() || isFocused.value) {
    e.stopPropagation()
    return
  }
  e.preventDefault()
}

async function handleCopy() {
  isCopied.value = await copyToClipboard(text.value, {
    toastOnSuccess: false
  })
}

const canvasStore = useCanvasStore()
const promptEditorExperiment = usePromptEditorExperimentStore()
const promptPanelStore = usePromptPanelStore()
const { isBuilderMode } = useAppMode()
const propertiesPanelStore = usePropertiesPanelStore()
const canOpenPromptPanel = computed(
  () =>
    !hideLayoutField &&
    !canvasStore.linearMode &&
    !isBuilderMode.value &&
    !promptPanelStore.isPanelHidden &&
    propertiesPanelStore.isAvailable
)
let closeTextEditor: (() => void) | undefined

function openPromptPanel(): boolean {
  const node =
    nodeId === undefined
      ? undefined
      : canvasStore.currentGraph?.getNodeById(nodeId)
  const target = node?.widgets?.find(
    ({ name }) => name === widgetName(widgetId)
  )
  if (!node || !target) return false
  const next = { node, widget: target }
  if (!promptPanelStore.canOpen(next)) return false
  promptEditorExperiment.expose('panel')
  promptPanelStore.open(next)
  canvasStore.canvas?.selectItems([node])
  return true
}

function openTextEditor() {
  const isPromptPanelArm = promptEditorExperiment.assignment === 'panel'
  if (canOpenPromptPanel.value && isPromptPanelArm && openPromptPanel()) return
  if (canOpenPromptPanel.value) promptEditorExperiment.expose('control')
  closeTextEditor = showTextEditor({
    readText: () => text.value,
    widgetLabel: displayName.value,
    nodeTitle,
    readOnly: () => isReadOnly.value,
    isInExperiment: canOpenPromptPanel.value,
    onEdit: (text) => (modelValue.value = text),
    textareaAttributes: () => ({
      ...omit(filteredProps.value, ['disabled']),
      placeholder
    })
  })
}

onBeforeUnmount(() => closeTextEditor?.())
</script>
