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
import type {
  TextSuggestion,
  WidgetAugmentationTarget
} from '@/platform/extensions/widgetAugmentation'
import TextareaAutocomplete from '@/renderer/extensions/textEditor/components/TextareaAutocomplete.vue'
import type { TextareaCompletion } from '@/renderer/extensions/textEditor/useTextareaAutocomplete'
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
  target?: WidgetAugmentationTarget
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
  if (!previous) return
  const text = evaluate(action, () =>
    requireText(action.augmentation.transform(previous.value))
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

function queryStart(before: string, delimiter: string): number {
  const index = before.lastIndexOf(delimiter)
  return index < 0 ? 0 : index + delimiter.length
}

function completionQuery(before: string, delimiters: string): string {
  const start = Math.max(
    0,
    ...Array.from(delimiters, (delimiter) => queryStart(before, delimiter))
  )
  return before.slice(start).trimStart()
}

function readSuggestion(entry: unknown): TextSuggestion {
  if (typeof entry === 'string') return { label: entry, insert: entry }
  if (typeof entry === 'object' && entry !== null) {
    const { label, insert }: { label?: unknown; insert?: unknown } = entry
    if (typeof label === 'string' && typeof insert === 'string')
      return { label, insert }
  }
  throw new TypeError(
    'Widget completion must return strings or { label, insert } items'
  )
}

function suggest(text: string, caret: number): TextareaCompletion[] {
  const current = widget.value
  if (!current) return []
  const before = text.slice(0, caret)
  const textAfter = text.slice(caret)
  const suggestions = contributions.value.flatMap((item) => {
    const augmentation = item.augmentation
    if (augmentation.kind !== 'text-completion') return []
    return (
      evaluate(item, () => {
        const { delimiters = ',;\n', minQueryLength = 2 } = augmentation
        const query = completionQuery(before, delimiters)
        if (Array.from(query).length < minQueryLength)
          return { ok: true as const, value: [] }
        const result: unknown = augmentation.suggest(query, {
          widget: { ...current },
          textAfter
        })
        if (!Array.isArray(result))
          throw new TypeError('Widget completion must return an array')
        const from = caret - query.length
        return {
          ok: true as const,
          value: result
            .map(readSuggestion)
            .filter(({ label, insert }) => label !== '' && insert !== '')
            .slice(0, 8)
            .map((suggestion) => ({ ...suggestion, from }))
        }
      }) ?? []
    )
  })
  return uniqWith(suggestions, isEqual).slice(0, 8)
}
</script>
