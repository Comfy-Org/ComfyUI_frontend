<template>
  <div
    v-if="hints.length || actions.length"
    class="order-last flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-3 py-2"
    @pointerdown.stop
    @mousedown.stop
    @pointermove.stop
    @pointerup.stop
  >
    <span
      v-for="hint in hints"
      :key="hint.key"
      class="text-xs text-muted-foreground"
    >
      {{ hint.text }}
    </span>
    <Button
      v-for="action in actions"
      :key="action.key"
      variant="secondary"
      size="sm"
      :disabled="!enabled"
      @click="apply(action)"
    >
      {{ action.augmentation.label }}
    </Button>
  </div>
  <TextareaAutocomplete
    :element
    :enabled
    :teleported
    :suggest
    :provider-key="registrations"
  />
</template>

<script setup lang="ts">
import { isEqual, uniqWith } from 'es-toolkit'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { useToast } from '@/components/ui/toast/toastStore'
import { useWidgetAugmentations } from '@/platform/extensions/useWidgetAugmentations'
import type { AugmentedWidget } from '@/platform/extensions/widgetAugmentation'
import TextareaAutocomplete from '@/renderer/extensions/textEditor/components/TextareaAutocomplete.vue'
import { textCompletions } from '@/renderer/extensions/textEditor/textCompletion'
import type { TextareaCompletion } from '@/renderer/extensions/textEditor/textCompletion'
import type { CompletionTrigger } from '@/renderer/extensions/textEditor/useTextareaAutocomplete'
import { useTextareaEdit } from '@/renderer/extensions/textEditor/useTextareaEdit'

const {
  element,
  enabled,
  target,
  value,
  teleported = false
} = defineProps<{
  element: () => HTMLTextAreaElement | undefined
  enabled: boolean
  target?: AugmentedWidget
  value: string
  teleported?: boolean
}>()

const { widget, registrations, contributions, evaluate } =
  useWidgetAugmentations(() => target)
const edit = useTextareaEdit(element, () => enabled)
const { t } = useI18n()
const toast = useToast()

function requireText(result: unknown) {
  return typeof result === 'string'
    ? { ok: true as const, value: result }
    : {
        ok: false as const,
        cause: new TypeError('Widget augmentation must return a string')
      }
}

const hints = computed(() =>
  contributions.value.flatMap((item) => {
    const augmentation = item.augmentation
    if (augmentation.kind !== 'hint') return []
    const text = evaluate(item, () => requireText(augmentation.text(value)))
    return text ? [{ key: item.key, text }] : []
  })
)
const actions = computed(() =>
  contributions.value.flatMap((item) =>
    item.augmentation.kind === 'text-action'
      ? [{ ...item, augmentation: item.augmentation }]
      : []
  )
)

function apply(action: (typeof actions.value)[number]) {
  const previous = edit.snapshot()
  const widgetTarget = widget.value
  if (!previous || !widgetTarget) return
  const text = evaluate(action, () =>
    requireText(
      action.augmentation.transform(previous.value, {
        widget: { ...widgetTarget }
      })
    )
  )
  if (text === undefined || text === previous.value) return
  const result = edit.replace(
    previous,
    { from: 0, to: previous.value.length },
    text
  )
  if (!result.ok)
    toast.warning(
      t(
        result.reason === 'maxlength'
          ? 'textEditor.actionTooLong'
          : 'textEditor.actionUnavailable'
      )
    )
}

function suggest(
  text: string,
  caret: number,
  trigger: CompletionTrigger
): TextareaCompletion[] {
  const widgetTarget = widget.value
  if (!widgetTarget) return []
  const suggestions = contributions.value.flatMap((item) => {
    const augmentation = item.augmentation
    if (augmentation.kind !== 'text-completion') return []
    if (trigger === 'click' && !augmentation.openOnClick) return []
    return (
      evaluate(item, () => ({
        ok: true as const,
        value: textCompletions(augmentation, {
          text,
          caret,
          widget: widgetTarget
        })
      })) ?? []
    )
  })
  return uniqWith(suggestions, isEqual).slice(0, 8)
}
</script>
