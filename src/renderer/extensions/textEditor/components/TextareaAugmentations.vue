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
    :providers
    :widget="target"
  />
</template>

<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { z } from 'zod'

import Button from '@comfyorg/design-system/button/Button'
import { useToast } from '@/components/ui/toast/toastStore'
import { useWidgetAugmentations } from '@/platform/extensions/useWidgetAugmentations'
import type {
  TextCompletionProvider,
  WidgetAugmentationTarget,
} from '@/platform/extensions/widgetAugmentation'
import TextareaAutocomplete from '@/renderer/extensions/textEditor/components/TextareaAutocomplete.vue'
import { useTextareaEdit } from '@/renderer/extensions/textEditor/useTextareaEdit'

const {
  element,
  enabled,
  target,
  value,
  teleported = false,
} = defineProps<{
  element: () => HTMLTextAreaElement | undefined
  enabled: boolean
  target?: WidgetAugmentationTarget
  value: string
  teleported?: boolean
}>()

const { contributions, evaluate } = useWidgetAugmentations(() => target)
const edit = useTextareaEdit(element, () => enabled)
const { t } = useI18n()
const toast = useToast()
const caret = ref(0)
useEventListener(element, ['input', 'select', 'keyup', 'click'], () => {
  caret.value = element()?.selectionStart ?? 0
})

function requireText(result: unknown) {
  return typeof result === 'string'
    ? { ok: true as const, value: result }
    : {
        ok: false as const,
        cause: new TypeError('Widget augmentation must return a string'),
      }
}

const hints = computed(() =>
  contributions.value.flatMap((item) => {
    const augmentation = item.augmentation
    if (augmentation.kind !== 'hint') return []
    const text = evaluate(item, () =>
      requireText(
        augmentation.text(value, { value, caret: caret.value, widget: target }),
      ),
    )
    return text ? [{ key: item.key, text }] : []
  }),
)
const actions = computed(() =>
  contributions.value.flatMap((item) =>
    item.augmentation.kind === 'text-action'
      ? [{ ...item, augmentation: item.augmentation }]
      : [],
  ),
)

function apply(action: (typeof actions.value)[number]) {
  const previous = edit.snapshot()
  if (!previous) return
  const text = evaluate(action, () =>
    requireText(action.augmentation.transform(previous.value)),
  )
  if (text === undefined || text === previous.value) return
  const result = edit.replace(
    previous,
    { from: 0, to: previous.value.length },
    text,
  )
  if (!result.ok)
    toast.warning(
      t(
        result.reason === 'maxlength'
          ? 'textEditor.actionTooLong'
          : 'textEditor.actionUnavailable',
      ),
    )
}

const suggestionsSchema = z.array(
  z.union([
    z.string(),
    z.object({
      label: z.string(),
      insert: z.string(),
      detail: z.string().optional(),
      caret: z.number().int().nonnegative().optional(),
      selectionEnd: z.number().int().nonnegative().optional(),
    }),
  ]),
)

const providers = computed(() =>
  contributions.value.flatMap((item) => {
    const augmentation = item.augmentation
    if (augmentation.kind !== 'text-completion') return []
    return [
      {
        key: item.key,
        trigger: augmentation.trigger,
        atomic: augmentation.atomic,
        suggest: (query, context) =>
          evaluate(item, () => {
            const result = suggestionsSchema.safeParse(
              augmentation.suggest(query, context),
            )
            return result.success
              ? { ok: true as const, value: result.data.slice(0, 8) }
              : { ok: false as const, cause: result.error }
          }) ?? [],
      } satisfies TextCompletionProvider & { key: string },
    ]
  }),
)
</script>
