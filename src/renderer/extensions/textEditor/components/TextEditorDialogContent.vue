<template>
  <Textarea
    ref="textareaRef"
    v-bind="attributes()"
    :model-value="readText()"
    :aria-label="label"
    :readonly="readOnly()"
    class="h-150 min-h-40 flex-auto resize-none rounded-t-none rounded-b-2xl border-t border-solid border-border/50 bg-transparent px-[max(--spacing(4),calc((100%-34em)/2))] py-10 font-inter text-[15px] leading-6 focus-visible:ring-0"
    data-testid="text-editor-dialog-textarea"
    @compositionstart="isComposing = true"
    @compositionend="isComposing = false"
    @update:model-value="(value) => onEdit(String(value))"
  />
  <TextareaAugmentations
    :element="textareaElement"
    :enabled="!readOnly() && !attributes().disabled"
    :target="augmentationTarget"
    :value="readText()"
  />
</template>

<script setup lang="ts">
import type { TextareaHTMLAttributes } from 'vue'
import { onMounted, useTemplateRef } from 'vue'

import Textarea from '@comfyorg/design-system/textarea/Textarea'
import type { WidgetAugmentationTarget } from '@/platform/extensions/widgetAugmentation'
import TextareaAugmentations from '@/renderer/extensions/textEditor/components/TextareaAugmentations.vue'

defineOptions({ inheritAttrs: false })

import { useTextareaView } from '@/composables/useTextareaView'

const {
  readText,
  label,
  readOnly,
  onEdit,
  augmentationTarget,
  attributes = (): TextareaHTMLAttributes => ({}),
} = defineProps<{
  readText: () => string
  label: string
  readOnly: () => boolean
  onEdit: (text: string) => void
  augmentationTarget?: WidgetAugmentationTarget
  attributes?: () => TextareaHTMLAttributes
}>()

const textareaRef = useTemplateRef('textareaRef')
const { isComposing } = useTextareaView(textareaElement, () => readText())

function textareaElement(): HTMLTextAreaElement | undefined {
  const element: unknown = textareaRef.value?.$el
  return element instanceof HTMLTextAreaElement ? element : undefined
}

onMounted(() => {
  const element = textareaElement()
  if (!element) return
  element.setSelectionRange(0, 0)
  element.focus()
})
</script>
