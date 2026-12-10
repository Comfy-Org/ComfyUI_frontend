export interface WidgetAugmentationTarget {
  nodeType: string
  widgetName: string
}

type WidgetAugmentationSelector =
  | WidgetAugmentationTarget
  | ((widget: WidgetAugmentationTarget) => boolean)

export type TextSuggestion = {
  label: string
  insert: string
}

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
    }
  ) => Promise<PathSuggestions>
  parent: (value: string) => string
}

export type WidgetAugmentation = {
  id: string
  target: WidgetAugmentationSelector
} & (
  | {
      kind: 'text-completion'
      /**
       * Non-empty string of characters whose last occurrence before the caret
       * starts the query; defaults to `,;` and newline.
       */
      delimiters?: string
      /**
       * Positive integer: the code points a query needs before `suggest` is
       * asked; defaults to 2.
       */
      minQueryLength?: number
      /**
       * Suggests replacements for the query. A string shows and inserts
       * itself; an item shows `label` and inserts `insert`.
       */
      suggest: (
        query: string,
        options: { widget: WidgetAugmentationTarget; textAfter: string }
      ) => readonly (string | TextSuggestion)[]
    }
  | {
      kind: 'hint'
      text: (value: string) => string
    }
  | {
      kind: 'text-action'
      label: string
      transform: (value: string) => string
    }
  | PathCompletion
)

function isWidgetAugmentationTarget(
  target: unknown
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
  target: unknown
): target is WidgetAugmentationSelector {
  return typeof target === 'function' || isWidgetAugmentationTarget(target)
}

function isValidDelimiters(delimiters: unknown): boolean {
  return (
    delimiters === undefined ||
    (typeof delimiters === 'string' && delimiters.length > 0)
  )
}

function isValidMinQueryLength(length: unknown): boolean {
  return (
    length === undefined ||
    (typeof length === 'number' && Number.isInteger(length) && length > 0)
  )
}

function isTextCompletion(value: object): boolean {
  const {
    suggest,
    delimiters,
    minQueryLength
  }: { suggest?: unknown; delimiters?: unknown; minQueryLength?: unknown } =
    value
  return (
    typeof suggest === 'function' &&
    isValidDelimiters(delimiters) &&
    isValidMinQueryLength(minQueryLength)
  )
}

export function isWidgetAugmentation(
  value: unknown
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
      return isTextCompletion(value)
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
