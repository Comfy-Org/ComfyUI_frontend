import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { z } from 'zod'

const textCompletionSchema = z.object({
  suggest: z.custom((value) => typeof value === 'function'),
  trigger: z
    .object({
      open: z.string().min(1),
      close: z.string().min(1).optional(),
    })
    .optional(),
  atomic: z.boolean().optional(),
})

export interface WidgetAugmentationTarget {
  nodeType: string
  widgetName: string
  widgetId?: WidgetId
}

export interface TextCompletionContext {
  value: string
  caret: number
  widget?: WidgetAugmentationTarget
}

type TextSuggestion =
  | string
  | {
      label: string
      insert: string
      detail?: string
      color?: string
      caret?: number
      selectionEnd?: number
      onAccept?: () => void
    }

export interface TextCompletionProvider {
  /** Without `close`, the query runs from an `open` that starts a word to the caret. */
  trigger?: { open: string; close?: string }
  /** Treat each complete `open…close` token as one unit: selected, deleted and replaced whole. */
  atomic?: boolean
  suggest: (
    query: string,
    context: TextCompletionContext,
  ) => readonly TextSuggestion[]
}

type WidgetAugmentationSelector =
  | WidgetAugmentationTarget
  | ((widget: WidgetAugmentationTarget) => boolean)

export type PathSuggestion = {
  label: string
  value: string
  kind: 'directory' | 'file'
}

export type PathSuggestions =
  | { status: 'ready'; items: readonly PathSuggestion[] }
  | { status: 'unavailable' }

export type PathCompletion = {
  id: string
  target: WidgetAugmentationSelector
  kind: 'path-completion'
  suggest: (
    value: string,
    options: {
      signal: AbortSignal
      showAllFiles: boolean
      widget: WidgetAugmentationTarget
    },
  ) => Promise<PathSuggestions>
  parent: (value: string) => string
}

export type WidgetAugmentation = {
  id: string
  target: WidgetAugmentationSelector
} & (
  | (TextCompletionProvider & {
      kind: 'text-completion'
    })
  | {
      kind: 'hint'
      text: (value: string, context: TextCompletionContext) => string
    }
  | {
      kind: 'text-action'
      label: string
      transform: (value: string) => string
    }
  | PathCompletion
)

function isWidgetAugmentationTarget(
  target: unknown,
): target is WidgetAugmentationTarget {
  return (
    typeof target === 'object' &&
    target !== null &&
    'nodeType' in target &&
    typeof target.nodeType === 'string' &&
    'widgetName' in target &&
    typeof target.widgetName === 'string'
  )
}

function isWidgetAugmentationSelector(
  target: unknown,
): target is WidgetAugmentationSelector {
  return typeof target === 'function' || isWidgetAugmentationTarget(target)
}

export function isWidgetAugmentation(
  value: unknown,
): value is WidgetAugmentation {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !('target' in value) ||
    !isWidgetAugmentationSelector(value.target) ||
    !('kind' in value)
  )
    return false
  switch (value.kind) {
    case 'path-completion':
      return (
        'suggest' in value &&
        typeof value.suggest === 'function' &&
        'parent' in value &&
        typeof value.parent === 'function'
      )
    case 'text-completion':
      return textCompletionSchema.safeParse(value).success
    case 'hint':
      return 'text' in value && typeof value.text === 'function'
    case 'text-action':
      return (
        'label' in value &&
        typeof value.label === 'string' &&
        'transform' in value &&
        typeof value.transform === 'function'
      )
    default:
      return false
  }
}
